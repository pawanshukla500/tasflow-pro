// Authenticated Google Cloud Pub/Sub Push Subscription receiver for real-time Gmail sync.
//
// Security model (fail-closed):
//  - Accepts ONLY POST requests authenticated by EITHER:
//      1) Constant-time SHA-256 comparison of `x-taskflow-pubsub-token` header or `?token=` query param
//         against `GOOGLE_GMAIL_WEBHOOK_SECRET` (recommended for Pub/Sub push endpoint URLs), OR
//      2) A valid Google-signed OIDC JWT in `Authorization: Bearer <jwt>` verified against Google's
//         public JWKS (`https://www.googleapis.com/oauth2/v3/certs`), matching `iss`, `aud`, and
//         optional `GOOGLE_GMAIL_PUBSUB_SA_EMAIL`.
//  - Never returns tokens or account details in responses.
//  - Triggers incremental `email-sync` for ONLY the matching active `gmail_oauth` account(s).

import { adminClient, corsHeaders, json } from "../_shared/google-oauth.ts";

interface PubSubPushEnvelope {
  message?: {
    data?: string;
    messageId?: string;
    publishTime?: string;
  };
  subscription?: string;
}

interface GmailWatchNotification {
  emailAddress?: string;
  historyId?: string | number;
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function decodeBase64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function decodeBase64ToUtf8(input: string): string {
  const binary = atob(input.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

let cachedJwks: { keys: JsonWebKey[]; fetchedAt: number } | null = null;

async function getGoogleJwks(): Promise<JsonWebKey[]> {
  if (cachedJwks && Date.now() - cachedJwks.fetchedAt < 60 * 60_000) {
    return cachedJwks.keys;
  }
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new Error("Failed to fetch Google JWKS");
  const body = await res.json();
  const keys = Array.isArray(body?.keys) ? (body.keys as JsonWebKey[]) : [];
  cachedJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

async function verifyGoogleOidcJwt(req: Request): Promise<boolean> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const token = auth.slice("Bearer ".length).trim();
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  try {
    const header = JSON.parse(new TextDecoder().decode(decodeBase64UrlToBytes(parts[0]))) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(new TextDecoder().decode(decodeBase64UrlToBytes(parts[1]))) as {
      iss?: string;
      aud?: string;
      exp?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== "RS256" || !header.kid) return false;
    if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
      return false;
    }
    if (!payload.exp || payload.exp * 1000 < Date.now()) return false;
    if (payload.email_verified !== true) return false;

    const expectedAud =
      Deno.env.get("GOOGLE_GMAIL_WEBHOOK_AUDIENCE")?.trim() ||
      `${(Deno.env.get("APP_URL") || "https://task.youthnic.shop").replace(/\/$/, "")}/api/google/gmail/webhook`;
    if (payload.aud !== expectedAud) return false;

    // Fail closed: require an explicitly pinned Pub/Sub push service account email so an
    // unrelated Google account can never forge an OIDC JWT matching our webhook audience.
    const expectedSa = Deno.env.get("GOOGLE_GMAIL_PUBSUB_SA_EMAIL")?.trim().toLowerCase();
    if (!expectedSa || String(payload.email || "").toLowerCase() !== expectedSa) {
      return false;
    }

    const keys = await getGoogleJwks();
    const jwk = keys.find((k) => (k as { kid?: string }).kid === header.kid);
    if (!jwk) return false;

    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const sigBytes = decodeBase64UrlToBytes(parts[2]);
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sigBytes, signingInput);
  } catch {
    return false;
  }
}

async function authorizePushRequest(req: Request): Promise<boolean> {
  const configuredSecret = Deno.env.get("GOOGLE_GMAIL_WEBHOOK_SECRET")?.trim() || "";
  if (configuredSecret) {
    const url = new URL(req.url);
    const provided =
      req.headers.get("x-taskflow-pubsub-token")?.trim() ||
      url.searchParams.get("token")?.trim() ||
      "";
    if (provided && (await constantTimeEqual(provided, configuredSecret))) {
      return true;
    }
  }
  // Also accept valid Google-signed Pub/Sub OIDC Bearer JWTs whenever provided,
  // regardless of whether GOOGLE_GMAIL_WEBHOOK_SECRET is configured.
  if (req.headers.get("Authorization")?.startsWith("Bearer ")) {
    if (await verifyGoogleOidcJwt(req)) {
      return true;
    }
  }
  return false;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorized = await authorizePushRequest(req);
  if (!authorized) {
    return json({ error: "Unauthorized Pub/Sub push notification" }, 401);
  }

  try {
    const envelope = (await req.json().catch(() => ({}))) as PubSubPushEnvelope;
    const rawData = envelope.message?.data;
    if (!rawData) {
      return json({ ok: true, ignored: true, reason: "empty_pubsub_payload" }, 200);
    }

    const decoded = JSON.parse(decodeBase64ToUtf8(rawData)) as GmailWatchNotification;
    const emailAddress = String(decoded.emailAddress || "").trim().toLowerCase();
    if (!emailAddress || !emailAddress.includes("@")) {
      return json({ ok: true, ignored: true, reason: "missing_email" }, 200);
    }

    const admin = adminClient();
    const { data: accounts, error: accErr } = await admin
      .from("user_email_accounts")
      .select("id")
      .eq("provider", "gmail_oauth")
      .eq("email_address", emailAddress)
      .eq("sync_enabled", true)
      .neq("status", "disconnected")
      .limit(5);

    if (accErr) throw accErr;
    if (!accounts?.length) {
      // Acknowledge cleanly (200) so Pub/Sub does not endlessly retry disconnected mailboxes.
      return json({ ok: true, matched: 0 }, 200);
    }

    const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    let triggered = 0;

    for (const acc of accounts) {
      const syncRes = await fetch(`${supabaseUrl}/functions/v1/email-sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${serviceRoleKey}`,
          "x-internal-service-key": serviceRoleKey,
        },
        body: JSON.stringify({ accountId: acc.id, maxMessages: 15 }),
      }).catch(() => null);
      if (syncRes?.ok) triggered += 1;
    }

    if (triggered < accounts.length) {
      // Return 503 if any matched mailbox failed to sync so Pub/Sub retries with backoff
      // (email-sync is idempotent via incremental historyId + ON CONFLICT upsert).
      return json(
        {
          ok: false,
          matched: accounts.length,
          triggered,
          error: "One or more upstream email-sync calls failed",
        },
        503,
      );
    }

    return json({ ok: true, matched: accounts.length, triggered }, 200);
  } catch (err) {
    console.error("gmail-push-webhook error:", err instanceof Error ? err.message : err);
    return json({ error: "Failed to process Gmail push event" }, 500);
  }
});

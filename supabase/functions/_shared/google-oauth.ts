import { createClient } from "npm:@supabase/supabase-js@2";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export const calendarScopes = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.readonly",
];

export const gmailScopes = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
];

export const workspaceScopes = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
];

export const GMAIL_REAUTH_CODE = "GMAIL_REAUTH_REQUIRED";

export class GmailReauthError extends Error {
  readonly code = GMAIL_REAUTH_CODE;
  constructor(message: string) {
    super(message);
    this.name = "GmailReauthError";
  }
}

export type GoogleScopeMode = "calendar" | "gmail" | "workspace";

export function scopesForMode(mode: unknown): { mode: GoogleScopeMode; scopes: string[] } {
  if (mode === "gmail") return { mode: "gmail", scopes: gmailScopes };
  if (mode === "workspace") return { mode: "workspace", scopes: workspaceScopes };
  return { mode: "calendar", scopes: calendarScopes };
}

export function hasGmailScope(scopeString: string | null | undefined): boolean {
  const s = (scopeString || "").toLowerCase();
  return (
    s.includes("gmail.readonly") ||
    s.includes("gmail.modify") ||
    s.includes("gmail.send") ||
    s.includes("mail.google.com")
  );
}

export function hasGmailModifyScope(scopeString: string | null | undefined): boolean {
  const s = (scopeString || "").toLowerCase();
  return s.includes("gmail.modify") || s.includes("mail.google.com");
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function adminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRole) throw new Error("Supabase service secrets are not configured");
  return createClient(url, serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function requireUser(req: Request) {
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) throw new Error("Missing auth");

  const token = authHeader.replace("Bearer ", "");
  const admin = adminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) throw new Error("Not authenticated");
  return { admin, user: data.user };
}

export function requiredEnv(key: string): string {
  const value = Deno.env.get(key)?.trim();
  if (!value) throw new Error(`${key} is not configured`);
  return value;
}

export function googleRedirectUri(): string {
  const configured = Deno.env.get("GOOGLE_OAUTH_REDIRECT_URI")?.trim();
  if (configured) return configured;
  // Prefer the branded app callback (e.g. https://task.youthnic.shop/api/google/oauth/callback)
  // so users see TaskFlow Pro's domain on Google's OAuth consent screen instead of supabase.co.
  const appUrl = (Deno.env.get("APP_URL") || Deno.env.get("VITE_APP_URL") || "").trim().replace(/\/$/, "");
  if (appUrl && /^https?:\/\//i.test(appUrl)) {
    return `${appUrl}/api/google/oauth/callback`;
  }
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  if (!supabaseUrl) throw new Error("GOOGLE_OAUTH_REDIRECT_URI is not configured");
  return `${supabaseUrl}/functions/v1/google-oauth-callback`;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Generate RFC 7636 PKCE S256 verifier + challenge for Google OAuth 2.0 authorization code flow. */
export async function generatePkcePair(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(48));
  const codeVerifier = toBase64Url(verifierBytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge };
}

/**
 * Register or renew a Gmail Cloud Pub/Sub push watch (`users/me/watch`) for instant real-time
 * inbox updates. Non-fatal when `GOOGLE_GMAIL_PUBSUB_TOPIC` is not configured.
 */
export async function startGmailPubSubWatch(
  accessToken: string,
  topicName?: string | null,
): Promise<{ historyId: string; expiration: string } | null> {
  const topic = (topicName ?? Deno.env.get("GOOGLE_GMAIL_PUBSUB_TOPIC") ?? "").trim();
  if (!topic) return null;
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/watch", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      topicName: topic,
      labelIds: ["INBOX"],
      labelFilterBehavior: "INCLUDE",
    }),
  });
  if (!res.ok) return null;
  const body = await res.json().catch(() => ({}));
  const expMs = Number(body?.expiration);
  if (!body?.historyId || !Number.isFinite(expMs)) return null;
  return {
    historyId: String(body.historyId),
    expiration: new Date(expMs).toISOString(),
  };
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function getExplicitEncryptionSecret(): string {
  return (
    Deno.env.get("GOOGLE_TOKEN_ENCRYPTION_KEY")?.trim() ||
    Deno.env.get("EMAIL_TOKEN_ENCRYPTION_KEY")?.trim() ||
    ""
  );
}

function getServiceFallbackSecret(): string {
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  return serviceRole ? `taskflow-mail-v1:${serviceRole}` : "";
}

function b64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromB64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export async function encryptToken(token: string | null | undefined): Promise<string | null> {
  if (!token) return null;
  const explicit = getExplicitEncryptionSecret();
  const fallback = getServiceFallbackSecret();
  const secret = explicit || fallback;
  if (!secret) throw new Error("Encryption key material is not configured");

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(secret);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(token),
  );
  // Tag fallback-encrypted ciphertexts with `v1srv:` so adding a dedicated
  // GOOGLE_TOKEN_ENCRYPTION_KEY later never breaks existing stored tokens.
  const payload = `${b64(iv)}:${b64(new Uint8Array(encrypted))}`;
  return explicit ? payload : `v1srv:${payload}`;
}

export async function decryptToken(ciphertext: string | null | undefined): Promise<string | null> {
  if (!ciphertext) return null;
  const isFallbackTagged = ciphertext.startsWith("v1srv:");
  const raw = isFallbackTagged ? ciphertext.slice("v1srv:".length) : ciphertext;
  const [ivB64, dataB64] = raw.split(":");
  if (!ivB64 || !dataB64) throw new Error("Invalid encrypted token format");

  const explicit = getExplicitEncryptionSecret();
  const fallback = getServiceFallbackSecret();
  const candidateSecrets = isFallbackTagged
    ? [fallback, explicit].filter(Boolean)
    : [explicit, fallback].filter(Boolean);
  if (candidateSecrets.length === 0) {
    throw new Error("Encryption key material is not configured");
  }

  let lastErr: unknown = null;
  for (const secret of candidateSecrets) {
    try {
      const key = await deriveAesKey(secret);
      const decrypted = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromB64(ivB64) },
        key,
        fromB64(dataB64),
      );
      return new TextDecoder().decode(decrypted);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Failed to decrypt stored token");
}

export async function exchangeCodeForTokens(code: string, codeVerifier?: string | null) {
  const params: Record<string, string> = {
    code,
    client_id: requiredEnv("GOOGLE_OAUTH_CLIENT_ID"),
    client_secret: requiredEnv("GOOGLE_OAUTH_CLIENT_SECRET"),
    redirect_uri: googleRedirectUri(),
    grant_type: "authorization_code",
  };
  if (codeVerifier && codeVerifier.trim()) {
    params.code_verifier = codeVerifier.trim();
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error_description || body?.error || "Google token exchange failed");
  return body as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    id_token?: string;
  };
}

export async function refreshAccessToken(refreshToken: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: requiredEnv("GOOGLE_OAUTH_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_OAUTH_CLIENT_SECRET"),
      grant_type: "refresh_token",
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error_description || body?.error || "Google token refresh failed");
  return body as { access_token: string; expires_in?: number; scope?: string };
}

export async function fetchGoogleUserInfo(accessToken: string) {
  const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error_description || body?.error || "Failed to read Google profile");
  return body as { sub?: string; email?: string; name?: string };
}

export async function probeGoogleTokenInfo(accessToken: string): Promise<{
  scope?: string;
  email?: string;
  expiresInSeconds?: number;
} | null> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: accessToken }),
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => ({}));
    const rawExpires = Number(body?.expires_in);
    return {
      scope: typeof body?.scope === "string" ? body.scope : undefined,
      email: typeof body?.email === "string" ? body.email : undefined,
      expiresInSeconds: Number.isFinite(rawExpires) && rawExpires > 0 ? rawExpires : undefined,
    };
  } catch {
    return null;
  }
}

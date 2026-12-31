import {
  corsHeaders,
  decryptToken,
  encryptToken,
  json,
  requireUser,
} from "../_shared/google-oauth.ts";
import {
  assertSafePublicHost,
  quoteImapString,
  withTimeout,
} from "../_shared/imap-net.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IMAP_CONNECT_TIMEOUT_MS = 8_000;
const IMAP_READ_TIMEOUT_MS = 8_000;

async function testImapLogin(host: string, port: number, email: string, password: string): Promise<void> {
  const safeHost = await assertSafePublicHost(host);
  const quotedEmail = quoteImapString(email, "Email");
  const quotedPassword = quoteImapString(password, "Password");

  const conn = await withTimeout(
    Deno.connectTls({ hostname: safeHost, port }),
    IMAP_CONNECT_TIMEOUT_MS,
    `Timed out connecting to IMAP server ${safeHost}:${port}`,
  );
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const buf = new Uint8Array(4096);

  const readChunk = async () => {
    const n = await withTimeout(
      conn.read(buf),
      IMAP_READ_TIMEOUT_MS,
      "Timed out waiting for IMAP server response",
    );
    if (n === null) return "";
    return decoder.decode(buf.subarray(0, n));
  };

  try {
    const greeting = await readChunk();
    if (!greeting.includes("OK")) {
      throw new Error(`IMAP server ${safeHost} did not return OK greeting`);
    }
    await withTimeout(
      conn.write(encoder.encode(`A1 LOGIN ${quotedEmail} ${quotedPassword}\r\n`)),
      IMAP_READ_TIMEOUT_MS,
      "Timed out sending IMAP credentials",
    );

    let response = "";
    for (let i = 0; i < 6; i++) {
      const chunk = await readChunk();
      if (!chunk) break;
      response += chunk;
      if (response.includes("A1 OK")) break;
      if (response.includes("A1 NO") || response.includes("A1 BAD")) {
        throw new Error("IMAP authentication rejected — check your email and app password");
      }
    }
    if (!response.includes("A1 OK")) {
      throw new Error("Timed out waiting for IMAP login confirmation");
    }
    await conn.write(encoder.encode("A2 LOGOUT\r\n")).catch(() => {});
  } finally {
    try {
      conn.close();
    } catch {
      /* ignore close errors */
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { admin, user } = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "connect_imap";

    if (action === "disconnect") {
      const accountId = typeof body?.accountId === "string" ? body.accountId : "";
      if (!accountId) return json({ error: "accountId is required" }, 400);

      const { data: account } = await admin
        .from("user_email_accounts")
        .select("id, provider, access_token_ciphertext, refresh_token_ciphertext")
        .eq("id", accountId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (!account) return json({ error: "Email account not found" }, 404);

      if (account.provider === "gmail_oauth") {
        const refresh = await decryptToken(account.refresh_token_ciphertext).catch(() => null);
        const access = await decryptToken(account.access_token_ciphertext).catch(() => null);
        const tokenToRevoke = refresh || access;
        if (tokenToRevoke) {
          await fetch("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: tokenToRevoke }),
          }).catch(() => {});
        }
      }

      await admin.from("inbox_emails").delete().eq("account_id", accountId).eq("user_id", user.id);
      await admin.from("user_email_accounts").delete().eq("id", accountId).eq("user_id", user.id);
      return json({ disconnected: true, accountId });
    }

    if (action === "toggle_sync") {
      const accountId = typeof body?.accountId === "string" ? body.accountId : "";
      const syncEnabled = Boolean(body?.syncEnabled);
      if (!accountId) return json({ error: "accountId is required" }, 400);

      const { data, error } = await admin
        .from("user_email_accounts")
        .update({ sync_enabled: syncEnabled })
        .eq("id", accountId)
        .eq("user_id", user.id)
        .select("id, user_id, organization_id, provider, email_address, display_name, status, scope, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, sync_enabled, last_synced_at, last_error, synced_count, created_at, updated_at")
        .single();
      if (error) throw error;
      return json({ account: data });
    }

    // Default: connect_imap
    const email = String(body?.email || "").trim().toLowerCase();
    const displayName = String(body?.displayName || email).trim();
    const password = String(body?.password || "");
    const imapHost = String(body?.imapHost || "").trim();
    const imapPort = Number(body?.imapPort || 993);
    const smtpHost = body?.smtpHost ? String(body.smtpHost).trim() : null;
    const smtpPort = body?.smtpPort ? Number(body.smtpPort) : 465;
    const verifyConnection = body?.verifyConnection !== false;

    if (!EMAIL_RE.test(email)) return json({ error: "Enter a valid email address" }, 400);
    if (!password) return json({ error: "App password or IMAP password is required" }, 400);
    if (/[\r\n\0]/.test(password)) {
      return json({ error: "Password contains unsupported control characters" }, 400);
    }
    const validatedImapHost = await assertSafePublicHost(imapHost);
    const validatedSmtpHost = smtpHost ? await assertSafePublicHost(smtpHost) : null;
    if (!Number.isInteger(imapPort) || imapPort < 1 || imapPort > 65535) {
      return json({ error: "Invalid IMAP port" }, 400);
    }

    if (verifyConnection) {
      await testImapLogin(validatedImapHost, imapPort, email, password);
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("organization_id")
      .eq("id", user.id)
      .maybeSingle();

    const credentialsCiphertext = await encryptToken(password);

    const { data: account, error } = await admin
      .from("user_email_accounts")
      .upsert(
        {
          user_id: user.id,
          organization_id: profile?.organization_id ?? null,
          provider: "imap",
          email_address: email,
          display_name: displayName || email,
          status: "connected",
          imap_host: validatedImapHost,
          imap_port: imapPort,
          imap_secure: true,
          smtp_host: validatedSmtpHost,
          smtp_port: smtpPort,
          smtp_secure: true,
          credentials_ciphertext: credentialsCiphertext,
          sync_enabled: true,
          last_error: null,
        },
        { onConflict: "user_id,provider,email_address" },
      )
      .select(
        "id, user_id, organization_id, provider, email_address, display_name, status, scope, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, sync_enabled, last_synced_at, last_error, synced_count, created_at, updated_at",
      )
      .single();

    if (error) throw error;
    return json({ account });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update email account";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 400;
    return json({ error: message }, status);
  }
});

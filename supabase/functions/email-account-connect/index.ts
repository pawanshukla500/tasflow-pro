import {
  corsHeaders,
  decryptToken,
  encryptToken,
  fetchGoogleUserInfo,
  hasGmailModifyScope,
  json,
  probeGoogleTokenInfo,
  refreshAccessToken,
  requireUser,
} from "../_shared/google-oauth.ts";
import {
  assertSafePublicHost,
  connectSafeImapTls,
  quoteImapString,
  withTimeout,
} from "../_shared/imap-net.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IMAP_CONNECT_TIMEOUT_MS = 8_000;
const IMAP_READ_TIMEOUT_MS = 8_000;

interface DiscoveredMailConfig {
  providerId: string;
  providerName: string;
  recommendedAuth: "gmail_oauth" | "outlook_oauth" | "imap";
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  detectedVia: "domain" | "mx" | "fallback";
  appPasswordUrl?: string;
}

const KNOWN_DOMAIN_MAP: Record<string, Omit<DiscoveredMailConfig, "detectedVia">> = {
  "gmail.com": {
    providerId: "gmail_oauth",
    providerName: "Google / Gmail",
    recommendedAuth: "gmail_oauth",
    imapHost: "imap.gmail.com",
    imapPort: 993,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    appPasswordUrl: "https://myaccount.google.com/apppasswords",
  },
  "googlemail.com": {
    providerId: "gmail_oauth",
    providerName: "Google / Gmail",
    recommendedAuth: "gmail_oauth",
    imapHost: "imap.gmail.com",
    imapPort: 993,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    appPasswordUrl: "https://myaccount.google.com/apppasswords",
  },
  "outlook.com": {
    providerId: "outlook_oauth",
    providerName: "Outlook / Microsoft 365",
    recommendedAuth: "outlook_oauth",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    appPasswordUrl: "https://account.live.com/proofs/manage/additional",
  },
  "hotmail.com": {
    providerId: "outlook_oauth",
    providerName: "Outlook / Hotmail",
    recommendedAuth: "outlook_oauth",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    appPasswordUrl: "https://account.live.com/proofs/manage/additional",
  },
  "live.com": {
    providerId: "outlook_oauth",
    providerName: "Outlook / Microsoft 365",
    recommendedAuth: "outlook_oauth",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    appPasswordUrl: "https://account.live.com/proofs/manage/additional",
  },
  "zoho.com": {
    providerId: "zoho_imap",
    providerName: "Zoho Mail",
    recommendedAuth: "imap",
    imapHost: "imap.zoho.com",
    imapPort: 993,
    smtpHost: "smtp.zoho.com",
    smtpPort: 465,
    appPasswordUrl: "https://accounts.zoho.com/home#security/security_pwd",
  },
  "zoho.in": {
    providerId: "zoho_imap",
    providerName: "Zoho Mail (India)",
    recommendedAuth: "imap",
    imapHost: "imap.zoho.in",
    imapPort: 993,
    smtpHost: "smtp.zoho.in",
    smtpPort: 465,
    appPasswordUrl: "https://accounts.zoho.in/home#security/security_pwd",
  },
  "yahoo.com": {
    providerId: "yahoo_imap",
    providerName: "Yahoo Mail",
    recommendedAuth: "imap",
    imapHost: "imap.mail.yahoo.com",
    imapPort: 993,
    smtpHost: "smtp.mail.yahoo.com",
    smtpPort: 465,
    appPasswordUrl: "https://login.yahoo.com/myaccount/security/app-password",
  },
  "icloud.com": {
    providerId: "icloud_imap",
    providerName: "iCloud Mail",
    recommendedAuth: "imap",
    imapHost: "imap.mail.me.com",
    imapPort: 993,
    smtpHost: "smtp.mail.me.com",
    smtpPort: 587,
    appPasswordUrl: "https://account.apple.com/account/manage",
  },
  "me.com": {
    providerId: "icloud_imap",
    providerName: "iCloud Mail",
    recommendedAuth: "imap",
    imapHost: "imap.mail.me.com",
    imapPort: 993,
    smtpHost: "smtp.mail.me.com",
    smtpPort: 587,
    appPasswordUrl: "https://account.apple.com/account/manage",
  },
  "fastmail.com": {
    providerId: "fastmail_imap",
    providerName: "Fastmail",
    recommendedAuth: "imap",
    imapHost: "imap.fastmail.com",
    imapPort: 993,
    smtpHost: "smtp.fastmail.com",
    smtpPort: 465,
    appPasswordUrl: "https://app.fastmail.com/settings/security/integrations",
  },
};

async function discoverMailProvider(email: string): Promise<DiscoveredMailConfig> {
  const domain = email.split("@")[1]?.trim().toLowerCase() || "";
  if (KNOWN_DOMAIN_MAP[domain]) {
    return { ...KNOWN_DOMAIN_MAP[domain], detectedVia: "domain" };
  }

  // Live DNS MX inspection so custom business domains (e.g. name@company.com) auto-detect
  // Google Workspace, Microsoft 365, Zoho, Fastmail, Hostinger, GoDaddy, or PrivateEmail.
  try {
    const mxRecords = await withTimeout(
      Deno.resolveDns(domain, "MX"),
      4_000,
      "MX lookup timed out",
    );
    const exchanges = mxRecords
      .sort((a, b) => a.preference - b.preference)
      .map((r) => r.exchange.toLowerCase());
    const joined = exchanges.join(" ");

    if (/google\.com|googlemail\.com|aspmx\.l\.google/.test(joined)) {
      return {
        providerId: "gmail_oauth",
        providerName: "Google Workspace",
        recommendedAuth: "gmail_oauth",
        imapHost: "imap.gmail.com",
        imapPort: 993,
        smtpHost: "smtp.gmail.com",
        smtpPort: 465,
        detectedVia: "mx",
        appPasswordUrl: "https://myaccount.google.com/apppasswords",
      };
    }
    if (/mail\.protection\.outlook\.com|outlook\.com|office365\.com/.test(joined)) {
      return {
        providerId: "outlook_oauth",
        providerName: "Microsoft 365",
        recommendedAuth: "outlook_oauth",
        imapHost: "outlook.office365.com",
        imapPort: 993,
        smtpHost: "smtp.office365.com",
        smtpPort: 587,
        detectedVia: "mx",
      };
    }
    if (/zoho\.in/.test(joined)) {
      return { ...KNOWN_DOMAIN_MAP["zoho.in"], providerName: "Zoho Mail (Workspace)", detectedVia: "mx" };
    }
    if (/zoho\.com|zohomail/.test(joined)) {
      return { ...KNOWN_DOMAIN_MAP["zoho.com"], providerName: "Zoho Mail (Workspace)", detectedVia: "mx" };
    }
    if (/hostinger\.com|titan\.email/.test(joined)) {
      return {
        providerId: "custom_imap",
        providerName: joined.includes("titan.email") ? "Titan / Hostinger Mail" : "Hostinger Mail",
        recommendedAuth: "imap",
        imapHost: joined.includes("titan.email") ? "imap.titan.email" : "imap.hostinger.com",
        imapPort: 993,
        smtpHost: joined.includes("titan.email") ? "smtp.titan.email" : "smtp.hostinger.com",
        smtpPort: 465,
        detectedVia: "mx",
      };
    }
    if (/secureserver\.net/.test(joined)) {
      return {
        providerId: "custom_imap",
        providerName: "GoDaddy Mail",
        recommendedAuth: "imap",
        imapHost: "imap.secureserver.net",
        imapPort: 993,
        smtpHost: "smtpout.secureserver.net",
        smtpPort: 465,
        detectedVia: "mx",
      };
    }
    if (/privateemail\.com/.test(joined)) {
      return {
        providerId: "custom_imap",
        providerName: "Namecheap Private Email",
        recommendedAuth: "imap",
        imapHost: "mail.privateemail.com",
        imapPort: 993,
        smtpHost: "mail.privateemail.com",
        smtpPort: 465,
        detectedVia: "mx",
      };
    }
    if (/messagingengine\.com|fastmail/.test(joined)) {
      return { ...KNOWN_DOMAIN_MAP["fastmail.com"], detectedVia: "mx" };
    }
    if (/yandex\./.test(joined)) {
      return {
        providerId: "custom_imap",
        providerName: "Yandex Mail",
        recommendedAuth: "imap",
        imapHost: "imap.yandex.com",
        imapPort: 993,
        smtpHost: "smtp.yandex.com",
        smtpPort: 465,
        detectedVia: "mx",
      };
    }
  } catch {
    /* fall through to generic custom IMAP guess */
  }

  return {
    providerId: "custom_imap",
    providerName: "Custom Mail Server (IMAP/SMTP)",
    recommendedAuth: "imap",
    imapHost: domain ? `imap.${domain}` : "",
    imapPort: 993,
    smtpHost: domain ? `smtp.${domain}` : "",
    smtpPort: 465,
    detectedVia: "fallback",
  };
}

async function testImapLogin(host: string, port: number, email: string, password: string): Promise<void> {
  const quotedEmail = quoteImapString(email, "Email");
  const quotedPassword = quoteImapString(password, "Password");
  const { conn, hostname: safeHost } = await connectSafeImapTls(
    host,
    port,
    IMAP_CONNECT_TIMEOUT_MS,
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

const ACCOUNT_SELECT =
  "id, user_id, organization_id, provider, auth_mode, email_address, display_name, status, scope, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, expires_at, sync_enabled, last_synced_at, last_error, synced_count, created_at, updated_at";
const ACCOUNT_SELECT_LEGACY =
  "id, user_id, organization_id, provider, email_address, display_name, status, scope, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, expires_at, sync_enabled, last_synced_at, last_error, synced_count, created_at, updated_at";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { admin, user } = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "connect_imap";

    if (action === "discover") {
      const email = String(body?.email || "").trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return json({ error: "Enter a valid email address" }, 400);
      const discovered = await discoverMailProvider(email);
      return json({ discovered });
    }

    if (action === "connect_gmail_token") {
      const accessToken = String(body?.accessToken || "").trim();
      if (!accessToken) return json({ error: "Google access token is required" }, 400);

      // Verify token directly with Google userinfo so no user can spoof another address.
      const googleUser = await fetchGoogleUserInfo(accessToken);
      if (!googleUser.email) {
        return json({ error: "Google did not return a verified email address" }, 400);
      }

      // Inspect granted scopes + exact lifetime via Google tokeninfo (POST form body, not query string).
      const tokenInfo = await probeGoogleTokenInfo(accessToken);

      // Confirm Gmail API accessibility before saving.
      const gmailProbe = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!gmailProbe.ok) {
        const errBody = await gmailProbe.json().catch(() => ({}));
        const rawErr = String(errBody?.error?.message || "");
        if (gmailProbe.status === 403 || /insufficient|scope|permission/i.test(rawErr)) {
          throw new Error(
            "Gmail permission was not granted on the Google consent screen. Please tick the Gmail access checkbox and try again.",
          );
        }
        throw new Error(
          rawErr ||
            "Gmail API could not be accessed with this Google account. Ensure Gmail API is enabled and permissions are approved.",
        );
      }

      const normalizedEmail = googleUser.email.trim().toLowerCase();
      const { data: profile } = await admin
        .from("profiles")
        .select("organization_id")
        .eq("id", user.id)
        .maybeSingle();

      // Preserve any existing offline refresh token for this exact mailbox if previously connected via server OAuth.
      const { data: existingRow } = await admin
        .from("user_email_accounts")
        .select("refresh_token_ciphertext")
        .eq("user_id", user.id)
        .eq("provider", "gmail_oauth")
        .eq("email_address", normalizedEmail)
        .maybeSingle();

      const accessCiphertext = await encryptToken(accessToken);
      const lifetimeSeconds = Math.min(
        Math.max(tokenInfo?.expiresInSeconds ?? 3300, 300),
        3600,
      );
      const expiresAt = new Date(Date.now() + lifetimeSeconds * 1000).toISOString();
      const grantedScope =
        tokenInfo?.scope ||
        "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send";
      const hasOfflineRefresh = Boolean(existingRow?.refresh_token_ciphertext);

      const baseRow = {
        user_id: user.id,
        organization_id: profile?.organization_id ?? null,
        provider: "gmail_oauth",
        email_address: normalizedEmail,
        display_name: googleUser.name?.trim() || normalizedEmail,
        status: "connected",
        scope: grantedScope,
        access_token_ciphertext: accessCiphertext,
        ...(hasOfflineRefresh
          ? { refresh_token_ciphertext: existingRow!.refresh_token_ciphertext }
          : {}),
        expires_at: expiresAt,
        sync_enabled: true,
        last_error: null,
      };

      let res = await admin
        .from("user_email_accounts")
        .upsert(
          { ...baseRow, auth_mode: hasOfflineRefresh ? "oauth" : "firebase_popup" },
          { onConflict: "user_id,provider,email_address" },
        )
        .select(ACCOUNT_SELECT)
        .single();
      if (res.error && /auth_mode|42703|schema cache/i.test(res.error.message)) {
        res = await admin
          .from("user_email_accounts")
          .upsert(baseRow, { onConflict: "user_id,provider,email_address" })
          .select(ACCOUNT_SELECT_LEGACY)
          .single();
      }
      if (res.error) throw res.error;
      return json({ account: res.data });
    }

    if (action === "sync_gmail_flags") {
      // Best-effort two-way Gmail label sync when a user marks read/unread, stars, or archives in TaskFlow Inbox.
      const emailId = typeof body?.emailId === "string" ? body.emailId : "";
      if (!emailId) return json({ synced: false });

      const { data: mailRow } = await admin
        .from("inbox_emails")
        .select("id, account_id, provider_message_id")
        .eq("id", emailId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!mailRow?.provider_message_id) return json({ synced: false });

      const { data: acc } = await admin
        .from("user_email_accounts")
        .select("id, provider, scope, access_token_ciphertext, refresh_token_ciphertext, expires_at")
        .eq("id", mailRow.account_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!acc || acc.provider !== "gmail_oauth" || !hasGmailModifyScope(acc.scope)) {
        return json({ synced: false });
      }

      const addLabelIds: string[] = [];
      const removeLabelIds: string[] = [];
      if (typeof body?.is_read === "boolean") {
        if (body.is_read) removeLabelIds.push("UNREAD");
        else addLabelIds.push("UNREAD");
      }
      if (typeof body?.is_starred === "boolean") {
        if (body.is_starred) addLabelIds.push("STARRED");
        else removeLabelIds.push("STARRED");
      }
      if (typeof body?.is_archived === "boolean") {
        if (body.is_archived) removeLabelIds.push("INBOX");
        else addLabelIds.push("INBOX");
      }
      if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
        return json({ synced: false });
      }

      let accessToken = await decryptToken(acc.access_token_ciphertext as string | null);
      const refreshToken = await decryptToken(acc.refresh_token_ciphertext as string | null);
      const expiresAt = acc.expires_at ? new Date(String(acc.expires_at)).getTime() : 0;

      if ((!accessToken || expiresAt < Date.now() + 60_000) && refreshToken) {
        try {
          const refreshed = await refreshAccessToken(refreshToken);
          accessToken = refreshed.access_token;
          await admin
            .from("user_email_accounts")
            .update({
              access_token_ciphertext: await encryptToken(refreshed.access_token),
              expires_at: refreshed.expires_in
                ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
                : null,
            })
            .eq("id", acc.id);
        } catch {
          return json({ synced: false });
        }
      }
      if (!accessToken) return json({ synced: false });

      const modifyUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
        String(mailRow.provider_message_id),
      )}/modify`;
      const modRes = await fetch(modifyUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ addLabelIds, removeLabelIds }),
      }).catch(() => null);

      return json({ synced: Boolean(modRes?.ok) });
    }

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

      const { error: delEmailsErr } = await admin
        .from("inbox_emails")
        .delete()
        .eq("account_id", accountId)
        .eq("user_id", user.id);
      if (delEmailsErr) throw delEmailsErr;

      const { error: delAccountErr } = await admin
        .from("user_email_accounts")
        .delete()
        .eq("id", accountId)
        .eq("user_id", user.id);
      if (delAccountErr) throw delAccountErr;

      return json({ disconnected: true, accountId });
    }

    if (action === "toggle_sync") {
      const accountId = typeof body?.accountId === "string" ? body.accountId : "";
      const syncEnabled = Boolean(body?.syncEnabled);
      if (!accountId) return json({ error: "accountId is required" }, 400);

      let toggleRes = await admin
        .from("user_email_accounts")
        .update({ sync_enabled: syncEnabled })
        .eq("id", accountId)
        .eq("user_id", user.id)
        .select(ACCOUNT_SELECT)
        .single();
      if (toggleRes.error && /auth_mode|42703|schema cache/i.test(toggleRes.error.message)) {
        toggleRes = await admin
          .from("user_email_accounts")
          .update({ sync_enabled: syncEnabled })
          .eq("id", accountId)
          .eq("user_id", user.id)
          .select(ACCOUNT_SELECT_LEGACY)
          .single();
      }
      if (toggleRes.error) throw toggleRes.error;
      return json({ account: toggleRes.data });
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

    const baseRow = {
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
    };

      let res = await admin
        .from("user_email_accounts")
        .upsert({ ...baseRow, auth_mode: "imap" }, { onConflict: "user_id,provider,email_address" })
        .select(ACCOUNT_SELECT)
        .single();
      if (res.error && /auth_mode|42703|schema cache/i.test(res.error.message)) {
        res = await admin
          .from("user_email_accounts")
          .upsert(baseRow, { onConflict: "user_id,provider,email_address" })
          .select(ACCOUNT_SELECT_LEGACY)
          .single();
      }

    if (res.error) throw res.error;
    return json({ account: res.data });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update email account";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 400;
    return json({ error: message }, status);
  }
});

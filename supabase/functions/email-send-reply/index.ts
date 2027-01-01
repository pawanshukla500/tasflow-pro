import {
  corsHeaders,
  decryptToken,
  encryptToken,
  GMAIL_REAUTH_CODE,
  GmailReauthError,
  json,
  refreshAccessToken,
  requireUser,
} from "../_shared/google-oauth.ts";
import { refreshMicrosoftAccessToken } from "../_shared/microsoft-oauth.ts";
import { sendSmtpMail } from "../_shared/smtp-client.ts";

function encodeBase64UrlUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const SAFE_EMAIL_RE = /^[^\s\r\n\0<>@]+@[^\s\r\n\0<>@]+\.[^\s\r\n\0<>@]+$/;

function sanitizeHeaderEmail(value: unknown, label: string): string {
  const cleaned = String(value ?? "").replace(/[\r\n\0<>]/g, "").trim();
  if (!SAFE_EMAIL_RE.test(cleaned)) {
    throw new Error(`Invalid ${label} email address`);
  }
  return cleaned;
}

function parseEmailList(raw: unknown, label: string): string[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(/[,;]+/);
  return arr
    .map((s) => String(s || "").trim())
    .filter(Boolean)
    .map((addr) => sanitizeHeaderEmail(addr, label));
}

function encodeMimeSubject(raw: string): string {
  const singleLine = raw.replace(/[\r\n\0]+/g, " ").trim().slice(0, 900);
  if (/[^\x20-\x7E]/.test(singleLine)) {
    return `=?UTF-8?B?${encodeBase64Utf8(singleLine)}?=`;
  }
  return singleLine;
}

async function ensureGmailAccessToken(
  admin: ReturnType<typeof import("../_shared/google-oauth.ts").adminClient>,
  account: Record<string, unknown>,
  forceRefresh = false,
): Promise<string> {
  let accessToken = await decryptToken(account.access_token_ciphertext as string | null);
  const refreshToken = await decryptToken(account.refresh_token_ciphertext as string | null);
  const expiresAt = account.expires_at ? new Date(String(account.expires_at)).getTime() : 0;

  if (forceRefresh || !accessToken || expiresAt < Date.now() + 60_000) {
    if (!refreshToken) {
      throw new GmailReauthError(
        "Gmail session expired. Click Reconnect Gmail to refresh access and send messages.",
      );
    }
    let refreshed: { access_token: string; expires_in?: number; scope?: string };
    try {
      refreshed = await refreshAccessToken(refreshToken);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "refresh failed";
      throw new GmailReauthError(
        `Gmail authorization expired (${detail}). Click Reconnect Gmail to send messages.`,
      );
    }
    accessToken = refreshed.access_token;
    const { error: updateErr } = await admin
      .from("user_email_accounts")
      .update({
        access_token_ciphertext: await encryptToken(refreshed.access_token),
        expires_at: refreshed.expires_in
          ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
          : null,
      })
      .eq("id", account.id);
    if (updateErr) throw updateErr;
  }
  return accessToken;
}

async function ensureOutlookAccessToken(
  admin: ReturnType<typeof import("../_shared/google-oauth.ts").adminClient>,
  account: Record<string, unknown>,
): Promise<string> {
  let accessToken = await decryptToken(account.access_token_ciphertext as string | null);
  const refreshToken = await decryptToken(account.refresh_token_ciphertext as string | null);
  const expiresAt = account.expires_at ? new Date(String(account.expires_at)).getTime() : 0;

  if (!accessToken || expiresAt < Date.now() + 60_000) {
    if (!refreshToken) {
      throw new Error("Outlook session expired. Reconnect Microsoft 365 to send messages.");
    }
    const refreshed = await refreshMicrosoftAccessToken(refreshToken);
    accessToken = refreshed.access_token;
    await admin
      .from("user_email_accounts")
      .update({
        access_token_ciphertext: await encryptToken(refreshed.access_token),
        ...(refreshed.refresh_token
          ? { refresh_token_ciphertext: await encryptToken(refreshed.refresh_token) }
          : {}),
        expires_at: refreshed.expires_in
          ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
          : null,
      })
      .eq("id", account.id);
  }
  return accessToken;
}

async function sendViaAccount(
  admin: ReturnType<typeof import("../_shared/google-oauth.ts").adminClient>,
  account: Record<string, unknown>,
  params: {
    to: string[];
    cc: string[];
    subject: string;
    body: string;
    threadId?: string | null;
    replyToProviderMessageId?: string | null;
  },
): Promise<{ sentId: string; threadId: string | null }> {
  const fromHeader = sanitizeHeaderEmail(account.email_address, "sender");

  if (account.provider === "gmail_oauth") {
    let accessToken = await ensureGmailAccessToken(admin, account, false);

    // Fetch original RFC 5322 Message-ID / References / Reply-To headers when replying so
    // Gmail threads the reply natively on BOTH sender and recipient sides.
    let inReplyToHeader: string | null = null;
    let referencesHeader: string | null = null;
    if (params.replyToProviderMessageId) {
      try {
        const metaRes = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
            params.replyToProviderMessageId,
          )}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (metaRes.ok) {
          const metaBody = await metaRes.json().catch(() => ({}));
          const hdrs = Array.isArray(metaBody?.payload?.headers)
            ? (metaBody.payload.headers as Array<{ name?: string; value?: string }>)
            : [];
          const findHdr = (name: string) =>
            hdrs
              .find((h) => h.name?.toLowerCase() === name.toLowerCase())
              ?.value?.replace(/[\r\n\0]+/g, " ")
              .trim() || null;
          const origMsgId = findHdr("Message-ID");
          const origRefs = findHdr("References");
          if (origMsgId) {
            inReplyToHeader = origMsgId;
            referencesHeader = origRefs ? `${origRefs} ${origMsgId}` : origMsgId;
          }
        }
      } catch {
        /* non-fatal; Gmail still groups by threadId */
      }
    }

    const rawMime = [
      `From: ${fromHeader}`,
      `To: ${params.to.join(", ")}`,
      ...(params.cc.length > 0 ? [`Cc: ${params.cc.join(", ")}`] : []),
      `Subject: ${encodeMimeSubject(params.subject)}`,
      ...(inReplyToHeader ? [`In-Reply-To: ${inReplyToHeader}`] : []),
      ...(referencesHeader ? [`References: ${referencesHeader}`] : []),
      'Content-Type: text/plain; charset="UTF-8"',
      "MIME-Version: 1.0",
      "",
      params.body,
    ].join("\r\n");

    const postSend = (token: string) =>
      fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          raw: encodeBase64UrlUtf8(rawMime),
          ...(params.threadId ? { threadId: params.threadId } : {}),
        }),
      });

    let sendRes = await postSend(accessToken);
    if (sendRes.status === 401) {
      accessToken = await ensureGmailAccessToken(admin, account, true);
      sendRes = await postSend(accessToken);
    }

    const sendBody = await sendRes.json().catch(() => ({}));
    if (sendRes.status === 401) {
      throw new GmailReauthError(
        "Gmail session expired. Click Reconnect Gmail to refresh access and send messages.",
      );
    }
    if (!sendRes.ok) {
      const errMsg = String(sendBody?.error?.message || "Failed to send message via Gmail");
      if (sendRes.status === 403 && /insufficient|scope|permission/i.test(errMsg)) {
        throw new GmailReauthError(
          "Gmail send permission was not granted. Click Reconnect Gmail and allow send permissions.",
        );
      }
      throw new Error(errMsg);
    }
    return {
      sentId: String(sendBody.id || crypto.randomUUID()),
      threadId: sendBody.threadId || params.threadId || null,
    };
  }

  if (account.provider === "outlook_oauth") {
    const accessToken = await ensureOutlookAccessToken(admin, account);
    if (params.replyToProviderMessageId) {
      const replyRes = await fetch(
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(params.replyToProviderMessageId)}/reply`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ comment: params.body }),
        },
      );
      if (!replyRes.ok) {
        const errBody = await replyRes.json().catch(() => ({}));
        throw new Error(errBody?.error?.message || "Failed to send reply via Outlook");
      }
      return {
        sentId: `outlook-sent-${crypto.randomUUID()}`,
        threadId: params.threadId || null,
      };
    }

    const mailRes = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          subject: params.subject,
          body: { contentType: "Text", content: params.body },
          toRecipients: params.to.map((address) => ({ emailAddress: { address } })),
          ...(params.cc.length > 0
            ? { ccRecipients: params.cc.map((address) => ({ emailAddress: { address } })) }
            : {}),
        },
        saveToSentItems: true,
      }),
    });
    if (!mailRes.ok) {
      const errBody = await mailRes.json().catch(() => ({}));
      throw new Error(errBody?.error?.message || "Failed to send email via Outlook");
    }
    return {
      sentId: `outlook-sent-${crypto.randomUUID()}`,
      threadId: params.threadId || null,
    };
  }

  // IMAP / SMTP account: send directly via SSRF-safe TLS/STARTTLS SMTP!
  const smtpHost = String(account.smtp_host || "").trim();
  if (!smtpHost) {
    throw new Error("No SMTP server configured on this account. Reconnect with SMTP host to send emails.");
  }
  const password = await decryptToken(account.credentials_ciphertext as string | null);
  if (!password) {
    throw new Error("Saved mailbox credentials missing — reconnect this account.");
  }

  const smtpRes = await sendSmtpMail({
    host: smtpHost,
    port: Number(account.smtp_port || 465),
    username: fromHeader,
    password,
    fromEmail: fromHeader,
    fromName: (account.display_name as string | null) ?? null,
    to: params.to,
    cc: params.cc,
    subject: params.subject,
    body: params.body,
    inReplyTo: params.threadId,
  });

  return {
    sentId: smtpRes.messageId,
    threadId: params.threadId || smtpRes.messageId,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { admin, user } = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "reply";

    if (action === "compose") {
      const accountId = typeof body?.accountId === "string" ? body.accountId : "";
      const to = parseEmailList(body?.to, "recipient");
      const cc = parseEmailList(body?.cc, "cc");
      const subject = String(body?.subject || "").replace(/[\r\n\0]+/g, " ").trim();
      const messageBody = String(body?.body || "").trim();
      const linkedTaskId = typeof body?.linkedTaskId === "string" && body.linkedTaskId ? body.linkedTaskId : null;

      if (!accountId) return json({ error: "Select a connected email account" }, 400);
      if (to.length === 0) return json({ error: "Enter at least one recipient email" }, 400);
      if (!subject) return json({ error: "Subject is required" }, 400);
      if (!messageBody) return json({ error: "Message body is required" }, 400);

      const { data: account, error: accErr } = await admin
        .from("user_email_accounts")
        .select("*")
        .eq("id", accountId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (accErr) throw accErr;
      if (!account) return json({ error: "Connected email account not found" }, 404);

      const { sentId, threadId } = await sendViaAccount(admin, account, {
        to,
        cc,
        subject,
        body: messageBody,
      });

      const { data: saved } = await admin
        .from("inbox_emails")
        .upsert(
          {
            user_id: user.id,
            organization_id: account.organization_id ?? null,
            account_id: account.id,
            provider_message_id: sentId,
            thread_id: threadId,
            folder: "sent",
            subject,
            sender_name: account.display_name || account.email_address,
            sender_email: account.email_address,
            to_addresses: to.map((email) => ({ name: null, email })),
            cc_addresses: cc.map((email) => ({ name: null, email })),
            snippet: messageBody.slice(0, 220),
            body_text: messageBody,
            body_html: null,
            labels: ["SENT"],
            has_attachments: false,
            attachments: [],
            is_read: true,
            is_starred: false,
            is_archived: false,
            received_at: new Date().toISOString(),
            linked_task_id: linkedTaskId,
          },
          { onConflict: "account_id,provider_message_id" },
        )
        .select("*")
        .maybeSingle();

      return json({ sent: true, id: sentId, email: saved });
    }

    // Default: reply to an existing synced email
    const emailId = typeof body?.emailId === "string" ? body.emailId : "";
    const replyBody = typeof body?.body === "string" ? body.body.trim() : "";

    if (!emailId || !replyBody) {
      return json({ error: "emailId and reply body are required" }, 400);
    }

    const { data: original, error: origErr } = await admin
      .from("inbox_emails")
      .select("*")
      .eq("id", emailId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (origErr) throw origErr;
    if (!original) return json({ error: "Message not found" }, 404);

    const { data: account, error: accErr } = await admin
      .from("user_email_accounts")
      .select("*")
      .eq("id", original.account_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (accErr) throw accErr;
    if (!account) return json({ error: "Connected email account not found" }, 404);

    const rawSubject = String(original.subject || "(No subject)").replace(/[\r\n\0]+/g, " ").trim();
    const subject = rawSubject.toLowerCase().startsWith("re:") ? rawSubject : `Re: ${rawSubject}`;
    const toEmail = sanitizeHeaderEmail(original.sender_email, "recipient");
    const ownEmail = String(account.email_address || "").trim().toLowerCase();

    // Support optional Reply All + explicit Cc recipients directly from the app composer.
    const ccSet = new Set<string>(parseEmailList(body?.cc, "cc").map((e) => e.toLowerCase()));
    if (body?.replyAll === true) {
      const origParticipants = [
        ...(Array.isArray(original.to_addresses) ? original.to_addresses : []),
        ...(Array.isArray(original.cc_addresses) ? original.cc_addresses : []),
      ];
      for (const p of origParticipants) {
        const addr = String((p as { email?: string })?.email || "").trim().toLowerCase();
        if (addr && addr !== ownEmail && addr !== toEmail.toLowerCase() && SAFE_EMAIL_RE.test(addr)) {
          ccSet.add(addr);
        }
      }
    }
    const ccList = Array.from(ccSet);

    const { sentId, threadId } = await sendViaAccount(admin, account, {
      to: [toEmail],
      cc: ccList,
      subject,
      body: replyBody,
      threadId: original.thread_id || null,
      replyToProviderMessageId: original.provider_message_id || null,
    });

    const { data: saved } = await admin
      .from("inbox_emails")
      .upsert(
        {
          user_id: user.id,
          organization_id: account.organization_id ?? null,
          account_id: account.id,
          provider_message_id: sentId,
          thread_id: threadId,
          folder: "sent",
          subject,
          sender_name: account.display_name || account.email_address,
          sender_email: account.email_address,
          to_addresses: [{ name: original.sender_name, email: original.sender_email }],
          cc_addresses: ccList.map((email) => ({ name: null, email })),
          snippet: replyBody.slice(0, 220),
          body_text: replyBody,
          body_html: null,
          labels: ["SENT"],
          has_attachments: false,
          attachments: [],
          is_read: true,
          is_starred: false,
          is_archived: false,
          received_at: new Date().toISOString(),
          linked_task_id: original.linked_task_id ?? null,
        },
        { onConflict: "account_id,provider_message_id" },
      )
      .select("*")
      .maybeSingle();

    return json({ sent: true, id: sentId, email: saved });
  } catch (err) {
    if (err instanceof GmailReauthError) {
      return json({ error: err.message, errorCode: GMAIL_REAUTH_CODE }, 400);
    }
    const message = err instanceof Error ? err.message : "Failed to send email";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 500;
    return json({ error: message }, status);
  }
});

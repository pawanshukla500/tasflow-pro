import {
  corsHeaders,
  decryptToken,
  encryptToken,
  json,
  refreshAccessToken,
  requireUser,
} from "../_shared/google-oauth.ts";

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
  const cleaned = String(value ?? "").replace(/[\r\n\0]/g, "").trim();
  if (!SAFE_EMAIL_RE.test(cleaned)) {
    throw new Error(`Invalid ${label} email address`);
  }
  return cleaned;
}

function encodeMimeSubject(raw: string): string {
  const singleLine = raw.replace(/[\r\n\0]+/g, " ").trim().slice(0, 900);
  // RFC 2047 UTF-8 Base64 encoding whenever non-ASCII characters appear
  if (/[^\x20-\x7E]/.test(singleLine)) {
    return `=?UTF-8?B?${encodeBase64Utf8(singleLine)}?=`;
  }
  return singleLine;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { admin, user } = await requireUser(req);
    const body = await req.json().catch(() => ({}));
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

    if (account.provider !== "gmail_oauth") {
      return json(
        { error: "Direct reply is currently supported for Gmail OAuth accounts. Reconnect via Google to send replies." },
        400,
      );
    }

    let accessToken = await decryptToken(account.access_token_ciphertext);
    const refreshToken = await decryptToken(account.refresh_token_ciphertext);
    const expiresAt = account.expires_at ? new Date(account.expires_at).getTime() : 0;

    if (!accessToken || expiresAt < Date.now() + 60_000) {
      if (!refreshToken) return json({ error: "Gmail session expired. Please reconnect Google." }, 401);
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
        .eq("id", account.id);
    }

    const rawSubject = String(original.subject || "(No subject)").replace(/[\r\n\0]+/g, " ").trim();
    const subject = rawSubject.toLowerCase().startsWith("re:")
      ? rawSubject
      : `Re: ${rawSubject}`;
    const fromHeader = sanitizeHeaderEmail(account.email_address, "sender");
    const toHeader = sanitizeHeaderEmail(original.sender_email, "recipient");

    const rawMime = [
      `From: ${fromHeader}`,
      `To: ${toHeader}`,
      `Subject: ${encodeMimeSubject(subject)}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "MIME-Version: 1.0",
      "",
      replyBody,
    ].join("\r\n");

    const sendRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        raw: encodeBase64UrlUtf8(rawMime),
        threadId: original.thread_id || undefined,
      }),
    });

    const sendBody = await sendRes.json().catch(() => ({}));
    if (!sendRes.ok) {
      throw new Error(sendBody?.error?.message || "Failed to send reply via Gmail");
    }

    const sentId = String(sendBody.id || crypto.randomUUID());
    const { data: saved } = await admin
      .from("inbox_emails")
      .upsert(
        {
          user_id: user.id,
          organization_id: account.organization_id ?? null,
          account_id: account.id,
          provider_message_id: sentId,
          thread_id: sendBody.threadId || original.thread_id || null,
          folder: "sent",
          subject,
          sender_name: account.display_name || account.email_address,
          sender_email: account.email_address,
          to_addresses: [{ name: original.sender_name, email: original.sender_email }],
          cc_addresses: [],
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
        },
        { onConflict: "account_id,provider_message_id" },
      )
      .select("*")
      .maybeSingle();

    return json({ sent: true, id: sentId, email: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to send email reply";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 500;
    return json({ error: message }, status);
  }
});

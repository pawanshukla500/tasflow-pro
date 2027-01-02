import {
  adminClient,
  corsHeaders,
  decryptToken,
  encryptToken,
  GMAIL_REAUTH_CODE,
  GmailReauthError,
  json,
  refreshAccessToken,
  requireUser,
  startGmailPubSubWatch,
} from "../_shared/google-oauth.ts";
import { isInternalServiceRequest } from "../_shared/internal-auth.ts";
import { refreshMicrosoftAccessToken } from "../_shared/microsoft-oauth.ts";
import {
  connectSafeImapTls,
  quoteImapString,
  withTimeout,
} from "../_shared/imap-net.ts";

interface GmailHeader {
  name?: string;
  value?: string;
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
}

interface GmailMessageResponse {
  id: string;
  threadId?: string;
  historyId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
}

interface GraphMessage {
  id: string;
  conversationId?: string;
  subject?: string;
  bodyPreview?: string;
  receivedDateTime?: string;
  isRead?: boolean;
  hasAttachments?: boolean;
  flag?: { flagStatus?: string };
  from?: { emailAddress?: { name?: string; address?: string } };
  toRecipients?: Array<{ emailAddress?: { name?: string; address?: string } }>;
  ccRecipients?: Array<{ emailAddress?: { name?: string; address?: string } }>;
  body?: { contentType?: string; content?: string };
}

function decodeBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function headerValue(headers: GmailHeader[] | undefined, name: string): string {
  const lower = name.toLowerCase();
  return headers?.find((h) => h.name?.toLowerCase() === lower)?.value?.trim() || "";
}

function parseAddress(raw: string): { name: string | null; email: string } {
  const match = raw.match(/^(?:"?([^"<]*)"?\s*)?<([^>]+)>$/);
  if (match) {
    return { name: match[1]?.trim() || null, email: match[2].trim().toLowerCase() };
  }
  return { name: null, email: raw.trim().toLowerCase() || "unknown@unknown" };
}

function parseAddressList(raw: string): Array<{ name: string | null; email: string }> {
  if (!raw.trim()) return [];
  return raw
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((entry) => parseAddress(entry.trim()))
    .filter((entry) => entry.email && entry.email !== "unknown@unknown");
}

function extractBodyAndAttachments(part: GmailPart | undefined) {
  let bodyText = "";
  let bodyHtml = "";
  const attachments: Array<{ filename: string; mimeType: string; size: number }> = [];

  const walk = (node: GmailPart | undefined) => {
    if (!node) return;
    if (node.filename && node.filename.trim()) {
      attachments.push({
        filename: node.filename,
        mimeType: node.mimeType || "application/octet-stream",
        size: node.body?.size || 0,
      });
    }
    if (node.mimeType === "text/plain" && node.body?.data && !bodyText) {
      bodyText = decodeBase64Url(node.body.data);
    } else if (node.mimeType === "text/html" && node.body?.data && !bodyHtml) {
      bodyHtml = decodeBase64Url(node.body.data);
    }
    if (node.parts?.length) {
      for (const child of node.parts) walk(child);
    }
  };

  walk(part);
  return { bodyText: bodyText || null, bodyHtml: bodyHtml || null, attachments };
}

async function getValidGmailAccessToken(
  admin: ReturnType<typeof adminClient>,
  account: Record<string, unknown>,
  forceRefresh = false,
): Promise<string> {
  let accessToken = await decryptToken(account.access_token_ciphertext as string | null);
  const refreshToken = await decryptToken(account.refresh_token_ciphertext as string | null);
  const expiresAt = account.expires_at ? new Date(String(account.expires_at)).getTime() : 0;

  if (forceRefresh || !accessToken || expiresAt < Date.now() + 60_000) {
    if (!refreshToken) {
      throw new GmailReauthError(
        "Gmail session expired. Click Reconnect Gmail to refresh access in 1 click.",
      );
    }
    let refreshed: { access_token: string; expires_in?: number; scope?: string };
    try {
      refreshed = await refreshAccessToken(refreshToken);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "refresh failed";
      throw new GmailReauthError(
        `Gmail authorization expired (${detail}). Click Reconnect Gmail to restore sync.`,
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
        scope: refreshed.scope ?? account.scope,
      })
      .eq("id", account.id);
    if (updateErr) throw updateErr;
  }

  return accessToken;
}

async function syncGmailAccount(
  admin: ReturnType<typeof adminClient>,
  account: Record<string, unknown>,
  maxMessages: number,
) {
  let accessToken = await getValidGmailAccessToken(admin, account, false);
  let retriedAuth = false;

  const gmailFetch = async (url: string | URL): Promise<Response> => {
    let res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (res.status === 401 && !retriedAuth) {
      retriedAuth = true;
      accessToken = await getValidGmailAccessToken(admin, account, true);
      res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    }
    if (res.status === 401) {
      throw new GmailReauthError(
        "Gmail access token was rejected by Google. Click Reconnect Gmail to re-authorize.",
      );
    }
    return res;
  };

  const messageIds = new Set<string>();
  const previousCursor = (account.sync_cursor as string | null) || null;
  let candidateHistoryId = previousCursor;
  let lastCompletedBatchHistoryId: string | null = null;
  let usedHistorySync = false;
  let historyIncomplete = false;

  if (previousCursor) {
    let pageToken: string | null = null;
    for (let page = 0; page < 5; page++) {
      const historyUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/history");
      historyUrl.searchParams.set("startHistoryId", previousCursor);
      historyUrl.searchParams.set("historyTypes", "messageAdded");
      historyUrl.searchParams.set("maxResults", String(Math.min(maxMessages, 100)));
      if (pageToken) historyUrl.searchParams.set("pageToken", pageToken);

      const hRes = await gmailFetch(historyUrl);
      if (hRes.ok) {
        const hBody = await hRes.json();
        usedHistorySync = true;
        if (hBody.historyId) candidateHistoryId = String(hBody.historyId);
        let batchFilled = false;
        for (const h of hBody.history || []) {
          const addedIds: string[] = [];
          for (const added of h.messagesAdded || []) {
            const msg = added.message;
            if (msg?.id && !(msg.labelIds || []).includes("DRAFT")) {
              addedIds.push(String(msg.id));
            }
          }
          if (addedIds.length === 0) {
            if (h.id) lastCompletedBatchHistoryId = String(h.id);
            continue;
          }
          const newUnique = addedIds.filter((id) => !messageIds.has(id));
          if (messageIds.size > 0 && messageIds.size + newUnique.length > maxMessages) {
            historyIncomplete = true;
            batchFilled = true;
            break;
          }
          for (const id of newUnique) messageIds.add(id);
          if (h.id) lastCompletedBatchHistoryId = String(h.id);
          if (messageIds.size >= maxMessages) {
            batchFilled = true;
            break;
          }
        }
        pageToken = hBody.nextPageToken ? String(hBody.nextPageToken) : null;
        if (!pageToken || batchFilled) {
          if (pageToken) historyIncomplete = true;
          break;
        }
      } else if (hRes.status === 404) {
        usedHistorySync = false;
        break;
      } else {
        const errBody = await hRes.json().catch(() => ({}));
        throw new Error(errBody?.error?.message || "Gmail history sync failed");
      }
    }
    if (pageToken) historyIncomplete = true;
  }

  if (!usedHistorySync) {
    const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    listUrl.searchParams.set("maxResults", String(Math.min(maxMessages, 40)));
    listUrl.searchParams.set("q", "-in:drafts -in:spam -in:trash");
    const listRes = await gmailFetch(listUrl);
    const listBody = await listRes.json().catch(() => ({}));
    if (!listRes.ok) {
      throw new Error(listBody?.error?.message || "Failed to list Gmail messages");
    }
    for (const item of listBody.messages || []) {
      if (item?.id) messageIds.add(String(item.id));
    }
  }

  const allMessageIds = Array.from(messageIds);
  const fetchIds = usedHistorySync ? allMessageIds : allMessageIds.slice(0, maxMessages);

  const rows: Record<string, unknown>[] = [];
  let hadFetchFailure = false;
  for (const msgId of fetchIds) {
    const msgRes = await gmailFetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`,
    );
    if (!msgRes.ok) {
      if (msgRes.status !== 404) hadFetchFailure = true;
      continue;
    }
    const msg = (await msgRes.json()) as GmailMessageResponse;
    if (msg.historyId && (!candidateHistoryId || BigInt(msg.historyId) > BigInt(candidateHistoryId))) {
      candidateHistoryId = String(msg.historyId);
    }

    const msgHeaders = msg.payload?.headers;
    const from = parseAddress(headerValue(msgHeaders, "From"));
    const toList = parseAddressList(headerValue(msgHeaders, "To"));
    const ccList = parseAddressList(headerValue(msgHeaders, "Cc"));
    const subject = headerValue(msgHeaders, "Subject") || "(No subject)";
    const labels = msg.labelIds || [];
    const isSent = labels.includes("SENT") && !labels.includes("INBOX");
    const isArchived = !labels.includes("INBOX") && !isSent;
    const receivedAt = msg.internalDate
      ? new Date(Number(msg.internalDate)).toISOString()
      : new Date().toISOString();

    const { bodyText, bodyHtml, attachments } = extractBodyAndAttachments(msg.payload);

    rows.push({
      user_id: account.user_id,
      organization_id: account.organization_id ?? null,
      account_id: account.id,
      provider_message_id: msg.id,
      thread_id: msg.threadId ?? null,
      folder: isSent ? "sent" : isArchived ? "archived" : "inbox",
      subject,
      sender_name: from.name,
      sender_email: from.email,
      to_addresses: toList,
      cc_addresses: ccList,
      snippet: msg.snippet ?? (bodyText ? bodyText.slice(0, 220) : null),
      body_text: bodyText,
      body_html: bodyHtml,
      labels,
      has_attachments: attachments.length > 0,
      attachments,
      is_read: !labels.includes("UNREAD"),
      is_starred: labels.includes("STARRED"),
      is_archived: isArchived,
      received_at: receivedAt,
    });
  }

  let upserted: Array<Record<string, unknown>> = [];
  if (rows.length > 0) {
    const { data, error: upsertErr } = await admin
      .from("inbox_emails")
      .upsert(rows, { onConflict: "account_id,provider_message_id" })
      .select("id, account_id, folder, subject, sender_name, sender_email, snippet, body_text, linked_task_id");
    if (upsertErr) throw upsertErr;
    upserted = (data || []) as Array<Record<string, unknown>>;
  }

  const { count } = await admin
    .from("inbox_emails")
    .select("id", { count: "exact", head: true })
    .eq("account_id", account.id);

  let nextCursor = candidateHistoryId;
  if (hadFetchFailure && previousCursor) {
    nextCursor = previousCursor;
  } else if (usedHistorySync && historyIncomplete) {
    const canAdvancePartial =
      lastCompletedBatchHistoryId &&
      (!previousCursor || BigInt(lastCompletedBatchHistoryId) > BigInt(previousCursor));
    nextCursor = canAdvancePartial ? lastCompletedBatchHistoryId : previousCursor;
  }

  // Auto-renew Gmail Cloud Pub/Sub watch when configured and missing or expiring within 24 hours.
  let watchUpdate: { watch_expiration?: string; watch_history_id?: string } = {};
  const pubsubTopic = Deno.env.get("GOOGLE_GMAIL_PUBSUB_TOPIC")?.trim();
  if (pubsubTopic && account.refresh_token_ciphertext) {
    const currentExpMs = account.watch_expiration
      ? new Date(String(account.watch_expiration)).getTime()
      : 0;
    if (!Number.isFinite(currentExpMs) || currentExpMs < Date.now() + 24 * 60 * 60_000) {
      const renewed = await startGmailPubSubWatch(accessToken, pubsubTopic).catch(() => null);
      if (renewed) {
        watchUpdate = {
          watch_expiration: renewed.expiration,
          watch_history_id: renewed.historyId,
        };
      }
    }
  }

  const baseSyncUpdate = {
    status: "connected",
    sync_cursor: nextCursor,
    last_synced_at: new Date().toISOString(),
    last_error: null,
    synced_count: count ?? rows.length,
  };
  const { error: syncStatusErr } = await admin
    .from("user_email_accounts")
    .update({ ...baseSyncUpdate, ...watchUpdate })
    .eq("id", account.id);
  if (syncStatusErr && /watch_expiration|watch_history_id|42703|schema cache/i.test(syncStatusErr.message)) {
    await admin.from("user_email_accounts").update(baseSyncUpdate).eq("id", account.id);
  }

  return { synced: rows.length, mode: usedHistorySync ? "incremental" : "full", emails: upserted };
}

async function syncOutlookAccount(
  admin: ReturnType<typeof import("../_shared/google-oauth.ts").adminClient>,
  account: Record<string, unknown>,
  maxMessages: number,
) {
  let accessToken = await decryptToken(account.access_token_ciphertext as string | null);
  const refreshToken = await decryptToken(account.refresh_token_ciphertext as string | null);
  const expiresAt = account.expires_at ? new Date(String(account.expires_at)).getTime() : 0;

  if (!accessToken || expiresAt < Date.now() + 60_000) {
    if (!refreshToken) {
      throw new Error("Outlook session expired. Reconnect Microsoft 365 from Integrations.");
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
        scope: refreshed.scope ?? account.scope,
      })
      .eq("id", account.id);
  }

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Prefer: 'outlook.body-content-type="html"',
  };

  const previousDelta = (account.sync_cursor as string | null) || null;
  const isDelta = Boolean(previousDelta && previousDelta.startsWith("https://graph.microsoft.com/"));
  const url = isDelta
    ? previousDelta!
    : `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$top=${Math.min(maxMessages, 40)}&$select=id,conversationId,subject,bodyPreview,receivedDateTime,isRead,hasAttachments,flag,from,toRecipients,ccRecipients,body`;

  let res = await fetch(url, { headers });
  let usedDelta = isDelta;
  if (!res.ok && isDelta && (res.status === 410 || res.status === 404)) {
    usedDelta = false;
    res = await fetch(
      `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$top=${Math.min(maxMessages, 40)}&$select=id,conversationId,subject,bodyPreview,receivedDateTime,isRead,hasAttachments,flag,from,toRecipients,ccRecipients,body`,
      { headers },
    );
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || "Failed to sync Outlook / Microsoft 365 messages");
  }

  const items = (Array.isArray(body.value) ? body.value : []) as GraphMessage[];
  const rows: Record<string, unknown>[] = [];
  for (const m of items.slice(0, maxMessages)) {
    if (!m.id || (m as Record<string, unknown>)["@removed"]) continue;
    const fromAddr = m.from?.emailAddress?.address?.trim().toLowerCase() || "unknown@unknown";
    const fromName = m.from?.emailAddress?.name?.trim() || null;
    const toList = (m.toRecipients || [])
      .map((r) => ({
        name: r.emailAddress?.name?.trim() || null,
        email: r.emailAddress?.address?.trim().toLowerCase() || "",
      }))
      .filter((r) => r.email);
    const ccList = (m.ccRecipients || [])
      .map((r) => ({
        name: r.emailAddress?.name?.trim() || null,
        email: r.emailAddress?.address?.trim().toLowerCase() || "",
      }))
      .filter((r) => r.email);
    const isHtml = (m.body?.contentType || "").toLowerCase() === "html";
    const rawContent = m.body?.content || "";
    const plainFallback = isHtml
      ? rawContent.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      : rawContent;

    rows.push({
      user_id: account.user_id,
      organization_id: account.organization_id ?? null,
      account_id: account.id,
      provider_message_id: m.id,
      thread_id: m.conversationId || m.id,
      folder: "inbox",
      subject: m.subject || "(No subject)",
      sender_name: fromName,
      sender_email: fromAddr,
      to_addresses: toList,
      cc_addresses: ccList,
      snippet: m.bodyPreview || plainFallback.slice(0, 220) || null,
      body_text: plainFallback || null,
      body_html: isHtml ? rawContent : null,
      labels: ["INBOX", ...(m.isRead ? [] : ["UNREAD"])],
      has_attachments: Boolean(m.hasAttachments),
      attachments: [],
      is_read: Boolean(m.isRead),
      is_starred: m.flag?.flagStatus === "flagged",
      is_archived: false,
      received_at: m.receivedDateTime || new Date().toISOString(),
    });
  }

  let upserted: Array<Record<string, unknown>> = [];
  if (rows.length > 0) {
    const { data, error: upsertErr } = await admin
      .from("inbox_emails")
      .upsert(rows, { onConflict: "account_id,provider_message_id" })
      .select("id, account_id, folder, subject, sender_name, sender_email, snippet, body_text, linked_task_id");
    if (upsertErr) throw upsertErr;
    upserted = (data || []) as Array<Record<string, unknown>>;
  }

  const nextCursor =
    typeof body["@odata.deltaLink"] === "string"
      ? body["@odata.deltaLink"]
      : typeof body["@odata.nextLink"] === "string"
        ? body["@odata.nextLink"]
        : previousDelta;

  const { count } = await admin
    .from("inbox_emails")
    .select("id", { count: "exact", head: true })
    .eq("account_id", account.id);

  // Auto-renew Gmail Cloud Pub/Sub watch when configured and missing or expiring within 24 hours.
  let watchUpdate: { watch_expiration?: string; watch_history_id?: string } = {};
  const pubsubTopic = Deno.env.get("GOOGLE_GMAIL_PUBSUB_TOPIC")?.trim();
  if (pubsubTopic && account.refresh_token_ciphertext) {
    const currentExpMs = account.watch_expiration
      ? new Date(String(account.watch_expiration)).getTime()
      : 0;
    if (!Number.isFinite(currentExpMs) || currentExpMs < Date.now() + 24 * 60 * 60_000) {
      const renewed = await startGmailPubSubWatch(accessToken, pubsubTopic).catch(() => null);
      if (renewed) {
        watchUpdate = {
          watch_expiration: renewed.expiration,
          watch_history_id: renewed.historyId,
        };
      }
    }
  }

  const baseSyncUpdate = {
    status: "connected",
    sync_cursor: nextCursor,
    last_synced_at: new Date().toISOString(),
    last_error: null,
    synced_count: count ?? rows.length,
  };
  const { error: syncStatusErr } = await admin
    .from("user_email_accounts")
    .update({ ...baseSyncUpdate, ...watchUpdate })
    .eq("id", account.id);
  if (syncStatusErr && /watch_expiration|watch_history_id|42703|schema cache/i.test(syncStatusErr.message)) {
    await admin.from("user_email_accounts").update(baseSyncUpdate).eq("id", account.id);
  }

  return { synced: rows.length, mode: usedDelta ? "incremental" : "full", emails: upserted };
}

async function syncImapAccount(
  admin: ReturnType<typeof import("../_shared/google-oauth.ts").adminClient>,
  account: Record<string, unknown>,
  maxMessages: number,
) {
  const host = String(account.imap_host || "");
  const port = Number(account.imap_port || 993);
  const email = String(account.email_address || "");
  const password = await decryptToken(account.credentials_ciphertext as string | null);
  if (!host || !password) throw new Error("IMAP credentials missing — reconnect account");

  const quotedEmail = quoteImapString(email, "Email");
  const quotedPassword = quoteImapString(password, "Password");

  const { conn } = await connectSafeImapTls(host, port, 8_000);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let tagSeq = 1;

  const sendCommand = async (cmd: string): Promise<string> => {
    const tag = `A${tagSeq++}`;
    await withTimeout(
      conn.write(encoder.encode(`${tag} ${cmd}\r\n`)),
      8_000,
      "Timed out writing IMAP command",
    );
    const buf = new Uint8Array(16384);
    let full = "";
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const remaining = Math.max(100, deadline - Date.now());
      const n = await withTimeout(
        conn.read(buf),
        remaining,
        `Timed out waiting for IMAP response (${cmd.split(" ")[0]})`,
      );
      if (n === null) break;
      full += decoder.decode(buf.subarray(0, n));
      if (full.includes(`${tag} OK`) || full.includes(`${tag} NO`) || full.includes(`${tag} BAD`)) {
        break;
      }
    }
    if (full.includes(`${tag} NO`) || full.includes(`${tag} BAD`)) {
      throw new Error(`IMAP command failed (${cmd.split(" ")[0]})`);
    }
    return full;
  };

  try {
    const greetBuf = new Uint8Array(4096);
    await withTimeout(conn.read(greetBuf), 8_000, "Timed out waiting for IMAP greeting");

    await sendCommand(`LOGIN ${quotedEmail} ${quotedPassword}`);
    await sendCommand("SELECT INBOX");

    const lastUid = Number(account.sync_cursor || 0);
    const searchResp = await sendCommand(
      lastUid > 0 ? `UID SEARCH UID ${lastUid + 1}:*` : "UID SEARCH ALL",
    );
    const searchLine = searchResp.split("\r\n").find((l) => l.startsWith("* SEARCH")) || "";
    const allUids = searchLine
      .replace("* SEARCH", "")
      .trim()
      .split(/\s+/)
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n) && n > lastUid)
      .sort((a, b) => a - b);

    const batchSize = Math.min(maxMessages, 25);
    const targetUids = allUids.slice(0, batchSize);
    const rows: Record<string, unknown>[] = [];
    let highestUid = lastUid;

    for (const uid of targetUids) {
      if (uid > highestUid) highestUid = uid;
      const fetched = await sendCommand(
        `UID FETCH ${uid} (FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID)] BODY.PEEK[TEXT]<0.8192>)`,
      );
      const getHdr = (name: string) => {
        const re = new RegExp(`^${name}:\\s*(.+)$`, "im");
        return fetched.match(re)?.[1]?.trim() || "";
      };
      const from = parseAddress(getHdr("From"));
      const toList = parseAddressList(getHdr("To"));
      const ccList = parseAddressList(getHdr("Cc"));
      const subject = getHdr("Subject") || "(No subject)";
      const dateStr = getHdr("Date");
      const parsedDate = dateStr ? new Date(dateStr) : new Date();
      const receivedAt = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();
      const isRead = /\\Seen/i.test(fetched);
      const isStarred = /\\Flagged/i.test(fetched);

      const textMatch = fetched.match(/BODY\[TEXT\]<0>\s*\{\d+\}\r\n([\s\S]*?)\r\n\)/i);
      const rawBody = (textMatch?.[1] || "").trim();
      const snippet = rawBody.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 220) || null;
      const looksHtml = /<(?:html|body|div|p|table|br)\b/i.test(rawBody);

      rows.push({
        user_id: account.user_id,
        organization_id: account.organization_id ?? null,
        account_id: account.id,
        provider_message_id: `imap-${uid}`,
        thread_id: getHdr("Message-ID") || `imap-${uid}`,
        folder: "inbox",
        subject,
        sender_name: from.name,
        sender_email: from.email,
        to_addresses: toList,
        cc_addresses: ccList,
        snippet,
        body_text: looksHtml ? snippet : rawBody || null,
        body_html: looksHtml ? rawBody : null,
        labels: ["INBOX"],
        has_attachments: false,
        attachments: [],
        is_read: isRead,
        is_starred: isStarred,
        is_archived: false,
        received_at: receivedAt,
      });
    }

    await sendCommand("LOGOUT").catch(() => {});

    let upserted: Array<Record<string, unknown>> = [];
    if (rows.length > 0) {
      const { data, error: upsertErr } = await admin
        .from("inbox_emails")
        .upsert(rows, { onConflict: "account_id,provider_message_id" })
        .select("id, account_id, folder, subject, sender_name, sender_email, snippet, body_text, linked_task_id");
      if (upsertErr) throw upsertErr;
      upserted = (data || []) as Array<Record<string, unknown>>;
    }

    const { count } = await admin
      .from("inbox_emails")
      .select("id", { count: "exact", head: true })
      .eq("account_id", account.id);

    await admin
      .from("user_email_accounts")
      .update({
        status: "connected",
        sync_cursor: highestUid > 0 ? String(highestUid) : account.sync_cursor,
        last_synced_at: new Date().toISOString(),
        last_error: null,
        synced_count: count ?? rows.length,
      })
      .eq("id", account.id);

    return { synced: rows.length, mode: lastUid > 0 ? "incremental" : "full", emails: upserted };
  } finally {
    try {
      conn.close();
    } catch {
      /* ignore close errors */
    }
  }
}

async function applyEmailAutomationRules(
  admin: ReturnType<typeof import("../_shared/google-oauth.ts").adminClient>,
  userId: string,
  organizationId: string | null,
  emails: Array<Record<string, unknown>>,
): Promise<number> {
  if (emails.length === 0) return 0;

  const { data: rules, error: rulesErr } = await admin
    .from("email_automation_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("enabled", true);
  if (rulesErr || !rules?.length) return 0;

  const { data: profile } = await admin
    .from("profiles")
    .select("department_id, organization_id")
    .eq("id", userId)
    .maybeSingle();

  let tasksCreated = 0;
  for (const email of emails) {
    if (email.folder !== "inbox" || email.linked_task_id) continue;
    const sender = `${String(email.sender_name || "")} ${String(email.sender_email || "")}`.toLowerCase();
    const subject = String(email.subject || "").toLowerCase();

    const matchedRule = rules.find((rule) => {
      if (rule.account_id && rule.account_id !== email.account_id) return false;
      const fromNeedle = String(rule.match_from || "").trim().toLowerCase();
      const subjNeedle = String(rule.match_subject || "").trim().toLowerCase();
      if (!fromNeedle && !subjNeedle) return false;
      if (fromNeedle && !sender.includes(fromNeedle)) return false;
      if (subjNeedle && !subject.includes(subjNeedle)) return false;
      return true;
    });

    if (!matchedRule) continue;

    const title = String(email.subject || "Email follow-up").slice(0, 180);
    const bodyExcerpt = String(email.body_text || email.snippet || "").slice(0, 1200);
    const description = [
      `Auto-created from email rule "${matchedRule.name}"`,
      `From: ${email.sender_name ? `${email.sender_name} <${email.sender_email}>` : email.sender_email}`,
      "",
      bodyExcerpt,
    ].join("\n");

    const { data: task, error: taskErr } = await admin
      .from("tasks")
      .insert({
        title,
        description,
        status: "todo",
        priority: matchedRule.default_priority || "medium",
        project_id: matchedRule.project_id ?? null,
        department_id: profile?.department_id ?? null,
        organization_id: profile?.organization_id ?? organizationId ?? null,
        created_by: userId,
      })
      .select("id")
      .maybeSingle();

    if (taskErr || !task?.id) continue;

    if (matchedRule.auto_assign_self !== false) {
      await admin
        .from("task_assignees")
        .insert({ task_id: task.id, user_id: userId })
        .then(() => {}, () => {});
    }

    await admin
      .from("inbox_emails")
      .update({ linked_task_id: task.id })
      .eq("id", email.id);

    await admin
      .from("email_automation_rules")
      .update({
        triggered_count: Number(matchedRule.triggered_count || 0) + 1,
        last_triggered_at: new Date().toISOString(),
      })
      .eq("id", matchedRule.id);

    matchedRule.triggered_count = Number(matchedRule.triggered_count || 0) + 1;
    tasksCreated += 1;
  }

  return tasksCreated;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const isInternal = await isInternalServiceRequest(req, serviceRoleKey);
    const body = await req.json().catch(() => ({}));
    const accountId = typeof body?.accountId === "string" ? body.accountId : null;
    const syncAll = isInternal && Boolean(body?.sync_all);
    const internalSingleAccount = isInternal && Boolean(accountId) && !syncAll;
    const maxMessages = Math.min(Math.max(Number(body?.maxMessages || (syncAll ? 20 : 30)), 5), 100);

    let admin = adminClient();
    let authedUserId: string | null = null;
    if (!syncAll && !internalSingleAccount) {
      const authed = await requireUser(req);
      admin = authed.admin;
      authedUserId = authed.user.id;
    }

    let query = admin
      .from("user_email_accounts")
      .select("*")
      .eq("sync_enabled", true)
      .neq("status", "disconnected");

    if (authedUserId) {
      query = query.eq("user_id", authedUserId);
      if (accountId) query = query.eq("id", accountId);
    } else if (internalSingleAccount && accountId) {
      query = query.eq("id", accountId).limit(1);
    } else {
      // Exclude expired popup-only Gmail rows before LIMIT so they can never starve syncable accounts.
      const refreshCutoffIso = new Date(Date.now() + 60_000).toISOString();
      query = query
        .or(
          `provider.neq.gmail_oauth,refresh_token_ciphertext.not.is.null,expires_at.gt.${refreshCutoffIso}`,
        )
        .order("last_synced_at", { ascending: true, nullsFirst: true })
        .limit(40);
    }

    const { data: accounts, error } = await query;
    if (error) throw error;
    if (!accounts?.length) {
      return json({ synced: 0, tasksCreated: 0, accounts: [] });
    }

    const results: Array<{
      accountId: string;
      email: string;
      synced: number;
      mode?: string;
      error?: string;
      errorCode?: string;
      skipped?: boolean;
    }> = [];
    let totalSynced = 0;
    let totalTasksCreated = 0;

    for (const account of accounts) {
      // In background pg_cron mode, skip expired popup-only Gmail accounts without marking them errored repeatedly.
      if (
        syncAll &&
        account.provider === "gmail_oauth" &&
        !account.refresh_token_ciphertext &&
        (!account.expires_at || new Date(String(account.expires_at)).getTime() < Date.now() + 60_000)
      ) {
        results.push({
          accountId: account.id,
          email: account.email_address,
          synced: 0,
          skipped: true,
        });
        continue;
      }

      try {
        await admin.from("user_email_accounts").update({ status: "syncing" }).eq("id", account.id);
        const r =
          account.provider === "gmail_oauth"
            ? await syncGmailAccount(admin, account, maxMessages)
            : account.provider === "outlook_oauth"
              ? await syncOutlookAccount(admin, account, maxMessages)
              : await syncImapAccount(admin, account, maxMessages);
        totalSynced += r.synced;
        totalTasksCreated += await applyEmailAutomationRules(
          admin,
          String(account.user_id),
          (account.organization_id as string | null) ?? null,
          r.emails,
        ).catch(() => 0);
        results.push({ accountId: account.id, email: account.email_address, synced: r.synced, mode: r.mode });
      } catch (accErr) {
        const msg = accErr instanceof Error ? accErr.message : "Sync failed";
        const isReauth = accErr instanceof GmailReauthError;
        await admin
          .from("user_email_accounts")
          .update({ status: "error", last_error: msg })
          .eq("id", account.id);
        results.push({
          accountId: account.id,
          email: account.email_address,
          synced: 0,
          error: msg,
          ...(isReauth ? { errorCode: GMAIL_REAUTH_CODE } : {}),
        });
      }
    }

    return json({ synced: totalSynced, tasksCreated: totalTasksCreated, accounts: results });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sync email";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 500;
    return json({ error: message }, status);
  }
});

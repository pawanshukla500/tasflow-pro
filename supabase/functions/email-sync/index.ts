import {
  corsHeaders,
  decryptToken,
  encryptToken,
  json,
  refreshAccessToken,
  requireUser,
} from "../_shared/google-oauth.ts";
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

async function syncGmailAccount(
  admin: ReturnType<typeof import("../_shared/google-oauth.ts").adminClient>,
  account: Record<string, unknown>,
  maxMessages: number,
) {
  let accessToken = await decryptToken(account.access_token_ciphertext as string | null);
  const refreshToken = await decryptToken(account.refresh_token_ciphertext as string | null);
  const expiresAt = account.expires_at ? new Date(String(account.expires_at)).getTime() : 0;

  if (!accessToken || expiresAt < Date.now() + 60_000) {
    if (!refreshToken) {
      throw new Error("Gmail token expired. Reconnect Google from Integrations.");
    }
    const refreshed = await refreshAccessToken(refreshToken);
    accessToken = refreshed.access_token;
    await admin
      .from("user_email_accounts")
      .update({
        access_token_ciphertext: await encryptToken(refreshed.access_token),
        expires_at: refreshed.expires_in
          ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
          : null,
        scope: refreshed.scope ?? account.scope,
      })
      .eq("id", account.id);
  }

  const headers = { Authorization: `Bearer ${accessToken}` };
  const messageIds = new Set<string>();
  const previousCursor = (account.sync_cursor as string | null) || null;
  let candidateHistoryId = previousCursor;
  let lastCompletedBatchHistoryId: string | null = null;
  let usedHistorySync = false;
  let historyIncomplete = false;

  // Incremental sync via Gmail History API (modeled on Huly's SyncManager.partSync)
  if (previousCursor) {
    let pageToken: string | null = null;
    for (let page = 0; page < 5; page++) {
      const historyUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/history");
      historyUrl.searchParams.set("startHistoryId", previousCursor);
      historyUrl.searchParams.set("historyTypes", "messageAdded");
      historyUrl.searchParams.set("maxResults", String(Math.min(maxMessages, 100)));
      if (pageToken) historyUrl.searchParams.set("pageToken", pageToken);

      const hRes = await fetch(historyUrl, { headers });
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
          // Stop cleanly before overflowing maxMessages so we advance cursor strictly to complete
          // history records (unless the very first record alone exceeds maxMessages).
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

  // Initial / fallback paginated sync (modeled on Huly's SyncManager.fullSync)
  if (!usedHistorySync) {
    const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    listUrl.searchParams.set("maxResults", String(Math.min(maxMessages, 40)));
    listUrl.searchParams.set("q", "-in:drafts -in:spam -in:trash");
    const listRes = await fetch(listUrl, { headers });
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
    const msgRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`,
      { headers },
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

  if (rows.length > 0) {
    const { error: upsertErr } = await admin
      .from("inbox_emails")
      .upsert(rows, { onConflict: "account_id,provider_message_id" });
    if (upsertErr) throw upsertErr;
  }

  const { count } = await admin
    .from("inbox_emails")
    .select("id", { count: "exact", head: true })
    .eq("account_id", account.id);

  // Advance incremental history cursor safely:
  // - On any message fetch failure, preserve previousCursor so failed messages retry.
  // - When truncated at maxMessages (historyIncomplete), advance to the highest historyId
  //   whose full record was processed in this batch so the next sync continues forward instead
  //   of stalling forever on previousCursor.
  let nextCursor = candidateHistoryId;
  if (hadFetchFailure && previousCursor) {
    nextCursor = previousCursor;
  } else if (usedHistorySync && historyIncomplete) {
    const canAdvancePartial =
      lastCompletedBatchHistoryId &&
      (!previousCursor || BigInt(lastCompletedBatchHistoryId) > BigInt(previousCursor));
    nextCursor = canAdvancePartial ? lastCompletedBatchHistoryId : previousCursor;
  }

  await admin
    .from("user_email_accounts")
    .update({
      status: "connected",
      sync_cursor: nextCursor,
      last_synced_at: new Date().toISOString(),
      last_error: null,
      synced_count: count ?? rows.length,
    })
    .eq("id", account.id);

  return { synced: rows.length, mode: usedHistorySync ? "incremental" : "full" };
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
    // Drain initial server greeting with bounded timeout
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

    // Advance contiguously from the oldest unread-since-cursor UID so subsequent `UID ${lastUid + 1}:*`
    // syncs never permanently jump over earlier messages.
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

    if (rows.length > 0) {
      const { error: upsertErr } = await admin
        .from("inbox_emails")
        .upsert(rows, { onConflict: "account_id,provider_message_id" });
      if (upsertErr) throw upsertErr;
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

    return { synced: rows.length, mode: lastUid > 0 ? "incremental" : "full" };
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
    const accountId = typeof body?.accountId === "string" ? body.accountId : null;
    const maxMessages = Math.min(Math.max(Number(body?.maxMessages || 30), 5), 100);

    let query = admin
      .from("user_email_accounts")
      .select("*")
      .eq("user_id", user.id)
      .eq("sync_enabled", true);

    if (accountId) query = query.eq("id", accountId);

    const { data: accounts, error } = await query;
    if (error) throw error;
    if (!accounts?.length) {
      return json({ synced: 0, accounts: [] });
    }

    const results: Array<{ accountId: string; email: string; synced: number; mode?: string; error?: string }> = [];
    let totalSynced = 0;

    for (const account of accounts) {
      try {
        await admin.from("user_email_accounts").update({ status: "syncing" }).eq("id", account.id);
        const r = account.provider === "gmail_oauth"
          ? await syncGmailAccount(admin, account, maxMessages)
          : await syncImapAccount(admin, account, maxMessages);
        totalSynced += r.synced;
        results.push({ accountId: account.id, email: account.email_address, synced: r.synced, mode: r.mode });
      } catch (accErr) {
        const msg = accErr instanceof Error ? accErr.message : "Sync failed";
        await admin
          .from("user_email_accounts")
          .update({ status: "error", last_error: msg })
          .eq("id", account.id);
        results.push({ accountId: account.id, email: account.email_address, synced: 0, error: msg });
      }
    }

    return json({ synced: totalSynced, accounts: results });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sync email";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 500;
    return json({ error: message }, status);
  }
});

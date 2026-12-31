import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";
import { connectGoogle } from "@/lib/googleIntegration";

export type EmailProvider = "gmail_oauth" | "imap";
export type EmailAccountStatus = "connected" | "syncing" | "error" | "disconnected";
export type EmailFolder = "inbox" | "sent" | "archived" | "trash";

export interface EmailAddress {
  name: string | null;
  email: string;
}

export interface EmailAttachment {
  filename: string;
  mimeType: string;
  size: number;
}

export interface EmailAccount {
  id: string;
  user_id: string;
  organization_id: string | null;
  provider: EmailProvider;
  email_address: string;
  display_name: string | null;
  status: EmailAccountStatus;
  scope: string;
  imap_host: string | null;
  imap_port: number | null;
  imap_secure: boolean | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_secure: boolean | null;
  sync_enabled: boolean;
  last_synced_at: string | null;
  last_error: string | null;
  synced_count: number;
  created_at: string;
  updated_at: string;
}

export interface InboxEmail {
  id: string;
  user_id: string;
  organization_id: string | null;
  account_id: string;
  provider_message_id: string;
  thread_id: string | null;
  folder: EmailFolder;
  subject: string;
  sender_name: string | null;
  sender_email: string;
  to_addresses: EmailAddress[];
  cc_addresses: EmailAddress[];
  snippet: string | null;
  body_text: string | null;
  body_html: string | null;
  labels: string[];
  has_attachments: boolean;
  attachments: EmailAttachment[];
  is_read: boolean;
  is_starred: boolean;
  is_archived: boolean;
  received_at: string;
  linked_task_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailProviderPreset {
  id: string;
  name: string;
  provider: EmailProvider;
  description: string;
  imapHost?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  helpText: string;
}

export const EMAIL_PROVIDER_PRESETS: EmailProviderPreset[] = [
  {
    id: "gmail_oauth",
    name: "Google / Gmail",
    provider: "gmail_oauth",
    description: "One-click OAuth sync with incremental Gmail History API and direct replies.",
    helpText: "Uses your Google Workspace OAuth consent (Calendar + Gmail scopes).",
  },
  {
    id: "gmail_imap",
    name: "Gmail (App Password)",
    provider: "imap",
    description: "Connect any Gmail or Google Workspace mailbox using an App Password.",
    imapHost: "imap.gmail.com",
    imapPort: 993,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    helpText: "Generate a 16-character App Password in Google Account under Security and 2-Step Verification.",
  },
  {
    id: "outlook_imap",
    name: "Outlook / Microsoft 365",
    provider: "imap",
    description: "Sync work or personal Outlook.com and Office 365 mail over TLS IMAP.",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    helpText: "Ensure IMAP access is enabled in Outlook Web Settings under Sync email.",
  },
  {
    id: "zoho_imap",
    name: "Zoho Mail",
    provider: "imap",
    description: "Connect Zoho Mail domains with app-specific password authentication.",
    imapHost: "imap.zoho.in",
    imapPort: 993,
    smtpHost: "smtp.zoho.in",
    smtpPort: 465,
    helpText: "Enable IMAP in Zoho Mail Settings under Mail Accounts and IMAP Access.",
  },
  {
    id: "custom_imap",
    name: "Custom IMAP / SMTP",
    provider: "imap",
    description: "Connect Fastmail, Hostinger, cPanel, or any custom domain mail server.",
    imapHost: "",
    imapPort: 993,
    smtpHost: "",
    smtpPort: 465,
    helpText: "Provide your mail server's TLS IMAP hostname (port 993) and mailbox password.",
  },
];

export type EmailBackendMode = "supabase" | "local_preview";

export interface ConnectImapInput {
  email: string;
  displayName?: string;
  password: string;
  imapHost: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  verifyConnection?: boolean;
}

const LOCAL_ACCOUNTS_KEY = "taskflow.preview.emailAccounts.v1";
const LOCAL_EMAILS_KEY = "taskflow.preview.inboxEmails.v1";

export function isMissingEmailSchemaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; status?: number };
  const msg = String(e.message || "");
  return (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    e.code === "PGRST116" ||
    /does not exist|schema cache|Could not find the table|404|not found/i.test(msg)
  );
}

function readLocalStore<T>(key: string): T[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalStore<T>(key: string, items: T[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    /* ignore storage quota */
  }
}

function makePreviewEmailsForAccount(account: EmailAccount, userId: string): InboxEmail[] {
  const now = Date.now();
  const mins = (m: number) => new Date(now - m * 60_000).toISOString();
  const addr = account.email_address;

  return [
    {
      id: `preview-${account.id}-1`,
      user_id: userId,
      organization_id: account.organization_id,
      account_id: account.id,
      provider_message_id: `prev-msg-1-${account.id}`,
      thread_id: `thread-q4-${account.id}`,
      folder: "inbox",
      subject: "Q1 Operations Review: Revised SLA targets & vendor sign-off",
      sender_name: "Meera Nair",
      sender_email: "meera.nair@youthnic.shop",
      to_addresses: [{ name: account.display_name, email: addr }],
      cc_addresses: [{ name: "Ops Desk", email: "ops@youthnic.shop" }],
      snippet: "Attached is the updated SLA matrix ahead of Friday's leadership review. Could you convert the vendor onboarding checklist into tasks?",
      body_text:
        "Hi team,\n\nAttached is the updated SLA matrix ahead of Friday's leadership review. Two items need action before Thursday 5 PM IST:\n\n1. Confirm packaging dispatch turnaround with Myntra fulfillment team.\n2. Finalize vendor compliance checklist and assign an owner in TaskFlow.\n\nLet me know once the tasks are tracked on the board.\n\nBest,\nMeera",
      body_html:
        "<div style=\"font-family:'IBM Plex Sans',sans-serif;font-size:14px;line-height:1.6;color:#1f2937\"><p>Hi team,</p><p>Attached is the updated SLA matrix ahead of Friday's leadership review. Two items need action before <strong>Thursday 5 PM IST</strong>:</p><ol><li>Confirm packaging dispatch turnaround with Myntra fulfillment team.</li><li>Finalize vendor compliance checklist and assign an owner in TaskFlow.</li></ol><p>Let me know once the tasks are tracked on the board.</p><p style=\"margin-top:16px\">Best,<br/><strong>Meera Nair</strong>, Operations Lead</p></div>",
      labels: ["INBOX", "UNREAD", "IMPORTANT"],
      has_attachments: true,
      attachments: [
        { filename: "Q1-SLA-Matrix-v3.pdf", mimeType: "application/pdf", size: 248320 },
        { filename: "Vendor-Checklist.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 84210 },
      ],
      is_read: false,
      is_starred: true,
      is_archived: false,
      received_at: mins(18),
      linked_task_id: null,
      created_at: mins(18),
      updated_at: mins(18),
    },
    {
      id: `preview-${account.id}-2`,
      user_id: userId,
      organization_id: account.organization_id,
      account_id: account.id,
      provider_message_id: `prev-msg-2-${account.id}`,
      thread_id: `thread-invoice-${account.id}`,
      folder: "inbox",
      subject: "Invoice #INV-2026-418 approved for settlement",
      sender_name: "Arjun Kulkarni",
      sender_email: "finance@youthnic.shop",
      to_addresses: [{ name: account.display_name, email: addr }],
      cc_addresses: [],
      snippet: "Finance has approved Invoice #INV-2026-418 for ₹1,42,500. Payment batch is scheduled for tomorrow morning.",
      body_text:
        "Hello,\n\nFinance has approved Invoice #INV-2026-418 for ₹1,42,500 after verifying the delivery receipts. The NEFT payment batch is scheduled for tomorrow at 10:30 AM IST.\n\nNo further action required unless the bank details changed.\n\nRegards,\nArjun Kulkarni\nFinance & Accounts",
      body_html: null,
      labels: ["INBOX", "UNREAD"],
      has_attachments: true,
      attachments: [
        { filename: "INV-2026-418-Approved.pdf", mimeType: "application/pdf", size: 112400 },
      ],
      is_read: false,
      is_starred: false,
      is_archived: false,
      received_at: mins(95),
      linked_task_id: null,
      created_at: mins(95),
      updated_at: mins(95),
    },
    {
      id: `preview-${account.id}-3`,
      user_id: userId,
      organization_id: account.organization_id,
      account_id: account.id,
      provider_message_id: `prev-msg-3-${account.id}`,
      thread_id: `thread-catalog-${account.id}`,
      folder: "inbox",
      subject: "Re: Spring catalog shoot schedule & studio booking",
      sender_name: "Riya Sharma",
      sender_email: "riya.sharma@youthnic.shop",
      to_addresses: [{ name: account.display_name, email: addr }],
      cc_addresses: [{ name: "Design Team", email: "design@youthnic.shop" }],
      snippet: "Studio B is locked for Tuesday 11 AM to 4 PM. Sample garments are tagged and ready in warehouse bay 3.",
      body_text:
        "Hi,\n\nStudio B is confirmed for Tuesday 11:00 AM to 4:00 PM IST. All 24 sample SKUs are tagged and staged in warehouse bay 3.\n\nPlease share the priority shot list by EOD Monday.\n\nThanks,\nRiya",
      body_html: null,
      labels: ["INBOX"],
      has_attachments: false,
      attachments: [],
      is_read: true,
      is_starred: false,
      is_archived: false,
      received_at: mins(340),
      linked_task_id: null,
      created_at: mins(340),
      updated_at: mins(340),
    },
    {
      id: `preview-${account.id}-4`,
      user_id: userId,
      organization_id: account.organization_id,
      account_id: account.id,
      provider_message_id: `prev-msg-4-${account.id}`,
      thread_id: `thread-digest-${account.id}`,
      folder: "inbox",
      subject: "Weekly Marketplace Return Rate Report: Dec Week 4",
      sender_name: "Analytics Bot",
      sender_email: "reports@youthnic.shop",
      to_addresses: [{ name: account.display_name, email: addr }],
      cc_addresses: [],
      snippet: "Overall return rate dropped by 1.8% WoW across Amazon and Myntra after packaging reinforcement.",
      body_text:
        "Weekly Summary:\n- Overall Return Rate: 4.2% (-1.8% WoW)\n- Top Performing Category: Winter Essentials\n- Action Item: Audit size chart feedback on SKU-8841\n\nFull dashboard available in TaskFlow Reports.",
      body_html: null,
      labels: ["INBOX"],
      has_attachments: false,
      attachments: [],
      is_read: true,
      is_starred: false,
      is_archived: false,
      received_at: mins(1440),
      linked_task_id: null,
      created_at: mins(1440),
      updated_at: mins(1440),
    },
  ];
}

const ACCOUNT_SAFE_COLUMNS =
  "id, user_id, organization_id, provider, email_address, display_name, status, scope, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, sync_enabled, last_synced_at, last_error, synced_count, created_at, updated_at";

export async function listEmailAccounts(): Promise<{
  accounts: EmailAccount[];
  backendMode: EmailBackendMode;
}> {
  const { data, error } = await supabase
    .from("user_email_accounts")
    .select(ACCOUNT_SAFE_COLUMNS)
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingEmailSchemaError(error)) {
      return {
        accounts: readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY),
        backendMode: "local_preview",
      };
    }
    throw error;
  }

  return { accounts: (data || []) as EmailAccount[], backendMode: "supabase" };
}

export async function listInboxEmails(options?: {
  accountId?: string | null;
  limit?: number;
}): Promise<{ emails: InboxEmail[]; backendMode: EmailBackendMode }> {
  const limit = options?.limit ?? 120;
  let query = supabase
    .from("inbox_emails")
    .select("*")
    .order("received_at", { ascending: false })
    .limit(limit);

  if (options?.accountId) {
    query = query.eq("account_id", options.accountId);
  }

  const { data, error } = await query;

  if (error) {
    if (isMissingEmailSchemaError(error)) {
      let local = readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY);
      if (options?.accountId) {
        local = local.filter((e) => e.account_id === options.accountId);
      }
      local.sort((a, b) => b.received_at.localeCompare(a.received_at));
      return { emails: local.slice(0, limit), backendMode: "local_preview" };
    }
    throw error;
  }

  return {
    emails: ((data || []) as unknown as InboxEmail[]).map((row) => ({
      ...row,
      to_addresses: Array.isArray(row.to_addresses) ? row.to_addresses : [],
      cc_addresses: Array.isArray(row.cc_addresses) ? row.cc_addresses : [],
      labels: Array.isArray(row.labels) ? row.labels : [],
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
    })),
    backendMode: "supabase",
  };
}

export async function startGmailAccountOAuth(
  redirectTo = `${window.location.origin}/inbox`,
): Promise<void> {
  await connectGoogle(redirectTo, "workspace");
}

export async function connectImapAccount(
  input: ConnectImapInput,
  fallbackUserId = "local-preview-user",
): Promise<{ account: EmailAccount; backendMode: EmailBackendMode }> {
  try {
    const res = await invokeEdgeFunction<{ account: EmailAccount }>("email-account-connect", {
      body: { action: "connect_imap", ...input },
    });
    return { account: res.account, backendMode: "supabase" };
  } catch (err) {
    if (!isMissingEmailSchemaError(err) && !String(err).includes("Failed to send a request")) {
      throw err;
    }
    const now = new Date().toISOString();
    const existing = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY);
    const normalizedEmail = input.email.trim().toLowerCase();
    const account: EmailAccount = {
      id: existing.find((a) => a.email_address === normalizedEmail)?.id || crypto.randomUUID(),
      user_id: fallbackUserId,
      organization_id: null,
      provider: "imap",
      email_address: normalizedEmail,
      display_name: input.displayName?.trim() || normalizedEmail,
      status: "connected",
      scope: "imap",
      imap_host: input.imapHost.trim(),
      imap_port: input.imapPort ?? 993,
      imap_secure: true,
      smtp_host: input.smtpHost?.trim() || null,
      smtp_port: input.smtpPort ?? 465,
      smtp_secure: true,
      sync_enabled: true,
      last_synced_at: null,
      last_error: null,
      synced_count: 0,
      created_at: now,
      updated_at: now,
    };
    const nextAccounts = [account, ...existing.filter((a) => a.id !== account.id)];
    writeLocalStore(LOCAL_ACCOUNTS_KEY, nextAccounts);
    return { account, backendMode: "local_preview" };
  }
}

export function createLocalPreviewGmailAccount(
  emailAddress: string,
  userId = "local-preview-user",
  displayName?: string,
): { account: EmailAccount; synced: number } {
  const now = new Date().toISOString();
  const normalized = emailAddress.trim().toLowerCase();
  const existing = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY);
  const existingAcc = existing.find((a) => a.email_address === normalized && a.provider === "gmail_oauth");
  const account: EmailAccount = {
    id: existingAcc?.id || crypto.randomUUID(),
    user_id: userId,
    organization_id: null,
    provider: "gmail_oauth",
    email_address: normalized,
    display_name: displayName?.trim() || normalized.split("@")[0],
    status: "connected",
    scope: "https://www.googleapis.com/auth/gmail.modify",
    imap_host: null,
    imap_port: null,
    imap_secure: null,
    smtp_host: null,
    smtp_port: null,
    smtp_secure: null,
    sync_enabled: true,
    last_synced_at: now,
    last_error: null,
    synced_count: 4,
    created_at: existingAcc?.created_at || now,
    updated_at: now,
  };
  writeLocalStore(LOCAL_ACCOUNTS_KEY, [account, ...existing.filter((a) => a.id !== account.id)]);

  const existingEmails = readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY);
  const existingIds = new Set(existingEmails.map((e) => e.id));
  const seeded = makePreviewEmailsForAccount(account, userId).filter((e) => !existingIds.has(e.id));
  writeLocalStore(LOCAL_EMAILS_KEY, [...seeded, ...existingEmails]);
  return { account, synced: seeded.length };
}

export async function syncEmailAccounts(
  accountId?: string | null,
  fallbackUserId = "local-preview-user",
): Promise<{
  synced: number;
  accounts: Array<{ accountId: string; email: string; synced: number; error?: string }>;
  backendMode: EmailBackendMode;
}> {
  try {
    const res = await invokeEdgeFunction<{
      synced: number;
      accounts: Array<{ accountId: string; email: string; synced: number; error?: string }>;
    }>("email-sync", {
      body: accountId ? { accountId } : {},
    });
    return { ...res, backendMode: "supabase" };
  } catch (err) {
    if (!isMissingEmailSchemaError(err) && !String(err).includes("Failed to send a request")) {
      throw err;
    }
    const now = new Date().toISOString();
    const accounts = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY);
    const emails = readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY);
    const targets = accounts.filter((a) => a.sync_enabled && (!accountId || a.id === accountId));
    const results: Array<{ accountId: string; email: string; synced: number }> = [];
    let totalNew = 0;

    const existingIds = new Set(emails.map((e) => e.id));
    const nextEmails = [...emails];

    for (const acc of targets) {
      const generated = makePreviewEmailsForAccount(acc, fallbackUserId).filter((m) => !existingIds.has(m.id));
      for (const m of generated) {
        existingIds.add(m.id);
        nextEmails.unshift(m);
      }
      const accCount = nextEmails.filter((m) => m.account_id === acc.id).length;
      acc.last_synced_at = now;
      acc.updated_at = now;
      acc.status = "connected";
      acc.synced_count = accCount;
      acc.last_error = null;
      totalNew += generated.length;
      results.push({ accountId: acc.id, email: acc.email_address, synced: generated.length });
    }

    writeLocalStore(LOCAL_ACCOUNTS_KEY, accounts);
    writeLocalStore(LOCAL_EMAILS_KEY, nextEmails);
    return { synced: totalNew, accounts: results, backendMode: "local_preview" };
  }
}

export async function disconnectEmailAccount(
  accountId: string,
  backendMode: EmailBackendMode,
): Promise<void> {
  if (backendMode === "local_preview") {
    writeLocalStore(
      LOCAL_ACCOUNTS_KEY,
      readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY).filter((a) => a.id !== accountId),
    );
    writeLocalStore(
      LOCAL_EMAILS_KEY,
      readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY).filter((e) => e.account_id !== accountId),
    );
    return;
  }

  try {
    await invokeEdgeFunction("email-account-connect", {
      body: { action: "disconnect", accountId },
    });
  } catch (err) {
    if (isMissingEmailSchemaError(err)) {
      await supabase.from("user_email_accounts").delete().eq("id", accountId);
      return;
    }
    throw err;
  }
}

export async function toggleEmailAccountSync(
  accountId: string,
  syncEnabled: boolean,
  backendMode: EmailBackendMode,
): Promise<void> {
  if (backendMode === "local_preview") {
    const accounts = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY).map((a) =>
      a.id === accountId ? { ...a, sync_enabled: syncEnabled, updated_at: new Date().toISOString() } : a,
    );
    writeLocalStore(LOCAL_ACCOUNTS_KEY, accounts);
    return;
  }

  await invokeEdgeFunction("email-account-connect", {
    body: { action: "toggle_sync", accountId, syncEnabled },
  });
}

export async function updateInboxEmailFlags(
  emailId: string,
  patch: Partial<Pick<InboxEmail, "is_read" | "is_starred" | "is_archived" | "linked_task_id">>,
  backendMode: EmailBackendMode,
): Promise<void> {
  if (backendMode === "local_preview") {
    const emails = readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY).map((e) =>
      e.id === emailId ? { ...e, ...patch, updated_at: new Date().toISOString() } : e,
    );
    writeLocalStore(LOCAL_EMAILS_KEY, emails);
    return;
  }

  const { error } = await supabase.from("inbox_emails").update(patch).eq("id", emailId);
  if (error) throw error;
}

export async function markAllInboxEmailsRead(
  emailIds: string[],
  backendMode: EmailBackendMode,
): Promise<void> {
  if (emailIds.length === 0) return;
  if (backendMode === "local_preview") {
    const set = new Set(emailIds);
    const emails = readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY).map((e) =>
      set.has(e.id) ? { ...e, is_read: true, updated_at: new Date().toISOString() } : e,
    );
    writeLocalStore(LOCAL_EMAILS_KEY, emails);
    return;
  }

  const { error } = await supabase.from("inbox_emails").update({ is_read: true }).in("id", emailIds);
  if (error) throw error;
}

export async function sendEmailReply(
  email: InboxEmail,
  replyBody: string,
  backendMode: EmailBackendMode,
): Promise<InboxEmail | null> {
  if (backendMode === "local_preview") {
    const now = new Date().toISOString();
    const accounts = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY);
    const acc = accounts.find((a) => a.id === email.account_id);
    const sent: InboxEmail = {
      id: crypto.randomUUID(),
      user_id: email.user_id,
      organization_id: email.organization_id,
      account_id: email.account_id,
      provider_message_id: `local-sent-${Date.now()}`,
      thread_id: email.thread_id || email.id,
      folder: "sent",
      subject: email.subject.toLowerCase().startsWith("re:") ? email.subject : `Re: ${email.subject}`,
      sender_name: acc?.display_name || "You",
      sender_email: acc?.email_address || "you@workspace.local",
      to_addresses: [{ name: email.sender_name, email: email.sender_email }],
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
      received_at: now,
      linked_task_id: email.linked_task_id,
      created_at: now,
      updated_at: now,
    };
    const existing = readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY);
    writeLocalStore(LOCAL_EMAILS_KEY, [sent, ...existing]);
    return sent;
  }

  const res = await invokeEdgeFunction<{ sent: boolean; email?: InboxEmail }>("email-send-reply", {
    body: { emailId: email.id, body: replyBody },
  });
  return res.email ?? null;
}

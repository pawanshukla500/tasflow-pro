import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";
import { connectGoogle, getGoogleOAuthStatus } from "@/lib/googleIntegration";
import { firebaseRequestGmailAccessToken } from "@/integrations/firebase/auth";

export type EmailProvider = "gmail_oauth" | "outlook_oauth" | "imap";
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
  auth_mode?: "oauth" | "firebase_popup" | "imap" | null;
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
  expires_at?: string | null;
  sync_enabled: boolean;
  last_synced_at: string | null;
  last_error: string | null;
  synced_count: number;
  created_at: string;
  updated_at: string;
}

export const GMAIL_REAUTH_CODE = "GMAIL_REAUTH_REQUIRED";

export function isGmailReauthRequiredError(errOrMessage: unknown): boolean {
  if (!errOrMessage) return false;
  if (typeof errOrMessage === "object" && "code" in errOrMessage) {
    if ((errOrMessage as { code?: string }).code === GMAIL_REAUTH_CODE) return true;
  }
  const msg =
    typeof errOrMessage === "string"
      ? errOrMessage
      : errOrMessage instanceof Error
        ? errOrMessage.message
        : "";
  return /gmail session expired|gmail authorization expired|reconnect gmail|gmail access token was rejected|gmail send permission|invalid_grant/i.test(
    msg,
  );
}

/** True when a connected Gmail account's token has expired/errored and needs a 1-click reconnect. */
export function needsGmailReconnect(account: EmailAccount): boolean {
  if (account.provider !== "gmail_oauth") return false;
  if (account.status === "error" || account.status === "disconnected") return true;
  if (isGmailReauthRequiredError(account.last_error)) return true;
  if (account.auth_mode === "firebase_popup" && account.expires_at) {
    const exp = new Date(account.expires_at).getTime();
    if (Number.isFinite(exp) && exp < Date.now() + 60_000) return true;
  }
  return false;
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

export interface EmailAutomationRule {
  id: string;
  user_id: string;
  organization_id: string | null;
  account_id: string | null;
  name: string;
  enabled: boolean;
  match_from: string;
  match_subject: string;
  project_id: string | null;
  default_priority: "low" | "medium" | "high" | "urgent";
  auto_assign_self: boolean;
  triggered_count: number;
  last_triggered_at: string | null;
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
  appPasswordUrl?: string;
}

export interface DiscoveredMailProvider {
  providerId: string;
  providerName: string;
  recommendedAuth: EmailProvider;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  detectedVia: "domain" | "mx" | "fallback";
  appPasswordUrl?: string;
}

export interface OutlookOAuthStatus {
  configured: boolean;
  missingSecrets: string[];
  redirectUri: string;
  scopes: string[];
  reachable: boolean;
}

export const EMAIL_PROVIDER_PRESETS: EmailProviderPreset[] = [
  {
    id: "gmail_oauth",
    name: "Google / Gmail",
    provider: "gmail_oauth",
    description: "One-click Google sign-in with Gmail sync, direct replies, and Google Calendar.",
    imapHost: "imap.gmail.com",
    imapPort: 993,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    helpText: "Sign in with any Gmail or Google Workspace account in one click.",
    appPasswordUrl: "https://myaccount.google.com/apppasswords",
  },
  {
    id: "outlook_oauth",
    name: "Outlook / Microsoft 365",
    provider: "outlook_oauth",
    description: "One-click Microsoft OAuth sync for Outlook.com, Hotmail, and Microsoft 365 work mail.",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    helpText: "Uses Microsoft Graph OAuth 2.0 (or IMAP/SMTP App Password fallback).",
    appPasswordUrl: "https://account.live.com/proofs/manage/additional",
  },
  {
    id: "outlook_imap",
    name: "Outlook (App Password)",
    provider: "imap",
    description: "Sync Outlook.com or Microsoft 365 mail over encrypted TLS IMAP and SMTP.",
    imapHost: "outlook.office365.com",
    imapPort: 993,
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    helpText: "Ensure IMAP access is enabled in Outlook Settings and use an App Password.",
    appPasswordUrl: "https://account.live.com/proofs/manage/additional",
  },
  {
    id: "zoho_imap",
    name: "Zoho Mail",
    provider: "imap",
    description: "Connect Zoho Mail domains with app-specific password authentication & SMTP replies.",
    imapHost: "imap.zoho.in",
    imapPort: 993,
    smtpHost: "smtp.zoho.in",
    smtpPort: 465,
    helpText: "Enable IMAP in Zoho Mail Settings and create an App Password under Security.",
    appPasswordUrl: "https://accounts.zoho.in/home#security/security_pwd",
  },
  {
    id: "yahoo_imap",
    name: "Yahoo Mail",
    provider: "imap",
    description: "Sync Yahoo Mail inbox and send direct replies over encrypted TLS IMAP/SMTP.",
    imapHost: "imap.mail.yahoo.com",
    imapPort: 993,
    smtpHost: "smtp.mail.yahoo.com",
    smtpPort: 465,
    helpText: "Generate a Yahoo App Password under Account Security.",
    appPasswordUrl: "https://login.yahoo.com/myaccount/security/app-password",
  },
  {
    id: "icloud_imap",
    name: "iCloud Mail",
    provider: "imap",
    description: "Connect Apple iCloud or @me.com mail with an Apple app-specific password.",
    imapHost: "imap.mail.me.com",
    imapPort: 993,
    smtpHost: "smtp.mail.me.com",
    smtpPort: 587,
    helpText: "Create an App-Specific Password at account.apple.com under Sign-In & Security.",
    appPasswordUrl: "https://account.apple.com/account/manage",
  },
  {
    id: "fastmail_imap",
    name: "Fastmail",
    provider: "imap",
    description: "Connect Fastmail accounts with full TLS IMAP sync and SMTP send/reply.",
    imapHost: "imap.fastmail.com",
    imapPort: 993,
    smtpHost: "smtp.fastmail.com",
    smtpPort: 465,
    helpText: "Create an IMAP/SMTP app password in Fastmail Settings > Privacy & Security.",
    appPasswordUrl: "https://app.fastmail.com/settings/security/integrations",
  },
  {
    id: "gmail_imap",
    name: "Gmail (App Password)",
    provider: "imap",
    description: "Connect any Gmail or Google Workspace mailbox using a 16-character App Password.",
    imapHost: "imap.gmail.com",
    imapPort: 993,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    helpText: "Generate a 16-character App Password in Google Account under Security and 2-Step Verification.",
    appPasswordUrl: "https://myaccount.google.com/apppasswords",
  },
  {
    id: "custom_imap",
    name: "Custom Domain / IMAP",
    provider: "imap",
    description: "Auto-detect Hostinger, GoDaddy, Namecheap, cPanel, or any custom domain mail server.",
    imapHost: "",
    imapPort: 993,
    smtpHost: "",
    smtpPort: 465,
    helpText: "Enter your work email and TaskFlow auto-detects your mail server via DNS MX records.",
  },
];

const LOCAL_DOMAIN_DETECT: Record<string, Omit<DiscoveredMailProvider, "detectedVia">> = {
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

/** Instant local email provider detection from any email address (prior to optional MX lookup). */
export function detectEmailProviderFromAddress(email: string): DiscoveredMailProvider | null {
  const cleaned = email.trim().toLowerCase();
  const at = cleaned.indexOf("@");
  if (at < 1) return null;
  const domain = cleaned.slice(at + 1);
  if (!domain || !domain.includes(".")) return null;
  const known = LOCAL_DOMAIN_DETECT[domain];
  if (known) return { ...known, detectedVia: "domain" };
  return {
    providerId: "custom_imap",
    providerName: "Custom Mail Server (IMAP/SMTP)",
    recommendedAuth: "imap",
    imapHost: `imap.${domain}`,
    imapPort: 993,
    smtpHost: `smtp.${domain}`,
    smtpPort: 465,
    detectedVia: "fallback",
  };
}

/** Live server-side DNS MX discovery for custom business domains (Google Workspace, M365, Zoho, Hostinger, etc.). */
export async function discoverEmailProvider(email: string): Promise<DiscoveredMailProvider> {
  const local = detectEmailProviderFromAddress(email);
  if (local && local.detectedVia === "domain") return local;
  try {
    const res = await invokeEdgeFunction<{ discovered: DiscoveredMailProvider }>(
      "email-account-connect",
      { body: { action: "discover", email: email.trim().toLowerCase() } },
    );
    if (res?.discovered) return res.discovered;
  } catch {
    /* fallback to local guess when offline or unauthenticated */
  }
  return (
    local || {
      providerId: "custom_imap",
      providerName: "Custom Mail Server (IMAP/SMTP)",
      recommendedAuth: "imap",
      imapHost: "",
      imapPort: 993,
      smtpHost: "",
      smtpPort: 465,
      detectedVia: "fallback",
    }
  );
}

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

export interface ComposeEmailInput {
  accountId: string;
  to: string;
  cc?: string;
  subject: string;
  body: string;
  linkedTaskId?: string | null;
}

export interface CreateEmailRuleInput {
  name: string;
  accountId?: string | null;
  matchFrom?: string;
  matchSubject?: string;
  projectId?: string | null;
  defaultPriority?: "low" | "medium" | "high" | "urgent";
  autoAssignSelf?: boolean;
}

const LOCAL_ACCOUNTS_KEY = "taskflow.preview.emailAccounts.v1";
const LOCAL_EMAILS_KEY = "taskflow.preview.inboxEmails.v1";
const LOCAL_RULES_KEY = "taskflow.preview.emailRules.v1";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export function isMissingEmailSchemaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; status?: number };
  const msg = String(e.message || "");
  return (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    /relation ["']?[\w.]+["']? does not exist|Could not find the table|schema cache/i.test(msg)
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
  "id, user_id, organization_id, provider, auth_mode, email_address, display_name, status, scope, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, expires_at, sync_enabled, last_synced_at, last_error, synced_count, created_at, updated_at";
const ACCOUNT_SAFE_COLUMNS_LEGACY =
  "id, user_id, organization_id, provider, email_address, display_name, status, scope, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, expires_at, sync_enabled, last_synced_at, last_error, synced_count, created_at, updated_at";

export async function listEmailAccounts(): Promise<{
  accounts: EmailAccount[];
  backendMode: EmailBackendMode;
}> {
  let res = await db
    .from("user_email_accounts")
    .select(ACCOUNT_SAFE_COLUMNS)
    .order("created_at", { ascending: false });

  if (res.error && /auth_mode|42703/i.test(String(res.error.message || ""))) {
    res = await db
      .from("user_email_accounts")
      .select(ACCOUNT_SAFE_COLUMNS_LEGACY)
      .order("created_at", { ascending: false });
  }

  const { data, error } = res;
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
  let query = db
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

export async function getOutlookOAuthStatus(): Promise<OutlookOAuthStatus> {
  const defaultRedirect = `${(import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "")}/functions/v1/microsoft-oauth-callback`;
  try {
    const data = await invokeEdgeFunction<Omit<OutlookOAuthStatus, "reachable">>(
      "microsoft-oauth-start",
      { body: { action: "status" } },
    );
    return {
      configured: Boolean(data?.configured),
      missingSecrets: Array.isArray(data?.missingSecrets) ? data.missingSecrets : [],
      redirectUri: data?.redirectUri || defaultRedirect,
      scopes: Array.isArray(data?.scopes) ? data.scopes : [],
      reachable: true,
    };
  } catch {
    return {
      configured: false,
      missingSecrets: ["MICROSOFT_OAUTH_CLIENT_ID", "MICROSOFT_OAUTH_CLIENT_SECRET"],
      redirectUri: defaultRedirect,
      scopes: [],
      reachable: false,
    };
  }
}

export async function startOutlookAccountOAuth(
  redirectTo = `${window.location.origin}/inbox`,
  loginHint?: string,
): Promise<void> {
  const data = await invokeEdgeFunction<{ authUrl: string }>("microsoft-oauth-start", {
    body: { redirectTo, ...(loginHint ? { loginHint } : {}) },
  });
  if (!data?.authUrl) throw new Error("Microsoft did not return an authorization URL");
  window.location.href = data.authUrl;
}

export interface StartGmailConnectOptions {
  /** Preloaded OAuth readiness so popup mode opens synchronously inside the click gesture (never blocked). */
  oauthConfigured?: boolean;
  /** True when re-authorizing an already connected Gmail address. */
  isReconnect?: boolean;
}

/**
 * Asana / Monday.com-style 1-click Gmail connection:
 * - Uses full server-side Google OAuth 2.0 (offline refresh token) when server secrets are configured.
 * - Automatically uses the synchronous, isolated 1-click Google Popup (`GoogleAuthProvider` with Gmail
 *   scopes) and stores the verified Gmail token server-side so ANY user can connect Gmail immediately
 *   without triggering browser popup blockers.
 */
export async function startGmailAccountOAuth(
  redirectTo = `${window.location.origin}/inbox`,
  loginHint?: string,
  options?: StartGmailConnectOptions,
): Promise<{ mode: "redirect" | "popup"; account?: EmailAccount }> {
  let serverOAuthConfigured = options?.oauthConfigured;
  if (typeof serverOAuthConfigured !== "boolean") {
    const status = await getGoogleOAuthStatus();
    serverOAuthConfigured = status.configured;
  }

  if (serverOAuthConfigured) {
    // Request strictly least-privilege Gmail scopes (without forcing Calendar) when connecting Gmail from Inbox.
    await connectGoogle(redirectTo, "gmail", loginHint);
    return { mode: "redirect" };
  }

  // Fires synchronously on the click tick when `oauthConfigured: false` was preloaded!
  const popup = await firebaseRequestGmailAccessToken({
    loginHint,
    isReconnect: options?.isReconnect,
  });
  const res = await invokeEdgeFunction<{ account: EmailAccount }>("email-account-connect", {
    body: {
      action: "connect_gmail_token",
      accessToken: popup.accessToken,
      email: popup.email,
      displayName: popup.displayName,
    },
  });
  return { mode: "popup", account: res.account };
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
    if (!isMissingEmailSchemaError(err)) {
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
      auth_mode: "imap",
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
  provider: EmailProvider = "gmail_oauth",
): { account: EmailAccount; synced: number } {
  const now = new Date().toISOString();
  const normalized = emailAddress.trim().toLowerCase();
  const existing = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY);
  const existingAcc = existing.find((a) => a.email_address === normalized && a.provider === provider);
  const account: EmailAccount = {
    id: existingAcc?.id || crypto.randomUUID(),
    user_id: userId,
    organization_id: null,
    provider,
    auth_mode: provider === "imap" ? "imap" : "oauth",
    email_address: normalized,
    display_name: displayName?.trim() || normalized.split("@")[0],
    status: "connected",
    scope:
      provider === "outlook_oauth"
        ? "User.Read Mail.Read Mail.Send"
        : "https://www.googleapis.com/auth/gmail.modify",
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
  tasksCreated?: number;
  accounts: Array<{
    accountId: string;
    email: string;
    synced: number;
    error?: string;
    errorCode?: string;
  }>;
  backendMode: EmailBackendMode;
}> {
  try {
    const res = await invokeEdgeFunction<{
      synced: number;
      tasksCreated?: number;
      accounts: Array<{
        accountId: string;
        email: string;
        synced: number;
        error?: string;
        errorCode?: string;
      }>;
    }>("email-sync", {
      body: accountId ? { accountId } : {},
    });
    return { ...res, backendMode: "supabase" };
  } catch (err) {
    if (!isMissingEmailSchemaError(err)) {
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
    return { synced: totalNew, tasksCreated: 0, accounts: results, backendMode: "local_preview" };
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
      await db.from("user_email_accounts").delete().eq("id", accountId);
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

  const { error } = await db.from("inbox_emails").update(patch).eq("id", emailId);
  if (error) throw error;

  // Best-effort two-way Gmail label sync (read/unread, starred, archive) without blocking the UI.
  if (
    typeof patch.is_read === "boolean" ||
    typeof patch.is_starred === "boolean" ||
    typeof patch.is_archived === "boolean"
  ) {
    void invokeEdgeFunction("email-account-connect", {
      body: {
        action: "sync_gmail_flags",
        emailId,
        ...(typeof patch.is_read === "boolean" ? { is_read: patch.is_read } : {}),
        ...(typeof patch.is_starred === "boolean" ? { is_starred: patch.is_starred } : {}),
        ...(typeof patch.is_archived === "boolean" ? { is_archived: patch.is_archived } : {}),
      },
    }).catch(() => {});
  }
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

  const { error } = await db.from("inbox_emails").update({ is_read: true }).in("id", emailIds);
  if (error) throw error;
}

export interface ReplyEmailOptions {
  cc?: string;
  replyAll?: boolean;
}

export async function sendEmailReply(
  email: InboxEmail,
  replyBody: string,
  backendMode: EmailBackendMode,
  options?: ReplyEmailOptions,
): Promise<InboxEmail | null> {
  if (backendMode === "local_preview") {
    const now = new Date().toISOString();
    const accounts = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY);
    const acc = accounts.find((a) => a.id === email.account_id);
    const ownEmail = (acc?.email_address || "").toLowerCase();
    const ccSet = new Set<string>(
      (options?.cc || "")
        .split(/[,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    );
    if (options?.replyAll) {
      for (const p of [...email.to_addresses, ...email.cc_addresses]) {
        const addr = p.email.trim().toLowerCase();
        if (addr && addr !== ownEmail && addr !== email.sender_email.toLowerCase()) {
          ccSet.add(addr);
        }
      }
    }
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
      cc_addresses: Array.from(ccSet).map((addr) => ({ name: null, email: addr })),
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
    body: {
      action: "reply",
      emailId: email.id,
      body: replyBody,
      ...(options?.cc ? { cc: options.cc } : {}),
      ...(options?.replyAll ? { replyAll: true } : {}),
    },
  });
  return res.email ?? null;
}

export async function composeAndSendEmail(
  input: ComposeEmailInput,
  backendMode: EmailBackendMode,
  fallbackUserId = "local-preview-user",
): Promise<InboxEmail | null> {
  if (backendMode === "local_preview") {
    const now = new Date().toISOString();
    const accounts = readLocalStore<EmailAccount>(LOCAL_ACCOUNTS_KEY);
    const acc = accounts.find((a) => a.id === input.accountId);
    const toList = input.to
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((email) => ({ name: null, email }));
    const ccList = (input.cc || "")
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((email) => ({ name: null, email }));
    const sent: InboxEmail = {
      id: crypto.randomUUID(),
      user_id: fallbackUserId,
      organization_id: acc?.organization_id ?? null,
      account_id: input.accountId,
      provider_message_id: `local-compose-${Date.now()}`,
      thread_id: `thread-compose-${Date.now()}`,
      folder: "sent",
      subject: input.subject.trim(),
      sender_name: acc?.display_name || "You",
      sender_email: acc?.email_address || "you@workspace.local",
      to_addresses: toList,
      cc_addresses: ccList,
      snippet: input.body.trim().slice(0, 220),
      body_text: input.body.trim(),
      body_html: null,
      labels: ["SENT"],
      has_attachments: false,
      attachments: [],
      is_read: true,
      is_starred: false,
      is_archived: false,
      received_at: now,
      linked_task_id: input.linkedTaskId ?? null,
      created_at: now,
      updated_at: now,
    };
    const existing = readLocalStore<InboxEmail>(LOCAL_EMAILS_KEY);
    writeLocalStore(LOCAL_EMAILS_KEY, [sent, ...existing]);
    return sent;
  }

  const res = await invokeEdgeFunction<{ sent: boolean; email?: InboxEmail }>("email-send-reply", {
    body: {
      action: "compose",
      accountId: input.accountId,
      to: input.to,
      cc: input.cc || "",
      subject: input.subject,
      body: input.body,
      linkedTaskId: input.linkedTaskId ?? null,
    },
  });
  return res.email ?? null;
}

export async function listEmailAutomationRules(
  backendMode: EmailBackendMode,
): Promise<EmailAutomationRule[]> {
  if (backendMode === "local_preview") {
    return readLocalStore<EmailAutomationRule>(LOCAL_RULES_KEY);
  }
  const { data, error } = await db
    .from("email_automation_rules")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) {
    if (isMissingEmailSchemaError(error)) {
      return readLocalStore<EmailAutomationRule>(LOCAL_RULES_KEY);
    }
    throw error;
  }
  return (data || []) as EmailAutomationRule[];
}

export async function createEmailAutomationRule(
  input: CreateEmailRuleInput,
  backendMode: EmailBackendMode,
  userId = "local-preview-user",
  organizationId: string | null = null,
): Promise<EmailAutomationRule> {
  const now = new Date().toISOString();
  const payload = {
    user_id: userId,
    organization_id: organizationId,
    account_id: input.accountId || null,
    name: input.name.trim(),
    enabled: true,
    match_from: (input.matchFrom || "").trim(),
    match_subject: (input.matchSubject || "").trim(),
    project_id: input.projectId || null,
    default_priority: input.defaultPriority || "medium",
    auto_assign_self: input.autoAssignSelf !== false,
  };

  if (backendMode === "local_preview") {
    const rule: EmailAutomationRule = {
      id: crypto.randomUUID(),
      ...payload,
      triggered_count: 0,
      last_triggered_at: null,
      created_at: now,
      updated_at: now,
    };
    const next = [rule, ...readLocalStore<EmailAutomationRule>(LOCAL_RULES_KEY)];
    writeLocalStore(LOCAL_RULES_KEY, next);
    return rule;
  }

  const { data, error } = await db
    .from("email_automation_rules")
    .insert(payload)
    .select("*")
    .single();
  if (error) {
    if (isMissingEmailSchemaError(error)) {
      const rule: EmailAutomationRule = {
        id: crypto.randomUUID(),
        ...payload,
        triggered_count: 0,
        last_triggered_at: null,
        created_at: now,
        updated_at: now,
      };
      writeLocalStore(LOCAL_RULES_KEY, [rule, ...readLocalStore<EmailAutomationRule>(LOCAL_RULES_KEY)]);
      return rule;
    }
    throw error;
  }
  return data as EmailAutomationRule;
}

export async function toggleEmailAutomationRule(
  ruleId: string,
  enabled: boolean,
  backendMode: EmailBackendMode,
): Promise<void> {
  if (backendMode === "local_preview") {
    writeLocalStore(
      LOCAL_RULES_KEY,
      readLocalStore<EmailAutomationRule>(LOCAL_RULES_KEY).map((r) =>
        r.id === ruleId ? { ...r, enabled, updated_at: new Date().toISOString() } : r,
      ),
    );
    return;
  }
  const { error } = await db.from("email_automation_rules").update({ enabled }).eq("id", ruleId);
  if (error && !isMissingEmailSchemaError(error)) throw error;
}

export async function deleteEmailAutomationRule(
  ruleId: string,
  backendMode: EmailBackendMode,
): Promise<void> {
  if (backendMode === "local_preview") {
    writeLocalStore(
      LOCAL_RULES_KEY,
      readLocalStore<EmailAutomationRule>(LOCAL_RULES_KEY).filter((r) => r.id !== ruleId),
    );
    return;
  }
  const { error } = await db.from("email_automation_rules").delete().eq("id", ruleId);
  if (error && !isMissingEmailSchemaError(error)) throw error;
}

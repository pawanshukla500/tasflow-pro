import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  GMAIL_REAUTH_CODE,
  isGmailReauthRequiredError,
  needsGmailReconnect,
  startGmailAccountOAuth,
  type EmailAccount,
  type InboxEmail,
} from "@/lib/emailIntegration";
import { ConnectEmailAccountDialog } from "@/components/ConnectEmailAccountDialog";
import { EmailIntegrationsHub } from "@/components/EmailIntegrationsHub";
import { EmailMessageReader } from "@/components/EmailMessageReader";
import AboutPage from "@/pages/AboutPage";
import PrivacyPolicyPage from "@/pages/PrivacyPolicyPage";
import { ThemeProvider } from "@/contexts/ThemeContext";
import type { UseEmailInboxResult } from "@/hooks/useEmailInbox";

const mockConnectGoogle = vi.fn();
const mockGetGoogleOAuthStatus = vi.fn();
const mockFirebaseRequestGmailAccessToken = vi.fn();
const mockPrewarmGmailPopupAuth = vi.fn();
const mockInvokeEdgeFunction = vi.fn();

vi.mock("@/lib/googleIntegration", () => ({
  connectGoogle: (...args: unknown[]) => mockConnectGoogle(...args),
  getGoogleOAuthStatus: (...args: unknown[]) => mockGetGoogleOAuthStatus(...args),
}));

vi.mock("@/integrations/firebase/auth", () => ({
  firebaseRequestGmailAccessToken: (...args: unknown[]) => mockFirebaseRequestGmailAccessToken(...args),
  prewarmGmailPopupAuth: (...args: unknown[]) => mockPrewarmGmailPopupAuth(...args),
}));

vi.mock("@/lib/edgeFunctions", () => ({
  invokeEdgeFunction: (...args: unknown[]) => mockInvokeEdgeFunction(...args),
}));

vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({ projects: [], loading: false }),
}));

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function makeAccount(overrides: Partial<EmailAccount> = {}): EmailAccount {
  const now = new Date().toISOString();
  return {
    id: "acc-gmail-1",
    user_id: "user-1",
    organization_id: "org-1",
    provider: "gmail_oauth",
    auth_mode: "firebase_popup",
    email_address: "alex@gmail.com",
    display_name: "Alex Gmail",
    status: "connected",
    scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send",
    imap_host: null,
    imap_port: null,
    imap_secure: null,
    smtp_host: null,
    smtp_port: null,
    smtp_secure: null,
    expires_at: new Date(Date.now() + 45 * 60_000).toISOString(),
    sync_enabled: true,
    last_synced_at: now,
    last_error: null,
    synced_count: 14,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeInboxHook(accounts: EmailAccount[]): UseEmailInboxResult {
  return {
    accounts,
    emails: [],
    rules: [],
    backendMode: "supabase",
    googleOAuthConfigured: false,
    loading: false,
    syncing: false,
    unreadEmailCount: 0,
    refresh: vi.fn().mockResolvedValue(undefined),
    connectGmailOAuth: vi.fn().mockResolvedValue({ mode: "popup" }),
    connectOutlookOAuth: vi.fn().mockResolvedValue(undefined),
    connectImap: vi.fn().mockResolvedValue(accounts[0]),
    connectPreviewMailbox: vi.fn().mockResolvedValue(accounts[0]),
    syncNow: vi.fn().mockResolvedValue({ synced: 0, tasksCreated: 0, accounts: [] }),
    disconnect: vi.fn().mockResolvedValue(undefined),
    toggleSync: vi.fn().mockResolvedValue(undefined),
    markEmailRead: vi.fn().mockResolvedValue(undefined),
    toggleEmailStar: vi.fn().mockResolvedValue(undefined),
    archiveEmail: vi.fn().mockResolvedValue(undefined),
    linkEmailToTask: vi.fn().mockResolvedValue(undefined),
    markAllRead: vi.fn().mockResolvedValue(undefined),
    replyToEmail: vi.fn().mockResolvedValue(null),
    composeEmail: vi.fn().mockResolvedValue(null),
    createRule: vi.fn().mockResolvedValue({} as never),
    toggleRule: vi.fn().mockResolvedValue(undefined),
    deleteRule: vi.fn().mockResolvedValue(undefined),
  };
}

describe("Any-User Gmail Connect Flow (Gesture-Safe OAuth + Popup + Reconnect)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetGoogleOAuthStatus.mockResolvedValue({
      configured: false,
      missingSecrets: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"],
      redirectUri: "https://nekdjoquirhecmejuoba.supabase.co/functions/v1/google-oauth-callback",
      scopes: [],
      reachable: true,
    });
  });

  it("opens Google popup immediately without awaiting getGoogleOAuthStatus when oauthConfigured is false", async () => {
    const savedAccount = makeAccount();
    mockFirebaseRequestGmailAccessToken.mockResolvedValue({
      accessToken: "ya29.test-token",
      email: "alex@gmail.com",
      displayName: "Alex",
    });
    mockInvokeEdgeFunction.mockResolvedValue({ account: savedAccount });

    const res = await startGmailAccountOAuth("https://task.youthnic.shop/inbox", "alex@gmail.com", {
      oauthConfigured: false,
      isReconnect: true,
    });

    expect(mockGetGoogleOAuthStatus).not.toHaveBeenCalled();
    expect(mockFirebaseRequestGmailAccessToken).toHaveBeenCalledWith({
      loginHint: "alex@gmail.com",
      isReconnect: true,
    });
    expect(mockInvokeEdgeFunction).toHaveBeenCalledWith("email-account-connect", {
      body: {
        action: "connect_gmail_token",
        accessToken: "ya29.test-token",
        email: "alex@gmail.com",
        displayName: "Alex",
      },
    });
    expect(res).toEqual({ mode: "popup", account: savedAccount });
  });

  it("uses server-side OAuth redirect directly when oauthConfigured is true", async () => {
    mockConnectGoogle.mockResolvedValue(undefined);

    const res = await startGmailAccountOAuth("https://task.youthnic.shop/inbox", "work@company.com", {
      oauthConfigured: true,
    });

    expect(mockGetGoogleOAuthStatus).not.toHaveBeenCalled();
    expect(mockFirebaseRequestGmailAccessToken).not.toHaveBeenCalled();
    expect(mockConnectGoogle).toHaveBeenCalledWith(
      "https://task.youthnic.shop/inbox",
      "gmail",
      "work@company.com",
    );
    expect(res).toEqual({ mode: "redirect" });
  });

  it("detects Gmail reauth requirements from errorCode, expired popup expires_at, and error status", () => {
    const codedErr = Object.assign(new Error("Expired"), { code: GMAIL_REAUTH_CODE });
    expect(isGmailReauthRequiredError(codedErr)).toBe(true);
    expect(isGmailReauthRequiredError("Gmail session expired. Click Reconnect Gmail.")).toBe(true);
    expect(isGmailReauthRequiredError("Network timeout")).toBe(false);

    const healthyPopup = makeAccount({ expires_at: new Date(Date.now() + 30 * 60_000).toISOString() });
    const expiredPopup = makeAccount({ expires_at: new Date(Date.now() - 5 * 60_000).toISOString() });
    const erroredGmail = makeAccount({ status: "error", last_error: "Gmail session expired." });
    const imapAccount = makeAccount({ provider: "imap", auth_mode: "imap", status: "error" });

    expect(needsGmailReconnect(healthyPopup)).toBe(false);
    expect(needsGmailReconnect(expiredPopup)).toBe(true);
    expect(needsGmailReconnect(erroredGmail)).toBe(true);
    expect(needsGmailReconnect(imapAccount)).toBe(false);
  });

  it("prewarms popup auth, passes preloaded oauthConfigured, and offers Gmail App Password shortcut in dialog", async () => {
    const onConnectGmailOAuth = vi.fn().mockResolvedValue({ mode: "popup" });

    render(
      <ConnectEmailAccountDialog
        open={true}
        onOpenChange={vi.fn()}
        backendMode="supabase"
        onConnectGmailOAuth={onConnectGmailOAuth}
        onConnectOutlookOAuth={vi.fn()}
        onConnectImap={vi.fn()}
        onConnectPreviewMailbox={vi.fn()}
      />,
    );

    expect(mockPrewarmGmailPopupAuth).toHaveBeenCalled();

    await waitFor(() => {
      expect(mockGetGoogleOAuthStatus).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByTestId("connect-gmail-btn"));
    await waitFor(() => {
      expect(onConnectGmailOAuth).toHaveBeenCalledWith(
        `${window.location.origin}/inbox`,
        undefined,
        { oauthConfigured: false },
      );
    });

    // Clicking Gmail App Password shortcut opens prefilled imap.gmail.com:993 form
    fireEvent.click(screen.getByTestId("gmail-app-password-shortcut"));
    await waitFor(() => {
      expect(screen.getByText(/imap\.gmail\.com:993/)).toBeInTheDocument();
    });
  });

  it("renders inline 1-click Reconnect Gmail button on expired Gmail cards in EmailIntegrationsHub", async () => {
    const expiredGmail = makeAccount({
      email_address: "founder@gmail.com",
      status: "error",
      last_error: "Gmail session expired. Click Reconnect Gmail to refresh access in 1 click.",
    });
    const inbox = makeInboxHook([expiredGmail]);

    render(
      <MemoryRouter>
        <EmailIntegrationsHub emailInbox={inbox} onOpenConnectDialog={vi.fn()} />
      </MemoryRouter>,
    );

    const reconnectBtn = screen.getByTestId("reconnect-gmail-btn-founder@gmail.com");
    expect(reconnectBtn).toBeInTheDocument();

    fireEvent.click(reconnectBtn);
    await waitFor(() => {
      expect(inbox.connectGmailOAuth).toHaveBeenCalledWith(
        `${window.location.origin}/integrations?section=email`,
        "founder@gmail.com",
        { isReconnect: true },
      );
    });
  });

  it("supports in-app Reply / Reply All, thread conversation view, and Schedule Task from EmailMessageReader", async () => {
    const acc = makeAccount({ email_address: "pawan@youthnic.shop" });
    const now = new Date().toISOString();
    const incoming: InboxEmail = {
      id: "mail-1",
      user_id: "user-1",
      organization_id: "org-1",
      account_id: acc.id,
      provider_message_id: "gmail-msg-1",
      thread_id: "gmail-thread-1",
      folder: "inbox",
      subject: "Urgent SLA sign-off needed by tomorrow",
      sender_name: "Meera Nair",
      sender_email: "meera@vendor.com",
      to_addresses: [{ name: "Pawan", email: "pawan@youthnic.shop" }],
      cc_addresses: [{ name: "Ops", email: "ops@vendor.com" }],
      snippet: "Please schedule the packaging review and confirm on this thread.",
      body_text: "Please schedule the packaging review and confirm on this thread.",
      body_html: null,
      labels: ["INBOX", "UNREAD"],
      has_attachments: false,
      attachments: [],
      is_read: false,
      is_starred: false,
      is_archived: false,
      received_at: now,
      linked_task_id: null,
      created_at: now,
      updated_at: now,
    };
    const priorReply: InboxEmail = {
      ...incoming,
      id: "mail-2",
      provider_message_id: "gmail-msg-2",
      folder: "sent",
      sender_name: "Pawan",
      sender_email: "pawan@youthnic.shop",
      body_text: "Received — scheduling this into TaskFlow now.",
      is_read: true,
    };

    const onSchedule = vi.fn();
    const onSendReply = vi.fn().mockResolvedValue(null);

    render(
      <MemoryRouter>
        <ThemeProvider>
          <EmailMessageReader
            email={incoming}
            account={acc}
            threadMessages={[incoming, priorReply]}
            onToggleRead={vi.fn().mockResolvedValue(undefined)}
            onToggleStar={vi.fn().mockResolvedValue(undefined)}
            onToggleArchive={vi.fn().mockResolvedValue(undefined)}
            onCreateTaskFromEmail={onSchedule}
            onSendReply={onSendReply}
          />
        </ThemeProvider>
      </MemoryRouter>,
    );

    // Live thread history renders sent replies from TaskFlow
    expect(screen.getByTestId("email-thread-history")).toBeInTheDocument();
    expect(screen.getByText(/Sent from TaskFlow/i)).toBeInTheDocument();

    // Schedule Task button triggers scheduling callback with email
    fireEvent.click(screen.getByTestId("create-task-from-email"));
    expect(onSchedule).toHaveBeenCalledWith(incoming);

    // Always-ready bottom Reply bar opens composer & sends reply via app
    const replyBar = screen.getByTestId("inline-reply-bar");
    expect(replyBar).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Reply directly to/i));

    const textarea = screen.getByTestId("inline-reply-textarea");
    fireEvent.change(textarea, { target: { value: "Scheduled for tomorrow 10 AM IST!" } });
    fireEvent.click(screen.getByTestId("send-inline-reply-btn"));

    await waitFor(() => {
      expect(onSendReply).toHaveBeenCalledWith(
        incoming,
        "Scheduled for tomorrow 10 AM IST!",
        { replyAll: false, cc: undefined },
      );
    });
  });
});

describe("Gmail Backend Security, Multi-Account & Infrastructure Contracts", () => {
  const repoRoot = path.resolve(__dirname, "../..");

  it("threads Gmail in-app replies using RFC 5322 In-Reply-To and References headers + Reply All Cc", () => {
    const replyFn = fs.readFileSync(
      path.join(repoRoot, "supabase/functions/email-send-reply/index.ts"),
      "utf8",
    );
    expect(replyFn).toContain("In-Reply-To:");
    expect(replyFn).toContain("References:");
    expect(replyFn).toContain("metadataHeaders=Message-ID");
    expect(replyFn).toContain("body?.replyAll === true");
  });

  it("requests gmail.send alongside readonly/modify and probes tokeninfo via POST body", () => {
    const oauthShared = fs.readFileSync(
      path.join(repoRoot, "supabase/functions/_shared/google-oauth.ts"),
      "utf8",
    );
    expect(oauthShared).toContain("https://www.googleapis.com/auth/gmail.readonly");
    expect(oauthShared).toContain("https://www.googleapis.com/auth/gmail.modify");
    expect(oauthShared).toContain("https://www.googleapis.com/auth/gmail.send");
    expect(oauthShared).toContain("probeGoogleTokenInfo");
    expect(oauthShared).toContain('method: "POST"');
    expect(oauthShared).not.toContain("tokeninfo?access_token=");
  });

  it("preserves multiple Gmail accounts in google-oauth-callback and never wipes unrelated mailboxes", () => {
    const cb = fs.readFileSync(
      path.join(repoRoot, "supabase/functions/google-oauth-callback/index.ts"),
      "utf8",
    );
    expect(cb).toContain('.eq("email_address", normalizedEmail)');
    expect(cb).toContain("existingEmailAcc?.refresh_token_ciphertext");
  });

  it("enforces column-scoped SELECT grants excluding secret ciphertexts and schedules background sync", () => {
    const mig = fs.readFileSync(
      path.join(repoRoot, "supabase/migrations/20270102090000_gmail_connect_hardening_and_bg_sync.sql"),
      "utf8",
    );
    expect(mig).toContain("REVOKE ALL ON public.user_email_accounts FROM anon, authenticated;");
    expect(mig).toContain("REVOKE ALL ON public.user_google_connections FROM anon, authenticated;");
    expect(mig).not.toContain("access_token_ciphertext");
    expect(mig).not.toContain("refresh_token_ciphertext");
    expect(mig).not.toContain("credentials_ciphertext");
    expect(mig).toContain("email-inbox-background-sync");
    expect(mig).toContain("*/10 * * * *");
  });

  it("exposes branded /api/google/oauth/callback & /api/google/gmail/webhook proxies, PKCE S256, and OAuth logo assets", () => {
    const nginx = fs.readFileSync(path.join(repoRoot, "nginx.conf"), "utf8");
    const config = fs.readFileSync(path.join(repoRoot, "supabase/config.toml"), "utf8");
    const deploy = fs.readFileSync(path.join(repoRoot, "scripts/deploy-supabase.sh"), "utf8");
    const workflow = fs.readFileSync(path.join(repoRoot, ".github/workflows/deploy.yml"), "utf8");
    const oauthShared = fs.readFileSync(
      path.join(repoRoot, "supabase/functions/_shared/google-oauth.ts"),
      "utf8",
    );
    const oauthStart = fs.readFileSync(
      path.join(repoRoot, "supabase/functions/google-oauth-start/index.ts"),
      "utf8",
    );
    const oauthCb = fs.readFileSync(
      path.join(repoRoot, "supabase/functions/google-oauth-callback/index.ts"),
      "utf8",
    );
    const pushWebhook = fs.readFileSync(
      path.join(repoRoot, "supabase/functions/gmail-push-webhook/index.ts"),
      "utf8",
    );
    const gcpSetup = fs.readFileSync(
      path.join(repoRoot, "scripts/setup-gmail-oauth-gcp.sh"),
      "utf8",
    );
    const logoBytes = fs.readFileSync(path.join(repoRoot, "public/taskflow-oauth-logo.png"));

    // PNG signature check + Google OAuth logo 120x120 dimensions in IHDR chunk
    expect(logoBytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(logoBytes.readUInt32BE(16)).toBe(120);
    expect(logoBytes.readUInt32BE(20)).toBe(120);

    expect(nginx.includes("\r")).toBe(false);
    expect(nginx).toContain("location = /api/google/oauth/callback");
    expect(nginx).toContain("functions/v1/google-oauth-callback");
    expect(nginx).toContain("location = /api/google/gmail/webhook");
    expect(nginx).toContain("functions/v1/gmail-push-webhook");

    expect(config).toMatch(/\[functions\.email-sync\]\s+verify_jwt = false/);
    expect(config).toMatch(/\[functions\.gmail-push-webhook\]\s+verify_jwt = false/);
    expect(deploy.includes("\r")).toBe(false);
    expect(gcpSetup.includes("\r")).toBe(false);
    expect(gcpSetup).toContain("robust-solution-425310-t9");
    expect(gcpSetup).toContain("gmail-api-push@system.gserviceaccount.com");
    expect(deploy).toContain("20270102090000_gmail_connect_hardening_and_bg_sync.sql");
    expect(deploy).toContain("20270102140000_google_oauth_pkce_and_gmail_watch.sql");
    expect(deploy).toContain('"$fn" == "email-sync"');
    expect(deploy).toContain("gmail-push-webhook");
    expect(deploy).toContain("GOOGLE_OAUTH_CLIENT_ID");
    expect(deploy).toContain("GOOGLE_GMAIL_PUBSUB_TOPIC");
    expect(workflow).toContain("GOOGLE_OAUTH_CLIENT_ID");
    expect(workflow).toContain("GOOGLE_OAUTH_CLIENT_SECRET");
    expect(workflow).toContain("GOOGLE_GMAIL_PUBSUB_TOPIC");

    // PKCE S256 + atomic state consumption + fail-closed Pub/Sub webhook verification
    expect(oauthShared).toContain("generatePkcePair");
    expect(oauthShared).toContain("/api/google/oauth/callback");
    expect(oauthStart).toContain('authUrl.searchParams.set("code_challenge_method", "S256")');
    expect(oauthCb).toContain(".delete()");
    expect(oauthCb).toContain("exchangeCodeForTokens(code, stateRow.code_verifier ?? null)");
    expect(pushWebhook).toContain("constantTimeEqual");
    expect(pushWebhook).toContain("https://www.googleapis.com/oauth2/v3/certs");
  });

  it("renders public /about and /privacy pages with TaskFlow Pro branding and Google Limited Use scope disclosures", () => {
    const { unmount } = render(
      <MemoryRouter>
        <AboutPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("about-page")).toBeInTheDocument();
    expect(screen.getAllByText(/TaskFlow Pro/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/gmail\.send/i)).toBeInTheDocument();
    expect(screen.getByText(/Google API Services User Data Policy/i)).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter>
        <PrivacyPolicyPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("privacy-policy-page")).toBeInTheDocument();
    expect(screen.getByText(/Exact Google OAuth Scopes Requested/i)).toBeInTheDocument();
    expect(screen.getByText(/PKCE \(S256\)/i)).toBeInTheDocument();
  });
});

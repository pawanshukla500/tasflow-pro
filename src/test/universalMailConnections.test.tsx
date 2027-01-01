import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  EMAIL_PROVIDER_PRESETS,
  detectEmailProviderFromAddress,
  createLocalPreviewGmailAccount,
  composeAndSendEmail,
  createEmailAutomationRule,
  listEmailAutomationRules,
} from "@/lib/emailIntegration";
import { ConnectEmailAccountDialog } from "@/components/ConnectEmailAccountDialog";
import { ComposeEmailDialog } from "@/components/ComposeEmailDialog";

vi.mock("@/lib/googleIntegration", () => ({
  connectGoogle: vi.fn(),
  getGoogleOAuthStatus: vi.fn().mockResolvedValue({
    configured: false,
    missingSecrets: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"],
    redirectUri: "https://nekdjoquirhecmejuoba.supabase.co/functions/v1/google-oauth-callback",
    scopes: [],
    reachable: true,
  }),
}));

vi.mock("@/lib/edgeFunctions", () => ({
  invokeEdgeFunction: vi.fn().mockRejectedValue(new Error("offline test")),
}));

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe("Universal Mail Provider Auto-Detection", () => {
  it("detects Gmail, Outlook, Zoho, Yahoo, iCloud, Fastmail, and custom domains", () => {
    expect(detectEmailProviderFromAddress("alex@gmail.com")?.recommendedAuth).toBe("gmail_oauth");
    expect(detectEmailProviderFromAddress("sara@outlook.com")?.recommendedAuth).toBe("outlook_oauth");
    expect(detectEmailProviderFromAddress("ops@hotmail.com")?.imapHost).toBe("outlook.office365.com");
    expect(detectEmailProviderFromAddress("team@zoho.in")?.imapHost).toBe("imap.zoho.in");
    expect(detectEmailProviderFromAddress("team@zoho.com")?.smtpHost).toBe("smtp.zoho.com");
    expect(detectEmailProviderFromAddress("me@yahoo.com")?.imapHost).toBe("imap.mail.yahoo.com");
    expect(detectEmailProviderFromAddress("me@icloud.com")?.imapHost).toBe("imap.mail.me.com");
    expect(detectEmailProviderFromAddress("me@fastmail.com")?.imapHost).toBe("imap.fastmail.com");

    const custom = detectEmailProviderFromAddress("ceo@acme-corp.io");
    expect(custom?.providerId).toBe("custom_imap");
    expect(custom?.imapHost).toBe("imap.acme-corp.io");
    expect(custom?.smtpHost).toBe("smtp.acme-corp.io");
  });

  it("includes both Gmail OAuth and Outlook / Microsoft 365 OAuth in presets", () => {
    const ids = EMAIL_PROVIDER_PRESETS.map((p) => p.id);
    expect(ids).toContain("gmail_oauth");
    expect(ids).toContain("outlook_oauth");
    expect(ids).toContain("zoho_imap");
    expect(ids).toContain("yahoo_imap");
    expect(ids).toContain("icloud_imap");
    expect(ids).toContain("fastmail_imap");
    expect(ids).toContain("custom_imap");
  });
});

describe("Asana / Monday.com Connect Email Account Wizard", () => {
  it("renders 1-click Gmail and Outlook buttons and auto-detects Zoho IMAP/SMTP on email entry", async () => {
    const onConnectGmailOAuth = vi.fn().mockResolvedValue({ mode: "popup" });
    const onConnectOutlookOAuth = vi.fn().mockResolvedValue(undefined);
    const onConnectImap = vi.fn().mockResolvedValue({ id: "acc-1" });
    const onConnectPreviewMailbox = vi.fn().mockResolvedValue({ id: "acc-prev" });

    render(
      <ConnectEmailAccountDialog
        open={true}
        onOpenChange={vi.fn()}
        backendMode="local_preview"
        onConnectGmailOAuth={onConnectGmailOAuth}
        onConnectOutlookOAuth={onConnectOutlookOAuth}
        onConnectImap={onConnectImap}
        onConnectPreviewMailbox={onConnectPreviewMailbox}
      />,
    );

    expect(screen.getByTestId("connect-gmail-btn")).toBeInTheDocument();
    expect(screen.getByTestId("connect-outlook-btn")).toBeInTheDocument();

    const input = screen.getByTestId("quick-connect-email-input");
    fireEvent.change(input, { target: { value: "rahul@zoho.in" } });
    expect(screen.getByText(/Zoho Mail \(India\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("quick-detect-email-btn"));
    await waitFor(() => {
      expect(screen.getByLabelText(/App password/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/imap\.zoho\.in:993/)).toBeInTheDocument();
  });

  it("composes emails and manages automation rules cleanly in preview store", async () => {
    localStorage.clear();
    const { account } = createLocalPreviewGmailAccount(
      "founder@youthnic.shop",
      "user-1",
      "Founder Outlook",
      "outlook_oauth",
    );
    expect(account.provider).toBe("outlook_oauth");

    const sent = await composeAndSendEmail(
      {
        accountId: account.id,
        to: "partner@vendor.com",
        subject: "Dispatch schedule",
        body: "Please confirm tomorrow's shipment.",
      },
      "local_preview",
      "user-1",
    );
    expect(sent?.folder).toBe("sent");
    expect(sent?.subject).toBe("Dispatch schedule");

    const rule = await createEmailAutomationRule(
      {
        name: "Urgent SLA",
        matchSubject: "SLA",
        defaultPriority: "urgent",
      },
      "local_preview",
      "user-1",
    );
    const rules = await listEmailAutomationRules("local_preview");
    expect(rules.some((r) => r.id === rule.id)).toBe(true);

    const onSend = vi.fn().mockResolvedValue(sent);
    render(
      <ComposeEmailDialog
        open={true}
        onOpenChange={vi.fn()}
        accounts={[account]}
        onSend={onSend}
      />,
    );
    expect(screen.getByTestId("compose-email-dialog")).toBeInTheDocument();
  });
});

describe("Mail Edge Functions & Deploy Script Contract", () => {
  const repoRoot = path.resolve(__dirname, "../..");

  it("has zero missing relative exports across all mail/OAuth edge functions", () => {
    const dirs = [
      "supabase/functions/email-account-connect",
      "supabase/functions/email-sync",
      "supabase/functions/email-send-reply",
      "supabase/functions/google-oauth-start",
      "supabase/functions/google-oauth-callback",
      "supabase/functions/microsoft-oauth-start",
      "supabase/functions/microsoft-oauth-callback",
    ];
    const files: string[] = [];
    for (const d of dirs) {
      const fullDir = path.join(repoRoot, d);
      for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".ts")) {
          files.push(path.join(fullDir, entry.name));
        }
      }
    }

    const missing: Array<{ file: string; target: string; name?: string; issue: string }> = [];
    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      const re = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(src))) {
        if (/^import\s+type\s+\{/.test(match[0])) continue;
        const names = match[1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .filter((s) => !s.startsWith("type "))
          .map((s) => s.split(/\s+as\s+/)[0].trim());
        const target = path.resolve(path.dirname(file), match[2]);
        if (!fs.existsSync(target)) {
          missing.push({ file, target, issue: "FILE_NOT_FOUND" });
          continue;
        }
        const tsrc = fs.readFileSync(target, "utf8");
        for (const name of names) {
          const expRe = new RegExp(
            `export\\s+(?:async\\s+)?(?:function|const|let|var|class|enum)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`,
          );
          if (!expRe.test(tsrc)) {
            missing.push({ file, target, name, issue: "MISSING_EXPORT" });
          }
        }
      }
    }

    expect(files.length).toBeGreaterThanOrEqual(7);
    expect(missing).toEqual([]);
  });

  it("deploys all mail/OAuth edge functions and repairs blocking remote migrations", () => {
    const deploy = fs.readFileSync(path.join(repoRoot, "scripts/deploy-supabase.sh"), "utf8");
    const config = fs.readFileSync(path.join(repoRoot, "supabase/config.toml"), "utf8");

    expect(deploy.includes("\r")).toBe(false);
    expect(deploy).toContain("20261020145648");
    expect(deploy).toContain("20261021073148");
    expect(deploy).toContain("20261021083922");
    expect(deploy).toContain("microsoft-oauth-start");
    expect(deploy).toContain("microsoft-oauth-callback");
    expect(deploy).toContain("email-send-reply");
    expect(deploy).toContain("--no-verify-jwt");
    expect(config).toContain("[functions.microsoft-oauth-callback]");
  });
});

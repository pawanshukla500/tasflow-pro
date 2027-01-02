import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Lock, Mail, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";

const EFFECTIVE_DATE = "31 December 2026";

/**
 * Public Privacy Policy page (no auth required) — designed for both workspace users
 * and Google Cloud OAuth 2.0 Verification (including Google API Limited Use Disclosure).
 */
export default function PrivacyPolicyPage() {
  const navigate = useNavigate();

  return (
    <div
      className="min-h-screen bg-background text-foreground flex flex-col"
      data-testid="privacy-policy-page"
    >
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/login"))}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back</span>
          </button>
          <span className="h-4 w-px bg-border" aria-hidden="true" />
          <Link to="/login" className="inline-flex items-center gap-2 min-w-0">
            <BrandLogo size="sm" tone="auto" alt="TaskFlow Pro" />
            <span className="text-sm font-semibold text-foreground truncate">TaskFlow Pro</span>
          </Link>
        </div>

        <nav className="flex items-center gap-4 text-xs">
          <Link
            to="/about"
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            About
          </Link>
          <span className="font-semibold text-primary">Privacy Policy</span>
          <Link
            to="/terms"
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            Terms of Use
          </Link>
        </nav>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-8 py-10 space-y-8">
        <div className="space-y-2 border-b border-border pb-6">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 text-primary px-2.5 py-1 text-[11px] font-medium">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Effective {EFFECTIVE_DATE}</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Privacy Policy
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            TaskFlow Pro (operated by Youthnic / VB Exports) respects your privacy and protects
            workspace data, authentication credentials, and connected Google account information.
          </p>
        </div>

        {/* Highlight box for Google OAuth Limited Use */}
        <section className="huly-panel p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Lock className="h-4 w-4 text-primary shrink-0" />
            <h2>Google API Services User Data Policy (Limited Use Disclosure)</h2>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            TaskFlow Pro’s use and transfer to any other app of information received from Google
            APIs adheres to the{" "}
            <strong className="text-foreground">Google API Services User Data Policy</strong>,
            including the Limited Use requirements. Specifically:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-muted-foreground leading-relaxed">
            <li>
              Gmail and Google Calendar data is accessed solely to sync your inbox messages, send
              replies you explicitly compose, convert emails into tasks at your request, and display
              calendar meetings inside your workspace.
            </li>
            <li>
              We never sell Google user data, never use Gmail or Calendar content for advertising,
              and never use Google Workspace API data to develop, improve, or train generalized AI
              or machine learning models.
            </li>
            <li>
              Human access to connected email content is prohibited except when strictly required
              for security incident investigation, legal compliance, or with your explicit written
              consent for troubleshooting.
            </li>
          </ul>
          <div className="pt-2 border-t border-border/70 space-y-1.5">
            <p className="text-xs font-semibold text-foreground">
              Exact Google OAuth Scopes Requested (Opt-In After Sign-In):
            </p>
            <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground leading-relaxed">
              <li>
                <code className="font-mono text-[11px] text-foreground">openid, email, profile</code>{" "}
                — verify your connected Google email address and display name.
              </li>
              <li>
                <code className="font-mono text-[11px] text-foreground">gmail.readonly</code> — sync
                incoming and sent messages into your private TaskFlow Inbox.
              </li>
              <li>
                <code className="font-mono text-[11px] text-foreground">gmail.modify</code> — keep
                read/unread, star, and archive actions synchronized with Gmail.
              </li>
              <li>
                <code className="font-mono text-[11px] text-foreground">gmail.send</code> — send
                replies and messages that you explicitly write and submit inside TaskFlow Pro.
              </li>
              <li>
                <code className="font-mono text-[11px] text-foreground">calendar.readonly</code>{" "}
                (optional) — display Google Calendar events in your TaskFlow Calendar when enabled.
              </li>
            </ul>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-base font-semibold text-foreground">1. Information We Collect</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
            <li>
              <strong className="text-foreground">Account &amp; Sign-In Information:</strong> Name,
              work email address, profile photo, role, department, and optional mobile number
              provided directly or via Google Sign-In (Firebase Authentication).
            </li>
            <li>
              <strong className="text-foreground">Workspace &amp; Operational Data:</strong>{" "}
              Projects (P0 to P3 tiers, statuses), tasks, comments, workflows, time-blocking slots,
              attachments, and performance metrics created within your organization.
            </li>
            <li>
              <strong className="text-foreground">Optional Connected Mail &amp; Calendar Data:</strong>{" "}
              When you choose to connect Gmail (OAuth 2.0), IMAP/SMTP, or Google Calendar, we store
              your encrypted OAuth tokens and synced message headers/bodies strictly under your user
              account.
            </li>
            <li>
              <strong className="text-foreground">AI &amp; MCP Connector Tokens:</strong> SHA-256
              hashed Personal Access Tokens and OAuth 2.1 access/refresh tokens you explicitly
              approve for ChatGPT, Claude, Grok, Cursor, or coding agents.
            </li>
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-base font-semibold text-foreground">2. Security &amp; Data Isolation</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Every organization and user account is protected by PostgreSQL Row-Level Security (RLS).
            Connected email accounts (<code className="font-mono text-xs">user_email_accounts</code>)
            and synced emails (<code className="font-mono text-xs">inbox_emails</code>) are isolated
            per <code className="font-mono text-xs">auth.uid()</code> so teammates and workspace
            administrators cannot read your private inbox. OAuth refresh and access tokens are
            encrypted server-side using AES-256-GCM before database storage, OAuth authorization
            flows enforce RFC 7636 PKCE (S256) and atomic single-use CSRF state tokens, and
            column-scoped PostgreSQL grants prevent encrypted token columns from ever being queried
            by browser clients.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="text-base font-semibold text-foreground">
            3. Retention, Export &amp; Revoking Access
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            You retain full control over your connected accounts and data:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
            <li>
              <strong className="text-foreground">Disconnect Gmail or Calendar:</strong> Open{" "}
              <em>MCP &amp; Integrations → Email &amp; Calendar Sync</em> and click Disconnect at
              any time. Stored tokens and synced local copies are deleted immediately.
            </li>
            <li>
              <strong className="text-foreground">Revoke from Google:</strong> You can also revoke
              TaskFlow Pro’s access directly inside your Google Account permissions page.
            </li>
            <li>
              <strong className="text-foreground">Revoke MCP AI Agents:</strong> Revoke any OAuth
              2.1 app or Bearer token in one click under <em>MCP &amp; Integrations</em>.
            </li>
            <li>
              <strong className="text-foreground">Account Deletion &amp; Data Export:</strong>{" "}
              Export tasks via Settings or request full account removal through your organization
              administrator.
            </li>
          </ul>
        </section>

        <section className="space-y-2 border-t border-border pt-6">
          <h2 className="text-base font-semibold text-foreground">4. Contact Us</h2>
          <p className="text-sm text-muted-foreground leading-relaxed flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary shrink-0" />
            <span>
              Privacy questions or data deletion requests:{" "}
              <a
                href="mailto:support@youthnic.shop"
                className="text-primary font-medium hover:underline"
              >
                support@youthnic.shop
              </a>
            </span>
          </p>
        </section>
      </main>
    </div>
  );
}

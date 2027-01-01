import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, FileText } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";

const EFFECTIVE_DATE = "31 December 2026";

/**
 * Public Terms of Use page (no auth required) — linked from Login, Email footers,
 * and Google Cloud OAuth Consent Screen.
 */
export default function TermsOfServicePage() {
  const navigate = useNavigate();

  return (
    <div
      className="min-h-screen bg-background text-foreground flex flex-col"
      data-testid="terms-of-service-page"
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
            to="/privacy"
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            Privacy Policy
          </Link>
          <span className="font-semibold text-primary">Terms of Use</span>
        </nav>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-8 py-10 space-y-8">
        <div className="space-y-2 border-b border-border pb-6">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 text-primary px-2.5 py-1 text-[11px] font-medium">
            <FileText className="h-3.5 w-3.5" />
            <span>Effective {EFFECTIVE_DATE}</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Terms of Use
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            These Terms govern your access to and use of TaskFlow Pro, operated by Youthnic (VB
            Exports), including workspace project management, team planning, email sync, and MCP
            integrations.
          </p>
        </div>

        <section className="space-y-2.5">
          <h2 className="text-base font-semibold text-foreground">
            1. Workspace Accounts &amp; Organization Roles
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            When you create an organization workspace or sign in via email/password or Google
            Sign-In, you are responsible for maintaining the security of your credentials and for
            actions performed under your account. Organization administrators (Managing Directors
            and System Admins) manage user provisioning, department scopes, and workspace roles.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="text-base font-semibold text-foreground">
            2. Connected Services (Google, Email &amp; MCP AI Clients)
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            TaskFlow Pro allows you to optionally connect external services including Google
            Sign-In, Gmail, Google Calendar, IMAP/SMTP mailboxes, WhatsApp notifications, and MCP
            clients (ChatGPT, Claude, Grok, Cursor, Claude Code, Antigravity). Any MCP OAuth 2.1
            token or Personal Access Token inherits your exact workspace permissions and Row-Level
            Security boundaries. You may revoke connected accounts or tokens at any time from{" "}
            <em>MCP &amp; Integrations</em>.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="text-base font-semibold text-foreground">
            3. Customer Data Ownership &amp; Acceptable Use
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Your organization retains full ownership of all tasks, projects, workflows, documents,
            and messages stored in TaskFlow Pro. You agree not to misuse the platform, attempt to
            bypass tenant isolation or access controls, distribute malware, or send unsolicited
            bulk messages through connected email or notification channels.
          </p>
        </section>

        <section className="space-y-2.5">
          <h2 className="text-base font-semibold text-foreground">
            4. Automated Notifications &amp; Reports
          </h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            TaskFlow Pro dispatches transactional notifications (task assignments, due reminders,
            morning digests, and Friday management reports) according to each member’s notification
            preferences. Users can adjust or opt out of non-essential digests at any time in
            Settings.
          </p>
        </section>

        <section className="space-y-2.5 border-t border-border pt-6">
          <h2 className="text-base font-semibold text-foreground">5. Contact</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Questions about these Terms or your workspace subscription can be directed to{" "}
            <a
              href="mailto:support@youthnic.shop"
              className="text-primary font-medium hover:underline"
            >
              support@youthnic.shop
            </a>
            . See also our{" "}
            <Link to="/privacy" className="text-primary font-medium hover:underline">
              Privacy Policy
            </Link>
            .
          </p>
        </section>
      </main>
    </div>
  );
}

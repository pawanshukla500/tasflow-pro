import { Link } from "react-router-dom";
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Reply,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { Button } from "@/components/ui/button";

const GMAIL_SCOPES = [
  {
    scope: "openid · email · profile",
    purpose: "Identify the connected Google account address and display name in your workspace.",
  },
  {
    scope: "https://www.googleapis.com/auth/gmail.readonly",
    purpose: "Sync incoming and sent emails into your private TaskFlow Inbox so you can read them in context.",
  },
  {
    scope: "https://www.googleapis.com/auth/gmail.modify",
    purpose: "Keep read/unread, starred, and archived states synchronized between TaskFlow Inbox and Gmail.",
  },
  {
    scope: "https://www.googleapis.com/auth/gmail.send",
    purpose: "Send in-thread email replies and messages you explicitly compose inside TaskFlow Pro.",
  },
  {
    scope: "https://www.googleapis.com/auth/calendar.readonly (optional)",
    purpose: "Display your Google Calendar schedule alongside team tasks when you enable Calendar Sync.",
  },
] as const;

/**
 * Public App Homepage & Google OAuth Verification Overview (no authentication required).
 * Clearly presents TaskFlow Pro's branding, product purpose, opt-in Gmail integration workflow,
 * exact Google API scopes, security architecture, and Limited Use compliance.
 */
export default function AboutPage() {
  return (
    <div
      className="min-h-screen bg-background text-foreground flex flex-col"
      data-testid="about-page"
    >
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
        <Link to="/about" className="inline-flex items-center gap-2.5 min-w-0">
          <BrandLogo size="sm" tone="auto" alt="TaskFlow Pro" />
          <span className="text-sm font-semibold tracking-tight text-foreground truncate">
            TaskFlow Pro
          </span>
        </Link>

        <nav className="flex items-center gap-3 sm:gap-4 text-xs shrink-0">
          <Link
            to="/privacy"
            className="hidden sm:inline text-muted-foreground hover:text-foreground transition-colors"
          >
            Privacy Policy
          </Link>
          <Link
            to="/terms"
            className="hidden sm:inline text-muted-foreground hover:text-foreground transition-colors"
          >
            Terms of Use
          </Link>
          <Button asChild size="sm" className="h-8 px-3 text-xs shrink-0">
            <Link to="/login">
              <span>Sign in</span>
              <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Link>
          </Button>
        </nav>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-8 py-10 space-y-10">
        {/* Hero */}
        <section className="space-y-4 border-b border-border pb-8">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
            <span>Workspace Task Management &amp; Private Gmail Sync</span>
          </div>
          <div className="flex items-center gap-3.5">
            <img
              src="/taskflow-oauth-logo.png"
              alt="TaskFlow Pro app icon"
              width={56}
              height={56}
              className="h-14 w-14 rounded-xl shrink-0 shadow-sm"
            />
            <div className="space-y-1">
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
                TaskFlow Pro
              </h1>
              <p className="text-sm text-muted-foreground">
                Project tracking, team workflows, unified inbox, and direct Gmail-to-task scheduling.
              </p>
            </div>
          </div>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
            TaskFlow Pro (operated by Youthnic / VB Exports at{" "}
            <span className="font-mono text-xs text-foreground">task.youthnic.shop</span>) helps
            teams organize projects, Kanban boards, workflows, and daily operations. After signing
            in, any member may optionally connect their own Gmail or Google Workspace mailbox to
            sync emails privately, turn emails into scheduled tasks, and send in-thread replies
            without leaving the app.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button asChild size="sm" className="h-9 px-4 text-xs">
              <Link to="/login">
                <span>Open TaskFlow Pro</span>
                <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="h-9 px-4 text-xs">
              <Link to="/privacy">Read Privacy &amp; Google Data Policy</Link>
            </Button>
          </div>
        </section>

        {/* Core after-login Gmail capabilities */}
        <section className="space-y-4">
          <h2 className="text-base font-semibold text-foreground">
            What You Can Do With Connected Gmail
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="huly-panel p-4 space-y-2">
              <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                <Mail className="h-4 w-4" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">Private Unified Inbox</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Connect one or more Gmail or Google Workspace accounts after sign-in. Messages sync
                incrementally into your personal Inbox view, isolated strictly to your user ID.
              </p>
            </div>
            <div className="huly-panel p-4 space-y-2">
              <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                <CalendarClock className="h-4 w-4" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">Schedule Tasks From Email</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Convert any incoming email into a tracked TaskFlow task with due date, time,
                priority, project, and assignee — while keeping the email linked to the task.
              </p>
            </div>
            <div className="huly-panel p-4 space-y-2">
              <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                <Reply className="h-4 w-4" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">In-App Threaded Replies</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Reply or Reply All directly from inside TaskFlow Pro with proper RFC 5322 email
                threading (<code className="font-mono text-[11px]">In-Reply-To</code> and{" "}
                <code className="font-mono text-[11px]">References</code>) and live thread history.
              </p>
            </div>
          </div>
        </section>

        {/* Exact Google API Scopes */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-foreground">
            Google API Permissions &amp; Why They Are Requested
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            Google permissions are strictly opt-in and only requested when you click{" "}
            <strong className="text-foreground">Connect Gmail</strong> inside your workspace:
          </p>
          <div className="rounded-lg border border-border overflow-hidden divide-y divide-border bg-card">
            {GMAIL_SCOPES.map((item) => (
              <div
                key={item.scope}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-6"
              >
                <code className="font-mono text-[11px] text-primary break-words sm:whitespace-nowrap sm:shrink-0">
                  {item.scope}
                </code>
                <span className="text-xs text-muted-foreground sm:text-right">{item.purpose}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Security & Google Limited Use Compliance */}
        <section className="huly-panel p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Lock className="h-4 w-4 text-primary shrink-0" />
            <h2>Security Controls &amp; Google API Limited Use Compliance</h2>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            TaskFlow Pro’s use and transfer to any other app of information received from Google
            APIs adheres to the{" "}
            <strong className="text-foreground">Google API Services User Data Policy</strong>,
            including the Limited Use requirements. We never sell Google data, never serve ads
            from email content, and never train AI/ML models on Gmail or Calendar data.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="rounded-md border border-border/80 bg-background/60 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <KeyRound className="h-3.5 w-3.5 text-primary" />
                <span>OAuth 2.0 + PKCE S256</span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Single-use CSRF state + SHA-256 PKCE verification; tokens are AES-256-GCM encrypted
                server-side and never returned to browsers.
              </p>
            </div>
            <div className="rounded-md border border-border/80 bg-background/60 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                <span>Strict Per-User Isolation</span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                PostgreSQL Row-Level Security (<code className="font-mono">auth.uid() = user_id</code>)
                and column-scoped grants prevent anyone else—including admins—from reading your
                private mailbox.
              </p>
            </div>
            <div className="rounded-md border border-border/80 bg-background/60 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Unplug className="h-3.5 w-3.5 text-primary" />
                <span>1-Click Disconnect &amp; Revoke</span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Disconnect any Gmail mailbox or Google Calendar anytime inside{" "}
                <em>MCP &amp; Integrations → Email &amp; Calendar</em> to revoke its Google OAuth
                token and immediately delete that connection’s synced messages or calendar events.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border px-4 sm:px-8 py-5 text-center text-xs text-muted-foreground flex flex-wrap items-center justify-center gap-3">
        <span>© {new Date().getFullYear()} TaskFlow Pro · Youthnic / VB Exports</span>
        <span aria-hidden="true">·</span>
        <Link to="/privacy" className="hover:text-foreground transition-colors">
          Privacy Policy
        </Link>
        <span aria-hidden="true">·</span>
        <Link to="/terms" className="hover:text-foreground transition-colors">
          Terms of Use
        </Link>
        <span aria-hidden="true">·</span>
        <a
          href="mailto:support@youthnic.shop"
          className="text-primary hover:underline"
        >
          support@youthnic.shop
        </a>
      </footer>
    </div>
  );
}

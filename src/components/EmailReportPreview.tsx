import { useState } from "react";
import { BarChart3, CalendarDays, CheckCircle2, Mail } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { BrandLogo } from "@/components/BrandLogo";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { cn } from "@/lib/utils";

type ReportTemplateId = "weekly" | "daily" | "assigned" | "welcome";

interface DayPoint {
  dateLabel: string;
  primary: number;
  secondary?: number;
  overdue?: number;
}

const WEEKLY_TREND: DayPoint[] = [
  { dateLabel: "25 Dec", primary: 6, secondary: 5 },
  { dateLabel: "26 Dec", primary: 4, secondary: 4 },
  { dateLabel: "27 Dec", primary: 8, secondary: 6, overdue: 1 },
  { dateLabel: "28 Dec", primary: 7, secondary: 8 },
  { dateLabel: "29 Dec", primary: 5, secondary: 6 },
  { dateLabel: "30 Dec", primary: 9, secondary: 7, overdue: 1 },
  { dateLabel: "31 Dec", primary: 6, secondary: 8 },
];

const DAILY_DUE_TREND: DayPoint[] = [
  { dateLabel: "31 Dec", primary: 2 },
  { dateLabel: "1 Jan", primary: 3 },
  { dateLabel: "2 Jan", primary: 4 },
  { dateLabel: "3 Jan", primary: 2 },
  { dateLabel: "4 Jan", primary: 1 },
  { dateLabel: "5 Jan", primary: 2 },
  { dateLabel: "6 Jan", primary: 1 },
];

const DEPARTMENTS = [
  { name: "Operations", completionPct: 82, open: 8, overdue: 1, doneThisWeek: 11 },
  { name: "Exports & Fulfillment", completionPct: 68, open: 12, overdue: 3, doneThisWeek: 8 },
  { name: "Finance & Accounts", completionPct: 91, open: 4, overdue: 0, doneThisWeek: 9 },
];

const PRIORITY_TIERS = [
  { label: "P0 Critical", count: 3, pct: 13, barClass: "bg-destructive", pillClass: "huly-pill-p0" },
  { label: "P1 High", count: 7, pct: 29, barClass: "bg-warning", pillClass: "huly-pill-p1" },
  { label: "P2 Standard", count: 10, pct: 42, barClass: "bg-primary", pillClass: "huly-pill-p2" },
  { label: "P3 Low", count: 4, pct: 16, barClass: "bg-muted-foreground", pillClass: "huly-pill-p3" },
];

function EmailBarChart({
  title,
  subtitle,
  days,
  primaryLabel,
  secondaryLabel,
}: {
  title: string;
  subtitle: string;
  days: DayPoint[];
  primaryLabel: string;
  secondaryLabel?: string;
}) {
  const hasSecondary = Boolean(secondaryLabel);
  const maxVal = Math.max(1, ...days.flatMap((d) => [d.primary, d.secondary || 0]));
  const totalPrimary = days.reduce((s, d) => s + d.primary, 0);
  const totalSecondary = days.reduce((s, d) => s + (d.secondary || 0), 0);

  return (
    <div className="rounded-lg border border-border bg-background p-4 space-y-3">
      <div>
        <h4 className="text-[13px] font-semibold text-foreground">{title}</h4>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-primary" />
          {primaryLabel} (
          <span className="font-mono-num text-foreground font-medium">{totalPrimary}</span>)
        </span>
        {hasSecondary && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-success" />
            {secondaryLabel} (
            <span className="font-mono-num text-foreground font-medium">{totalSecondary}</span>)
          </span>
        )}
      </div>
      <div className="grid grid-cols-7 gap-2 pt-1">
        {days.map((d) => {
          const pH = d.primary > 0 ? Math.max(8, Math.round((d.primary / maxVal) * 84)) : 3;
          const sVal = d.secondary ?? 0;
          const sH = sVal > 0 ? Math.max(8, Math.round((sVal / maxVal) * 84)) : 3;
          return (
            <div key={d.dateLabel} className="flex flex-col items-center">
              <div className="h-[104px] w-full flex items-end justify-center gap-1 border-b border-border/70 pb-0.5">
                <div className="flex flex-col items-center">
                  <span className="text-[10px] font-mono-num text-muted-foreground mb-1">
                    {d.primary}
                  </span>
                  <div
                    className={cn(
                      "rounded-t-xs transition-opacity",
                      hasSecondary ? "w-3.5" : "w-5",
                      d.primary > 0 ? "bg-primary" : "bg-muted",
                    )}
                    style={{ height: `${pH}px` }}
                  />
                </div>
                {hasSecondary && (
                  <div className="flex flex-col items-center">
                    <span className="text-[10px] font-mono-num text-success mb-1">{sVal}</span>
                    <div
                      className={cn(
                        "w-3.5 rounded-t-xs transition-opacity",
                        sVal > 0 ? "bg-success" : "bg-muted",
                      )}
                      style={{ height: `${sH}px` }}
                    />
                  </div>
                )}
              </div>
              <span className="text-[10px] text-muted-foreground mt-1.5 font-mono-num whitespace-nowrap">
                {d.dateLabel}
              </span>
              {d.overdue ? (
                <span className="text-[9px] font-semibold text-destructive">{d.overdue} late</span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Interactive preview of the Huly-styled Obsidian + Cobalt React Email templates
 * with date-wise vertical bar charts, P0 to P3 priority distribution, and onboarding emails.
 */
export function EmailReportPreview() {
  const [selected, setSelected] = useState<ReportTemplateId>("weekly");

  const headerMeta: Record<
    ReportTemplateId,
    { schedule: string; title: string; subtitle: string; cta: string }
  > = {
    weekly: {
      schedule: "Fridays 09:00 IST",
      title: "Weekly Management Overview",
      subtitle: "Date-wise activity, P0 to P3 priorities, and department execution health",
      cta: "Open Leadership Reports",
    },
    daily: {
      schedule: "Mon to Sat 09:30 IST",
      title: "Morning Task Briefing",
      subtitle: "Your overdue, due soon, and upcoming 7-day focus schedule",
      cta: "Open My Tasks",
    },
    assigned: {
      schedule: "Instant on assign",
      title: "New Issue Assigned",
      subtitle: "Marketplace Fulfillment SLA (OPS-367)",
      cta: "Inspect OPS-367",
    },
    welcome: {
      schedule: "On team invite",
      title: "Welcome to TaskFlow Pro",
      subtitle: "Sign in with Google or your workspace email to join your team",
      cta: "Sign in to Workspace",
    },
  };

  const active = headerMeta[selected];

  return (
    <div className="space-y-4" data-testid="email-report-preview">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary/12 border border-primary/20 flex items-center justify-center shrink-0 text-primary">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15px] font-semibold text-foreground">
                Huly-styled Email &amp; Report Templates
              </h2>
              <Badge variant="outline" className="text-[11px]">
                Obsidian + Cobalt · Gmail &amp; Outlook safe
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Shared shell in{" "}
              <code className="font-mono text-[11px]">_layout.tsx</code> automatically powers all 13
              transactional emails with IBM Plex typography and table-based charts.
            </p>
          </div>
        </div>
        <div
          className="inline-flex rounded-lg bg-muted p-1 border border-border shrink-0 overflow-x-auto"
          role="tablist"
        >
          {(
            [
              { id: "weekly", label: "Weekly report" },
              { id: "daily", label: "Daily digest" },
              { id: "assigned", label: "Task assigned" },
              { id: "welcome", label: "Welcome / SSO" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={selected === t.id}
              data-testid={`email-template-tab-${t.id}`}
              onClick={() => setSelected(t.id)}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                selected === t.id
                  ? "bg-card text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Rendered Huly Obsidian + Cobalt Email Shell Preview */}
      <div className="huly-panel overflow-hidden max-w-[660px]">
        {/* Huly Obsidian Header Bar with Cobalt Top Rule */}
        <div className="huly-login-card border-0 border-t-[3px] border-t-primary px-6 py-5 space-y-2.5">
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="h-8 w-8 rounded-md bg-auth-input border border-auth-border flex items-center justify-center">
                <BrandLogo size="sm" tone="onDark" alt="TaskFlow Pro" />
              </span>
              <div>
                <p className="text-sm font-semibold text-auth-ink leading-tight">TaskFlow Pro</p>
                <p className="text-[11px] text-auth-subtle">Youthnic (VB Exports)</p>
              </div>
            </div>
            <span className="rounded-full bg-auth-input border border-auth-border px-2.5 py-0.5 text-[10px] text-auth-muted font-mono-num">
              {active.schedule}
            </span>
          </div>
          <div className="relative z-10 pt-1">
            <h3 className="text-[17px] font-semibold text-auth-ink leading-snug">{active.title}</h3>
            <p className="text-xs text-auth-muted mt-0.5">{active.subtitle}</p>
          </div>
        </div>

        {/* Email Body */}
        <div className="p-5 sm:p-6 space-y-4">
          {selected === "weekly" && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: "Completion", value: "78%", tone: "text-primary" },
                  { label: "Open tasks", value: "24", tone: "text-foreground" },
                  { label: "Overdue", value: "4", tone: "text-destructive" },
                  { label: "Done this week", value: "44", tone: "text-success" },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-lg border border-border bg-background px-3 py-2.5 text-center"
                  >
                    <p className={cn("text-lg font-bold font-mono-num leading-tight", stat.tone)}>
                      {stat.value}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{stat.label}</p>
                  </div>
                ))}
              </div>

              <EmailBarChart
                title="Date-wise activity (last 7 days)"
                subtitle="Tasks created vs completed each day across the organization"
                days={WEEKLY_TREND}
                primaryLabel="Created"
                secondaryLabel="Completed"
              />

              <div className="rounded-lg border border-border bg-background p-4 space-y-2.5">
                <h4 className="text-[13px] font-semibold text-foreground">
                  Open work by priority (P0 to P3)
                </h4>
                <div className="space-y-2">
                  {PRIORITY_TIERS.map((tier) => (
                    <div key={tier.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            tier.pillClass,
                          )}
                        >
                          {tier.label}
                        </span>
                        <span className="font-mono-num text-muted-foreground">
                          {tier.count} ({tier.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className={cn("h-full rounded-full", tier.barClass)}
                          style={{ width: `${tier.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-border bg-background divide-y divide-border/60">
                <div className="px-4 py-2.5 text-[13px] font-semibold text-foreground">
                  Department-wise completion
                </div>
                {DEPARTMENTS.map((d) => (
                  <div key={d.name} className="px-4 py-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-foreground">{d.name}</span>
                      <span className="font-mono-num font-semibold text-primary">
                        {d.completionPct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${d.completionPct}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-mono-num">{d.open}</span> open,{" "}
                      <span className="font-mono-num">{d.overdue}</span> overdue,{" "}
                      <span className="font-mono-num">{d.doneThisWeek}</span> finished this week
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}

          {selected === "daily" && (
            <>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Good morning, Pawan. New assignments trigger instant alerts; this morning briefing
                keeps your due queue and focus time-blocks in one place.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: "Overdue", value: "1", tone: "text-destructive" },
                  { label: "Due soon", value: "3", tone: "text-warning" },
                  { label: "Pending", value: "4", tone: "text-primary" },
                  { label: "Workflows", value: "1", tone: "text-foreground" },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-lg border border-border bg-background px-3 py-2.5 text-center"
                  >
                    <p className={cn("text-lg font-bold font-mono-num leading-tight", stat.tone)}>
                      {stat.value}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{stat.label}</p>
                  </div>
                ))}
              </div>
              <EmailBarChart
                title="Upcoming schedule by date (next 7 days)"
                subtitle="Tasks due each day so you can block deep work slots"
                days={DAILY_DUE_TREND}
                primaryLabel="Due tasks"
              />
            </>
          )}

          {selected === "assigned" && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground leading-relaxed">
                Hi Meera, Pawan Shukla assigned you a P0 issue. Open it in TaskFlow Pro to review
                details, schedule a focus block, or reply directly.
              </p>
              <div className="rounded-lg border border-border bg-background divide-y divide-border/60 text-xs">
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Issue</span>
                  <span className="font-semibold text-foreground text-right">
                    OPS-367 · Enforce 24h Myntra dispatch cut-off alerts
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Priority</span>
                  <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold huly-pill-p0">
                    P0 Critical
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Due date</span>
                  <span className="font-mono-num text-foreground inline-flex items-center gap-1">
                    <CalendarDays className="h-3 w-3 text-muted-foreground" />
                    2 Jan 2027
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Channels fired</span>
                  <span className="text-success inline-flex items-center gap-1 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Email, WhatsApp (KwikEngage), In-App
                  </span>
                </div>
              </div>
            </div>
          )}

          {selected === "welcome" && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground leading-relaxed">
                Welcome to <strong className="text-foreground">Youthnic (VB Exports)</strong> on
                TaskFlow Pro. Your workspace account is ready. Sign in immediately with Google or
                use your workspace email credentials below.
              </p>
              <div className="rounded-lg border border-border bg-background divide-y divide-border/60 text-xs">
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Sign-in options</span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <AiBrandIcon brand="google" size={14} />
                    Google Sign-In + Email / Password
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Department &amp; Role</span>
                  <span className="font-medium text-foreground">Operations · Operations Lead</span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Included features</span>
                  <span className="text-muted-foreground text-right">
                    P0 to P3 Projects, Team Planner, Gmail OAuth Inbox, MCP
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Huly Pill CTA + Legal Footer */}
          <div className="pt-2 text-center">
            <span className="inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground px-6 py-2 text-xs font-semibold">
              {active.cta}
            </span>
          </div>

          <div className="border-t border-border pt-3 text-center text-[11px] text-muted-foreground flex items-center justify-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <Mail className="h-3 w-3" />
              Automated TaskFlow Pro digest
            </span>
            <span>Privacy Policy (/privacy)</span>
            <span>Terms of Use (/terms)</span>
          </div>
        </div>
      </div>
    </div>
  );
}

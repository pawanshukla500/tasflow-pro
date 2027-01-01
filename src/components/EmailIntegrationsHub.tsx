import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Mail,
  RefreshCw,
  Unplug,
  Plus,
  CheckCircle2,
  AlertCircle,
  PauseCircle,
  CalendarDays,
  Inbox,
  Server,
  Sparkles,
  ExternalLink,
  Send,
  Zap,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  EMAIL_PROVIDER_PRESETS,
  isGmailReauthRequiredError,
  needsGmailReconnect,
  type EmailAccount,
} from "@/lib/emailIntegration";
import type { GoogleConnection } from "@/lib/googleIntegration";
import type { UseEmailInboxResult } from "@/hooks/useEmailInbox";
import { useProjects } from "@/hooks/useProjects";
import { ComposeEmailDialog } from "@/components/ComposeEmailDialog";
import { formatDateIST } from "@/lib/time";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type FilterMode = "all" | "connected" | "available";

interface EmailIntegrationsHubProps {
  emailInbox: UseEmailInboxResult;
  onOpenConnectDialog: (presetId?: string) => void;
  googleConnection?: GoogleConnection | null;
  googleLoading?: boolean;
  googleSyncing?: boolean;
  googleDisconnecting?: boolean;
  onConnectGoogleCalendar?: () => Promise<void>;
  onSyncGoogleCalendar?: () => Promise<void>;
  onDisconnectGoogle?: () => Promise<void>;
}

/**
 * Asana / Monday.com-style Email & Calendar Integrations Hub.
 * Supports multi-account Gmail OAuth, Outlook / Microsoft 365 OAuth, any IMAP/SMTP server,
 * direct Compose & Reply, and Email-to-Task automation recipes.
 */
export function EmailIntegrationsHub({
  emailInbox,
  onOpenConnectDialog,
  googleConnection,
  googleLoading = false,
  googleSyncing = false,
  googleDisconnecting = false,
  onConnectGoogleCalendar,
  onSyncGoogleCalendar,
  onDisconnectGoogle,
}: EmailIntegrationsHubProps) {
  const navigate = useNavigate();
  const { projects } = useProjects();
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);
  const [reconnectingAccountId, setReconnectingAccountId] = useState<string | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<EmailAccount | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);

  // Email-to-Task Automation Rule form state (Monday.com / Asana recipe style)
  const [ruleName, setRuleName] = useState("");
  const [ruleFrom, setRuleFrom] = useState("");
  const [ruleSubject, setRuleSubject] = useState("");
  const [ruleProjectId, setRuleProjectId] = useState<string>("none");
  const [rulePriority, setRulePriority] = useState<"low" | "medium" | "high" | "urgent">("high");
  const [savingRule, setSavingRule] = useState(false);

  const handleReconnectGmail = async (account: EmailAccount) => {
    setReconnectingAccountId(account.id);
    try {
      const res = await emailInbox.connectGmailOAuth(
        `${window.location.origin}/integrations?section=email`,
        account.email_address,
        { isReconnect: true },
      );
      if (res.mode === "popup") {
        toast.success(`Reconnected ${account.email_address}. Syncing latest messages…`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reconnect Gmail");
    } finally {
      setReconnectingAccountId(null);
    }
  };

  const handleSyncOne = async (account: EmailAccount) => {
    setSyncingAccountId(account.id);
    try {
      const res = await emailInbox.syncNow(account.id);
      const accountResult = res.accounts?.find((a) => a.accountId === account.id);
      if (accountResult?.error) {
        if (
          account.provider === "gmail_oauth" &&
          (accountResult.errorCode === "GMAIL_REAUTH_REQUIRED" ||
            isGmailReauthRequiredError(accountResult.error))
        ) {
          toast.error(accountResult.error, {
            action: {
              label: "Reconnect Gmail",
              onClick: () => void handleReconnectGmail(account),
            },
          });
        } else {
          toast.error(accountResult.error);
        }
        return;
      }
      const taskNote =
        res.tasksCreated && res.tasksCreated > 0
          ? ` (${res.tasksCreated} task${res.tasksCreated === 1 ? "" : "s"} auto-created)`
          : "";
      toast.success(
        res.synced > 0
          ? `Synced ${res.synced} message${res.synced === 1 ? "" : "s"} from ${account.email_address}${taskNote}`
          : `${account.email_address} is up to date`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncingAccountId(null);
    }
  };

  const handleDisconnect = async (account: EmailAccount) => {
    try {
      await emailInbox.disconnect(account.id);
      toast.success(`Disconnected ${account.email_address}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect account");
    } finally {
      setPendingDisconnect(null);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleFrom.trim() && !ruleSubject.trim()) {
      toast.error("Add a sender filter or subject keyword so the rule knows which emails to match.");
      return;
    }
    setSavingRule(true);
    try {
      const fallbackName =
        ruleName.trim() ||
        (ruleSubject.trim()
          ? `Subject "${ruleSubject.trim()}" to Task`
          : `From "${ruleFrom.trim()}" to Task`);
      await emailInbox.createRule({
        name: fallbackName,
        matchFrom: ruleFrom.trim(),
        matchSubject: ruleSubject.trim(),
        projectId: ruleProjectId === "none" ? null : ruleProjectId,
        defaultPriority: rulePriority,
        autoAssignSelf: true,
      });
      setRuleName("");
      setRuleFrom("");
      setRuleSubject("");
      toast.success("Email-to-Task automation rule created");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save rule");
    } finally {
      setSavingRule(false);
    }
  };

  const renderProviderIcon = (provider: EmailAccount["provider"]) => {
    if (provider === "gmail_oauth") return <AiBrandIcon brand="google" size={18} />;
    if (provider === "outlook_oauth") return <AiBrandIcon brand="microsoft" size={18} />;
    return <Server className="h-4 w-4 text-primary" />;
  };

  const renderProviderSubtitle = (acc: EmailAccount) => {
    if (acc.provider === "gmail_oauth") {
      return acc.auth_mode === "firebase_popup"
        ? "Gmail · 1-Click Google session"
        : "Gmail OAuth 2.0 · Auto background sync";
    }
    if (acc.provider === "outlook_oauth") {
      return "Outlook / Microsoft 365 · Graph Delta sync";
    }
    return `IMAP · ${acc.imap_host || "custom"}:${acc.imap_port || 993}${acc.smtp_host ? " · SMTP enabled" : ""}`;
  };

  const renderStatusPill = (acc: EmailAccount) => {
    if (!acc.sync_enabled) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          <PauseCircle className="h-3 w-3" />
          Paused
        </span>
      );
    }
    if (needsGmailReconnect(acc)) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning-ink">
          <AlertCircle className="h-3 w-3" />
          Reconnect Gmail
        </span>
      );
    }
    if (acc.status === "error") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-destructive/12 px-2 py-0.5 text-[11px] font-medium text-destructive">
          <AlertCircle className="h-3 w-3" />
          Needs attention
        </span>
      );
    }
    if (acc.status === "syncing" || syncingAccountId === acc.id) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">
          <RefreshCw className="h-3 w-3 animate-spin" />
          Syncing
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-[11px] font-medium text-foreground">
        <CheckCircle2 className="h-3 w-3 text-success" />
        Connected
      </span>
    );
  };

  const showConnected = filterMode === "all" || filterMode === "connected";
  const showAvailable = filterMode === "all" || filterMode === "available";
  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-5" data-testid="email-integrations-hub">
      {/* Header + Filter switcher + Quick actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Email & Workspace Integrations</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Connect Gmail, Outlook / Microsoft 365, or any IMAP/SMTP mailbox to sync inbox, reply, compose, and automate tasks.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg bg-muted p-0.5 border border-border" role="tablist">
            {(["all", "connected", "available"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={filterMode === m}
                onClick={() => setFilterMode(m)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer",
                  filterMode === m
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {m}
              </button>
            ))}
          </div>
          {emailInbox.accounts.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs cursor-pointer"
              data-testid="hub-compose-email-btn"
              onClick={() => setComposeOpen(true)}
            >
              <Send className="h-3.5 w-3.5 mr-1" />
              Compose
            </Button>
          )}
          <Button
            size="sm"
            className="h-8 text-xs cursor-pointer"
            data-testid="hub-connect-email-btn"
            onClick={() => onOpenConnectDialog()}
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Connect mail
          </Button>
        </div>
      </div>

      {emailInbox.backendMode === "local_preview" && (
        <div className="rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 flex items-start gap-2.5 text-xs">
          <Sparkles className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <p className="text-muted-foreground leading-relaxed">
            <strong className="text-foreground">Preview mailbox store active:</strong> Connect a demo Gmail or Outlook account to test syncing, replying, composing, and email-to-task rules locally.
          </p>
        </div>
      )}

      {/* Connected Email Accounts Grid */}
      {showConnected && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="section-label">Connected Mailboxes ({emailInbox.accounts.length})</p>
            {emailInbox.accounts.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground cursor-pointer"
                disabled={emailInbox.syncing}
                onClick={async () => {
                  try {
                    const res = await emailInbox.syncNow();
                    toast.success(`Synced ${res.synced} message${res.synced === 1 ? "" : "s"}`);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Sync failed");
                  }
                }}
              >
                <RefreshCw className={cn("h-3.5 w-3.5 mr-1", emailInbox.syncing && "animate-spin")} />
                Sync all
              </Button>
            )}
          </div>

          {emailInbox.accounts.length === 0 ? (
            <div className="rounded-lg border border-dashed bg-muted/20 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-card border flex items-center justify-center shrink-0">
                  <Mail className="h-5 w-5 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Connect your first mailbox</p>
                  <p className="text-xs text-muted-foreground">
                    Link Gmail, Outlook / Microsoft 365, Zoho, or any work email in under 30 seconds.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs cursor-pointer"
                  onClick={() => onOpenConnectDialog("gmail_oauth")}
                >
                  <AiBrandIcon brand="google" size={14} className="mr-1.5" />
                  Gmail
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs cursor-pointer"
                  onClick={() => onOpenConnectDialog("outlook_oauth")}
                >
                  <AiBrandIcon brand="microsoft" size={14} className="mr-1.5" />
                  Outlook
                </Button>
                <Button
                  size="sm"
                  className="h-8 text-xs cursor-pointer"
                  onClick={() => onOpenConnectDialog()}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Any Email
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {emailInbox.accounts.map((acc) => (
                <div
                  key={acc.id}
                  data-testid={`email-account-card-${acc.email_address}`}
                  className="rounded-lg border bg-background/60 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="h-10 w-10 rounded-lg bg-card border flex items-center justify-center shrink-0">
                        {renderProviderIcon(acc.provider)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-foreground truncate">
                            {acc.display_name || acc.email_address}
                          </p>
                          {renderStatusPill(acc)}
                        </div>
                        <p className="text-xs text-muted-foreground truncate font-mono mt-0.5">
                          {acc.email_address}
                        </p>
                        <p className="text-[11px] text-muted-foreground mt-1">
                          {renderProviderSubtitle(acc)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-muted-foreground">Auto</span>
                      <Switch
                        checked={acc.sync_enabled}
                        onCheckedChange={(checked) => {
                          void emailInbox.toggleSync(acc.id, checked).catch((err) => {
                            toast.error(err instanceof Error ? err.message : "Could not update sync");
                          });
                        }}
                        aria-label={`Toggle sync for ${acc.email_address}`}
                      />
                    </div>
                  </div>

                  {acc.last_error && (
                    <div className="rounded-md bg-destructive/10 border border-destructive/20 px-2.5 py-1.5 text-[11px] text-destructive">
                      {acc.last_error}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t text-[11px] text-muted-foreground flex-wrap">
                    <div className="font-mono-num">
                      <span>{acc.synced_count} synced</span>
                      {" · "}
                      <span>
                        {acc.last_synced_at
                          ? formatDateIST(acc.last_synced_at, {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "Never synced"}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {needsGmailReconnect(acc) && (
                        <Button
                          size="sm"
                          className="h-7 px-2.5 text-xs cursor-pointer"
                          data-testid={`reconnect-gmail-btn-${acc.email_address}`}
                          onClick={() => void handleReconnectGmail(acc)}
                          disabled={reconnectingAccountId === acc.id}
                        >
                          <span className="h-4 w-4 rounded-full bg-white flex items-center justify-center mr-1.5 shrink-0">
                            <AiBrandIcon brand="google" size={11} />
                          </span>
                          {reconnectingAccountId === acc.id ? "Reconnecting…" : "Reconnect Gmail"}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs cursor-pointer"
                        onClick={() => void handleSyncOne(acc)}
                        disabled={syncingAccountId === acc.id || emailInbox.syncing}
                      >
                        <RefreshCw
                          className={cn(
                            "h-3 w-3 mr-1",
                            syncingAccountId === acc.id && "animate-spin",
                          )}
                        />
                        Sync
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs cursor-pointer"
                        onClick={() => navigate("/inbox")}
                      >
                        <Inbox className="h-3 w-3 mr-1" />
                        Inbox
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive cursor-pointer"
                        title="Disconnect account"
                        aria-label={`Disconnect ${acc.email_address}`}
                        onClick={() => setPendingDisconnect(acc)}
                      >
                        <Unplug className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Asana / Monday.com Email-to-Task Automation Recipes */}
          <div className="rounded-lg border bg-background/60 p-4 space-y-3" data-testid="email-automation-rules">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="h-7 w-7 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <Zap className="h-3.5 w-3.5" />
                </span>
                <div>
                  <h3 className="text-xs font-semibold text-foreground">
                    Email-to-Task Automation Rules
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Automatically turn matching incoming emails into assigned TaskFlow tasks (like Asana & Monday.com recipes).
                  </p>
                </div>
              </div>
              <Badge variant="outline" className="text-[10px]">
                {emailInbox.rules.filter((r) => r.enabled).length} active
              </Badge>
            </div>

            <form
              onSubmit={handleCreateRule}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.2fr_1.1fr_0.8fr_auto] gap-2 items-end rounded-md border border-border/70 bg-muted/25 p-3"
            >
              <div className="space-y-1">
                <Label htmlFor="rule-from" className="text-[11px]">
                  When sender contains
                </Label>
                <Input
                  id="rule-from"
                  value={ruleFrom}
                  onChange={(e) => setRuleFrom(e.target.value)}
                  placeholder="@client.com or finance@"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rule-subject" className="text-[11px]">
                  And / or subject contains
                </Label>
                <Input
                  id="rule-subject"
                  value={ruleSubject}
                  onChange={(e) => setRuleSubject(e.target.value)}
                  placeholder="Invoice, Urgent, SLA"
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rule-project" className="text-[11px]">
                  Create task in project
                </Label>
                <Select value={ruleProjectId} onValueChange={setRuleProjectId}>
                  <SelectTrigger id="rule-project" className="h-8 text-xs bg-background">
                    <SelectValue placeholder="General / No project" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">General (My Tasks)</SelectItem>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="rule-priority" className="text-[11px]">
                  Priority
                </Label>
                <Select
                  value={rulePriority}
                  onValueChange={(v) => setRulePriority(v as "low" | "medium" | "high" | "urgent")}
                >
                  <SelectTrigger id="rule-priority" className="h-8 text-xs bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="urgent">P0 Urgent</SelectItem>
                    <SelectItem value="high">P1 High</SelectItem>
                    <SelectItem value="medium">P2 Medium</SelectItem>
                    <SelectItem value="low">P3 Low</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="submit"
                size="sm"
                className="h-8 text-xs cursor-pointer"
                disabled={savingRule}
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add rule
              </Button>
            </form>

            {emailInbox.rules.length > 0 && (
              <div className="divide-y divide-border/60 rounded-md border border-border/70 bg-card overflow-hidden">
                {emailInbox.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">{rule.name}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {[
                          rule.match_from ? `From "${rule.match_from}"` : null,
                          rule.match_subject ? `Subject "${rule.match_subject}"` : null,
                        ]
                          .filter(Boolean)
                          .join(" + ")}{" "}
                        → {rule.project_id ? projectNameById.get(rule.project_id) || "Project" : "My Tasks"} ·{" "}
                        {rule.default_priority} · {rule.triggered_count} created
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Switch
                        checked={rule.enabled}
                        onCheckedChange={(v) => {
                          void emailInbox.toggleRule(rule.id, v).catch((err) => {
                            toast.error(err instanceof Error ? err.message : "Could not update rule");
                          });
                        }}
                        aria-label={`Toggle rule ${rule.name}`}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive cursor-pointer"
                        aria-label={`Delete rule ${rule.name}`}
                        onClick={() => {
                          void emailInbox.deleteRule(rule.id).catch((err) => {
                            toast.error(err instanceof Error ? err.message : "Could not delete rule");
                          });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Existing Google Calendar integration card */}
          {onConnectGoogleCalendar && (
            <div className="rounded-lg border bg-background/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="h-10 w-10 rounded-lg bg-card border flex items-center justify-center shrink-0">
                  <CalendarDays className="h-5 w-5 text-primary" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold text-foreground">Google Calendar</p>
                    {googleConnection && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-[11px] font-medium text-foreground">
                        <CheckCircle2 className="h-3 w-3 text-success" />
                        Connected
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Sync meetings into TaskFlow Calendar alongside your connected mailboxes.
                  </p>
                  {googleConnection && (
                    <p className="text-[11px] text-muted-foreground font-mono-num">
                      {googleConnection.google_email}
                      {googleConnection.last_calendar_sync_at &&
                        ` · Last sync ${new Date(googleConnection.last_calendar_sync_at).toLocaleString()}`}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {googleConnection ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs cursor-pointer"
                      onClick={() => void onSyncGoogleCalendar?.()}
                      disabled={googleSyncing || googleLoading}
                    >
                      <RefreshCw className={cn("h-3.5 w-3.5 mr-1", googleSyncing && "animate-spin")} />
                      {googleSyncing ? "Syncing" : "Sync Calendar"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs cursor-pointer"
                      onClick={() => void onDisconnectGoogle?.()}
                      disabled={googleDisconnecting}
                    >
                      <Unplug className="h-3.5 w-3.5 mr-1" />
                      Disconnect
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs cursor-pointer"
                    onClick={() => void onConnectGoogleCalendar()}
                    disabled={googleLoading}
                  >
                    <ExternalLink className="h-3.5 w-3.5 mr-1" />
                    Connect Google
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Available Email Providers Grid */}
      {showAvailable && (
        <div className="space-y-2.5">
          <p className="section-label">Available Mail Providers</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {EMAIL_PROVIDER_PRESETS.filter(
              (p) => p.id !== "gmail_imap" && p.id !== "outlook_imap",
            ).map((preset) => (
              <div
                key={preset.id}
                className="rounded-lg border bg-card p-3.5 flex flex-col justify-between gap-3 hover:border-primary/40 transition-colors"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-8 w-8 rounded-md bg-muted flex items-center justify-center shrink-0">
                        {preset.id.startsWith("gmail") ? (
                          <AiBrandIcon brand="google" size={16} />
                        ) : preset.id.startsWith("outlook") ? (
                          <AiBrandIcon brand="microsoft" size={16} />
                        ) : (
                          <Mail className="h-4 w-4 text-primary" />
                        )}
                      </div>
                      <p className="text-xs font-semibold text-foreground truncate">{preset.name}</p>
                    </div>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-5 shrink-0">
                      {preset.provider === "gmail_oauth" || preset.provider === "outlook_oauth"
                        ? "OAuth 2.0"
                        : "IMAP + SMTP"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">{preset.description}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full h-8 text-xs cursor-pointer"
                  onClick={() => onOpenConnectDialog(preset.id)}
                >
                  Connect
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <ComposeEmailDialog
        open={composeOpen}
        onOpenChange={setComposeOpen}
        accounts={emailInbox.accounts}
        onSend={emailInbox.composeEmail}
      />

      <AlertDialog open={!!pendingDisconnect} onOpenChange={(o) => !o && setPendingDisconnect(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {pendingDisconnect?.email_address}?</AlertDialogTitle>
            <AlertDialogDescription>
              This revokes stored credentials and removes synced copies of this account’s messages from TaskFlow Pro. Your original mailbox is not modified.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => pendingDisconnect && void handleDisconnect(pendingDisconnect)}
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

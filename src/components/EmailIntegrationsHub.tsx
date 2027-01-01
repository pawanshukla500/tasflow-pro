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
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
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
import { EMAIL_PROVIDER_PRESETS, type EmailAccount } from "@/lib/emailIntegration";
import type { GoogleConnection } from "@/lib/googleIntegration";
import type { UseEmailInboxResult } from "@/hooks/useEmailInbox";
import { formatDateIST } from "@/lib/time";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type FilterMode = "all" | "connected" | "available";

interface EmailIntegrationsHubProps {
  emailInbox: UseEmailInboxResult;
  onOpenConnectDialog: () => void;
  googleConnection?: GoogleConnection | null;
  googleLoading?: boolean;
  googleSyncing?: boolean;
  googleDisconnecting?: boolean;
  onConnectGoogleCalendar?: () => Promise<void>;
  onSyncGoogleCalendar?: () => Promise<void>;
  onDisconnectGoogle?: () => Promise<void>;
}

const GmailIcon = ({ className = "h-5 w-5" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 256 193" xmlns="http://www.w3.org/2000/svg" aria-hidden>
    <path d="M58.182 192.05V93.14L27.507 65.077 0 49.504v125.091c0 9.658 7.825 17.455 17.455 17.455h40.727Z" fill="#4285F4" />
    <path d="M197.818 192.05h40.727c9.659 0 17.455-7.826 17.455-17.455V49.504l-31.156 17.837-27.026 25.798v98.91Z" fill="#34A853" />
    <path d="m58.182 93.14-4.174-38.647 4.174-36.989L128 69.868l69.818-52.364 4.669 33.738-4.669 41.898L128 145.504z" fill="#EA4335" />
    <path d="M197.818 17.504V93.14L256 49.504V26.231c0-21.585-24.64-33.89-41.89-20.945l-16.292 12.218Z" fill="#FBBC04" />
    <path d="m0 49.504 26.759 20.07L58.182 93.14V17.504L41.89 5.286C24.61-7.66 0 4.646 0 26.23v23.273Z" fill="#C5221F" />
  </svg>
);

/**
 * 4-state Integrations Hub adapted from Huly Platform's
 * setting-resources/Integrations.svelte + IntegrationCard.svelte.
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
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<EmailAccount | null>(null);

  const handleSyncOne = async (account: EmailAccount) => {
    setSyncingAccountId(account.id);
    try {
      const res = await emailInbox.syncNow(account.id);
      toast.success(
        res.synced > 0
          ? `Synced ${res.synced} message${res.synced === 1 ? "" : "s"} from ${account.email_address}`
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

  const renderStatusPill = (acc: EmailAccount) => {
    if (!acc.sync_enabled) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          <PauseCircle className="h-3 w-3" />
          Paused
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
      <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-[11px] font-medium text-success">
        <CheckCircle2 className="h-3 w-3" />
        Connected
      </span>
    );
  };

  const showConnected = filterMode === "all" || filterMode === "connected";
  const showAvailable = filterMode === "all" || filterMode === "available";

  return (
    <div className="space-y-5">
      {/* Header + Huly-style segmented filter switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Email & Workspace Integrations</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Connect Gmail or IMAP accounts to sync messages into Inbox, reply, and turn emails into tasks.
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
          <Button size="sm" className="h-8 text-xs" onClick={onOpenConnectDialog}>
            <Plus className="h-3.5 w-3.5 mr-1" />
            Connect account
          </Button>
        </div>
      </div>

      {emailInbox.backendMode === "local_preview" && (
        <div className="rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 flex items-start gap-2.5 text-xs">
          <Sparkles className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-foreground">Localhost preview email store active</p>
            <p className="text-muted-foreground leading-relaxed">
              Remote Supabase tables (<code className="font-mono text-[11px]">user_email_accounts</code>,{" "}
              <code className="font-mono text-[11px]">inbox_emails</code>) are staged in migration{" "}
              <code className="font-mono text-[11px]">20261231120000_email_inbox_and_accounts.sql</code>.
              You can test connecting accounts, syncing, reading, and replying locally now; once approved, pushing the migration enables live multi-device Supabase sync automatically.
            </p>
          </div>
        </div>
      )}

      {/* Connected Email Accounts Grid */}
      {showConnected && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="section-label">Connected Email Accounts ({emailInbox.accounts.length})</p>
            {emailInbox.accounts.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground"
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
                  <p className="text-sm font-medium text-foreground">No email accounts connected yet</p>
                  <p className="text-xs text-muted-foreground">
                    Connect Gmail (OAuth) or any IMAP mailbox to view and triage messages inside Inbox.
                  </p>
                </div>
              </div>
              <Button size="sm" variant="outline" className="h-8 text-xs shrink-0" onClick={onOpenConnectDialog}>
                <Plus className="h-3.5 w-3.5 mr-1" />
                Connect email
              </Button>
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
                        {acc.provider === "gmail_oauth" ? (
                          <GmailIcon className="h-5 w-5" />
                        ) : (
                          <Server className="h-4 w-4 text-primary" />
                        )}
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
                          {acc.provider === "gmail_oauth"
                            ? "Gmail OAuth · Incremental History sync"
                            : `IMAP · ${acc.imap_host || "custom"}:${acc.imap_port || 993}`}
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

                  <div className="flex items-center justify-between gap-2 pt-2 border-t text-[11px] text-muted-foreground">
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
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs"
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
                        className="h-7 px-2 text-xs"
                        onClick={() => navigate("/inbox")}
                      >
                        <Inbox className="h-3 w-3 mr-1" />
                        Inbox
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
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

          {/* Existing Google Calendar integration card (preserved & upgraded) */}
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
                      <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-[11px] font-medium text-success">
                        <CheckCircle2 className="h-3 w-3" />
                        Connected
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Sync meetings into TaskFlow Calendar. Connecting Google Workspace also enables Gmail inbox sync.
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
                      className="h-8 text-xs"
                      onClick={() => void onSyncGoogleCalendar?.()}
                      disabled={googleSyncing || googleLoading}
                    >
                      <RefreshCw className={cn("h-3.5 w-3.5 mr-1", googleSyncing && "animate-spin")} />
                      {googleSyncing ? "Syncing" : "Sync Calendar"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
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
                    className="h-8 text-xs"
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

      {/* Available Email Providers Grid (Huly IntegrationCard grid) */}
      {showAvailable && (
        <div className="space-y-2.5">
          <p className="section-label">Available Email Connectors</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {EMAIL_PROVIDER_PRESETS.map((preset) => (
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
                      {preset.provider === "gmail_oauth" ? "OAuth 2.0" : "TLS IMAP"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">{preset.description}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full h-8 text-xs"
                  onClick={onOpenConnectDialog}
                >
                  Configure
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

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

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BarChart3, Mail, Plug, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { EmailIntegrationsHub } from "@/components/EmailIntegrationsHub";
import { EmailReportPreview } from "@/components/EmailReportPreview";
import { McpTokensPanel } from "@/components/McpTokensPanel";
import { useAuth } from "@/contexts/AuthContext";
import { useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import {
  connectGoogle,
  disconnectGoogle,
  getGoogleConnection,
  syncGoogleCalendar,
  type GoogleConnection,
} from "@/lib/googleIntegration";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type IntegrationSection = "mcp" | "email" | "reports";

/**
 * Dedicated MCP & Integrations workspace page promoted onto the primary sidebar.
 * Hosts ChatGPT / Claude / Grok OAuth 2.1 + Coding Agent Bearer PAT setup,
 * Gmail / IMAP email inbox & Google Calendar sync, and date-wise email report previews.
 */
export default function IntegrationsPage() {
  const { user } = useAuth();
  const { emailInbox, openConnectEmail } = useWorkspaceNav();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSection = searchParams.get("section");
  const section: IntegrationSection =
    rawSection === "email" || rawSection === "reports" ? rawSection : "mcp";

  const [googleConnection, setGoogleConnection] = useState<GoogleConnection | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const [googleDisconnecting, setGoogleDisconnecting] = useState(false);

  const setSection = (next: IntegrationSection) => {
    const p = new URLSearchParams(searchParams);
    p.set("section", next);
    setSearchParams(p, { replace: true });
  };

  const refreshGoogleConnection = useCallback(async () => {
    if (!user?.id) return;
    setGoogleLoading(true);
    try {
      setGoogleConnection(await getGoogleConnection());
    } catch {
      /* ignore when unconfigured */
    } finally {
      setGoogleLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void refreshGoogleConnection();
  }, [refreshGoogleConnection]);

  useEffect(() => {
    const googleStatus = searchParams.get("google");
    const gmailStatus = searchParams.get("gmail");
    const outlookStatus = searchParams.get("outlook");
    const reason = searchParams.get("reason");
    if (googleStatus === "connected" || gmailStatus === "connected" || outlookStatus === "connected") {
      toast.success(
        outlookStatus === "connected"
          ? "Outlook / Microsoft 365 connected. Syncing inbox…"
          : gmailStatus === "connected"
            ? "Gmail & Google Workspace connected. Syncing inbox…"
            : "Google Calendar connected",
      );
      const next = new URLSearchParams(searchParams);
      next.set("section", "email");
      next.delete("google");
      next.delete("gmail");
      next.delete("outlook");
      next.delete("reason");
      setSearchParams(next, { replace: true });
      if (googleStatus === "connected" || gmailStatus === "connected") {
        void refreshGoogleConnection();
      }
      void emailInbox.syncNow().catch(() => {});
    } else if (googleStatus === "error" || outlookStatus === "error") {
      toast.error(
        reason
          ? `${outlookStatus === "error" ? "Outlook" : "Google"} connection failed: ${reason}`
          : "Email connection failed",
      );
      const next = new URLSearchParams(searchParams);
      next.set("section", "email");
      next.delete("google");
      next.delete("outlook");
      next.delete("reason");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, emailInbox, refreshGoogleConnection]);

  const handleConnectGoogle = async () => {
    try {
      await connectGoogle(
        `${window.location.origin}/integrations?section=email`,
        "workspace",
        user?.email,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start Google sign-in");
    }
  };

  const handleSyncGoogleCalendar = async () => {
    setGoogleSyncing(true);
    try {
      const res = await syncGoogleCalendar();
      toast.success(`Synced ${res.synced ?? 0} calendar events`);
      await refreshGoogleConnection();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Google Calendar sync failed");
    } finally {
      setGoogleSyncing(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setGoogleDisconnecting(true);
    try {
      await disconnectGoogle();
      setGoogleConnection(null);
      toast.success("Google Calendar disconnected");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect Google");
    } finally {
      setGoogleDisconnecting(false);
    }
  };

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter"
      data-testid="integrations-page"
    >
      {/* Huly Compact SpaceHeader */}
      <header className="huly-space-header flex-wrap py-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Plug className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-[15px] font-semibold text-foreground tracking-tight">
            MCP & Integrations
          </h1>
          <span className="hidden sm:inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
            OAuth 2.1 + Bearer PAT + Email Sync
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex items-center rounded-md border border-border bg-background/60 p-0.5">
            <button
              type="button"
              onClick={() => setSection("mcp")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors",
                section === "mcp"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <AiBrandIcon brand="mcp" size={13} />
              <span>MCP & AI Agents</span>
            </button>
            <button
              type="button"
              onClick={() => setSection("email")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors",
                section === "email"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Mail className="h-3.5 w-3.5" />
              <span>Email & Calendar</span>
            </button>
            <button
              type="button"
              onClick={() => setSection("reports")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors",
                section === "reports"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Email Reports</span>
            </button>
          </div>

          {section === "email" && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              disabled={emailInbox.syncing}
              onClick={() =>
                void emailInbox
                  .syncNow()
                  .then((r) => toast.success(`Synced ${r.synced} messages`))
                  .catch((e) => toast.error(e instanceof Error ? e.message : "Sync failed"))
              }
            >
              <RefreshCw className={cn("h-3.5 w-3.5 mr-1", emailInbox.syncing && "animate-spin")} />
              Sync mail
            </Button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-5xl mx-auto space-y-5">
          {section === "mcp" && (
            <div className="huly-panel p-5">
              <McpTokensPanel />
            </div>
          )}

          {section === "email" && (
            <div className="huly-panel p-5">
              <EmailIntegrationsHub
                emailInbox={emailInbox}
                onOpenConnectDialog={openConnectEmail}
                googleConnection={googleConnection}
                googleLoading={googleLoading}
                googleSyncing={googleSyncing}
                googleDisconnecting={googleDisconnecting}
                onConnectGoogleCalendar={handleConnectGoogle}
                onSyncGoogleCalendar={handleSyncGoogleCalendar}
                onDisconnectGoogle={handleDisconnectGoogle}
              />
            </div>
          )}

          {section === "reports" && (
            <div className="huly-panel p-5">
              <EmailReportPreview />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

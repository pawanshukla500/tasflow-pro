import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BarChart3, HardDrive, Mail, Plug, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { BackupStatusPanel } from "@/components/BackupStatusPanel";
import { EmailIntegrationsHub } from "@/components/EmailIntegrationsHub";
import { EmailReportPreview } from "@/components/EmailReportPreview";
import { McpTokensPanel } from "@/components/McpTokensPanel";
import { GitHubMarkIcon, ProjectGitHubSummaryPill } from "@/components/github/GitHubIcons";
import { ProjectGitHubDialog } from "@/components/github/ProjectGitHubDialog";
import { useProjects } from "@/hooks/useProjects";
import { useProjectGitHubRepos, useTaskGitHubPrs } from "@/hooks/useGitHubPrs";
import { deriveProjectIdentifier } from "@/lib/hulyTracker";
import type { ProjectRow } from "@/lib/projects";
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

type IntegrationSection = "mcp" | "github" | "backups" | "email" | "reports";

/**
 * Dedicated MCP & Integrations workspace page promoted onto the primary sidebar.
 * Hosts ChatGPT / Claude / Grok OAuth 2.1 + Coding Agent Bearer PAT setup,
 * GitHub repository & PR linking, Firebase & daily verified 12:00 AM IST backups,
 * Gmail / IMAP email inbox & Google Calendar sync, and date-wise email report previews.
 */
export default function IntegrationsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { emailInbox, openConnectEmail } = useWorkspaceNav();
  const { projects } = useProjects();
  const { reposByProjectId, refetch: refetchGitHubRepos } = useProjectGitHubRepos();
  const { prStatsByProjectId, invalidate: invalidateGitHubPrs } = useTaskGitHubPrs();
  const [manageGitHubProject, setManageGitHubProject] = useState<ProjectRow | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSection = searchParams.get("section");
  const section: IntegrationSection =
    rawSection === "email" ||
    rawSection === "reports" ||
    rawSection === "github" ||
    rawSection === "backups"
      ? rawSection
      : "mcp";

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

        <div className="flex items-center gap-1.5 flex-wrap max-w-full min-w-0">
          <div className="inline-flex max-w-full min-w-0 items-center rounded-md border border-border bg-background/60 p-0.5 overflow-x-auto">
            <button
              type="button"
              aria-pressed={section === "mcp"}
              onClick={() => setSection("mcp")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap",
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
              aria-pressed={section === "github"}
              onClick={() => setSection("github")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap",
                section === "github"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <GitHubMarkIcon className="h-3.5 w-3.5" />
              <span>GitHub PRs</span>
            </button>
            <button
              type="button"
              aria-pressed={section === "backups"}
              onClick={() => setSection("backups")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap",
                section === "backups"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>Daily Backups</span>
            </button>
            <button
              type="button"
              aria-pressed={section === "email"}
              onClick={() => setSection("email")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap",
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
              aria-pressed={section === "reports"}
              onClick={() => setSection("reports")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap",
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

          {section === "github" && (
            <div className="huly-panel p-5 space-y-4" data-testid="integrations-github-panel">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <GitHubMarkIcon className="h-4 w-4 text-foreground" />
                  <h2 className="text-[15px] font-semibold text-foreground tracking-tight">
                    GitHub Repositories & Pull Requests
                  </h2>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                  Connect one or more GitHub repositories to each TaskFlow project. Existing and
                  future PRs referencing a TaskFlow ID in the PR title, branch name, or description
                  link automatically and stay in sync via webhook + 15-minute reconciliation.
                </p>
              </div>

              {projects.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4">
                  Create a project first to connect GitHub repositories.
                </p>
              ) : (
                <div className="divide-y divide-border/60 rounded-lg border border-border/75">
                  {projects.map((project) => {
                    const repos = reposByProjectId.get(project.id) || [];
                    const stats = prStatsByProjectId.get(project.id);
                    const identifier = deriveProjectIdentifier(project.name, project.identifier);
                    return (
                      <div
                        key={project.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-muted/25"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="huly-mono-key">{identifier}</span>
                            <button
                              type="button"
                              onClick={() => navigate(`/projects/${project.id}?view=board`)}
                              className="text-xs font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                            >
                              {project.name}
                            </button>
                            <ProjectGitHubSummaryPill repos={repos} prStats={stats} />
                          </div>
                          {repos.length === 0 && (
                            <p className="text-[11px] text-muted-foreground">
                              No GitHub repository connected yet
                            </p>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
                          onClick={() => setManageGitHubProject(project)}
                        >
                          <GitHubMarkIcon className="h-3.5 w-3.5" />
                          <span>{repos.length > 0 ? "Manage repos" : "Connect repo"}</span>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {section === "backups" && (
            <div className="huly-panel p-5">
              <BackupStatusPanel />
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

      {manageGitHubProject && (
        <ProjectGitHubDialog
          open={Boolean(manageGitHubProject)}
          onOpenChange={(open) => {
            if (!open) setManageGitHubProject(null);
          }}
          projectId={manageGitHubProject.id}
          projectName={manageGitHubProject.name}
          projectIdentifier={deriveProjectIdentifier(
            manageGitHubProject.name,
            manageGitHubProject.identifier,
          )}
          connectedRepos={reposByProjectId.get(manageGitHubProject.id) || []}
          prStats={prStatsByProjectId.get(manageGitHubProject.id)}
          onChanged={() => {
            void refetchGitHubRepos();
            invalidateGitHubPrs();
          }}
        />
      )}
    </div>
  );
}

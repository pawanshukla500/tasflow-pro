import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Home,
  CheckSquare,
  StickyNote,
  FolderKanban,
  LayoutGrid,
  Calendar,
  GitBranch,
  Target,
  TrendingUp,
  Users,
  Building2,
  BarChart3,
  User,
  Bell,
  Plug,
  Palette,
  Settings2,
  Inbox,
  Mail,
  MessageCircle,
  Star,
  Archive,
  RefreshCw,
  Plus,
  Search,
  ChevronDown,
  ChevronRight,
  Clock,
  AlertTriangle,
  CheckCircle2,
  List,
  CircleDot,
  Sparkles,
  Compass,
  ListTodo,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useWorkspaceNav, type InboxStream } from "@/contexts/WorkspaceNavContext";
import { useProjects } from "@/hooks/useProjects";
import { NotificationCenter } from "@/components/NotificationCenter";
import {
  HulyPriorityIcon,
  ProjectLifecycleIcon,
  ProjectShapeIcon,
} from "@/components/HulyIcons";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import {
  LIFECYCLE_META,
  normalizeProjectTier,
  PROJECT_LIFECYCLE_STATUSES,
  PROJECT_PRIORITY_TIERS,
  TIER_META,
} from "@/lib/hulyTracker";
import { PRIMARY_MODULES } from "@/lib/workspaceNav";
import { needsGmailReconnect } from "@/lib/emailIntegration";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface SecondarySidebarProps {
  onNavigate?: () => void;
  mobile?: boolean;
  /** Optional override list for DEV preview without auth */
  projectsOverride?: { id: string; name: string; color: string; priority_tier?: string }[];
  activeProjectIdOverride?: string | null;
  activeProjectViewOverride?: string | null;
  onSelectProjectOverride?: (projectId: string, view?: string) => void;
}

/**
 * Secondary Sidebar (Contextual Navigator) — adapted from Huly Platform's
 * Navigator.svelte + NavHeader.svelte + SpacesNav.svelte + NavFooter.svelte.
 * Synchronizes dynamically with PrimaryAppRail's active module.
 */
export function SecondarySidebar({
  onNavigate,
  mobile = false,
  projectsOverride,
  activeProjectIdOverride,
  activeProjectViewOverride,
  onSelectProjectOverride,
}: SecondarySidebarProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, accessScope, isAdminOrMD, isManagerOrAbove } = useAuth();
  const {
    activeModule,
    openNewTask,
    openSearch,
    openConnectEmail,
    inboxFilter,
    setInboxFilter,
    unreadNotificationsCount,
    emailInbox,
  } = useWorkspaceNav();
  const { projects: liveProjects } = useProjects(false);
  const projects = liveProjects.length > 0 ? liveProjects : projectsOverride || [];
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [accountsExpanded, setAccountsExpanded] = useState(true);

  const moduleMeta = PRIMARY_MODULES.find((m) => m.id === activeModule) || PRIMARY_MODULES[1];
  const searchParams = new URLSearchParams(location.search);

  const go = (path: string) => {
    navigate(path);
    onNavigate?.();
  };

  const navItemClass = (active: boolean) =>
    cn(
      "group flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors cursor-pointer min-h-[32px]",
      active
        ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
        : "text-sidebar-foreground/80 hover:bg-muted/60 hover:text-sidebar-foreground font-normal",
    );

  const handleSyncEmail = async (accountId?: string) => {
    try {
      const res = await emailInbox.syncNow(accountId);
      toast.success(
        res.synced > 0
          ? `Synced ${res.synced} new message${res.synced === 1 ? "" : "s"}`
          : "Inbox is up to date",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Email sync failed");
    }
  };

  const renderHeaderAction = () => {
    if (activeModule === "inbox") {
      return (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            title="Sync connected email accounts"
            aria-label="Sync email"
            disabled={emailInbox.syncing}
            onClick={() => void handleSyncEmail()}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", emailInbox.syncing && "animate-spin")} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            title="Connect email account"
            aria-label="Connect email account"
            onClick={openConnectEmail}
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
      );
    }
    if (activeModule === "projects") {
      return (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground"
          title="All projects"
          aria-label="Create project"
          onClick={() => go("/projects")}
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      );
    }
    if (accessScope.canCreateTasks && (activeModule === "workspace" || activeModule === "planner")) {
      return (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground"
          title="New task"
          aria-label="New task"
          onClick={openNewTask}
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      );
    }
    return null;
  };

  const activeProjectIdMatch = location.pathname.match(/^\/projects\/([^/]+)/);
  const currentProjectId = activeProjectIdOverride ?? activeProjectIdMatch?.[1] ?? null;
  const currentProjectView = activeProjectViewOverride ?? searchParams.get("view") ?? "overview";

  const renderInboxNav = () => {
    const streams: { id: InboxStream; label: string; icon: typeof Inbox; count?: number }[] = [
      {
        id: "all",
        label: "All Inbox",
        icon: Inbox,
        count: emailInbox.unreadEmailCount + unreadNotificationsCount,
      },
      {
        id: "emails",
        label: "Synced Emails",
        icon: Mail,
        count: emailInbox.unreadEmailCount,
      },
      {
        id: "activity",
        label: "Activity & Alerts",
        icon: Bell,
        count: unreadNotificationsCount,
      },
      {
        id: "chat",
        label: "Team Chat",
        icon: MessageCircle,
      },
    ];

    return (
      <div className="space-y-4">
        <div className="space-y-0.5">
          <p className="huly-nav-section-label">Streams</p>
          {streams.map((s) => {
            const active =
              inboxFilter.stream === s.id &&
              !inboxFilter.accountId &&
              !inboxFilter.showArchived &&
              !inboxFilter.starredOnly;
            return (
              <button
                key={s.id}
                type="button"
                data-testid={`inbox-stream-${s.id}`}
                onClick={() => {
                  setInboxFilter({
                    stream: s.id,
                    accountId: null,
                    showArchived: false,
                    starredOnly: false,
                  });
                  if (location.pathname !== "/inbox") go("/inbox");
                  else onNavigate?.();
                }}
                className={navItemClass(active)}
              >
                <s.icon className="h-4 w-4 shrink-0 opacity-80" />
                <span className="flex-1 truncate text-left">{s.label}</span>
                {typeof s.count === "number" && s.count > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-mono-num font-semibold leading-none",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "bg-inbox-notify/15 text-inbox-notify",
                    )}
                  >
                    {s.count > 99 ? "99+" : s.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="space-y-0.5 border-t border-sidebar-border pt-2">
          <p className="huly-nav-section-label">Views</p>
          <button
            type="button"
            onClick={() => {
              setInboxFilter({ unreadOnly: !inboxFilter.unreadOnly, showArchived: false });
              if (location.pathname !== "/inbox") go("/inbox");
            }}
            className={navItemClass(inboxFilter.unreadOnly && !inboxFilter.showArchived)}
          >
            <CircleDot className="h-4 w-4 shrink-0 opacity-80" />
            <span className="flex-1 truncate text-left">Unread only</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInboxFilter({
                stream: "emails",
                starredOnly: !inboxFilter.starredOnly,
                showArchived: false,
              });
              if (location.pathname !== "/inbox") go("/inbox");
            }}
            className={navItemClass(inboxFilter.starredOnly && !inboxFilter.showArchived)}
          >
            <Star className="h-4 w-4 shrink-0 opacity-80" />
            <span className="flex-1 truncate text-left">Starred</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInboxFilter({ showArchived: !inboxFilter.showArchived, starredOnly: false });
              if (location.pathname !== "/inbox") go("/inbox");
            }}
            className={navItemClass(inboxFilter.showArchived)}
          >
            <Archive className="h-4 w-4 shrink-0 opacity-80" />
            <span className="flex-1 truncate text-left">Archived</span>
          </button>
        </div>

        {/* Connected Email Accounts (Huly SpacesNav + Integrations pattern) */}
        <div className="space-y-1 border-t border-sidebar-border pt-2">
          <button
            type="button"
            onClick={() => setAccountsExpanded((v) => !v)}
            className="flex w-full items-center justify-between px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <span className="flex items-center gap-1">
              {accountsExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              Email accounts
            </span>
            <span className="font-mono-num">{emailInbox.accounts.length}</span>
          </button>

          {accountsExpanded && (
            <div className="space-y-0.5">
              {emailInbox.accounts.length === 0 ? (
                <div className="mx-1.5 rounded-md border border-dashed border-sidebar-border bg-muted/30 p-2.5 space-y-2">
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    Connect your Gmail, Outlook, or IMAP inbox directly into TaskFlow.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="w-full h-7 text-[11px] font-medium cursor-pointer"
                      data-testid="sidebar-connect-gmail-btn"
                      onClick={() => {
                        void emailInbox
                          .connectGmailOAuth(`${window.location.origin}/inbox`)
                          .then((res) => {
                            if (res.mode === "popup") {
                              toast.success("Gmail connected. Syncing inbox…");
                            }
                          })
                          .catch((err) => {
                            toast.error(err instanceof Error ? err.message : "Could not connect Gmail");
                          });
                      }}
                    >
                      <AiBrandIcon brand="google" size={12} className="mr-1.5" />
                      Connect Gmail
                    </Button>
                    <button
                      type="button"
                      onClick={() => openConnectEmail()}
                      className="text-[10px] text-muted-foreground hover:text-foreground hover:underline text-center cursor-pointer"
                    >
                      Outlook / Zoho / IMAP
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {emailInbox.accounts.map((acc) => {
                    const active = inboxFilter.accountId === acc.id;
                    const accUnread = emailInbox.emails.filter(
                      (e) => e.account_id === acc.id && !e.is_read && !e.is_archived && e.folder === "inbox",
                    ).length;
                    const reconnectNeeded = needsGmailReconnect(acc);
                    const statusColor =
                      acc.status === "error"
                        ? "bg-destructive"
                        : reconnectNeeded || acc.status === "syncing"
                          ? "bg-warning animate-pulse"
                          : "bg-success";
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        aria-label={
                          reconnectNeeded
                            ? `${acc.email_address} — Gmail session expired; open Inbox to reconnect`
                            : acc.email_address
                        }
                        title={
                          reconnectNeeded
                            ? `${acc.email_address} — Gmail session expired (click to open Inbox and reconnect)`
                            : acc.email_address
                        }
                        onClick={() => {
                          setInboxFilter({
                            stream: "emails",
                            accountId: active ? null : acc.id,
                            showArchived: false,
                          });
                          if (location.pathname !== "/inbox") go("/inbox");
                          else onNavigate?.();
                        }}
                        className={navItemClass(active)}
                      >
                        <span
                          aria-hidden="true"
                          className={cn("h-2 w-2 rounded-full shrink-0", statusColor)}
                        />
                        <span className="flex-1 truncate text-left text-xs">{acc.email_address}</span>
                        {accUnread > 0 && (
                          <span className="text-[10px] font-mono-num text-muted-foreground">{accUnread}</span>
                        )}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => openConnectEmail()}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted/70 hover:text-foreground transition-colors cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add another account</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderProjectsList = (collapsible = true) => (
    <div className="space-y-1 border-t border-sidebar-border pt-2">
      {collapsible ? (
        <button
          type="button"
          onClick={() => setProjectsExpanded((v) => !v)}
          className="flex w-full items-center justify-between px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <span className="flex items-center gap-1">
            {projectsExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            Active spaces
          </span>
          <span className="font-mono-num">{projects.length}</span>
        </button>
      ) : (
        <div className="flex items-center justify-between px-2.5 py-1 text-xs font-medium text-muted-foreground select-none">
          <span>Active spaces</span>
          <span className="font-mono-num">{projects.length}</span>
        </div>
      )}
      {(!collapsible || projectsExpanded) && (
        <div className="space-y-0.5">
          {projects.length === 0 ? (
            <p className="px-2.5 py-1.5 text-xs text-muted-foreground">No active projects yet</p>
          ) : (
            projects.slice(0, 12).map((project, idx) => {
              const isSelected = currentProjectId === project.id;
              const tier = normalizeProjectTier(project.priority_tier);
              return (
                <div key={project.id} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (onSelectProjectOverride) {
                        onSelectProjectOverride(project.id, "overview");
                        onNavigate?.();
                      } else {
                        go(`/projects/${project.id}?view=overview`);
                      }
                    }}
                    className={navItemClass(isSelected)}
                  >
                    <ProjectShapeIcon
                      index={idx}
                      color={project.color || "hsl(var(--primary))"}
                    />
                    <span className="flex-1 truncate text-left">{project.name}</span>
                    <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                      {tier}
                    </span>
                  </button>
                  {isSelected && activeModule === "projects" && (
                    <div className="ml-4 pl-2 border-l border-sidebar-border space-y-0.5 py-0.5">
                      {(
                        [
                          { id: "overview", label: "Overview & Working", icon: Compass },
                          { id: "issues", label: "Issues", icon: ListTodo },
                          { id: "board", label: "Board", icon: LayoutGrid },
                          { id: "calendar", label: "Calendar", icon: Calendar },
                          { id: "workflows", label: "Workflows", icon: GitBranch },
                        ] as const
                      ).map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => {
                            if (onSelectProjectOverride) {
                              onSelectProjectOverride(project.id, v.id);
                              onNavigate?.();
                            } else {
                              go(`/projects/${project.id}?view=${v.id}`);
                            }
                          }}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-md px-2 py-1 text-xs transition-colors cursor-pointer",
                            currentProjectView === v.id
                              ? "bg-sidebar-accent/70 text-sidebar-accent-foreground font-medium"
                              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground font-normal",
                          )}
                        >
                          <v.icon className="h-3.5 w-3.5 shrink-0" />
                          <span>{v.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );

  const renderContextualBody = () => {
    switch (activeModule) {
      case "inbox":
        return renderInboxNav();

      case "workspace":
        return (
          <div className="space-y-4">
            <div className="space-y-0.5">
              <p className="huly-nav-section-label">Workspace</p>
              <button type="button" onClick={() => go("/")} className={navItemClass(location.pathname === "/")}>
                <Home className="h-4 w-4 shrink-0 opacity-80" />
                <span className="truncate">Home Overview</span>
              </button>
              <button type="button" onClick={() => go("/inbox")} className={navItemClass(location.pathname === "/inbox")}>
                <Inbox className="h-4 w-4 shrink-0 opacity-80" />
                <span className="flex-1 truncate text-left">Inbox</span>
                {emailInbox.unreadEmailCount + unreadNotificationsCount > 0 && (
                  <span className="rounded-full bg-inbox-notify/15 text-inbox-notify px-1.5 py-0.5 text-[10px] font-mono-num font-semibold">
                    {emailInbox.unreadEmailCount + unreadNotificationsCount}
                  </span>
                )}
              </button>
              <button type="button" onClick={() => go("/my-tasks")} className={navItemClass(location.pathname === "/my-tasks")}>
                <CheckSquare className="h-4 w-4 shrink-0 opacity-80" />
                <span className="truncate">My Tasks</span>
              </button>
              <button type="button" onClick={() => go("/notes")} className={navItemClass(location.pathname === "/notes")}>
                <StickyNote className="h-4 w-4 shrink-0 opacity-80" />
                <span className="truncate">Quick Notes</span>
              </button>
            </div>
            {renderProjectsList(true)}
          </div>
        );

      case "planner": {
        const focus = searchParams.get("focus");
        return (
          <div className="space-y-4">
            <div className="space-y-0.5">
              <p className="huly-nav-section-label">Task Views</p>
              <button
                type="button"
                onClick={() => go("/my-tasks")}
                className={navItemClass(location.pathname === "/my-tasks" && !focus)}
              >
                <CheckSquare className="h-4 w-4 shrink-0 opacity-80" />
                <span>My Tasks</span>
              </button>
              <button type="button" onClick={() => go("/board")} className={navItemClass(location.pathname === "/board")}>
                <LayoutGrid className="h-4 w-4 shrink-0 opacity-80" />
                <span>Kanban Board</span>
              </button>
              <button type="button" onClick={() => go("/calendar")} className={navItemClass(location.pathname === "/calendar")}>
                <Calendar className="h-4 w-4 shrink-0 opacity-80" />
                <span>Team Planner & Time</span>
              </button>
            </div>
            <div className="space-y-0.5 border-t border-sidebar-border pt-2">
              <p className="huly-nav-section-label">Quick Focus</p>
              <button
                type="button"
                onClick={() => go("/my-tasks?focus=overdue")}
                className={navItemClass(location.pathname === "/my-tasks" && focus === "overdue")}
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
                <span>Overdue</span>
              </button>
              <button
                type="button"
                onClick={() => go("/my-tasks?focus=today")}
                className={navItemClass(location.pathname === "/my-tasks" && focus === "today")}
              >
                <Clock className="h-4 w-4 shrink-0 text-warning" />
                <span>Due Today</span>
              </button>
              <button
                type="button"
                onClick={() => go("/my-tasks?focus=completed")}
                className={navItemClass(location.pathname === "/my-tasks" && focus === "completed")}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                <span>Completed</span>
              </button>
            </div>
            {renderProjectsList(true)}
          </div>
        );
      }

      case "projects": {
        const activeTier = searchParams.get("tier")?.toUpperCase() || null;
        const activeLifecycle = searchParams.get("lifecycle")?.toLowerCase() || null;
        return (
          <div className="space-y-4">
            <div className="space-y-0.5">
              <p className="huly-nav-section-label">Tracker</p>
              <button
                type="button"
                onClick={() => go("/projects")}
                className={navItemClass(location.pathname === "/projects" && !activeTier && !activeLifecycle)}
              >
                <FolderKanban className="h-4 w-4 shrink-0 opacity-80" />
                <span>All Projects</span>
              </button>
              <button
                type="button"
                onClick={() => go("/my-tasks")}
                className={navItemClass(location.pathname === "/my-tasks")}
              >
                <ListTodo className="h-4 w-4 shrink-0 opacity-80" />
                <span>My Issues</span>
              </button>
              <button
                type="button"
                onClick={() => go("/board")}
                className={navItemClass(location.pathname === "/board")}
              >
                <LayoutGrid className="h-4 w-4 shrink-0 opacity-80" />
                <span>Workspace Board</span>
              </button>
            </div>
            <div className="space-y-0.5 border-t border-sidebar-border pt-2">
              <p className="huly-nav-section-label">Project Status</p>
              {PROJECT_LIFECYCLE_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => go(`/projects?lifecycle=${st}`)}
                  className={navItemClass(location.pathname === "/projects" && activeLifecycle === st)}
                >
                  <ProjectLifecycleIcon status={st} className="h-3.5 w-3.5 shrink-0" />
                  <span className="flex-1 truncate text-left">{LIFECYCLE_META[st].label}</span>
                </button>
              ))}
            </div>
            <div className="space-y-0.5 border-t border-sidebar-border pt-2">
              <p className="huly-nav-section-label">Priority Tiers</p>
              {PROJECT_PRIORITY_TIERS.map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => go(`/projects?tier=${tier}`)}
                  className={navItemClass(location.pathname === "/projects" && activeTier === tier)}
                >
                  <HulyPriorityIcon priority={tier} className="h-3.5 w-3.5 shrink-0" />
                  <span className="flex-1 truncate text-left">{TIER_META[tier].label}</span>
                </button>
              ))}
            </div>
            {renderProjectsList(false)}
          </div>
        );
      }

      case "operations":
        return (
          <div className="space-y-4">
            <div className="space-y-0.5">
              <p className="huly-nav-section-label">Execution</p>
              <button type="button" onClick={() => go("/workflows")} className={navItemClass(location.pathname === "/workflows")}>
                <GitBranch className="h-4 w-4 shrink-0 opacity-80" />
                <span>Workflows</span>
              </button>
              <button type="button" onClick={() => go("/goals")} className={navItemClass(location.pathname === "/goals")}>
                <Target className="h-4 w-4 shrink-0 opacity-80" />
                <span>Goals & OKRs</span>
              </button>
              <button type="button" onClick={() => go("/performance")} className={navItemClass(location.pathname === "/performance")}>
                <TrendingUp className="h-4 w-4 shrink-0 opacity-80" />
                <span>Performance</span>
              </button>
            </div>
          </div>
        );

      case "organization":
        return (
          <div className="space-y-4">
            <div className="space-y-0.5">
              <p className="huly-nav-section-label">Leadership</p>
              {isManagerOrAbove && (
                <button type="button" onClick={() => go("/team")} className={navItemClass(location.pathname === "/team")}>
                  <Users className="h-4 w-4 shrink-0 opacity-80" />
                  <span>Team Directory</span>
                </button>
              )}
              {accessScope.hasFullAccess && (
                <button type="button" onClick={() => go("/departments")} className={navItemClass(location.pathname === "/departments")}>
                  <Building2 className="h-4 w-4 shrink-0 opacity-80" />
                  <span>Departments</span>
                </button>
              )}
              {isManagerOrAbove && (
                <button type="button" onClick={() => go("/reports")} className={navItemClass(location.pathname === "/reports")}>
                  <BarChart3 className="h-4 w-4 shrink-0 opacity-80" />
                  <span>Reports</span>
                </button>
              )}
            </div>
          </div>
        );

      case "integrations": {
        const section = searchParams.get("section") || "mcp";
        return (
          <div className="space-y-4">
            <div className="space-y-0.5">
              <p className="huly-nav-section-label">AI & Connectors</p>
              <button
                type="button"
                data-testid="integrations-nav-mcp"
                onClick={() => go("/integrations?section=mcp")}
                className={navItemClass(section === "mcp")}
              >
                <AiBrandIcon brand="mcp" size={16} />
                <span className="flex-1 truncate text-left">MCP OAuth & Agents</span>
              </button>
              <button
                type="button"
                data-testid="integrations-nav-email"
                onClick={() => go("/integrations?section=email")}
                className={navItemClass(section === "email")}
              >
                <Mail className="h-4 w-4 shrink-0 opacity-80" />
                <span className="flex-1 truncate text-left">Email & Calendar Sync</span>
                {emailInbox.accounts.length > 0 && (
                  <span className="font-mono-num text-[10px] text-muted-foreground">
                    {emailInbox.accounts.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                data-testid="integrations-nav-reports"
                onClick={() => go("/integrations?section=reports")}
                className={navItemClass(section === "reports")}
              >
                <BarChart3 className="h-4 w-4 shrink-0 opacity-80" />
                <span className="flex-1 truncate text-left">Email Report Charts</span>
              </button>
            </div>

            <div className="space-y-1.5 border-t border-sidebar-border pt-2.5 px-1">
              <p className="huly-nav-section-label px-1.5">Supported AI Clients</p>
              <div className="flex flex-wrap gap-1.5 px-1.5">
                {(["openai", "claude", "grok", "cursor", "antigravity"] as const).map((brand) => (
                  <button
                    key={brand}
                    type="button"
                    onClick={() => go("/integrations?section=mcp")}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-sidebar-border bg-background/60 hover:border-primary/40 transition-colors cursor-pointer"
                    title={`Configure ${brand} MCP`}
                  >
                    <AiBrandIcon brand={brand} size={15} />
                  </button>
                ))}
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="w-full h-7 text-[11px] font-medium mt-1"
                onClick={openConnectEmail}
              >
                <Plus className="h-3 w-3 mr-1" />
                Connect email account
              </Button>
            </div>
          </div>
        );
      }

      case "settings": {
        const activeTab = searchParams.get("tab") || "profile";
        const settingsItems = [
          { id: "profile", label: "Profile & Security", icon: User },
          { id: "notifications", label: "Notifications", icon: Bell },
          { id: "integrations", label: "Connected Apps (Shortcut)", icon: Plug },
          { id: "appearance", label: "Appearance & Density", icon: Palette },
          ...(isAdminOrMD ? [{ id: "admin", label: "Admin Controls", icon: Settings2 }] : []),
        ];
        return (
          <div className="space-y-4">
            <div className="space-y-0.5">
              <p className="huly-nav-section-label">Preferences</p>
              {settingsItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => go(`/settings?tab=${item.id}`)}
                  className={navItemClass(activeTab === item.id)}
                >
                  <item.icon className="h-4 w-4 shrink-0 opacity-80" />
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        );
      }
    }
  };

  return (
    <aside
      aria-label="Secondary navigation"
      data-testid="secondary-sidebar"
      className={cn(
        "flex h-full flex-col bg-sidebar text-sidebar-foreground border-r border-sidebar-border shrink-0 select-none",
        mobile ? "flex-1 min-w-0" : "w-60",
      )}
    >
      {/* Huly NavHeader */}
      <div className="huly-nav-header">
        <div className="min-w-0">
          <h2 className="text-[16px] font-medium tracking-tight text-sidebar-foreground truncate">
            {moduleMeta.label}
          </h2>
          {user?.organization?.name && (
            <p className="text-[11px] text-muted-foreground truncate leading-tight">
              {user.organization.name}
            </p>
          )}
        </div>
        {renderHeaderAction()}
      </div>

      {/* Quick search strip */}
      <div className="px-2.5 pt-2.5 pb-1">
        <button
          type="button"
          onClick={openSearch}
          className="flex w-full items-center gap-2 rounded-md border border-sidebar-border bg-background/60 px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors cursor-pointer"
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1 text-left truncate">Quick jump…</span>
          <kbd className="rounded bg-muted px-1 py-0.5 text-[10px] font-mono">⌘K</kbd>
        </button>
      </div>

      {/* Contextual navigation tree */}
      <nav className="flex-1 overflow-y-auto px-2 py-2">{renderContextualBody()}</nav>

      {/* Huly NavFooter */}
      <div className="border-t border-sidebar-border px-2 py-2 space-y-1">
        {emailInbox.backendMode === "local_preview" && activeModule === "inbox" && (
          <div className="flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-[10px] font-medium text-primary">
            <Sparkles className="h-3 w-3 shrink-0" />
            <span className="truncate">Localhost preview sync</span>
          </div>
        )}
        <NotificationCenter className="w-full justify-start text-sidebar-foreground/80 hover:bg-muted/70 hover:text-sidebar-foreground h-8 px-2" />
      </div>
    </aside>
  );
}

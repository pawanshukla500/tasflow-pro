import { useNavigate } from "react-router-dom";
import {
  Inbox,
  Home,
  FolderKanban,
  CheckSquare,
  GitBranch,
  Building2,
  Settings,
  Plus,
  Search,
  Sun,
  Moon,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  User,
  Plug,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BrandLogo } from "@/components/BrandLogo";
import { RoleBadge } from "@/components/RoleBadge";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import {
  visibleModulesForScope,
  type PrimaryModuleDef,
  type PrimaryModuleId,
} from "@/lib/workspaceNav";
import { cn } from "@/lib/utils";

const MODULE_ICONS: Record<PrimaryModuleId, typeof Home> = {
  inbox: Inbox,
  workspace: Home,
  projects: FolderKanban,
  planner: CheckSquare,
  operations: GitBranch,
  organization: Building2,
  integrations: Plug,
  settings: Settings,
};

interface PrimaryAppRailProps {
  onNavigate?: () => void;
  mobile?: boolean;
  /** Optional daily completion percentage (0..100) for the Huly vertical To-Do meter pill */
  dailyProgressPct?: number;
  /** Optional quick toggle for the right-hand collapsible Inbox drawer */
  rightInboxOpen?: boolean;
  onToggleRightInbox?: () => void;
}

/**
 * Main Sidebar (Primary App Rail) — adapted from Huly Platform's
 * Applications.svelte + AppItem.svelte + Workbench.svelte left rail.
 */
export function PrimaryAppRail({
  onNavigate,
  mobile = false,
  dailyProgressPct,
  rightInboxOpen,
  onToggleRightInbox,
}: PrimaryAppRailProps) {
  const navigate = useNavigate();
  const { user, signOut, accessScope, isManagerOrAbove } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const {
    activeModule,
    secondaryOpen,
    toggleSecondary,
    selectModule,
    openNewTask,
    openSearch,
    totalInboxUnread,
  } = useWorkspaceNav();

  const modules = visibleModulesForScope({
    hasFullAccess: accessScope.hasFullAccess,
    isManagerOrAbove,
  });

  const topModules = modules.filter((m) => m.group === "top");
  const midModules = modules.filter((m) => m.group === "mid");
  const bottomModules = modules.filter((m) => m.group === "bottom");

  const initials = (user?.profile?.name || "U")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const handleModuleClick = (mod: PrimaryModuleDef) => {
    selectModule(mod.id, mod.defaultPath);
    if (mobile && mod.id !== activeModule) {
      // Keep drawer open in mobile so user can inspect the contextual secondary sidebar
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate("/login", { replace: true });
    onNavigate?.();
  };

  const renderRailButton = (mod: PrimaryModuleDef) => {
    const Icon = MODULE_ICONS[mod.id];
    const isActive = activeModule === mod.id;
    const showNotify = mod.id === "inbox" && totalInboxUnread > 0;

    return (
      <Tooltip key={mod.id} delayDuration={200}>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-testid={`rail-item-${mod.id}`}
            aria-label={mod.label}
            aria-current={isActive ? "page" : undefined}
            onClick={() => handleModuleClick(mod)}
            className={cn(
              "relative flex h-9 w-9 items-center justify-center rounded-md border transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed",
              isActive
                ? "bg-rail-active text-rail-foreground border-border shadow-xs"
                : "border-transparent text-rail-icon hover:bg-rail-active/60 hover:text-rail-foreground",
            )}
          >
            {isActive && (
              <span
                aria-hidden
                className="absolute -left-[9px] top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary"
              />
            )}
            <Icon className="h-[18px] w-[18px]" strokeWidth={isActive ? 2.1 : 1.75} />
            {showNotify && (
              <span
                aria-label={`${totalInboxUnread} unread`}
                data-testid="rail-inbox-dot"
                className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-inbox-notify ring-2 ring-rail"
              />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="flex items-center gap-2 text-xs">
          <span>{mod.label}</span>
          {showNotify && (
            <span className="rounded-full bg-inbox-notify px-1.5 py-0.5 text-[10px] font-semibold text-white font-mono-num">
              {totalInboxUnread > 99 ? "99+" : totalInboxUnread}
            </span>
          )}
        </TooltipContent>
      </Tooltip>
    );
  };

  return (
    <aside
      aria-label="Primary navigation"
      data-testid="primary-app-rail"
      className="flex h-full w-14 shrink-0 flex-col items-center bg-rail text-rail-foreground border-r border-rail-border py-2.5 select-none"
    >
      {/* Workspace emblem + popover (Huly Logo -> SelectWorkspaceMenu pattern) */}
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Workspace menu"
            className="mb-2 flex h-9 w-9 items-center justify-center rounded-md hover:bg-rail-active/70 transition-colors cursor-pointer"
          >
            <BrandLogo size="sm" tone="auto" alt="TaskFlow Pro" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="right" align="start" className="w-60 p-3 space-y-2.5">
          <div className="flex items-center gap-2.5">
            <BrandLogo size="md" tone="auto" alt="" />
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate text-foreground">TaskFlow Pro</p>
              <p className="text-xs text-muted-foreground truncate">
                {user?.organization?.name || "Workspace"}
              </p>
            </div>
          </div>
          <div className="border-t pt-2 space-y-1">
            <button
              type="button"
              onClick={() => {
                navigate("/inbox");
                onNavigate?.();
              }}
              className="w-full flex items-center justify-between px-2 py-1.5 rounded-md text-xs hover:bg-muted text-foreground cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Inbox className="h-3.5 w-3.5 text-muted-foreground" />
                Open Inbox
              </span>
              {totalInboxUnread > 0 && (
                <span className="rounded-full bg-inbox-notify px-1.5 py-0.5 text-[10px] font-semibold text-white font-mono-num">
                  {totalInboxUnread}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                navigate("/integrations");
                onNavigate?.();
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs whitespace-nowrap hover:bg-muted text-foreground cursor-pointer"
            >
              <Plug className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              MCP & Integrations
            </button>
          </div>
        </PopoverContent>
      </Popover>

      {/* Huly Daily To-Do Progress Vertical Pill (Image #1 left rail meter) */}
      {!mobile && typeof dailyProgressPct === "number" && (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-testid="rail-todo-progress-pill"
              aria-label={`Daily to-do completion ${dailyProgressPct}%`}
              onClick={() => selectModule("planner", "/my-tasks")}
              className="relative mb-2 w-9 h-[64px] rounded-xl border border-rail-border bg-card/70 overflow-hidden flex flex-col items-center justify-between py-1.5 cursor-pointer hover:border-primary/45 transition-colors"
            >
              <span
                aria-hidden="true"
                className="huly-todo-meter-fill absolute inset-0"
                style={{
                  transform: `scaleY(${Math.max(0.12, Math.min(1, dailyProgressPct / 100))})`,
                }}
              />
              <span className="relative z-10 text-[10px] font-mono-num font-semibold text-foreground leading-none">
                {dailyProgressPct}%
              </span>
              <span className="relative z-10 text-[8px] font-semibold text-muted-foreground leading-none">
                TO DO
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" className="text-xs">
            Today’s progress: {dailyProgressPct}% completed
          </TooltipContent>
        </Tooltip>
      )}

      {/* Secondary Sidebar toggle (Huly TopMenu button) */}
      {!mobile && (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-testid="toggle-secondary-sidebar"
              aria-label={secondaryOpen ? "Hide secondary sidebar" : "Show secondary sidebar"}
              aria-expanded={secondaryOpen}
              onClick={toggleSecondary}
              className={cn(
                "mb-2 flex h-8 w-8 items-center justify-center rounded-md border transition-colors cursor-pointer",
                !secondaryOpen
                  ? "bg-rail-active border-border text-rail-foreground"
                  : "border-transparent text-rail-icon hover:bg-rail-active/60 hover:text-rail-foreground",
              )}
            >
              {secondaryOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" className="flex items-center gap-2 text-xs">
            <span>{secondaryOpen ? "Hide sidebar" : "Show sidebar"}</span>
            <kbd className="rounded bg-muted px-1 py-0.5 text-[10px] font-mono text-muted-foreground">
              Ctrl+\
            </kbd>
          </TooltipContent>
        </Tooltip>
      )}

      {/* Primary module groups (Huly topApps / divider / midApps) */}
      <nav className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-1.5 py-1">
        {topModules.map(renderRailButton)}

        <div className="my-2 h-px w-6 bg-rail-border shrink-0" role="separator" />

        {midModules.map(renderRailButton)}
      </nav>

      {/* Bottom utility stack (Huly info-box pattern) */}
      <div className="mt-2 flex flex-col items-center gap-1 border-t border-rail-border pt-2.5 w-full">
        {accessScope.canCreateTasks && (
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-testid="rail-new-task"
                aria-label="New Task"
                onClick={openNewTask}
                className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer mb-0.5"
              >
                <Plus className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              New Task
            </TooltipContent>
          </Tooltip>
        )}

        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-testid="rail-search"
              aria-label="Search workspace"
              onClick={openSearch}
              className="flex h-8 w-8 items-center justify-center rounded-md text-rail-icon hover:bg-rail-active/60 hover:text-rail-foreground transition-colors cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" className="flex items-center gap-2 text-xs">
            <span>Search</span>
            <kbd className="rounded bg-muted px-1 py-0.5 text-[10px] font-mono text-muted-foreground">
              ⌘K
            </kbd>
          </TooltipContent>
        </Tooltip>

        {onToggleRightInbox && (
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-testid="rail-toggle-right-inbox"
                aria-label={rightInboxOpen ? "Hide live Inbox drawer" : "Show live Inbox drawer"}
                aria-pressed={rightInboxOpen}
                onClick={onToggleRightInbox}
                className={cn(
                  "relative flex h-8 w-8 items-center justify-center rounded-md border transition-colors cursor-pointer",
                  rightInboxOpen
                    ? "bg-rail-active border-border text-rail-foreground"
                    : "border-transparent text-rail-icon hover:bg-rail-active/60 hover:text-rail-foreground",
                )}
              >
                <Inbox className="h-4 w-4" />
                {totalInboxUnread > 0 && (
                  <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-inbox-notify" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="text-xs">
              {rightInboxOpen ? "Close Inbox drawer" : "Open side Inbox drawer"}
            </TooltipContent>
          </Tooltip>
        )}

        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-testid="rail-theme-toggle"
              aria-label="Toggle theme"
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-md text-rail-icon hover:bg-rail-active/60 hover:text-rail-foreground transition-colors cursor-pointer"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" className="text-xs">
            Switch to {theme === "dark" ? "Light" : "Dark"} mode
          </TooltipContent>
        </Tooltip>

        {bottomModules.map(renderRailButton)}

        {/* User Avatar + AccountPopup (Huly AccountPopup.svelte pattern) */}
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="rail-account-button"
              aria-label="Account menu"
              className="relative mt-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground text-[11px] font-semibold ring-1 ring-border hover:ring-primary/50 transition-colors overflow-hidden cursor-pointer"
            >
              {user?.profile?.avatar_url ? (
                <img
                  src={user.profile.avatar_url}
                  alt={user.profile.name || "User"}
                  className="h-full w-full object-cover"
                />
              ) : (
                initials
              )}
              <span
                aria-hidden
                className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-success ring-2 ring-rail"
              />
            </button>
          </PopoverTrigger>
          <PopoverContent side="right" align="end" className="w-64 p-3 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden">
                {user?.profile?.avatar_url ? (
                  <img src={user.profile.avatar_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  initials
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground truncate">
                  {user?.profile?.name || "Workspace User"}
                </p>
                <p className="text-xs text-muted-foreground truncate">{user?.email || ""}</p>
              </div>
            </div>
            {user?.roles?.[0] && (
              <div className="flex items-center gap-2">
                <RoleBadge role={user.roles[0]} />
                {user?.departmentName && (
                  <span className="text-[11px] text-muted-foreground truncate">{user.departmentName}</span>
                )}
              </div>
            )}
            <div className="border-t pt-2 space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  navigate("/settings?tab=profile");
                  onNavigate?.();
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-foreground hover:bg-muted cursor-pointer"
              >
                <User className="h-3.5 w-3.5 text-muted-foreground" />
                Profile & Security
              </button>
              <button
                type="button"
                onClick={() => {
                  navigate("/integrations");
                  onNavigate?.();
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-foreground hover:bg-muted cursor-pointer"
              >
                <Plug className="h-3.5 w-3.5 text-muted-foreground" />
                MCP & Connected Email
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-destructive hover:bg-destructive/10 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </aside>
  );
}

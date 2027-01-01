import { useState, useEffect, useCallback, useMemo } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Menu, Search, Plus } from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import CreateTaskModal from "@/components/CreateTaskModal";
import SearchOverlay from "@/components/SearchOverlay";
import { ConnectEmailAccountDialog } from "@/components/ConnectEmailAccountDialog";
import { RightInboxDrawer } from "@/components/RightInboxDrawer";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { BrandLogo } from "@/components/BrandLogo";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { WorkspaceNavProvider, useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import { useAuth } from "@/contexts/AuthContext";
import { useTasks } from "@/hooks/useTasks";
import { isFullBleedRoute, PRIMARY_MODULES } from "@/lib/workspaceNav";
import { cn } from "@/lib/utils";

function AppShellInner({
  showNewTask,
  setShowNewTask,
  showSearch,
  setShowSearch,
  showConnectEmail,
  setShowConnectEmail,
  connectEmailPresetId,
}: {
  showNewTask: boolean;
  setShowNewTask: (v: boolean) => void;
  showSearch: boolean;
  setShowSearch: (v: boolean) => void;
  showConnectEmail: boolean;
  setShowConnectEmail: (v: boolean) => void;
  connectEmailPresetId: string | null;
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [rightInboxOpen, setRightInboxOpen] = useState(false);
  const location = useLocation();
  const { accessScope } = useAuth();
  const { tasks } = useTasks({ boundedMax: 200 });
  const { activeModule, totalInboxUnread, emailInbox } = useWorkspaceNav();
  const fullBleed = isFullBleedRoute(location.pathname);
  const activeMeta = PRIMARY_MODULES.find((m) => m.id === activeModule);

  const dailyProgressPct = useMemo(() => {
    if (tasks.length === 0) return 0;
    const done = tasks.filter((t) => t.status === "done").length;
    return Math.round((done / tasks.length) * 100);
  }, [tasks]);

  const showRightDrawer = rightInboxOpen && location.pathname !== "/inbox";

  return (
    <div className="flex h-screen w-full overflow-hidden bg-rail">
      {/* Desktop / tablet dual-sidebar shell */}
      <div className="hidden md:flex shrink-0">
        <AppSidebar
          dailyProgressPct={dailyProgressPct}
          rightInboxOpen={showRightDrawer}
          onToggleRightInbox={() => setRightInboxOpen((v) => !v)}
        />
      </div>

      {/* Mobile drawer hosting both PrimaryAppRail and SecondarySidebar */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="p-0 w-[308px] max-w-[90vw] border-r">
          <AppSidebar onNavigate={() => setMobileNavOpen(false)} mobile />
        </SheetContent>
      </Sheet>

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-background">
        {/* Mobile top bar */}
        <header className="md:hidden flex items-center gap-2.5 px-3 h-14 border-b bg-card shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </Button>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <BrandLogo size="sm" tone="auto" alt="" />
            <span className="font-display font-semibold text-sm tracking-tight truncate">
              {activeMeta?.label || "TaskFlow Pro"}
            </span>
            {activeModule === "inbox" && totalInboxUnread > 0 && (
              <span className="rounded-full bg-inbox-notify px-1.5 py-0.5 text-[10px] font-mono-num font-semibold text-white">
                {totalInboxUnread}
              </span>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => setShowSearch(true)}
            aria-label="Search"
          >
            <Search className="h-4 w-4" />
          </Button>
          {accessScope.canCreateTasks && (
            <Button
              size="icon"
              className="h-9 w-9 shrink-0"
              onClick={() => setShowNewTask(true)}
              aria-label="New task"
            >
              <Plus className="h-4 w-4" />
            </Button>
          )}
        </header>

        {/* Main workspace content */}
        <main
          key={location.pathname}
          className={cn(
            "flex-1 min-h-0 page-enter",
            fullBleed ? "overflow-hidden flex flex-col" : "overflow-y-auto",
          )}
        >
          <RouteErrorBoundary resetKey={`${location.pathname}${location.search}`}>
            <Outlet />
          </RouteErrorBoundary>
        </main>
      </div>

      {showRightDrawer && (
        <RightInboxDrawer onClose={() => setRightInboxOpen(false)} />
      )}

      {showNewTask && <CreateTaskModal onClose={() => setShowNewTask(false)} />}
      {showSearch && (
        <SearchOverlay
          onClose={() => setShowSearch(false)}
          onSelectTask={() => setShowSearch(false)}
        />
      )}
      <ConnectEmailAccountDialog
        open={showConnectEmail}
        onOpenChange={setShowConnectEmail}
        initialPresetId={connectEmailPresetId}
        backendMode={emailInbox.backendMode}
        onConnectGmailOAuth={emailInbox.connectGmailOAuth}
        onConnectOutlookOAuth={emailInbox.connectOutlookOAuth}
        onConnectImap={emailInbox.connectImap}
        onConnectPreviewMailbox={emailInbox.connectPreviewMailbox}
        onAfterConnect={() => emailInbox.refresh()}
      />
    </div>
  );
}

const AppLayout = () => {
  const [showNewTask, setShowNewTask] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showConnectEmail, setShowConnectEmail] = useState(false);
  const [connectEmailPresetId, setConnectEmailPresetId] = useState<string | null>(null);

  const handleOpenConnectEmail = useCallback((presetId?: string) => {
    setConnectEmailPresetId(typeof presetId === "string" ? presetId : null);
    setShowConnectEmail(true);
  }, []);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setShowSearch(true);
    }
  }, []);

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  return (
    <WorkspaceNavProvider
      onNewTask={() => setShowNewTask(true)}
      onSearch={() => setShowSearch(true)}
      onConnectEmail={handleOpenConnectEmail}
    >
      <AppShellInner
        showNewTask={showNewTask}
        setShowNewTask={setShowNewTask}
        showSearch={showSearch}
        setShowSearch={setShowSearch}
        showConnectEmail={showConnectEmail}
        setShowConnectEmail={setShowConnectEmail}
        connectEmailPresetId={connectEmailPresetId}
      />
    </WorkspaceNavProvider>
  );
};

export default AppLayout;

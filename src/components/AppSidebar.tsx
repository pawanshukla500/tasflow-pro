import { PrimaryAppRail } from "@/components/PrimaryAppRail";
import { SecondarySidebar } from "@/components/SecondarySidebar";
import { useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import { cn } from "@/lib/utils";

interface AppSidebarProps {
  onNavigate?: () => void;
  mobile?: boolean;
  dailyProgressPct?: number;
  rightInboxOpen?: boolean;
  onToggleRightInbox?: () => void;
}

/**
 * Dual-sidebar workbench navigation combining Huly's PrimaryAppRail (Main Sidebar)
 * and synchronized SecondarySidebar (Contextual Navigator).
 */
const AppSidebar = ({
  onNavigate,
  mobile = false,
  dailyProgressPct,
  rightInboxOpen,
  onToggleRightInbox,
}: AppSidebarProps) => {
  const { secondaryOpen, setSecondaryOpen } = useWorkspaceNav();

  if (mobile) {
    return (
      <div className="flex h-full w-full overflow-hidden bg-rail">
        <PrimaryAppRail onNavigate={onNavigate} mobile />
        <SecondarySidebar onNavigate={onNavigate} mobile />
      </div>
    );
  }

  return (
    <div className="relative flex h-screen shrink-0">
      <PrimaryAppRail
        onNavigate={onNavigate}
        dailyProgressPct={dailyProgressPct}
        rightInboxOpen={rightInboxOpen}
        onToggleRightInbox={onToggleRightInbox}
      />

      {/* Desktop >= 1024px: docked secondary sidebar */}
      {secondaryOpen && (
        <div className="hidden lg:flex h-full shrink-0">
          <SecondarySidebar onNavigate={onNavigate} />
        </div>
      )}

      {/* Tablet 768px–1023px: Huly 'fly' overlay secondary sidebar */}
      {secondaryOpen && (
        <div className="hidden md:block lg:hidden">
          <div
            aria-hidden="true"
            onClick={() => setSecondaryOpen(false)}
            className="fixed inset-0 left-14 z-30 bg-black/40"
          />
          <div className={cn("fixed top-0 bottom-0 left-14 z-40 shadow-xl")}>
            <SecondarySidebar onNavigate={() => setSecondaryOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
};

export default AppSidebar;

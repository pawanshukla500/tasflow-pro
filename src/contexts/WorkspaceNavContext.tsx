import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { resolveModuleForPath, type PrimaryModuleId } from "@/lib/workspaceNav";
import { useInAppNotifications } from "@/hooks/useInAppNotifications";
import { useEmailInbox, type UseEmailInboxResult } from "@/hooks/useEmailInbox";

export type InboxStream = "all" | "emails" | "activity" | "chat";

export interface InboxFilterState {
  stream: InboxStream;
  accountId: string | null;
  unreadOnly: boolean;
  starredOnly: boolean;
  showArchived: boolean;
}

interface WorkspaceNavContextValue {
  activeModule: PrimaryModuleId;
  secondaryOpen: boolean;
  setSecondaryOpen: (open: boolean) => void;
  toggleSecondary: () => void;
  selectModule: (moduleId: PrimaryModuleId, defaultPath: string) => void;
  openNewTask: () => void;
  openSearch: () => void;
  openConnectEmail: (presetId?: string) => void;
  inboxFilter: InboxFilterState;
  setInboxFilter: (patch: Partial<InboxFilterState>) => void;
  totalInboxUnread: number;
  unreadNotificationsCount: number;
  emailInbox: UseEmailInboxResult;
}

const STORAGE_KEY = "taskflow.secondaryNav.open";

const WorkspaceNavContext = createContext<WorkspaceNavContextValue | undefined>(undefined);

interface WorkspaceNavProviderProps {
  children: ReactNode;
  onNewTask: () => void;
  onSearch: () => void;
  onConnectEmail: (presetId?: string) => void;
  /** Optional overrides for DEV preview routes without auth */
  previewUserId?: string;
  moduleOverride?: PrimaryModuleId;
  onSelectModuleOverride?: (moduleId: PrimaryModuleId, defaultPath: string) => void;
}

export function WorkspaceNavProvider({
  children,
  onNewTask,
  onSearch,
  onConnectEmail,
  previewUserId,
  moduleOverride,
  onSelectModuleOverride,
}: WorkspaceNavProviderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const activeModule = useMemo(
    () => moduleOverride ?? resolveModuleForPath(location.pathname),
    [moduleOverride, location.pathname],
  );
  const lastNonInboxPathRef = useRef<string>("/");

  const [secondaryOpen, setSecondaryOpenState] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "true" || saved === "false") return saved === "true";
    return window.innerWidth >= 1024;
  });

  const [inboxFilter, setInboxFilterState] = useState<InboxFilterState>({
    stream: "all",
    accountId: null,
    unreadOnly: false,
    starredOnly: false,
    showArchived: false,
  });

  const { unreadCount: unreadNotificationsCount } = useInAppNotifications();
  const emailInbox = useEmailInbox({ userIdOverride: previewUserId });

  useEffect(() => {
    if (activeModule !== "inbox") {
      lastNonInboxPathRef.current = `${location.pathname}${location.search}`;
    }
  }, [activeModule, location.pathname, location.search]);

  const setSecondaryOpen = useCallback((open: boolean) => {
    setSecondaryOpenState(open);
    try {
      localStorage.setItem(STORAGE_KEY, String(open));
    } catch {
      /* ignore */
    }
  }, []);

  const toggleSecondary = useCallback(() => {
    setSecondaryOpenState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  // Huly-style primary rail click coordination:
  // - Clicking an inactive module switches to it AND ensures the secondary sidebar is visible.
  // - Clicking the already-active module toggles the secondary sidebar open/closed.
  const selectModule = useCallback(
    (moduleId: PrimaryModuleId, defaultPath: string) => {
      if (moduleId === activeModule) {
        toggleSecondary();
        return;
      }
      setSecondaryOpen(true);
      if (onSelectModuleOverride) {
        onSelectModuleOverride(moduleId, defaultPath);
      } else {
        navigate(defaultPath);
      }
    },
    [activeModule, toggleSecondary, setSecondaryOpen, onSelectModuleOverride, navigate],
  );

  const setInboxFilter = useCallback((patch: Partial<InboxFilterState>) => {
    setInboxFilterState((prev) => ({ ...prev, ...patch }));
  }, []);

  // Global keyboard shortcut: Ctrl+\ or Cmd+\ toggles the secondary sidebar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        toggleSecondary();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleSecondary]);

  const totalInboxUnread = emailInbox.unreadEmailCount + unreadNotificationsCount;

  const value = useMemo<WorkspaceNavContextValue>(
    () => ({
      activeModule,
      secondaryOpen,
      setSecondaryOpen,
      toggleSecondary,
      selectModule,
      openNewTask: onNewTask,
      openSearch: onSearch,
      openConnectEmail: onConnectEmail,
      inboxFilter,
      setInboxFilter,
      totalInboxUnread,
      unreadNotificationsCount,
      emailInbox,
    }),
    [
      activeModule,
      secondaryOpen,
      setSecondaryOpen,
      toggleSecondary,
      selectModule,
      onNewTask,
      onSearch,
      onConnectEmail,
      inboxFilter,
      setInboxFilter,
      totalInboxUnread,
      unreadNotificationsCount,
      emailInbox,
    ],
  );

  return <WorkspaceNavContext.Provider value={value}>{children}</WorkspaceNavContext.Provider>;
}

export function useWorkspaceNav() {
  const ctx = useContext(WorkspaceNavContext);
  if (!ctx) throw new Error("useWorkspaceNav must be used inside WorkspaceNavProvider");
  return ctx;
}

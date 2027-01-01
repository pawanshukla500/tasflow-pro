import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Inbox,
  Mail,
  Bell,
  Search,
  RefreshCw,
  CheckCheck,
  Check,
  Star,
  Archive,
  ArchiveRestore,
  Paperclip,
  Plus,
  MoreVertical,
  ExternalLink,
  CheckSquare,
  SlidersHorizontal,
  Sparkles,
  Keyboard,
  PenSquare,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import { useAuth } from "@/contexts/AuthContext";
import { useInAppNotifications, type InAppNotification } from "@/hooks/useInAppNotifications";
import {
  EmailMessageReader,
  type ScheduleTaskFromEmailOptions,
} from "@/components/EmailMessageReader";
import { ComposeEmailDialog } from "@/components/ComposeEmailDialog";
import { TeamChatPanel } from "@/components/TeamChatPanel";
import CreateTaskModal from "@/components/CreateTaskModal";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import {
  isGmailReauthRequiredError,
  needsGmailReconnect,
  type EmailAccount,
  type InboxEmail,
} from "@/lib/emailIntegration";
import { formatDateIST, formatTimeIST } from "@/lib/time";
import { notificationActionToPath } from "@/lib/notificationNavigation";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type UnifiedInboxItem =
  | { kind: "email"; id: string; timestamp: string; isRead: boolean; email: InboxEmail }
  | { kind: "notification"; id: string; timestamp: string; isRead: boolean; notification: InAppNotification };

function shortDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return formatTimeIST(iso);
  }
  return formatDateIST(iso, { day: "numeric", month: "short" });
}

function senderInitials(name: string | null | undefined, email: string): string {
  const src = (name || email || "?").trim();
  return src
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

/**
 * Unified Huly-style Inbox — combines synced emails, in-app task/workflow notifications,
 * and Team Chat into a keyboard-navigable master-detail workspace synchronized with SecondarySidebar.
 */
const InboxPage = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { inboxFilter, setInboxFilter, openConnectEmail, emailInbox } = useWorkspaceNav();
  const {
    notifications,
    markRead: markNotificationRead,
  } = useInAppNotifications();

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [taskFromEmail, setTaskFromEmail] = useState<{
    email: InboxEmail;
    dueDate?: Date;
    dueTime?: string;
    priority?: "critical" | "high" | "medium" | "low";
  } | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [reconnectingGmailId, setReconnectingGmailId] = useState<string | null>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);

  // Handle Google/Gmail and Microsoft/Outlook OAuth callback query params cleanly
  useEffect(() => {
    const gmailStatus = searchParams.get("gmail");
    const googleStatus = searchParams.get("google");
    const outlookStatus = searchParams.get("outlook");
    const reason = searchParams.get("reason");
    if (gmailStatus === "connected" || googleStatus === "connected" || outlookStatus === "connected") {
      toast.success(
        outlookStatus === "connected"
          ? "Outlook / Microsoft 365 connected. Syncing messages…"
          : "Gmail connected. Syncing messages…",
      );
      const next = new URLSearchParams(searchParams);
      next.delete("gmail");
      next.delete("google");
      next.delete("outlook");
      next.delete("reason");
      setSearchParams(next, { replace: true });
      void emailInbox.syncNow().catch(() => {});
    } else if (googleStatus === "error" || outlookStatus === "error") {
      toast.error(reason ? `Email connection failed: ${reason}` : "Email connection failed");
      const next = new URLSearchParams(searchParams);
      next.delete("google");
      next.delete("outlook");
      next.delete("reason");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, emailInbox]);

  const accountById = useMemo(
    () => new Map(emailInbox.accounts.map((a) => [a.id, a])),
    [emailInbox.accounts],
  );

  const expiredGmailAccounts = useMemo(
    () => emailInbox.accounts.filter((a) => needsGmailReconnect(a)),
    [emailInbox.accounts],
  );

  const openScheduleTaskFromEmail = useCallback(
    (email: InboxEmail, schedule?: ScheduleTaskFromEmailOptions) => {
      const text = `${email.subject} ${email.snippet || ""}`.toLowerCase();
      const inferredPriority: "critical" | "high" | "medium" | "low" =
        /\b(p0|critical|blocker|outage|sev1)\b/.test(text)
          ? "critical"
          : /\b(urgent|asap|sla|escalation|deadline|p1)\b/.test(text)
            ? "high"
            : "medium";
      setTaskFromEmail({
        email,
        dueDate: schedule?.dueDate,
        dueTime: schedule?.dueTime,
        priority: inferredPriority,
      });
    },
    [],
  );

  const handleQuickConnectGmail = async () => {
    setConnectingGmail(true);
    try {
      const res = await emailInbox.connectGmailOAuth(`${window.location.origin}/inbox`);
      if (res.mode === "popup") {
        toast.success("Gmail connected. Syncing your inbox…");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect Gmail");
    } finally {
      setConnectingGmail(false);
    }
  };

  const handleReconnectGmailAccount = async (account: EmailAccount) => {
    setReconnectingGmailId(account.id);
    try {
      const res = await emailInbox.connectGmailOAuth(
        `${window.location.origin}/inbox`,
        account.email_address,
        { isReconnect: true },
      );
      if (res.mode === "popup") {
        toast.success(`Reconnected ${account.email_address}. Syncing messages…`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reconnect Gmail");
    } finally {
      setReconnectingGmailId(null);
    }
  };

  // Build chronologically sorted unified list matching Huly's NavigationClient merge pattern
  const items = useMemo<UnifiedInboxItem[]>(() => {
    const merged: UnifiedInboxItem[] = [];
    const includeEmails = inboxFilter.stream === "all" || inboxFilter.stream === "emails";
    const includeActivity =
      (inboxFilter.stream === "all" || inboxFilter.stream === "activity") &&
      !inboxFilter.accountId &&
      !inboxFilter.starredOnly &&
      !inboxFilter.showArchived;

    if (includeEmails) {
      for (const email of emailInbox.emails) {
        if (inboxFilter.accountId && email.account_id !== inboxFilter.accountId) continue;
        if (inboxFilter.showArchived) {
          if (!email.is_archived) continue;
        } else if (email.is_archived) {
          continue;
        }
        if (inboxFilter.starredOnly && !email.is_starred) continue;
        if (inboxFilter.unreadOnly && email.is_read) continue;
        merged.push({
          kind: "email",
          id: email.id,
          timestamp: email.received_at,
          isRead: email.is_read,
          email,
        });
      }
    }

    if (includeActivity) {
      for (const n of notifications) {
        const isRead = Boolean(n.read_at);
        if (inboxFilter.unreadOnly && isRead) continue;
        merged.push({
          kind: "notification",
          id: n.id,
          timestamp: n.created_at,
          isRead,
          notification: n,
        });
      }
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? merged.filter((item) => {
          if (item.kind === "email") {
            const e = item.email;
            return (
              e.subject.toLowerCase().includes(q) ||
              (e.sender_name || "").toLowerCase().includes(q) ||
              e.sender_email.toLowerCase().includes(q) ||
              (e.snippet || "").toLowerCase().includes(q)
            );
          }
          const n = item.notification;
          return (
            n.title.toLowerCase().includes(q) ||
            (n.body || "").toLowerCase().includes(q)
          );
        })
      : merged;

    filtered.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return filtered;
  }, [emailInbox.emails, notifications, inboxFilter, searchQuery]);

  const itemKey = (item: UnifiedInboxItem) => `${item.kind}:${item.id}`;

  const selectedItem = useMemo(
    () => items.find((i) => itemKey(i) === selectedKey) ?? null,
    [items, selectedKey],
  );

  const selectedEmailThreadMessages = useMemo(() => {
    if (selectedItem?.kind !== "email" || !selectedItem.email.thread_id) return [];
    return emailInbox.emails.filter(
      (m) =>
        m.account_id === selectedItem.email.account_id &&
        m.thread_id === selectedItem.email.thread_id,
    );
  }, [selectedItem, emailInbox.emails]);

  // Auto-select first item on desktop when list changes and selection disappears
  useEffect(() => {
    if (items.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !items.some((i) => itemKey(i) === selectedKey)) {
      setSelectedKey(itemKey(items[0]));
    }
  }, [items, selectedKey]);

  const handleSelectItem = useCallback(
    (item: UnifiedInboxItem) => {
      setSelectedKey(itemKey(item));
      setMobileShowDetail(true);
      if (item.kind === "email" && !item.email.is_read) {
        void emailInbox.markEmailRead(item.email.id, true);
      } else if (item.kind === "notification" && !item.notification.read_at) {
        void markNotificationRead(item.notification.id);
      }
    },
    [emailInbox, markNotificationRead],
  );

  // Huly-style keyboard triage on the Inbox list & reader (ArrowUp/Down/J/K, E/Backspace, U, S, T)
  useEffect(() => {
    if (inboxFilter.stream === "chat") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(
            target.closest(
              'select, [role="combobox"], [role="listbox"], [role="menu"], [role="menuitem"], [role="dialog"], [aria-modal="true"]',
            ),
          ))
      ) {
        return;
      }
      if (items.length === 0) return;
      const idx = selectedItem ? items.findIndex((i) => itemKey(i) === itemKey(selectedItem)) : -1;

      const scrollKeyIntoView = (targetItem: UnifiedInboxItem) => {
        const key = itemKey(targetItem);
        const el = document.querySelector(`[data-inbox-key="${CSS.escape ? CSS.escape(key) : key}"]`);
        if (el instanceof HTMLElement && typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ block: "nearest" });
        }
      };

      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        const next = items[Math.min(idx + 1, items.length - 1)];
        if (next) {
          handleSelectItem(next);
          scrollKeyIntoView(next);
        }
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        const prev = items[Math.max(idx - 1, 0)];
        if (prev) {
          handleSelectItem(prev);
          scrollKeyIntoView(prev);
        }
      } else if (selectedItem?.kind === "email") {
        const email = selectedItem.email;
        if (e.key === "e" || e.key === "Backspace") {
          e.preventDefault();
          void emailInbox.archiveEmail(email.id, !email.is_archived);
          toast.success(email.is_archived ? "Moved to Inbox" : "Archived");
        } else if (e.key === "u") {
          e.preventDefault();
          void emailInbox.markEmailRead(email.id, !email.is_read);
        } else if (e.key === "s") {
          e.preventDefault();
          void emailInbox.toggleEmailStar(email.id, !email.is_starred);
        } else if (e.key === "t") {
          e.preventDefault();
          openScheduleTaskFromEmail(email);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inboxFilter.stream, items, selectedItem, emailInbox, handleSelectItem, openScheduleTaskFromEmail]);

  if (inboxFilter.stream === "chat") {
    return <TeamChatPanel />;
  }

  const activeAccount = inboxFilter.accountId ? accountById.get(inboxFilter.accountId) : undefined;
  const headerTitle = activeAccount
    ? activeAccount.display_name || activeAccount.email_address
    : inboxFilter.showArchived
      ? "Archived"
      : inboxFilter.starredOnly
        ? "Starred"
        : inboxFilter.stream === "emails"
          ? "Synced Emails"
          : inboxFilter.stream === "activity"
            ? "Activity & Alerts"
            : "All Inbox";

  const unreadInView = items.filter((i) => !i.isRead).length;

  const handleSyncAll = async () => {
    try {
      const res = await emailInbox.syncNow(inboxFilter.accountId);
      const firstErr = res.accounts?.find((a) => a.error);
      if (firstErr?.error) {
        const failedAcc = accountById.get(firstErr.accountId);
        if (
          failedAcc &&
          failedAcc.provider === "gmail_oauth" &&
          (firstErr.errorCode === "GMAIL_REAUTH_REQUIRED" ||
            isGmailReauthRequiredError(firstErr.error))
        ) {
          toast.error(firstErr.error, {
            action: {
              label: "Reconnect Gmail",
              onClick: () => void handleReconnectGmailAccount(failedAcc),
            },
          });
        } else {
          toast.error(firstErr.error);
        }
        return;
      }
      toast.success(
        res.synced > 0
          ? `Synced ${res.synced} new message${res.synced === 1 ? "" : "s"}`
          : "All connected accounts are up to date",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to sync email");
    }
  };

  const handleMarkAllRead = async () => {
    const unreadEmailIds = items
      .filter((i): i is Extract<UnifiedInboxItem, { kind: "email" }> => i.kind === "email" && !i.isRead)
      .map((i) => i.email.id);
    const unreadNotificationIds = items
      .filter(
        (i): i is Extract<UnifiedInboxItem, { kind: "notification" }> =>
          i.kind === "notification" && !i.isRead,
      )
      .map((i) => i.notification.id);
    await Promise.all([
      unreadEmailIds.length ? emailInbox.markAllRead(unreadEmailIds) : Promise.resolve(),
      ...unreadNotificationIds.map((id) => markNotificationRead(id)),
    ]);
    toast.success("Marked all visible items as read");
  };

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden bg-background" data-testid="unified-inbox-page">
      {/* Left: Huly Inbox List Pane */}
      <section
        aria-label="Inbox items"
        className={cn(
          "w-full md:w-[340px] lg:w-[380px] border-r bg-card flex flex-col shrink-0 min-h-0",
          mobileShowDetail && "hidden md:flex",
        )}
      >
        {/* Compact Huly InboxHeader */}
        <header className="px-3.5 h-[52px] border-b flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-[15px] font-bold tracking-tight text-foreground truncate">
              {headerTitle}
            </h1>
            {unreadInView > 0 && (
              <span className="rounded-full border border-inbox-notify/45 bg-inbox-notify/12 text-foreground px-1.5 py-0.5 text-[10px] font-mono-num font-semibold">
                {unreadInView}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-foreground cursor-pointer"
              title="Compose email"
              aria-label="Compose email"
              data-testid="inbox-compose-btn"
              onClick={() => {
                if (emailInbox.accounts.length === 0) {
                  openConnectEmail();
                } else {
                  setComposeOpen(true);
                }
              }}
            >
              <PenSquare className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-foreground"
              title="Sync email accounts"
              aria-label="Sync email accounts"
              disabled={emailInbox.syncing}
              onClick={() => void handleSyncAll()}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", emailInbox.syncing && "animate-spin")} />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  aria-label="Inbox view options"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  onClick={() => setInboxFilter({ unreadOnly: !inboxFilter.unreadOnly })}
                >
                  <span className="flex-1">Unread only</span>
                  {inboxFilter.unreadOnly && <Badge variant="secondary" className="text-[10px]">On</Badge>}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setInboxFilter({ showArchived: !inboxFilter.showArchived })}
                >
                  <span className="flex-1">Show archived</span>
                  {inboxFilter.showArchived && <Badge variant="secondary" className="text-[10px]">On</Badge>}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  aria-label="Inbox actions"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => void handleMarkAllRead()}>
                  <CheckCheck className="h-3.5 w-3.5 mr-2" />
                  Mark all read
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => openConnectEmail()}>
                  <Plus className="h-3.5 w-3.5 mr-2" />
                  Connect email account
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate("/integrations?section=email")}>
                  <Mail className="h-3.5 w-3.5 mr-2" />
                  Manage integrations
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Search + inline stream tabs (helpful on tablet/mobile when Secondary Sidebar is closed) */}
        <div className="p-2.5 border-b space-y-2 shrink-0">
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Filter inbox messages"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter subject, sender, content…"
              className="h-8 text-xs pl-8 bg-background"
            />
          </div>
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: "all", label: "All" },
                { id: "emails", label: "Emails" },
                { id: "activity", label: "Activity" },
                { id: "chat", label: "Chat" },
              ] as const
            ).map((tab) => {
              const active = inboxFilter.stream === tab.id && !inboxFilter.accountId;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setInboxFilter({
                      stream: tab.id,
                      accountId: null,
                      showArchived: false,
                      starredOnly: false,
                    })
                  }
                  className={cn(
                    "px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer",
                    active
                      ? "bg-primary/12 text-primary font-semibold"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
            <button
              type="button"
              data-testid="inbox-unread-toggle"
              aria-pressed={inboxFilter.unreadOnly}
              onClick={() => setInboxFilter({ unreadOnly: !inboxFilter.unreadOnly })}
              className={cn(
                "ml-auto px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer border",
                inboxFilter.unreadOnly
                  ? "bg-inbox-notify/12 text-foreground border-inbox-notify/50 font-semibold"
                  : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              Unread
            </button>
            {emailInbox.accounts.length === 0 && (
              <button
                type="button"
                onClick={openConnectEmail}
                className="px-2 py-1 rounded-md text-[11px] font-medium text-primary hover:bg-primary/10 whitespace-nowrap cursor-pointer flex items-center gap-1"
              >
                <Plus className="h-3 w-3" />
                Connect mail
              </button>
            )}
          </div>
        </div>

        {/* Expired Gmail session banner (1-click synchronous reconnect) */}
        {expiredGmailAccounts.length > 0 && (
          <div
            data-testid="inbox-gmail-reauth-banner"
            className="px-3 py-2 border-b bg-warning/10 flex items-center justify-between gap-2 shrink-0"
          >
            <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-foreground">
              <AlertCircle className="h-3.5 w-3.5 text-warning shrink-0" />
              <span className="truncate">
                Gmail session expired ({expiredGmailAccounts[0].email_address})
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              className="h-6 px-2 text-[11px] shrink-0 cursor-pointer"
              data-testid="inbox-reconnect-gmail-btn"
              disabled={reconnectingGmailId === expiredGmailAccounts[0].id}
              onClick={() => void handleReconnectGmailAccount(expiredGmailAccounts[0])}
            >
              {reconnectingGmailId === expiredGmailAccounts[0].id ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                "Reconnect"
              )}
            </Button>
          </div>
        )}

        {/* Scrollable Huly InboxCard stream */}
        <div ref={listContainerRef} className="flex-1 overflow-y-auto divide-y divide-border/70">
          {emailInbox.loading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Loading inbox…</div>
          ) : items.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <div className="h-10 w-10 rounded-xl bg-muted flex items-center justify-center mx-auto">
                <Inbox className="h-5 w-5 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {inboxFilter.showArchived
                    ? "No archived messages"
                    : emailInbox.accounts.length === 0 && inboxFilter.stream !== "activity"
                      ? "Connect your email to get started"
                      : "Inbox is clear"}
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {emailInbox.accounts.length === 0 && inboxFilter.stream !== "activity"
                    ? "Connect Gmail or any IMAP mailbox to sync messages directly into TaskFlow."
                    : "You don’t have any messages matching this view."}
                </p>
              </div>
              {emailInbox.accounts.length === 0 && (
                <div className="flex flex-col items-center gap-1.5">
                  <Button
                    size="sm"
                    className="h-8 text-xs cursor-pointer"
                    data-testid="inbox-list-connect-gmail-btn"
                    disabled={connectingGmail}
                    onClick={() => void handleQuickConnectGmail()}
                  >
                    {connectingGmail ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <span className="h-4 w-4 rounded-full bg-white flex items-center justify-center mr-1.5 shrink-0">
                        <AiBrandIcon brand="google" size={11} />
                      </span>
                    )}
                    Connect Gmail
                  </Button>
                  <button
                    type="button"
                    onClick={() => openConnectEmail()}
                    className="text-[11px] text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                  >
                    Or connect Outlook, Zoho, or IMAP
                  </button>
                </div>
              )}
            </div>
          ) : (
            items.map((item) => {
              const key = itemKey(item);
              const selected = selectedKey === key;

              if (item.kind === "email") {
                const email = item.email;
                const acc = accountById.get(email.account_id);
                return (
                  <div
                    key={key}
                    data-inbox-key={key}
                    data-testid={`inbox-item-${email.id}`}
                    className={cn(
                      "group relative transition-colors select-none",
                      selected ? "bg-accent/70" : "hover:bg-muted/50",
                    )}
                  >
                    {selected && (
                      <span
                        aria-hidden
                        className="absolute left-0 top-0 bottom-0 w-[3px] bg-primary"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => handleSelectItem(item)}
                      className="w-full text-left px-3.5 py-3 pr-11 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="relative mt-0.5 shrink-0">
                          <div className="h-8 w-8 rounded-full bg-primary/12 text-primary text-[11px] font-semibold flex items-center justify-center">
                            {senderInitials(email.sender_name, email.sender_email)}
                          </div>
                          {!email.is_read && (
                            <span
                              aria-label="Unread"
                              className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-inbox-notify ring-2 ring-card"
                            />
                          )}
                        </div>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                "text-xs truncate",
                                email.is_read
                                  ? "font-medium text-foreground/80"
                                  : "font-semibold text-foreground",
                              )}
                            >
                              {email.sender_name || email.sender_email}
                            </span>
                            <span className="text-[10px] font-mono-num text-muted-foreground shrink-0">
                              {shortDate(email.received_at)}
                            </span>
                          </div>

                          <p
                            className={cn(
                              "text-[13px] truncate leading-snug",
                              email.is_read
                                ? "font-normal text-foreground/85"
                                : "font-semibold text-foreground",
                            )}
                          >
                            {email.subject}
                          </p>

                          <p className="text-xs text-muted-foreground line-clamp-1">
                            {email.snippet || email.body_text || "No preview"}
                          </p>

                          <div className="flex items-center gap-1.5 pt-1">
                            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              <Mail className="h-2.5 w-2.5" />
                              {acc?.provider === "gmail_oauth" ? "Gmail" : "Mail"}
                            </span>
                            {email.has_attachments && (
                              <Paperclip className="h-3 w-3 text-muted-foreground" aria-label="Has attachments" />
                            )}
                            {email.is_starred && (
                              <Star className="h-3 w-3 fill-warning text-warning" aria-label="Starred" />
                            )}
                            {email.linked_task_id && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-success/12 px-1.5 py-0.5 text-[10px] font-medium text-success">
                                <CheckSquare className="h-2.5 w-2.5" />
                                Task
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>

                    {/* Sibling 1-click done control (24x24px hit target, never nested inside a button role) */}
                    <button
                      type="button"
                      data-testid={`inbox-done-${email.id}`}
                      title={email.is_archived ? "Restore to Inbox" : "Mark done & archive"}
                      aria-label={email.is_archived ? "Restore to Inbox" : "Mark done and archive"}
                      onClick={(e) => {
                        e.stopPropagation();
                        void emailInbox.markEmailRead(email.id, true);
                        void emailInbox.archiveEmail(email.id, !email.is_archived);
                        toast.success(email.is_archived ? "Restored to Inbox" : "Marked done");
                      }}
                      className={cn(
                        "absolute right-2.5 top-2.5 h-6 w-6 rounded-full border flex items-center justify-center transition-colors cursor-pointer",
                        email.is_archived
                          ? "border-success bg-success/15 text-success"
                          : "border-border/90 text-transparent hover:border-success hover:text-success hover:bg-success/10",
                      )}
                    >
                      <Check className="h-3 w-3" />
                    </button>

                    {/* Hover quick actions (sibling controls: star/archive) */}
                    <div className="absolute right-2 bottom-2 hidden group-hover:flex group-focus-within:flex items-center gap-0.5 rounded-md bg-muted/95 p-0.5">
                      <button
                        type="button"
                        title={email.is_starred ? "Unstar" : "Star"}
                        aria-label={email.is_starred ? "Unstar email" : "Star email"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void emailInbox.toggleEmailStar(email.id, !email.is_starred);
                        }}
                        className="h-6 w-6 flex items-center justify-center rounded hover:bg-muted cursor-pointer"
                      >
                        <Star
                          className={cn(
                            "h-3 w-3",
                            email.is_starred ? "fill-warning text-warning" : "text-muted-foreground",
                          )}
                        />
                      </button>
                      <button
                        type="button"
                        title={email.is_archived ? "Unarchive" : "Archive"}
                        aria-label={email.is_archived ? "Unarchive email" : "Archive email"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void emailInbox.archiveEmail(email.id, !email.is_archived);
                          toast.success(email.is_archived ? "Moved to Inbox" : "Archived");
                        }}
                        className="h-6 w-6 flex items-center justify-center rounded hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {email.is_archived ? (
                          <ArchiveRestore className="h-3 w-3" />
                        ) : (
                          <Archive className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              }

              // In-app activity notification card
              const n = item.notification;
              return (
                <div
                  key={key}
                  data-inbox-key={key}
                  className={cn(
                    "relative transition-colors select-none",
                    selected ? "bg-accent/70" : "hover:bg-muted/50",
                  )}
                >
                  {selected && (
                    <span
                      aria-hidden
                      className="absolute left-0 top-0 bottom-0 w-[3px] bg-primary"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => handleSelectItem(item)}
                    className={cn(
                      "w-full text-left px-3.5 py-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50",
                      !item.isRead && "pr-11",
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="relative mt-0.5 shrink-0">
                        <div className="h-8 w-8 rounded-full bg-muted text-foreground flex items-center justify-center">
                          <Bell className="h-3.5 w-3.5" />
                        </div>
                        {!item.isRead && (
                          <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-inbox-notify ring-2 ring-card" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium capitalize text-muted-foreground truncate">
                            {n.notification_type.replace(/_/g, " ")}
                          </span>
                          <span className="text-[10px] font-mono-num text-muted-foreground shrink-0">
                            {shortDate(n.created_at)}
                          </span>
                        </div>
                        <p
                          className={cn(
                            "text-[13px] leading-snug line-clamp-2",
                            item.isRead ? "font-normal text-foreground/85" : "font-semibold text-foreground",
                          )}
                        >
                          {n.title}
                        </p>
                        {n.body && (
                          <p className="text-xs text-muted-foreground line-clamp-1">{n.body}</p>
                        )}
                      </div>
                    </div>
                  </button>
                  {!item.isRead && (
                    <button
                      type="button"
                      title="Mark as read"
                      aria-label="Mark notification as read"
                      onClick={(e) => {
                        e.stopPropagation();
                        void markNotificationRead(n.id);
                      }}
                      className="absolute right-2.5 top-2.5 h-6 w-6 rounded-full border border-border/90 text-transparent hover:border-success hover:text-success hover:bg-success/10 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="hidden md:flex items-center justify-between px-3 py-1.5 border-t text-[11px] text-muted-foreground shrink-0">
          <div className="inline-flex items-center gap-2.5 flex-wrap">
            <Keyboard className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span><kbd className="huly-kbd">↑/↓</kbd> navigate</span>
            <span><kbd className="huly-kbd">E</kbd> archive</span>
            <span><kbd className="huly-kbd">U</kbd> unread</span>
            <span><kbd className="huly-kbd">T</kbd> create task</span>
          </div>
          <span className="font-mono-num">{items.length}</span>
        </div>
      </section>

      {/* Right: Huly Detail / Reader Pane */}
      <section
        aria-label="Message details"
        className={cn(
          "flex-1 min-w-0 flex flex-col bg-background min-h-0",
          !mobileShowDetail && "hidden md:flex",
        )}
      >
        {selectedItem?.kind === "email" ? (
          <EmailMessageReader
            key={selectedItem.email.id}
            email={selectedItem.email}
            account={accountById.get(selectedItem.email.account_id)}
            threadMessages={selectedEmailThreadMessages}
            onBack={() => setMobileShowDetail(false)}
            onToggleRead={(e) => emailInbox.markEmailRead(e.id, !e.is_read)}
            onToggleStar={(e) => emailInbox.toggleEmailStar(e.id, !e.is_starred)}
            onToggleArchive={async (e) => {
              await emailInbox.archiveEmail(e.id, !e.is_archived);
              toast.success(e.is_archived ? "Moved to Inbox" : "Archived");
            }}
            onCreateTaskFromEmail={openScheduleTaskFromEmail}
            onSendReply={(e, body, options) => emailInbox.replyToEmail(e, body, options)}
            onReconnectGmail={handleReconnectGmailAccount}
          />
        ) : selectedItem?.kind === "notification" ? (
          <div className="flex flex-1 flex-col min-h-0">
            <div className="px-4 h-[52px] border-b bg-card flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="md:hidden h-8 px-2 text-xs"
                  onClick={() => setMobileShowDetail(false)}
                >
                  Back
                </Button>
                <Badge variant="secondary" className="text-[11px] capitalize">
                  {selectedItem.notification.notification_type.replace(/_/g, " ")}
                </Badge>
              </div>
              {selectedItem.notification.action_url && (
                <Button
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() =>
                    navigate(notificationActionToPath(selectedItem.notification.action_url!))
                  }
                >
                  Open in TaskFlow
                  <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
                </Button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <div className="max-w-2xl rounded-lg border bg-card p-5 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <h2 className="text-lg font-bold text-foreground leading-snug">
                    {selectedItem.notification.title}
                  </h2>
                  <span className="text-xs font-mono-num text-muted-foreground shrink-0">
                    {formatDateIST(selectedItem.notification.created_at, {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {selectedItem.notification.body && (
                  <p className="text-sm text-foreground/85 leading-relaxed whitespace-pre-wrap">
                    {selectedItem.notification.body}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="max-w-sm space-y-4">
              <div className="h-12 w-12 rounded-xl bg-card border flex items-center justify-center mx-auto">
                <Mail className="h-6 w-6 text-primary" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  {emailInbox.accounts.length === 0
                    ? "Your unified TaskFlow Inbox"
                    : "Select a message to read"}
                </h2>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {emailInbox.accounts.length === 0
                    ? "Connect Gmail, Outlook / Microsoft 365, Zoho, or any IMAP/SMTP mailbox to sync incoming messages, reply in context, and convert emails into tracked tasks."
                    : "Pick any email or activity update on the left, or press ↑ / ↓ to triage with your keyboard."}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {emailInbox.accounts.length === 0 && (
                  <Button
                    size="sm"
                    className="cursor-pointer"
                    data-testid="inbox-quick-connect-gmail-btn"
                    disabled={connectingGmail}
                    onClick={() => void handleQuickConnectGmail()}
                  >
                    {connectingGmail ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <span className="h-4 w-4 rounded-full bg-white flex items-center justify-center mr-1.5 shrink-0">
                        <AiBrandIcon brand="google" size={11} />
                      </span>
                    )}
                    Connect Gmail
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={emailInbox.accounts.length === 0 ? "outline" : "default"}
                  className="cursor-pointer"
                  onClick={() => openConnectEmail()}
                >
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  {emailInbox.accounts.length === 0 ? "Other email" : "Connect email account"}
                </Button>
                {emailInbox.backendMode === "local_preview" && emailInbox.accounts.length === 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await emailInbox.connectPreviewMailbox("ops@youthnic.shop", "Youthnic Ops");
                      toast.success("Synced preview mailbox");
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                    Try sample sync
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {taskFromEmail && (
        <CreateTaskModal
          initialTitle={taskFromEmail.email.subject}
          initialDescription={[
            `Scheduled from email`,
            `From: ${
              taskFromEmail.email.sender_name
                ? `${taskFromEmail.email.sender_name} <${taskFromEmail.email.sender_email}>`
                : taskFromEmail.email.sender_email
            }`,
            "",
            (taskFromEmail.email.body_text || taskFromEmail.email.snippet || "").slice(0, 1200),
          ].join("\n")}
          initialDueDate={taskFromEmail.dueDate}
          initialDueTime={taskFromEmail.dueTime}
          initialPriority={taskFromEmail.priority}
          initialAssignees={user?.id ? [user.id] : undefined}
          onClose={() => setTaskFromEmail(null)}
          onCreated={(createdTaskId) => {
            if (createdTaskId) {
              void emailInbox.linkEmailToTask(taskFromEmail.email.id, createdTaskId);
            }
            setTaskFromEmail(null);
          }}
        />
      )}
      <ComposeEmailDialog
        open={composeOpen}
        onOpenChange={setComposeOpen}
        accounts={emailInbox.accounts}
        defaultAccountId={inboxFilter.accountId}
        onSend={emailInbox.composeEmail}
      />
    </div>
  );
};

export default InboxPage;

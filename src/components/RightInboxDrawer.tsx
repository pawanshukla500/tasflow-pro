import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckSquare, ListFilter, MessageSquare, X } from "lucide-react";
import { useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import { useInAppNotifications } from "@/hooks/useInAppNotifications";
import { formatDateIST } from "@/lib/time";
import { notificationActionToPath } from "@/lib/notificationNavigation";
import { cn } from "@/lib/utils";

type DrawerTab = "all" | "tasks" | "chat";

export interface RightInboxItem {
  id: string;
  tab: "tasks" | "chat";
  actor: string;
  action: string;
  snippet?: string;
  contextLabel: string;
  timestamp: string;
  unread: boolean;
  actionUrl?: string | null;
  sourceKind?: "email" | "notification" | "preview";
}

interface RightInboxDrawerProps {
  onClose: () => void;
  /** Optional preview feed items when viewing /__dev__/workspace without Supabase notifications */
  previewItems?: RightInboxItem[];
  onOpenFullInbox?: () => void;
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function relativeTimeLabel(iso: string): string {
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hour${diffHr === 1 ? "" : "s"} ago`;
  return formatDateIST(iso, { day: "numeric", month: "short" });
}

const AVATAR_STYLES = [
  "bg-primary/18 text-primary",
  "bg-warning/18 text-warning",
  "bg-success/18 text-success",
  "bg-accent text-accent-foreground",
] as const;

function avatarClassFor(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return AVATAR_STYLES[sum % AVATAR_STYLES.length];
}

/**
 * Huly collapsible right-hand Inbox panel (Image #1 right pane):
 * All / Tasks / Chat underline tabs, actor avatars, relative time + project context, and unread blue dots.
 */
export function RightInboxDrawer({
  onClose,
  previewItems,
  onOpenFullInbox,
}: RightInboxDrawerProps) {
  const navigate = useNavigate();
  const { emailInbox } = useWorkspaceNav();
  const { notifications, markRead } = useInAppNotifications();
  const [tab, setTab] = useState<DrawerTab>("all");
  const [readIds, setReadIds] = useState<Record<string, boolean>>({});

  const items = useMemo<RightInboxItem[]>(() => {
    const merged: RightInboxItem[] = [];

    for (const n of notifications) {
      const isChat = n.notification_type.toLowerCase().includes("chat") ||
        n.notification_type.toLowerCase().includes("mention");
      merged.push({
        id: `notif:${n.id}`,
        tab: isChat ? "chat" : "tasks",
        actor: n.title.split(" ").slice(0, 2).join(" "),
        action: n.title,
        snippet: n.body || undefined,
        contextLabel: n.notification_type.replace(/_/g, " "),
        timestamp: n.created_at,
        unread: !n.read_at && !readIds[`notif:${n.id}`],
        actionUrl: n.action_url,
        sourceKind: "notification",
      });
    }

    for (const e of emailInbox.emails.filter((m) => !m.is_archived).slice(0, 8)) {
      merged.push({
        id: `email:${e.id}`,
        tab: "tasks",
        actor: e.sender_name || e.sender_email.split("@")[0],
        action: e.subject,
        snippet: e.snippet || undefined,
        contextLabel: "Synced Gmail",
        timestamp: e.received_at,
        unread: !e.is_read && !readIds[`email:${e.id}`],
        actionUrl: "/inbox",
        sourceKind: "email",
      });
    }

    if (merged.length < 3 && previewItems?.length) {
      for (const p of previewItems) {
        merged.push({
          ...p,
          unread: p.unread && !readIds[p.id],
        });
      }
    }

    merged.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return merged;
  }, [notifications, emailInbox.emails, previewItems, readIds]);

  const tasksUnreadCount = items.filter((i) => i.tab === "tasks" && i.unread).length;
  const visible = tab === "all" ? items : items.filter((i) => i.tab === tab);

  const handleClickItem = (item: RightInboxItem) => {
    setReadIds((prev) => ({ ...prev, [item.id]: true }));
    if (item.sourceKind === "notification") {
      void markRead(item.id.replace("notif:", ""));
    } else if (item.sourceKind === "email") {
      void emailInbox.markEmailRead(item.id.replace("email:", ""), true);
    }
    if (onOpenFullInbox && (!item.actionUrl || item.actionUrl === "/inbox")) {
      onOpenFullInbox();
      return;
    }
    if (item.actionUrl) {
      navigate(notificationActionToPath(item.actionUrl));
    }
  };

  return (
    <aside
      aria-label="Live Inbox panel"
      data-testid="right-inbox-drawer"
      className="hidden xl:flex w-[306px] shrink-0 flex-col border-l border-sidebar-border bg-sidebar text-sidebar-foreground overflow-hidden select-none"
    >
      {/* Header */}
      <div className="h-[50px] px-4 border-b border-sidebar-border flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-[15px] font-semibold text-sidebar-foreground tracking-tight">Inbox</h2>
        <button
          type="button"
          data-testid="right-inbox-close"
          onClick={onClose}
          aria-label="Close Inbox panel"
          className="h-7 w-7 rounded-md flex items-center justify-center text-muted-foreground hover:bg-muted/70 hover:text-foreground transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Underline tabs: All | Tasks [n] | Chat */}
      <div className="flex items-center gap-1 px-3 border-b border-sidebar-border shrink-0">
        {(
          [
            { id: "all", label: "All", icon: ListFilter, badge: 0 },
            { id: "tasks", label: "Tasks", icon: CheckSquare, badge: tasksUnreadCount },
            { id: "chat", label: "Chat", icon: MessageSquare, badge: 0 },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`right-inbox-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={cn(
                "relative inline-flex items-center gap-1.5 px-2.5 py-2.5 text-xs font-medium transition-colors cursor-pointer",
                active
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <t.icon className="h-3.5 w-3.5 opacity-80" />
              <span>{t.label}</span>
              {t.badge > 0 && (
                <span className="rounded-full bg-primary text-primary-foreground px-1.5 py-0.2 text-[10px] font-mono-num font-semibold leading-tight">
                  {t.badge}
                </span>
              )}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-full bg-primary"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Stream items */}
      <div className="flex-1 overflow-y-auto divide-y divide-sidebar-border/80">
        {visible.length === 0 ? (
          <div className="px-4 py-10 text-center space-y-1">
            <p className="text-xs font-medium text-foreground">All caught up</p>
            <p className="text-[11px] text-muted-foreground">
              Mentions, task updates, and synced emails appear here live.
            </p>
          </div>
        ) : (
          visible.slice(0, 14).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleClickItem(item)}
              className="w-full px-4 py-3 text-left hover:bg-muted/45 transition-colors cursor-pointer flex items-start gap-2.5"
            >
              <span
                className={cn(
                  "h-8 w-8 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 mt-0.5",
                  avatarClassFor(item.actor),
                )}
              >
                {initialsOf(item.actor)}
              </span>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs leading-snug text-foreground/90 line-clamp-2">
                    <span className="font-semibold text-foreground">{item.actor}</span>{" "}
                    <span className="text-muted-foreground">
                      {item.action.startsWith(item.actor)
                        ? item.action.slice(item.actor.length).trim()
                        : item.action}
                    </span>
                  </p>
                  {item.unread && (
                    <span
                      aria-label="Unread"
                      className="mt-1 h-2 w-2 rounded-full bg-primary shrink-0"
                    />
                  )}
                </div>

                {item.snippet && (
                  <p className="text-[11px] text-muted-foreground line-clamp-1">
                    {item.snippet}
                  </p>
                )}

                <p className="text-[11px] text-muted-foreground/85 flex items-center gap-2">
                  <span>{relativeTimeLabel(item.timestamp)}</span>
                  <span className="truncate">{item.contextLabel}</span>
                </p>
              </div>
            </button>
          ))
        )}
      </div>
    </aside>
  );
}

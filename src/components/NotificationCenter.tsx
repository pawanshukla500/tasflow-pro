import { useState } from "react";
import { ArrowRight, Bell, Check, CheckCheck, Inbox } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useInAppNotifications } from "@/hooks/useInAppNotifications";
import { formatDateIST } from "@/lib/time";
import { notificationActionToPath } from "@/lib/notificationNavigation";

interface NotificationCenterProps {
  collapsed?: boolean;
  className?: string;
}

/**
 * Huly-inspired Notification Center popover (plugins/notification-resources):
 * coral NotifyMarker badge, Unread/All tabs, 1-click mark-read check per item, and Open Inbox footer.
 */
export function NotificationCenter({ collapsed, className }: NotificationCenterProps) {
  const navigate = useNavigate();
  const { notifications, unreadCount, markRead, markAllRead } = useInAppNotifications();
  const [tab, setTab] = useState<"unread" | "all">("unread");
  const [open, setOpen] = useState(false);

  const visible =
    tab === "unread" ? notifications.filter((n) => !n.read_at) : notifications;

  const handleOpen = (id: string, url: string | null) => {
    void markRead(id);
    setOpen(false);
    if (url) navigate(notificationActionToPath(url));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size={collapsed ? "icon" : "sm"}
          className={cn(
            "relative text-muted-foreground hover:text-foreground cursor-pointer",
            className,
            !collapsed && "w-full justify-start gap-2",
          )}
          aria-label="Notifications"
          data-testid="notification-center-trigger"
        >
          <Bell className="h-4 w-4 shrink-0" />
          {!collapsed && <span className="text-xs font-medium">Notifications</span>}
          {unreadCount > 0 && (
            <span className="ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-inbox-notify text-white text-[10px] font-mono-num font-semibold flex items-center justify-center">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[340px] p-0 overflow-hidden"
        align="start"
        side="right"
        data-testid="notification-center-popover"
      >
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-border/70 huly-list-subheader">
          <div className="flex items-center gap-2">
            <p className="text-xs font-semibold text-foreground">Notifications</p>
            {unreadCount > 0 && (
              <span className="rounded-full bg-inbox-notify/15 text-inbox-notify px-1.5 py-0.5 text-[10px] font-mono-num font-semibold">
                {unreadCount}
              </span>
            )}
          </div>
          {unreadCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
              onClick={() => void markAllRead()}
            >
              <CheckCheck className="h-3 w-3" />
              Mark all read
            </Button>
          )}
        </div>

        {/* Unread / All Huly segmented bar */}
        <div className="flex items-center gap-1 px-3 py-1.5 border-b border-border/60 bg-card/50">
          {(
            [
              { id: "unread", label: `Unread (${unreadCount})` },
              { id: "all", label: `All (${notifications.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                tab === t.id
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-border/60">
          {visible.length === 0 ? (
            <div className="py-8 px-4 text-center space-y-1.5">
              <Inbox className="h-5 w-5 text-muted-foreground/60 mx-auto" />
              <p className="text-xs font-medium text-foreground">
                {tab === "unread" ? "All caught up" : "No notifications yet"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Task updates, mentions, and workflow reviews appear here.
              </p>
            </div>
          ) : (
            visible.map((n) => (
              <div
                key={n.id}
                className={cn(
                  "group flex items-start gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-muted/50",
                  !n.read_at && "bg-primary/[0.04]",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "mt-1.5 h-2 w-2 rounded-full shrink-0",
                    !n.read_at ? "bg-inbox-notify" : "bg-transparent",
                  )}
                />
                <button
                  type="button"
                  onClick={() => handleOpen(n.id, n.action_url)}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <p className="text-xs font-medium text-foreground leading-snug line-clamp-2">
                    {n.title}
                  </p>
                  {n.body && (
                    <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
                      {n.body}
                    </p>
                  )}
                  <p className="text-[10px] font-mono-num text-muted-foreground mt-1">
                    {formatDateIST(n.created_at, {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </button>
                {!n.read_at && (
                  <button
                    type="button"
                    title="Mark read"
                    aria-label="Mark notification read"
                    onClick={() => void markRead(n.id)}
                    className="mt-0.5 h-5 w-5 rounded-full border border-border text-muted-foreground hover:border-success hover:text-success hover:bg-success/10 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Check className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        <div className="border-t border-border/70 px-3 py-2 bg-card/60">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              navigate("/inbox");
            }}
            className="w-full flex items-center justify-between rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer"
          >
            <span>Open full Inbox</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

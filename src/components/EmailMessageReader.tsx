import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { addDays, startOfDay } from "date-fns";
import {
  ArrowLeft,
  Star,
  Archive,
  ArchiveRestore,
  MailOpen,
  Mail,
  Paperclip,
  Send,
  CheckSquare,
  ExternalLink,
  Code2,
  FileText,
  Loader2,
  Reply,
  ReplyAll,
  Sun,
  Moon,
  CalendarClock,
  ChevronDown,
  Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/contexts/ThemeContext";
import {
  isGmailReauthRequiredError,
  type EmailAccount,
  type InboxEmail,
  type ReplyEmailOptions,
} from "@/lib/emailIntegration";
import { formatDateIST } from "@/lib/time";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export interface ScheduleTaskFromEmailOptions {
  dueDate?: Date;
  dueTime?: string;
}

interface EmailMessageReaderProps {
  email: InboxEmail;
  account?: EmailAccount;
  /** Other synced/sent messages sharing the same thread_id so replies appear live in-thread. */
  threadMessages?: InboxEmail[];
  onBack?: () => void;
  onToggleRead: (email: InboxEmail) => Promise<void>;
  onToggleStar: (email: InboxEmail) => Promise<void>;
  onToggleArchive: (email: InboxEmail) => Promise<void>;
  onCreateTaskFromEmail: (email: InboxEmail, schedule?: ScheduleTaskFromEmailOptions) => void;
  onSendReply: (email: InboxEmail, body: string, options?: ReplyEmailOptions) => Promise<unknown>;
  onReconnectGmail?: (account: EmailAccount) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildSandboxedHtmlDoc(rawHtml: string, darkCanvas: boolean): string {
  const bg = darkCanvas ? "#1D1F23" : "#FFFFFF";
  const fg = darkCanvas ? "#E2E6EE" : "#111827";
  const link = darkCanvas ? "#6796FF" : "#205DC2";
  const quoteBorder = darkCanvas ? "rgba(255,255,255,0.16)" : "#D1D5DB";
  const quoteColor = darkCanvas ? "#9AA5BA" : "#4B5563";

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="color-scheme" content="${darkCanvas ? "dark" : "light"}" />
    <base target="_blank" />
    <style>
      :root { color-scheme: ${darkCanvas ? "dark" : "light"}; }
      body {
        margin: 0;
        padding: 18px 20px;
        font-family: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 14px;
        line-height: 1.6;
        color: ${fg};
        background: ${bg};
        word-break: break-word;
        -webkit-font-smoothing: antialiased;
      }
      ${
        darkCanvas
          ? `body *:not(a):not(strong):not(b) { color: ${fg} !important; background-color: transparent !important; }`
          : ""
      }
      p { margin: 0 0 10px 0; }
      p:last-child { margin-bottom: 0; }
      strong, b { font-weight: 600; color: ${darkCanvas ? "#FFFFFF" : "#0F121A"} !important; }
      ol, ul { padding-left: 20px; margin: 8px 0 12px 0; }
      li { margin-bottom: 4px; }
      img { max-width: 100%; height: auto; border-radius: 4px; }
      a { color: ${link} !important; text-decoration: none; }
      a:hover { text-decoration: underline; }
      pre, code { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 12px; }
      blockquote { margin: 8px 0; padding-left: 12px; border-left: 2px solid ${quoteBorder}; color: ${quoteColor}; }
    </style>
  </head>
  <body>${rawHtml}</body>
</html>`;
}

/**
 * Email Detail & Reply Reader adapted from Huly Platform's
 * gmail-resources/FullMessage.svelte + FullMessageContent.svelte (sandboxed iframe srcDoc).
 */
export function EmailMessageReader({
  email,
  account,
  threadMessages = [],
  onBack,
  onToggleRead,
  onToggleStar,
  onToggleArchive,
  onCreateTaskFromEmail,
  onSendReply,
  onReconnectGmail,
}: EmailMessageReaderProps) {
  const navigate = useNavigate();
  const { theme } = useTheme();
  const [preferPlain, setPreferPlain] = useState(false);
  const [forceLightPaper, setForceLightPaper] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyAll, setReplyAll] = useState(false);
  const [replyCc, setReplyCc] = useState("");
  const [showCcField, setShowCcField] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const [sendingReply, setSendingReply] = useState(false);

  // Always reset reply state when switching to a different email so drafts can never be sent to the wrong recipient.
  useEffect(() => {
    setReplyOpen(false);
    setReplyAll(false);
    setReplyCc("");
    setShowCcField(false);
    setReplyDraft("");
    setSendingReply(false);
  }, [email.id]);

  const ownEmail = (account?.email_address || "").trim().toLowerCase();
  const otherParticipants = useMemo(() => {
    const set = new Set<string>();
    for (const p of [...email.to_addresses, ...email.cc_addresses]) {
      const addr = p.email.trim().toLowerCase();
      if (addr && addr !== ownEmail && addr !== email.sender_email.toLowerCase()) {
        set.add(addr);
      }
    }
    return Array.from(set);
  }, [email.to_addresses, email.cc_addresses, email.sender_email, ownEmail]);

  const followUps = useMemo(
    () =>
      threadMessages
        .filter((m) => m.id !== email.id)
        .sort((a, b) => a.received_at.localeCompare(b.received_at)),
    [threadMessages, email.id],
  );

  const initials = (email.sender_name || email.sender_email || "?")
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const useDarkIframe = theme === "dark" && !forceLightPaper;
  const htmlSrcDoc = useMemo(
    () => (email.body_html ? buildSandboxedHtmlDoc(email.body_html, useDarkIframe) : null),
    [email.body_html, useDarkIframe],
  );

  const handleReplySubmit = async () => {
    const trimmed = replyDraft.trim();
    if (!trimmed) return;
    setSendingReply(true);
    try {
      await onSendReply(email, trimmed, {
        replyAll,
        cc: replyCc.trim() || undefined,
      });
      setReplyDraft("");
      setReplyCc("");
      setShowCcField(false);
      setReplyOpen(false);
      toast.success(replyAll ? "Reply all sent" : "Reply sent");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send reply";
      if (account && account.provider === "gmail_oauth" && onReconnectGmail && isGmailReauthRequiredError(err)) {
        toast.error(message, {
          action: {
            label: "Reconnect Gmail",
            onClick: () => void onReconnectGmail(account),
          },
        });
      } else {
        toast.error(message);
      }
    } finally {
      setSendingReply(false);
    }
  };

  const schedulePreset = (preset: "today" | "tomorrow" | "next_week") => {
    const today = startOfDay(new Date());
    if (preset === "today") {
      onCreateTaskFromEmail(email, { dueDate: today });
    } else if (preset === "tomorrow") {
      onCreateTaskFromEmail(email, { dueDate: addDays(today, 1), dueTime: "10:00" });
    } else {
      onCreateTaskFromEmail(email, { dueDate: addDays(today, 7) });
    }
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-background" data-testid="email-message-reader">
      {/* Sticky reader toolbar (Huly FullMessage header) */}
      <div className="flex items-center justify-between gap-2 px-4 h-[52px] border-b bg-card shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 md:hidden shrink-0"
              onClick={onBack}
              aria-label="Back to list"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            title={email.is_starred ? "Remove star (S)" : "Star (S)"}
            aria-label={email.is_starred ? "Unstar email" : "Star email"}
            onClick={() => void onToggleStar(email)}
          >
            <Star
              className={cn(
                "h-4 w-4",
                email.is_starred ? "fill-warning text-warning" : "text-muted-foreground",
              )}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            title={email.is_read ? "Mark unread (U)" : "Mark read (U)"}
            aria-label={email.is_read ? "Mark unread" : "Mark read"}
            onClick={() => void onToggleRead(email)}
          >
            {email.is_read ? (
              <Mail className="h-4 w-4 text-muted-foreground" />
            ) : (
              <MailOpen className="h-4 w-4 text-primary" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            title={email.is_archived ? "Move to Inbox (E)" : "Archive (E)"}
            aria-label={email.is_archived ? "Unarchive email" : "Archive email"}
            onClick={() => void onToggleArchive(email)}
          >
            {email.is_archived ? (
              <ArchiveRestore className="h-4 w-4 text-muted-foreground" />
            ) : (
              <Archive className="h-4 w-4 text-muted-foreground" />
            )}
          </Button>
          {email.body_html && email.body_text && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs text-muted-foreground"
              onClick={() => setPreferPlain((v) => !v)}
            >
              {preferPlain ? <Code2 className="h-3.5 w-3.5 mr-1" /> : <FileText className="h-3.5 w-3.5 mr-1" />}
              {preferPlain ? "Rich view" : "Plain text"}
            </Button>
          )}
          {theme === "dark" && email.body_html && !preferPlain && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs text-muted-foreground"
              title="Toggle light email paper background"
              onClick={() => setForceLightPaper((v) => !v)}
            >
              {forceLightPaper ? <Moon className="h-3.5 w-3.5 mr-1" /> : <Sun className="h-3.5 w-3.5 mr-1" />}
              {forceLightPaper ? "Dark canvas" : "Light paper"}
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {email.linked_task_id ? (
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2 sm:px-3 text-xs text-success border-success/30 bg-success/5 cursor-pointer"
              aria-label="Open scheduled task"
              onClick={() => navigate(`/my-tasks?task=${email.linked_task_id}`)}
            >
              <CheckSquare className="h-3.5 w-3.5 sm:mr-1.5" />
              <span className="hidden sm:inline">Scheduled task</span>
              <ExternalLink className="h-3 w-3 ml-1" />
            </Button>
          ) : (
            <div className="inline-flex items-center rounded-md">
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2 sm:px-3 text-xs rounded-r-none border-r-0 cursor-pointer"
                data-testid="create-task-from-email"
                aria-label="Schedule task from email"
                onClick={() => onCreateTaskFromEmail(email)}
              >
                <CalendarClock className="h-3.5 w-3.5 sm:mr-1.5 text-primary" />
                <span className="hidden sm:inline">Schedule task</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-7 rounded-l-none cursor-pointer"
                    aria-label="Quick schedule task presets"
                    data-testid="quick-schedule-task-menu"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem
                    data-testid="schedule-task-today"
                    onClick={() => schedulePreset("today")}
                  >
                    <Clock className="h-3.5 w-3.5 mr-2 text-primary" />
                    Schedule for Today
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="schedule-task-tomorrow"
                    onClick={() => schedulePreset("tomorrow")}
                  >
                    <CalendarClock className="h-3.5 w-3.5 mr-2 text-primary" />
                    Tomorrow · 10:00 AM
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="schedule-task-next-week"
                    onClick={() => schedulePreset("next_week")}
                  >
                    <CalendarClock className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
                    Next week (+7 days)
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onCreateTaskFromEmail(email)}>
                    <CheckSquare className="h-3.5 w-3.5 mr-2" />
                    Custom date, project & assignee…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          <Button
            size="sm"
            className="h-8 px-2.5 sm:px-3 text-xs cursor-pointer"
            data-testid="toolbar-reply-btn"
            aria-label="Reply to email"
            onClick={() => {
              setReplyAll(false);
              setReplyOpen(true);
            }}
          >
            <Reply className="h-3.5 w-3.5 sm:mr-1.5" />
            <span className="hidden sm:inline">Reply</span>
          </Button>
        </div>
      </div>

      {/* Scrollable email content */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
        <div className="max-w-3xl space-y-4">
          {/* Subject + badges */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {account && (
                <Badge variant="secondary" className="text-[10px] font-mono px-2 py-0.5">
                  {account.email_address}
                </Badge>
              )}
              {email.folder === "sent" && (
                <Badge variant="outline" className="text-[10px] px-2 py-0.5">
                  Sent
                </Badge>
              )}
              {email.is_archived && (
                <Badge variant="outline" className="text-[10px] px-2 py-0.5">
                  Archived
                </Badge>
              )}
            </div>
            <h1 className="text-[18px] font-semibold tracking-tight text-foreground leading-snug">
              {email.subject}
            </h1>
          </div>

          {/* Sender & Recipients metadata */}
          <div className="flex items-start gap-3 rounded-lg border bg-card p-3.5">
            <div className="h-9 w-9 rounded-full bg-primary/12 text-primary font-semibold text-xs flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <p className="text-sm font-semibold text-foreground">
                  {email.sender_name || email.sender_email}
                  {email.sender_name && (
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground font-mono">
                      &lt;{email.sender_email}&gt;
                    </span>
                  )}
                </p>
                <span className="text-[11px] font-mono-num text-muted-foreground shrink-0">
                  {formatDateIST(email.received_at, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              {email.to_addresses.length > 0 && (
                <p className="text-xs text-muted-foreground truncate">
                  <span className="font-medium text-foreground/70">To: </span>
                  {email.to_addresses.map((a) => (a.name ? `${a.name} <${a.email}>` : a.email)).join(", ")}
                </p>
              )}
              {email.cc_addresses.length > 0 && (
                <p className="text-xs text-muted-foreground truncate">
                  <span className="font-medium text-foreground/70">Cc: </span>
                  {email.cc_addresses.map((a) => (a.name ? `${a.name} <${a.email}>` : a.email)).join(", ")}
                </p>
              )}
            </div>
          </div>

          {/* Attachments strip (Huly FullMessage attachments bar) */}
          {email.attachments.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              {email.attachments.map((att, idx) => (
                <div
                  key={`${att.filename}-${idx}`}
                  className="inline-flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs"
                >
                  <Paperclip className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span className="font-medium text-foreground truncate max-w-[200px]">
                    {att.filename}
                  </span>
                  {att.size > 0 && (
                    <span className="text-[11px] font-mono-num text-muted-foreground">
                      {formatBytes(att.size)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Body: sandboxed HTML iframe (matching Huly FullMessageContent.svelte) or clean plain text */}
          {htmlSrcDoc && !preferPlain ? (
            <div
              className={cn(
                "rounded-lg border overflow-hidden",
                useDarkIframe ? "bg-huly-row border-border" : "bg-card border-border",
              )}
            >
              <iframe
                title={`Email body: ${email.subject}`}
                sandbox=""
                srcDoc={htmlSrcDoc}
                className="w-full min-h-[290px] border-0 block"
              />
            </div>
          ) : (
            <div className="rounded-lg border bg-card p-4 sm:p-5 text-sm leading-relaxed text-foreground whitespace-pre-wrap">
              {email.body_text || email.snippet || "No text content."}
            </div>
          )}

          {/* Live thread follow-ups (sent replies from TaskFlow Pro & synced thread messages) */}
          {followUps.length > 0 && (
            <div className="space-y-2.5 pt-1" data-testid="email-thread-history">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Thread conversation ({followUps.length + 1})
              </p>
              {followUps.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-lg border bg-card/80 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-foreground truncate">
                        {msg.folder === "sent" ? "You" : msg.sender_name || msg.sender_email}
                      </span>
                      {msg.folder === "sent" && (
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">
                          Sent from TaskFlow
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] font-mono-num text-muted-foreground shrink-0">
                      {formatDateIST(msg.received_at, {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed">
                    {msg.body_text || msg.snippet || "(Empty reply)"}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Always-ready Inline Reply Bar & Composer */}
          {replyOpen ? (
            <div
              className="rounded-lg border border-primary/30 bg-card p-3.5 space-y-2.5 animate-fade-in"
              data-testid="inline-reply-composer"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-muted-foreground">
                <div className="flex items-center gap-2 flex-wrap">
                  <span>
                    {replyAll ? "Replying all to " : "Replying to "}
                    <strong className="text-foreground">{email.sender_name || email.sender_email}</strong>
                  </span>
                  {otherParticipants.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setReplyAll((v) => !v)}
                      className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[11px] text-foreground hover:bg-muted cursor-pointer"
                    >
                      <ReplyAll className="h-3 w-3" />
                      {replyAll
                        ? `Reply all (+${otherParticipants.length})`
                        : "Switch to Reply all"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowCcField((v) => !v)}
                    className="text-[11px] text-primary hover:underline cursor-pointer"
                  >
                    {showCcField ? "Hide Cc" : "+ Cc"}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyOpen(false)}
                  className="text-xs hover:text-foreground cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              {replyAll && otherParticipants.length > 0 && (
                <p className="text-[11px] text-muted-foreground truncate">
                  Also Cc: <span className="font-mono">{otherParticipants.join(", ")}</span>
                </p>
              )}
              {showCcField && (
                <Input
                  aria-label="Additional Cc recipients"
                  value={replyCc}
                  onChange={(e) => setReplyCc(e.target.value)}
                  placeholder="Add Cc emails separated by commas…"
                  className="h-8 text-xs bg-background"
                />
              )}
              <Textarea
                autoFocus
                data-testid="inline-reply-textarea"
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void handleReplySubmit();
                  }
                }}
                placeholder="Write your reply… (Ctrl+Enter to send directly via your connected mailbox)"
                className="min-h-[108px] text-sm resize-y bg-background"
              />
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] text-muted-foreground">
                  {account
                    ? `Sending in-thread from ${account.email_address} (${
                        account.provider === "gmail_oauth"
                          ? "Gmail"
                          : account.provider === "outlook_oauth"
                            ? "Outlook"
                            : "SMTP"
                      })`
                    : "In-app reply"}
                </span>
                <Button
                  size="sm"
                  className="h-8 text-xs cursor-pointer"
                  data-testid="send-inline-reply-btn"
                  disabled={sendingReply || !replyDraft.trim()}
                  onClick={() => void handleReplySubmit()}
                >
                  {sendingReply ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  Send reply
                </Button>
              </div>
            </div>
          ) : (
            <div
              className="rounded-lg border border-border/80 bg-card/70 px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap"
              data-testid="inline-reply-bar"
            >
              <button
                type="button"
                onClick={() => {
                  setReplyAll(false);
                  setReplyOpen(true);
                }}
                className="flex-1 min-w-[180px] text-left text-xs text-muted-foreground hover:text-foreground transition-colors flex items-center gap-2 cursor-pointer py-1"
              >
                <Reply className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">
                  Reply directly to <strong className="text-foreground">{email.sender_name || email.sender_email}</strong>…
                </span>
              </button>
              <div className="flex items-center gap-1.5 shrink-0">
                {otherParticipants.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                    onClick={() => {
                      setReplyAll(true);
                      setReplyOpen(true);
                    }}
                  >
                    <ReplyAll className="h-3.5 w-3.5 mr-1" />
                    Reply all
                  </Button>
                )}
                {!email.linked_task_id && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs cursor-pointer"
                    onClick={() => onCreateTaskFromEmail(email)}
                  >
                    <CalendarClock className="h-3.5 w-3.5 mr-1 text-primary" />
                    Schedule task
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

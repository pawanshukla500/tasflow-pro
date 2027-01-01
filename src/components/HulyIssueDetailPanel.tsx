import { useEffect, useState } from "react";
import {
  Calendar,
  Check,
  Clock,
  Copy,
  Edit3,
  Link2,
  ListChecks,
  Trash2,
  User,
  UserCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HulyPriorityIcon, HulyStatusIcon } from "@/components/HulyIcons";
import { TaskLinkedPrsSection } from "@/components/github/TaskLinkedPrsSection";
import type { TaskGitHubPr } from "@/lib/githubApi";
import {
  formatIssueKey,
  PROJECT_PRIORITY_TIERS,
  taskPriorityToTier,
  TIER_META,
  tierToDbPriority,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { PROJECT_BOARD_COLUMNS, pipelineStatusOf, type ProjectPipelineStatus } from "@/lib/projectPipeline";
import type { TaskRow } from "@/hooks/useTasks";
import { addDaysIST, formatDateIST, todayIST } from "@/lib/time";
import { formatHours } from "@/lib/projectBudget";
import { toast } from "sonner";

interface HulyIssueDetailPanelProps {
  task: TaskRow | null;
  projectName?: string;
  projectIdentifier?: string;
  sectionName?: string | null;
  linkedPrs?: TaskGitHubPr[];
  readOnlyGitHub?: boolean;
  onClose: () => void;
  onUpdateStatus?: (taskId: string, status: ProjectPipelineStatus) => Promise<unknown> | void;
  onUpdateFields?: (
    taskId: string,
    patch: { title?: string; description?: string; priority?: string; due_date?: string | null },
  ) => Promise<unknown> | void;
  onOpenFullEditor?: (task: TaskRow) => void;
  onDelete?: (taskId: string) => Promise<unknown> | void;
}

/**
 * Authentic Huly Platform 2-Column Issue Inspector Drawer.
 * Modeled directly on hcengineering/platform:
 *  - plugins/tracker-resources/src/components/issues/edit/EditIssue.svelte
 *  - plugins/tracker-resources/src/components/issues/edit/ControlPanel.svelte
 */
export function HulyIssueDetailPanel({
  task,
  projectName = "Workspace",
  projectIdentifier = "TSK",
  sectionName,
  linkedPrs,
  readOnlyGitHub = false,
  onClose,
  onUpdateStatus,
  onUpdateFields,
  onOpenFullEditor,
  onDelete,
}: HulyIssueDetailPanelProps) {
  const [titleDraft, setTitleDraft] = useState("");
  const [descDraft, setDescDraft] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!task) return;
    setTitleDraft(task.title);
    setDescDraft(task.description || "");
  }, [task]);

  useEffect(() => {
    if (!task) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [task, onClose]);

  if (!task) return null;

  const issueKey = formatIssueKey(projectIdentifier, task.id);
  const currentTier = taskPriorityToTier(task.priority);
  const currentStatus = pipelineStatusOf(task.status);

  const handleCopyKey = async () => {
    try {
      await navigator.clipboard.writeText(issueKey);
      setCopied(true);
      toast.success(`Copied ${issueKey}`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy issue key");
    }
  };

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== task.title && onUpdateFields) {
      void onUpdateFields(task.id, { title: trimmed });
    }
  };

  const commitDesc = () => {
    if (descDraft !== (task.description || "") && onUpdateFields) {
      void onUpdateFields(task.id, { description: descDraft });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50"
      onClick={onClose}
      data-testid="huly-issue-detail-panel"
    >
      <div
        role="dialog"
        aria-label={`Issue ${issueKey}`}
        className="w-full max-w-[820px] h-full bg-background border-l border-border shadow-2xl flex flex-col overflow-hidden animate-slide-in-right"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Breadcrumb Bar (Huly Panel header) */}
        <div className="h-[48px] px-4 border-b bg-card flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            <span className="text-muted-foreground truncate">{projectName}</span>
            <span className="text-muted-foreground/50">/</span>
            <button
              type="button"
              onClick={() => void handleCopyKey()}
              className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground hover:bg-muted/80 cursor-pointer"
              title="Copy issue key"
            >
              <span>{issueKey}</span>
              {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3 text-muted-foreground" />}
            </button>
          </div>
          <div className="flex items-center gap-1">
            {onOpenFullEditor && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => onOpenFullEditor(task)}
              >
                <Edit3 className="h-3.5 w-3.5 mr-1" />
                Full editor
              </Button>
            )}
            {onDelete && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                aria-label="Delete issue"
                onClick={() => {
                  void onDelete(task.id);
                  onClose();
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              aria-label="Close inspector"
              onClick={onClose}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Huly 2-Column Body: Main Content (Left) + ControlPanel Properties (Right) */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[1fr_260px] overflow-hidden">
          {/* Left Main Pane */}
          <div className="overflow-y-auto px-6 py-5 space-y-5">
            <Input
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              readOnly={!onUpdateFields}
              className="border-0 px-0 h-auto text-[19px] font-semibold tracking-tight bg-transparent focus-visible:ring-0 shadow-none"
            />

            <div className="space-y-1.5">
              <p className="section-label">Description</p>
              <Textarea
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                onBlur={commitDesc}
                readOnly={!onUpdateFields}
                rows={5}
                placeholder="Add implementation details, acceptance criteria, or context…"
                className="text-[13px] leading-relaxed bg-card/50 border-border/70 resize-y"
              />
            </div>

            {/* Linked GitHub Pull Requests */}
            <TaskLinkedPrsSection
              taskId={task.id}
              issueKey={issueKey}
              prsOverride={linkedPrs}
              readOnly={readOnlyGitHub}
            />

            {/* Dependencies / Blockers */}
            {((task.blocked_by && task.blocked_by.length > 0) ||
              (task.depends_on && task.depends_on.length > 0)) && (
              <div className="space-y-2 border-t border-border/60 pt-4">
                <p className="section-label inline-flex items-center gap-1.5">
                  <Link2 className="h-3 w-3" />
                  Relations & Dependencies
                </p>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(task.blocked_by || []).map((id) => (
                    <span
                      key={`b-${id}`}
                      className="rounded border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] text-destructive"
                    >
                      Blocked by <span className="font-mono">{formatIssueKey(projectIdentifier, id)}</span>
                    </span>
                  ))}
                  {(task.depends_on || []).map((id) => (
                    <span
                      key={`d-${id}`}
                      className="rounded border border-border bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                    >
                      Depends on <span className="font-mono">{formatIssueKey(projectIdentifier, id)}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Sub-issues & Activity */}
            {onOpenFullEditor ? (
              <div className="space-y-2 border-t border-border/60 pt-4">
                <div className="flex items-center justify-between">
                  <p className="section-label inline-flex items-center gap-1.5">
                    <ListChecks className="h-3.5 w-3.5" />
                    Sub-issues & Discussion
                  </p>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px] text-primary"
                    onClick={() => onOpenFullEditor(task)}
                  >
                    Manage subtasks & comments
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Open the full editor to manage checklist subtasks, file attachments, and threaded discussion.
                </p>
              </div>
            ) : (
              <div className="space-y-2 border-t border-border/60 pt-4">
                <p className="section-label inline-flex items-center gap-1.5">
                  <ListChecks className="h-3.5 w-3.5" />
                  Activity log
                </p>
                <dl className="divide-y divide-border/50 text-xs">
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Created</dt>
                    <dd className="font-mono-num text-foreground">{formatDateIST(task.created_at)}</dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Last updated</dt>
                    <dd className="font-mono-num text-foreground">{formatDateIST(task.updated_at)}</dd>
                  </div>
                  {sectionName && (
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Workstream</dt>
                      <dd className="text-foreground font-medium">{sectionName}</dd>
                    </div>
                  )}
                </dl>
              </div>
            )}
          </div>

          {/* Right Properties Sidebar (Huly ControlPanel.svelte) */}
          <aside className="border-t md:border-t-0 md:border-l border-border bg-card/40 overflow-y-auto p-4 space-y-4">
            <p className="section-label">Properties</p>

            {/* Status */}
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">Status</label>
              <Select
                value={currentStatus}
                disabled={!onUpdateStatus}
                onValueChange={(v) => void onUpdateStatus?.(task.id, v as ProjectPipelineStatus)}
              >
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROJECT_BOARD_COLUMNS.map((col) => (
                    <SelectItem key={col.status} value={col.status} className="text-xs">
                      <span className="inline-flex items-center gap-2">
                        <HulyStatusIcon status={col.status} />
                        {col.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Priority (P0–P3) */}
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">Priority</label>
              <Select
                value={currentTier}
                disabled={!onUpdateFields}
                onValueChange={(v) =>
                  void onUpdateFields?.(task.id, {
                    priority: tierToDbPriority(v as ProjectPriorityTier),
                  })
                }
              >
                <SelectTrigger className="h-8 text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROJECT_PRIORITY_TIERS.map((tier) => (
                    <SelectItem key={tier} value={tier} className="text-xs">
                      <span className="inline-flex items-center gap-2">
                        <HulyPriorityIcon priority={tier} />
                        {TIER_META[tier].label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="h-px bg-border/60" />

            {/* Assignees */}
            <div className="space-y-1.5">
              <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                <User className="h-3 w-3" />
                Assigned to
              </span>
              {task.assignees?.length ? (
                <div className="space-y-1">
                  {task.assignees.map((a) => (
                    <div key={a.user_id} className="flex items-center gap-2 text-xs text-foreground">
                      <span className="h-5 w-5 rounded-full bg-primary/15 text-primary text-[10px] font-semibold flex items-center justify-center shrink-0">
                        {a.name
                          .trim()
                          .split(/\s+/)
                          .map((p) => p[0])
                          .join("")
                          .slice(0, 2)
                          .toUpperCase()}
                      </span>
                      <span className="truncate">{a.name}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Unassigned</p>
              )}
            </div>

            {/* Assigned by (Creator) */}
            <div className="space-y-1.5" data-testid="issue-detail-assigned-by">
              <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                <UserCheck className="h-3 w-3" />
                Assigned by
              </span>
              {task.creator_name ? (
                <div className="flex items-center gap-2 text-xs text-foreground">
                  <span className="h-5 w-5 rounded-full bg-muted border border-border text-muted-foreground text-[10px] font-semibold flex items-center justify-center shrink-0">
                    {task.creator_name
                      .trim()
                      .split(/\s+/)
                      .map((p) => p[0])
                      .join("")
                      .slice(0, 2)
                      .toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{task.creator_name}</p>
                    {task.created_at && (
                      <p className="text-[10px] font-mono-num text-muted-foreground">
                        {formatDateIST(task.created_at)}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Unknown</p>
              )}
            </div>

            {/* Workstream */}
            {sectionName && (
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Workstream</span>
                <p className="text-xs font-medium text-foreground">{sectionName}</p>
              </div>
            )}

            <div className="h-px bg-border/60" />

            {/* Dates & Estimation */}
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3" />
                  Start date
                </span>
                <span className="font-mono-num text-foreground">
                  {task.start_date ? formatDateIST(task.start_date) : "Not set"}
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground inline-flex items-center gap-1">
                    <Calendar className="h-3 w-3" />
                    Due date
                  </span>
                  <span className="font-mono-num text-foreground">
                    {task.due_date ? formatDateIST(task.due_date) : "Not set"}
                  </span>
                </div>
                {onUpdateFields && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {[
                      { label: "Today", offset: 0 },
                      { label: "Tomorrow", offset: 1 },
                      { label: "+7d", offset: 7 },
                    ].map((preset) => {
                      const ymd = addDaysIST(todayIST(), preset.offset);
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => void onUpdateFields(task.id, { due_date: ymd })}
                          className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    {task.due_date && (
                      <button
                        type="button"
                        onClick={() => void onUpdateFields(task.id, { due_date: null })}
                        className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  Estimated
                </span>
                <span className="font-mono-num text-foreground">
                  {formatHours(task.estimated_hours) || "None"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  Logged
                </span>
                <span className="font-mono-num text-foreground">
                  {formatHours(task.logged_hours) || "None"}
                </span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

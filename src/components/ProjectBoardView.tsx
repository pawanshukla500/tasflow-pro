import { useState, type MutableRefObject } from "react";
import { ArrowRight, Calendar, MessageSquare, Plus } from "lucide-react";
import type { TaskRow } from "@/hooks/useTasks";
import { useAuth } from "@/contexts/AuthContext";
import { allowedStatusesForUser } from "@/lib/taskPermissions";
import {
  PROJECT_BOARD_COLUMNS,
  taskMatchesStatus,
  taskProcessTransition,
  type ProjectPipelineStatus,
} from "@/lib/projectPipeline";
import { HulyStatusIcon, MiniProgressRing } from "@/components/HulyIcons";
import { formatIssueKey, taskPriorityToTier } from "@/lib/hulyTracker";
import { todayIST, formatDateIST } from "@/lib/time";
import { formatHours } from "@/lib/projectBudget";
import { AssigneeDisplay } from "@/components/task/TaskPresentation";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ProjectBoardViewProps {
  tasks: TaskRow[];
  projectIdentifier?: string;
  focusStatus: ProjectPipelineStatus | null;
  columnRefs: MutableRefObject<Partial<Record<ProjectPipelineStatus, HTMLElement | null>>>;
  onCreateInStatus: (status: ProjectPipelineStatus) => void;
  onOpenTask: (task: TaskRow) => void;
  onMoveTask: (taskId: string, status: ProjectPipelineStatus) => Promise<unknown>;
  onFocusStatus?: (status: ProjectPipelineStatus) => void;
  sectionTitles?: Record<string, string>;
}

const COLUMN_DOT_CLASS: Record<ProjectPipelineStatus, string> = {
  todo: "bg-muted-foreground",
  in_progress: "bg-primary",
  pending_review: "bg-warning",
  done: "bg-success",
  blocked: "bg-destructive",
};

const PRIORITY_PILL_STYLE: Record<string, { label: string; cls: string }> = {
  P0: { label: "Critical", cls: "huly-pill-p0" },
  P1: { label: "High", cls: "huly-pill-p1" },
  P2: { label: "Medium", cls: "huly-pill-p2" },
  P3: { label: "Low", cls: "huly-pill-p3" },
};

function taskProgressPercent(task: TaskRow): number | null {
  if (task.status === "done") return 100;
  if (
    typeof task.estimated_hours === "number" &&
    task.estimated_hours > 0 &&
    typeof task.logged_hours === "number" &&
    task.logged_hours >= 0
  ) {
    return Math.min(100, Math.round((task.logged_hours / task.estimated_hours) * 100));
  }
  return null;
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

/**
 * Huly-styled Kanban Board View (Image #1 craft):
 * status dot header + full-width `+` quick-add bar + pastel priority/workstream tags,
 * circular mini progress ring, overlapping assignee avatars, and smooth tactile drag lift.
 */
export function ProjectBoardView({
  tasks,
  projectIdentifier = "TSK",
  focusStatus,
  columnRefs,
  onCreateInStatus,
  onOpenTask,
  onMoveTask,
  onFocusStatus,
  sectionTitles = {},
}: ProjectBoardViewProps) {
  const { user, isAdminOrMD, managedDepartments } = useAuth();
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<ProjectPipelineStatus | null>(null);
  const today = todayIST();

  const getTask = (id: string) => tasks.find((t) => t.id === id);

  const canMoveToStatus = (task: TaskRow, newStatus: string) =>
    allowedStatusesForUser(task, user?.id, isAdminOrMD, managedDepartments || []).includes(
      newStatus,
    );

  const handleDragStart = (e: React.DragEvent, task: TaskRow) => {
    setDraggedTaskId(task.id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", task.id);
  };

  const handleDragEnd = () => {
    setDraggedTaskId(null);
    setDragOverCol(null);
  };

  const handleDrop = async (e: React.DragEvent, newStatus: ProjectPipelineStatus) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData("text/plain") || draggedTaskId;
    setDragOverCol(null);
    setDraggedTaskId(null);
    if (!taskId) return;
    const task = getTask(taskId);
    if (!task) return;
    if (taskMatchesStatus(task.status, newStatus)) return;
    if (!canMoveToStatus(task, newStatus)) {
      toast.error("You are not allowed to move this task to that status");
      return;
    }
    if (newStatus === "done" && task.due_date && task.due_date.slice(0, 10) < today) {
      toast.info("Late completion will be recorded and may affect performance score.");
    }
    await onMoveTask(taskId, newStatus);
  };

  const focusState = (status: ProjectPipelineStatus) => {
    onFocusStatus?.(status);
    document.getElementById(`project-step-${status}`)?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="flex gap-3 overflow-x-auto overflow-y-hidden flex-1 min-h-0 pb-1">
      {PROJECT_BOARD_COLUMNS.map((col, index) => {
        const colTasks = tasks.filter((t) => taskMatchesStatus(t.status, col.status));
        const isOver = dragOverCol === col.status;
        const isFocused = focusStatus === col.status;
        const nextCol = PROJECT_BOARD_COLUMNS[index + 1];
        const transitionLabel = nextCol ? taskProcessTransition(col.status) : null;
        return (
          <section
            key={col.status}
            id={`project-step-${col.status}`}
            aria-label={col.label}
            ref={(el) => {
              columnRefs.current[col.status] = el;
            }}
            className={cn(
              "w-[252px] md:min-w-0 xl:flex-1 xl:min-w-[238px] shrink-0 flex flex-col rounded-lg border overflow-hidden transition-colors bg-muted/20",
              isOver
                ? "border-primary/50 ring-1 ring-primary/30 ring-inset bg-primary/[0.04]"
                : isFocused
                  ? cn("bg-background ring-1 ring-inset", col.ring)
                  : "border-border/60",
            )}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverCol(col.status);
            }}
            onDragLeave={(e) => {
              const t = e.currentTarget;
              const r = e.relatedTarget as HTMLElement | null;
              if (r && t.contains(r)) return;
              setDragOverCol(null);
            }}
            onDrop={(e) => void handleDrop(e, col.status)}
          >
            {/* Huly Column Header (colored dot + title + count) */}
            <div className="flex items-center gap-2 px-3 pt-2.5 pb-1.5 shrink-0">
              <span
                aria-hidden="true"
                className={cn("h-2 w-2 rounded-full shrink-0", COLUMN_DOT_CLASS[col.status])}
              />
              <button
                type="button"
                onClick={() => focusState(col.status)}
                className="text-[12.5px] font-semibold text-foreground leading-tight truncate text-left cursor-pointer hover:text-primary"
              >
                {col.label}
              </button>
              <span className="text-[11px] font-mono-num text-muted-foreground tabular-nums">
                {colTasks.length}
              </span>
              {transitionLabel && nextCol && (
                <span
                  className="ml-auto hidden sm:inline-flex items-center gap-0.5 text-[10px] text-muted-foreground/85 truncate"
                  title={`${transitionLabel} to ${nextCol.label}`}
                >
                  <span className="truncate">{transitionLabel}</span>
                  <ArrowRight className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                </span>
              )}
            </div>

            {/* Full-width Huly `+` quick-add bar */}
            <div className="px-2 pb-2 shrink-0">
              <button
                type="button"
                aria-label={`Add task to ${col.label}`}
                onClick={() => onCreateInStatus(col.status)}
                className="w-full h-7 rounded-md border border-border/50 bg-muted/35 hover:bg-muted/70 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Cards */}
            <div className="flex-1 space-y-2.5 overflow-y-auto px-2 pb-2.5 min-h-0">
              {colTasks.map((task) => {
                const isOverdue =
                  task.due_date && task.due_date.slice(0, 10) < today && task.status !== "done";
                const allowed = allowedStatusesForUser(
                  task,
                  user?.id,
                  isAdminOrMD,
                  managedDepartments || [],
                );
                const isDragging = draggedTaskId === task.id;
                const tier = taskPriorityToTier(task.priority);
                const pillMeta = PRIORITY_PILL_STYLE[tier] || PRIORITY_PILL_STYLE.P2;
                const issueKey = formatIssueKey(projectIdentifier, task.id);
                const sectionTag =
                  task.section_name || (task.section_id && sectionTitles[task.section_id]);
                const pct = taskProgressPercent(task);

                return (
                  <button
                    key={task.id}
                    type="button"
                    draggable={allowed.length > 0}
                    onDragStart={(e) => handleDragStart(e, task)}
                    onDragEnd={handleDragEnd}
                    onClick={() => onOpenTask(task)}
                    className={cn(
                      "rounded-lg border border-border/75 bg-card p-3 w-full text-left hover:border-primary/45 transition-colors duration-150 space-y-2",
                      allowed.length > 0 ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                      isDragging && "huly-kanban-card-dragging opacity-75",
                    )}
                  >
                    {/* Title */}
                    <p className="text-[13px] font-medium text-foreground leading-snug line-clamp-2">
                      {task.title}
                    </p>

                    {/* Pastel Tag Pills Row */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold leading-tight",
                          pillMeta.cls,
                        )}
                      >
                        {tier} {pillMeta.label}
                      </span>
                      {sectionTag && (
                        <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground/85 truncate max-w-[9.5rem]">
                          {sectionTag}
                        </span>
                      )}
                    </div>

                    {/* Progress Ring + Issue Key + Hours */}
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <div className="inline-flex items-center gap-1.5 min-w-0">
                        {pct !== null ? (
                          <>
                            <MiniProgressRing pct={pct} />
                            <span className="font-mono-num text-foreground/85">{pct}%</span>
                          </>
                        ) : (
                          <HulyStatusIcon status={task.status} />
                        )}
                        <span className="huly-mono-key text-[10.5px] ml-1 truncate">
                          {issueKey}
                        </span>
                      </div>
                      {formatHours(task.estimated_hours) && (
                        <span className="font-mono-num text-[10px] text-muted-foreground shrink-0">
                          {formatHours(task.estimated_hours)}
                        </span>
                      )}
                    </div>

                    {/* Bottom Assignee + Metadata Footer */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/45">
                      <div className="min-w-0 flex-1">
                        <AssigneeDisplay assignees={task.assignees} />
                      </div>

                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground shrink-0">
                        {(task.comment_count ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-0.5 font-mono-num">
                            <MessageSquare className="h-3 w-3" />
                            {task.comment_count}
                          </span>
                        )}
                        {task.due_date && (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 font-mono-num tabular-nums",
                              isOverdue
                                ? "text-destructive font-semibold"
                                : "text-muted-foreground",
                            )}
                          >
                            <Calendar className="h-2.5 w-2.5" aria-hidden="true" />
                            {formatDateIST(task.due_date)}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
              {colTasks.length === 0 && (
                <div
                  className={cn(
                    "rounded-lg border border-dashed py-8 px-3 text-center text-[11px] text-muted-foreground/70",
                    isOver ? "border-primary/50 bg-primary/5 text-primary" : "border-border/50",
                  )}
                >
                  {isOver ? "Drop issue here" : "No issues"}
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

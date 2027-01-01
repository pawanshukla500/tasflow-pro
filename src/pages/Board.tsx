import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  defaultDropAnimationSideEffects,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
} from "@dnd-kit/core";
import {
  Plus,
  MoreHorizontal,
  Calendar,
  ArrowRight,
  Trash2,
  User,
  UserCheck,
  Building2,
  LayoutGrid,
  MessageSquare,
  GripVertical,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useTasks, type TaskRow } from "@/hooks/useTasks";
import CreateTaskModal from "@/components/CreateTaskModal";
import EditTaskModal from "@/components/EditTaskModal";
import { HulyIssueDetailPanel } from "@/components/HulyIssueDetailPanel";
import {
  HulyStatusIcon,
  MiniProgressRing,
  ProjectGlyph,
} from "@/components/HulyIcons";
import { TaskGitHubPrBadge } from "@/components/github/TaskGitHubPrBadge";
import { useTaskGitHubPrs } from "@/hooks/useGitHubPrs";
import type { TaskGitHubPr } from "@/lib/githubApi";
import { useAuth } from "@/contexts/AuthContext";
import { useAccessScope } from "@/hooks/useAccessScope";
import { ScopeBanner } from "@/components/ScopeBanner";
import { ProjectBadge } from "@/components/ProjectBadge";
import { AssigneeDisplay } from "@/components/task/TaskPresentation";
import { useProjects } from "@/hooks/useProjects";
import {
  allowedStatusesForUser,
  canDeleteTask,
  TASK_STATUS_LABELS,
} from "@/lib/taskPermissions";
import {
  deriveProjectIdentifier,
  formatIssueKey,
  taskPriorityToTier,
} from "@/lib/hulyTracker";
import { toast } from "sonner";
import { todayIST, formatDateIST } from "@/lib/time";
import { supabase } from "@/integrations/supabase/client";
import { usePerformance } from "@/hooks/usePerformance";
import { PerformanceBreakdown } from "@/components/PerformanceBreakdown";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";

const statusLabels = TASK_STATUS_LABELS;

type TaskStatus = "todo" | "in_progress" | "pending_review" | "done" | "blocked";

const INITIAL_COLUMN_WINDOW = 24;

const columns: { status: TaskStatus; label: string; dot: string }[] = [
  { status: "todo", label: "To Do", dot: "bg-muted-foreground" },
  { status: "in_progress", label: "In Progress", dot: "bg-primary" },
  { status: "pending_review", label: "Pending Review", dot: "bg-warning" },
  { status: "done", label: "Done", dot: "bg-success" },
  { status: "blocked", label: "Blocked", dot: "bg-destructive" },
];

const PRIORITY_PILL_STYLE: Record<string, { label: string; cls: string }> = {
  P0: { label: "Critical", cls: "huly-pill-p0" },
  P1: { label: "High", cls: "huly-pill-p1" },
  P2: { label: "Medium", cls: "huly-pill-p2" },
  P3: { label: "Low", cls: "huly-pill-p3" },
};

const DROP_ANIMATION: DropAnimation = {
  duration: 180,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: "0.35",
      },
    },
  }),
};

/**
 * Prefer direct pointer hit inside any column (instant highlight even on empty columns),
 * falling back to closestCorners while crossing the gap between columns.
 */
const kanbanCollisionDetection: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  if (pointerHits.length > 0) return pointerHits;
  return closestCorners(args);
};

function boardTaskProgress(task: TaskRow): number | null {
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

function normalizeColStatus(status: string): TaskStatus {
  if (status === "in_review") return "pending_review";
  if (
    status === "todo" ||
    status === "in_progress" ||
    status === "pending_review" ||
    status === "done" ||
    status === "blocked"
  ) {
    return status;
  }
  return "todo";
}

interface BoardCardProps {
  task: TaskRow;
  linkedPrs?: TaskGitHubPr[];
  today: string;
  allowed: string[];
  canDelete: boolean;
  onInspect: (task: TaskRow) => void;
  onEdit: (task: TaskRow) => void;
  onStatusChange: (task: TaskRow, nextStatus: string) => void;
  onDelete: (task: TaskRow) => void;
  isOverlay?: boolean;
  overlayHint?: { text: string; tone: "valid" | "blocked" } | null;
  dragHandleRef?: (element: HTMLElement | null) => void;
  dragHandleProps?: Record<string, unknown>;
}

const BoardCardSurface = memo(function BoardCardSurface({
  task,
  linkedPrs,
  today,
  allowed,
  canDelete,
  onInspect,
  onEdit,
  onStatusChange,
  onDelete,
  isOverlay = false,
  overlayHint = null,
  dragHandleRef,
  dragHandleProps,
}: BoardCardProps) {
  const isOverdue = Boolean(task.due_date && task.due_date < today && task.status !== "done");
  const tier = taskPriorityToTier(task.priority);
  const pillMeta = PRIORITY_PILL_STYLE[tier] || PRIORITY_PILL_STYLE.P2;
  const prefix = task.project_name ? deriveProjectIdentifier(task.project_name) : "TSK";
  const issueKey = formatIssueKey(prefix, task.id);
  const pct = boardTaskProgress(task);
  const assignedBy = task.creator_name || null;

  return (
    <div
      className={cn(
        "rounded-lg border border-border/75 bg-card p-3 space-y-2.5 select-none",
        !isOverlay && "hover:border-primary/45 transition-colors duration-150",
        isOverlay && "huly-kanban-card-dragging w-[256px] pointer-events-none",
      )}
    >
      {isOverlay && overlayHint && (
        <div
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2 py-1 text-[10.5px] font-semibold -mt-0.5",
            overlayHint.tone === "valid"
              ? "bg-primary/15 text-primary border border-primary/30"
              : "bg-destructive/15 text-destructive border border-destructive/30",
          )}
        >
          <ArrowRight className="h-3 w-3 shrink-0" />
          <span className="truncate">{overlayHint.text}</span>
        </div>
      )}

      <div className="flex items-start justify-between gap-1.5">
        <div className="flex items-start gap-1 min-w-0 flex-1">
          {allowed.length > 0 &&
            (isOverlay ? (
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground shrink-0"
                aria-hidden="true"
              >
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            ) : (
              <button
                type="button"
                ref={dragHandleRef}
                {...dragHandleProps}
                aria-label={`Drag ${task.title}`}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted/70 touch-none cursor-grab active:cursor-grabbing shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ))}
          <button
            type="button"
            onClick={() => onInspect(task)}
            className="flex-1 text-left text-[13px] font-medium text-foreground leading-snug line-clamp-2 hover:text-primary cursor-pointer focus-visible:outline-none focus-visible:underline"
          >
            {task.title}
          </button>
        </div>

        {!isOverlay && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 -mr-1 text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                aria-label={`Actions for ${task.title}`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onPointerDown={(e) => e.stopPropagation()}>
              <DropdownMenuItem onClick={() => onInspect(task)}>
                Inspect issue
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onEdit(task)}>
                <MessageSquare className="h-3.5 w-3.5 mr-2" />
                Full editor & discussion
              </DropdownMenuItem>
              {allowed.filter((s) => s !== task.status).length > 0 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <ArrowRight className="h-3.5 w-3.5 mr-2" />
                    Move to
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {allowed
                      .filter((s) => s !== task.status)
                      .map((s) => (
                        <DropdownMenuItem key={s} onClick={() => onStatusChange(task, s)}>
                          <HulyStatusIcon status={s} className="mr-2" />
                          {statusLabels[s] || s}
                        </DropdownMenuItem>
                      ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive" onClick={() => onDelete(task)}>
                    <Trash2 className="h-3.5 w-3.5 mr-2" />
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* Pastel Tag Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold leading-tight",
            pillMeta.cls,
          )}
        >
          {tier} {pillMeta.label}
        </span>
        {task.department_name && (
          <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground/85">
            {task.department_name}
          </span>
        )}
        {task.project_name && (
          <ProjectBadge
            name={task.project_name}
            color={task.project_color}
            icon={task.project_icon}
          />
        )}
        {task.requires_review && (
          <Badge
            variant="outline"
            className="text-[10px] h-4 px-1.5 font-normal border-warning/40 text-warning-ink bg-warning/10"
          >
            Review
          </Badge>
        )}
      </div>

      {/* Progress Ring + Issue Key + GitHub PR Icon (Huly placement) */}
      <div className="flex items-center justify-between gap-1.5 text-[11px] text-muted-foreground">
        <div className="inline-flex items-center gap-1.5 min-w-0">
          {pct !== null ? (
            <>
              <MiniProgressRing pct={pct} />
              <span className="font-mono-num text-foreground/85">{pct}%</span>
            </>
          ) : (
            <HulyStatusIcon status={task.status} />
          )}
          <span className="huly-mono-key text-[10.5px] ml-1 truncate">{issueKey}</span>
        </div>
        {!isOverlay && linkedPrs && linkedPrs.length > 0 && (
          <TaskGitHubPrBadge prs={linkedPrs} compact />
        )}
      </div>

      {/* Footer: Assigned To + Due Date + Assigned By */}
      <div className="pt-2 border-t border-border/45 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <AssigneeDisplay assignees={task.assignees} />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(task.comment_count ?? 0) > 0 && (
              <button
                type="button"
                className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onEdit(task)}
                aria-label={`Open discussion for ${task.title}`}
              >
                <MessageSquare className="h-3 w-3" />
                <span className="font-mono-num">{task.comment_count}</span>
              </button>
            )}
            {task.due_date && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-[10px] font-mono-num",
                  isOverdue ? "text-destructive font-semibold" : "text-muted-foreground",
                )}
              >
                <Calendar className="h-2.5 w-2.5" aria-hidden />
                {formatDateIST(task.due_date)}
              </span>
            )}
          </div>
        </div>

        {assignedBy && (
          <div
            className="flex items-center gap-1 text-[10.5px] text-muted-foreground"
            data-testid={`board-card-assigned-by-${task.id}`}
          >
            <UserCheck className="h-3 w-3 shrink-0 text-muted-foreground/75" aria-hidden="true" />
            <span className="truncate">
              Assigned by <span className="font-medium text-foreground/85">{assignedBy}</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

const DraggableBoardCard = memo(function DraggableBoardCard(props: BoardCardProps) {
  const canDrag = props.allowed.length > 0;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: props.task.id,
    disabled: !canDrag,
    data: { task: props.task },
  });

  // Keep ARIA attributes and touch-none strictly on the grip handle button (zero nested
  // interactive controls and unrestricted horizontal/vertical touch swiping on cards),
  // while forwarding desktop mouse drags from non-interactive card body areas smoothly.
  const handleCardMousePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canDrag || e.pointerType === "touch") return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, [role='menuitem']")) return;
    listeners?.onPointerDown?.(e);
  };

  return (
    <div
      ref={setNodeRef}
      onPointerDown={handleCardMousePointerDown}
      className={cn(
        "rounded-lg transition-opacity duration-150",
        canDrag && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-30 ring-1 ring-dashed ring-primary/45",
      )}
    >
      <BoardCardSurface
        {...props}
        dragHandleRef={canDrag ? setActivatorNodeRef : undefined}
        dragHandleProps={canDrag ? { ...listeners, ...attributes } : undefined}
      />
    </div>
  );
});

interface KanbanColumnProps {
  col: { status: TaskStatus; label: string; dot: string };
  tasks: TaskRow[];
  prsByTaskId: Map<string, TaskGitHubPr[]>;
  visibleLimit: number;
  onShowMore: (status: TaskStatus) => void;
  onShowAll: (status: TaskStatus) => void;
  onQuickAdd: (status: TaskStatus) => void;
  activeTask: TaskRow | null;
  canDropActive: boolean;
  today: string;
  userId?: string;
  isAdminOrMD: boolean;
  managedDepartments: string[];
  onInspect: (task: TaskRow) => void;
  onEdit: (task: TaskRow) => void;
  onStatusChange: (task: TaskRow, nextStatus: string) => void;
  onDelete: (task: TaskRow) => void;
}

const KanbanColumn = memo(function KanbanColumn({
  col,
  tasks,
  prsByTaskId,
  visibleLimit,
  onShowMore,
  onShowAll,
  onQuickAdd,
  activeTask,
  canDropActive,
  today,
  userId,
  isAdminOrMD,
  managedDepartments,
  onInspect,
  onEdit,
  onStatusChange,
  onDelete,
}: KanbanColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: col.status,
    data: { status: col.status },
  });

  const isSourceCol = activeTask ? normalizeColStatus(activeTask.status) === col.status : false;
  const showDropBanner = Boolean(activeTask && isOver && !isSourceCol);
  const shownTasks = tasks.slice(0, visibleLimit);
  const remaining = tasks.length - shownTasks.length;

  return (
    <div
      ref={setNodeRef}
      data-board-status={col.status}
      className={cn(
        "w-[272px] xl:flex-1 xl:min-w-[236px] shrink-0 flex flex-col rounded-lg border overflow-hidden transition-colors duration-150 bg-muted/25",
        showDropBanner && canDropActive
          ? "border-primary/60 ring-1 ring-inset ring-primary/35 bg-primary/[0.05]"
          : showDropBanner && !canDropActive
            ? "border-destructive/55 ring-1 ring-inset ring-destructive/30 bg-destructive/[0.04]"
            : "border-border/70",
      )}
    >
      {/* Huly Column Header */}
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-2 shrink-0">
        <span aria-hidden="true" className={cn("h-2 w-2 rounded-full shrink-0", col.dot)} />
        <p className="text-[12.5px] font-semibold text-foreground leading-tight truncate">
          {col.label}
        </p>
        <span className="text-[11px] font-mono-num text-muted-foreground tabular-nums">
          {tasks.length}
        </span>
      </div>

      {/* Full-width Huly `+` quick-add bar */}
      <div className="px-2 pb-2 shrink-0">
        <button
          type="button"
          aria-label={`Add task to ${col.label}`}
          onClick={() => onQuickAdd(col.status)}
          className="w-full h-7 rounded-md border border-border/50 bg-muted/35 hover:bg-muted/70 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Drop Target Banner */}
      {showDropBanner && (
        <div className="px-2 pb-2 shrink-0">
          <div
            className={cn(
              "rounded-md border border-dashed px-2.5 py-1.5 text-center text-[11px] font-medium",
              canDropActive
                ? "border-primary/55 bg-primary/10 text-primary"
                : "border-destructive/50 bg-destructive/10 text-destructive",
            )}
          >
            {canDropActive ? `Drop to move to ${col.label}` : "Not allowed for your role"}
          </div>
        </div>
      )}

      {/* Cards */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-2 pb-2.5 min-h-[120px]">
        {shownTasks.map((task) => (
          <DraggableBoardCard
            key={task.id}
            task={task}
            linkedPrs={prsByTaskId.get(task.id)}
            today={today}
            allowed={allowedStatusesForUser(task, userId, isAdminOrMD, managedDepartments)}
            canDelete={canDeleteTask(task, userId, isAdminOrMD)}
            onInspect={onInspect}
            onEdit={onEdit}
            onStatusChange={onStatusChange}
            onDelete={onDelete}
          />
        ))}

        {remaining > 0 && (
          <div className="flex items-center justify-between gap-1.5 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex-1 h-7 text-[11px] cursor-pointer"
              onClick={() => onShowMore(col.status)}
            >
              Show {Math.min(remaining, INITIAL_COLUMN_WINDOW)} more ({remaining} left)
            </Button>
            {remaining > INITIAL_COLUMN_WINDOW && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px] text-muted-foreground cursor-pointer"
                onClick={() => onShowAll(col.status)}
              >
                All
              </Button>
            )}
          </div>
        )}

        {tasks.length === 0 && !showDropBanner && (
          <p className="text-[11px] text-muted-foreground text-center py-8">No issues</p>
        )}
      </div>
    </div>
  );
});

type BoardViewMode = "user" | "department";

const Board = () => {
  const { tasks: allTasks, loading, fetchTasks, updateTaskStatus, deleteTask } = useTasks();
  const { prsByTaskId } = useTaskGitHubPrs();
  const { user, isAdminOrMD, managedDepartments, accessScope } = useAuth();
  const { filterBoardTasks, filterDepartments, filterProfiles } = useAccessScope();
  const queryClient = useQueryClient();
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<TaskStatus | null>(null);
  const [columnLimits, setColumnLimits] = useState<Record<TaskStatus, number>>({
    todo: INITIAL_COLUMN_WINDOW,
    in_progress: INITIAL_COLUMN_WINDOW,
    pending_review: INITIAL_COLUMN_WINDOW,
    done: INITIAL_COLUMN_WINDOW,
    blocked: INITIAL_COLUMN_WINDOW,
  });
  const [inspectTask, setInspectTask] = useState<TaskRow | null>(null);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createStatus, setCreateStatus] = useState<string>("todo");
  const [profiles, setProfiles] = useState<
    { id: string; name: string; department_id?: string | null }[]
  >([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [viewMode, setViewMode] = useState<BoardViewMode>("user");
  const [filterUserId, setFilterUserId] = useState("all");
  const [filterDeptId, setFilterDeptId] = useState("all");
  const [filterProjectId, setFilterProjectId] = useState("all");
  const { projects } = useProjects();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const isLeadership = accessScope.hasFullAccess || accessScope.isManager || accessScope.isHR;
  const { metrics: myPerfMetrics } = usePerformance(user?.id ? [user.id] : undefined);
  const myPerformance = myPerfMetrics[0];

  useEffect(() => {
    if (!user) return;
    Promise.all([
      supabase.from("profiles").select("id, name, department_id").eq("active", true).order("name"),
      supabase.from("departments").select("id, name").order("name"),
    ]).then(([pRes, dRes]) => {
      setProfiles(filterProfiles(pRes.data || []));
      setDepartments(filterDepartments(dRes.data || []));
    });
  }, [user, filterProfiles, filterDepartments]);

  const tasks = useMemo(() => {
    const scoped = filterBoardTasks(
      allTasks,
      profiles,
      viewMode === "user" && isLeadership ? filterUserId : null,
      viewMode === "department" && isLeadership ? filterDeptId : null,
    );
    if (filterProjectId === "all") return scoped;
    if (filterProjectId === "none") return scoped.filter((t) => !t.project_id);
    return scoped.filter((t) => t.project_id === filterProjectId);
  }, [
    allTasks,
    profiles,
    filterBoardTasks,
    viewMode,
    isLeadership,
    filterUserId,
    filterDeptId,
    filterProjectId,
  ]);

  const tasksByColumn = useMemo(() => {
    const map: Record<TaskStatus, TaskRow[]> = {
      todo: [],
      in_progress: [],
      pending_review: [],
      done: [],
      blocked: [],
    };
    for (const t of tasks) {
      map[normalizeColStatus(t.status)].push(t);
    }
    return map;
  }, [tasks]);

  const activeTask = useMemo(
    () => (activeTaskId ? tasks.find((t) => t.id === activeTaskId) || null : null),
    [activeTaskId, tasks],
  );

  const liveInspectTask = useMemo(() => {
    if (!inspectTask) return null;
    return tasks.find((t) => t.id === inspectTask.id) || inspectTask;
  }, [inspectTask, tasks]);

  const today = todayIST();
  const managedList = useMemo(() => managedDepartments || [], [managedDepartments]);

  const canMoveToStatus = useCallback(
    (task: TaskRow, newStatus: string) =>
      allowedStatusesForUser(task, user?.id, isAdminOrMD, managedList).includes(newStatus),
    [user?.id, isAdminOrMD, managedList],
  );

  const handleStatusChange = useCallback(
    async (task: TaskRow, newStatus: string) => {
      if (!canMoveToStatus(task, newStatus)) {
        toast.error("You are not allowed to move this task to that status");
        return;
      }
      if (newStatus === "done" && task.due_date && task.due_date < today) {
        toast.info("Late completion recorded and performance score updated.");
      }
      const err = await updateTaskStatus(task.id, newStatus);
      if (err) return;
      toast.success(`Moved to ${statusLabels[newStatus] || newStatus}`);
    },
    [canMoveToStatus, today, updateTaskStatus],
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveTaskId(String(event.active.id));
  }, []);

  const handleDragOver = useCallback((event: DragOverEvent) => {
    const nextOver = event.over?.id ? (String(event.over.id) as TaskStatus) : null;
    setOverCol(nextOver);
  }, []);

  const handleDragCancel = useCallback(() => {
    setActiveTaskId(null);
    setOverCol(null);
  }, []);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      const draggedId = String(event.active.id);
      const targetStatus = event.over?.id ? (String(event.over.id) as TaskStatus) : null;
      setActiveTaskId(null);
      setOverCol(null);
      if (!targetStatus) return;

      const task = tasks.find((t) => t.id === draggedId);
      if (!task) return;
      if (normalizeColStatus(task.status) === targetStatus) return;

      await handleStatusChange(task, targetStatus);
    },
    [tasks, handleStatusChange],
  );

  const handleUpdateTaskFields = useCallback(
    async (
      taskId: string,
      patch: { title?: string; description?: string; priority?: string; due_date?: string | null },
    ) => {
      try {
        const { error } = await supabase.from("tasks").update(patch).eq("id", taskId);
        if (error) throw error;
        await queryClient.invalidateQueries({ queryKey: ["tasks"] });
        toast.success("Issue updated");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not update issue");
      }
    },
    [queryClient],
  );

  const handleDelete = useCallback(
    async (task: TaskRow) => {
      if (!canDeleteTask(task, user?.id, isAdminOrMD)) {
        toast.error("Only the task creator or Admin/MD can delete this task");
        return;
      }
      const err = await deleteTask(task.id);
      if (err) return;
      toast.success("Task deleted");
    },
    [user?.id, isAdminOrMD, deleteTask],
  );

  const handleQuickAdd = useCallback((status: TaskStatus) => {
    setCreateStatus(status);
    setShowCreate(true);
  }, []);

  const handleShowMore = useCallback((status: TaskStatus) => {
    setColumnLimits((prev) => ({ ...prev, [status]: prev[status] + INITIAL_COLUMN_WINDOW }));
  }, []);

  const handleShowAll = useCallback((status: TaskStatus) => {
    setColumnLimits((prev) => ({ ...prev, [status]: 9999 }));
  }, []);

  const overlayHint = useMemo(() => {
    if (!activeTask || !overCol) return null;
    if (normalizeColStatus(activeTask.status) === overCol) return null;
    const label = columns.find((c) => c.status === overCol)?.label || overCol;
    if (!canMoveToStatus(activeTask, overCol)) {
      return { text: `Cannot move to ${label}`, tone: "blocked" as const };
    }
    return { text: `Move to ${label}`, tone: "valid" as const };
  }, [activeTask, overCol, canMoveToStatus]);

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[50vh] gap-2.5 text-muted-foreground">
        <div className="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        <p className="text-xs">Loading Kanban board…</p>
      </div>
    );
  }

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter"
      data-testid="workspace-kanban-board"
    >
      {/* Huly SpaceHeader */}
      <header className="huly-space-header flex-wrap py-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <LayoutGrid className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-[15px] font-semibold text-foreground tracking-tight">
            Kanban Board
          </h1>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
            {tasks.length}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Select value={filterProjectId} onValueChange={setFilterProjectId}>
            <SelectTrigger className="w-40 sm:w-48 h-7 text-xs cursor-pointer bg-background/70">
              <SelectValue placeholder="All projects" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              <SelectItem value="none">No project</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <span className="inline-flex items-center gap-1.5">
                    <ProjectGlyph icon={p.icon} color={p.color} className="h-3.5 w-3.5" />
                    <span>{p.name}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {isLeadership && accessScope.hasFullAccess && (
            <div className="inline-flex items-center rounded-md border border-border bg-background/60 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("user")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium cursor-pointer",
                  viewMode === "user"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <User className="h-3 w-3" />
                Member
              </button>
              <button
                type="button"
                onClick={() => setViewMode("department")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium cursor-pointer",
                  viewMode === "department"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Building2 className="h-3 w-3" />
                Department
              </button>
            </div>
          )}

          {isLeadership && viewMode === "user" && (
            <Select value={filterUserId} onValueChange={setFilterUserId}>
              <SelectTrigger className="w-36 sm:w-44 h-7 text-xs cursor-pointer bg-background/70">
                <SelectValue placeholder="All members" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All members</SelectItem>
                {profiles.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {isLeadership && accessScope.hasFullAccess && viewMode === "department" && (
            <Select value={filterDeptId} onValueChange={setFilterDeptId}>
              <SelectTrigger className="w-36 sm:w-44 h-7 text-xs cursor-pointer bg-background/70">
                <SelectValue placeholder="All departments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All departments</SelectItem>
                {departments.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Button
            size="sm"
            className="h-7 px-2.5 text-xs cursor-pointer"
            onClick={() => {
              setCreateStatus("todo");
              setShowCreate(true);
            }}
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            New issue
          </Button>
        </div>
      </header>

      <div className="px-4 pt-2.5 space-y-2 shrink-0">
        <ScopeBanner scope={accessScope} />
        {accessScope.tier === "member" && myPerformance && (
          <div className="huly-panel px-4 py-2.5">
            <PerformanceBreakdown metrics={myPerformance} compact showReasons />
          </div>
        )}
      </div>

      {/* Smooth @dnd-kit Kanban Columns + GPU DragOverlay */}
      <DndContext
        sensors={sensors}
        collisionDetection={kanbanCollisionDetection}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={(e) => void handleDragEnd(e)}
        onDragCancel={handleDragCancel}
      >
        <div className="flex gap-2.5 overflow-x-auto overflow-y-hidden flex-1 min-h-0 px-4 py-3">
          {columns.map((col) => (
            <KanbanColumn
              key={col.status}
              col={col}
              tasks={tasksByColumn[col.status]}
              prsByTaskId={prsByTaskId}
              visibleLimit={columnLimits[col.status]}
              onShowMore={handleShowMore}
              onShowAll={handleShowAll}
              onQuickAdd={handleQuickAdd}
              activeTask={activeTask}
              canDropActive={activeTask ? canMoveToStatus(activeTask, col.status) : true}
              today={today}
              userId={user?.id}
              isAdminOrMD={isAdminOrMD}
              managedDepartments={managedList}
              onInspect={setInspectTask}
              onEdit={setEditingTask}
              onStatusChange={(t, next) => void handleStatusChange(t, next)}
              onDelete={(t) => void handleDelete(t)}
            />
          ))}
        </div>

        <DragOverlay dropAnimation={DROP_ANIMATION}>
          {activeTask ? (
            <BoardCardSurface
              task={activeTask}
              today={today}
              allowed={allowedStatusesForUser(activeTask, user?.id, isAdminOrMD, managedList)}
              canDelete={false}
              onInspect={() => {}}
              onEdit={() => {}}
              onStatusChange={() => {}}
              onDelete={() => {}}
              isOverlay
              overlayHint={overlayHint}
            />
          ) : null}
        </DragOverlay>
      </DndContext>

      {showCreate && (
        <CreateTaskModal
          onClose={() => setShowCreate(false)}
          onCreated={() => void fetchTasks()}
          initialStatus={createStatus}
        />
      )}

      <HulyIssueDetailPanel
        task={liveInspectTask}
        projectName={liveInspectTask?.project_name || "Workspace"}
        projectIdentifier={
          liveInspectTask?.project_name
            ? deriveProjectIdentifier(liveInspectTask.project_name)
            : "TSK"
        }
        linkedPrs={liveInspectTask ? prsByTaskId.get(liveInspectTask.id) : undefined}
        onClose={() => setInspectTask(null)}
        onUpdateStatus={updateTaskStatus}
        onUpdateFields={handleUpdateTaskFields}
        onOpenFullEditor={(task) => {
          setInspectTask(null);
          setEditingTask(task);
        }}
        onDelete={deleteTask}
      />

      {editingTask && (
        <EditTaskModal
          task={editingTask}
          onClose={() => setEditingTask(null)}
          onSaved={fetchTasks}
        />
      )}
    </div>
  );
};

export default Board;

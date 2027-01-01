import { memo, useCallback, useMemo, useState, type MutableRefObject } from "react";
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
import { ArrowRight, Calendar, GripVertical, MessageSquare, Plus, UserCheck } from "lucide-react";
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
import { TaskGitHubPrBadge } from "@/components/github/TaskGitHubPrBadge";
import type { TaskGitHubPr } from "@/lib/githubApi";
import { formatIssueKey, taskPriorityToTier } from "@/lib/hulyTracker";
import { todayIST, formatDateIST } from "@/lib/time";
import { formatHours } from "@/lib/projectBudget";
import { AssigneeDisplay } from "@/components/task/TaskPresentation";
import { Button } from "@/components/ui/button";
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
  prsByTaskId?: Map<string, TaskGitHubPr[]>;
  /** DEV preview only: allow dragging sample cards when unauthenticated. */
  allowDragOverride?: boolean;
}

const INITIAL_COLUMN_WINDOW = 24;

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

const projectBoardCollision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (hits.length > 0) return hits;
  return closestCorners(args);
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

interface ProjectCardProps {
  task: TaskRow;
  projectIdentifier: string;
  sectionTag?: string | null;
  linkedPrs?: TaskGitHubPr[];
  today: string;
  canDrag: boolean;
  onOpenTask: (task: TaskRow) => void;
  isOverlay?: boolean;
  overlayHint?: { text: string; tone: "valid" | "blocked" } | null;
  dragHandleRef?: (element: HTMLElement | null) => void;
  dragHandleProps?: Record<string, unknown>;
}

const ProjectCardSurface = memo(function ProjectCardSurface({
  task,
  projectIdentifier,
  sectionTag,
  linkedPrs,
  today,
  canDrag,
  onOpenTask,
  isOverlay = false,
  overlayHint = null,
  dragHandleRef,
  dragHandleProps,
}: ProjectCardProps) {
  const isOverdue = Boolean(
    task.due_date && task.due_date.slice(0, 10) < today && task.status !== "done",
  );
  const tier = taskPriorityToTier(task.priority);
  const pillMeta = PRIORITY_PILL_STYLE[tier] || PRIORITY_PILL_STYLE.P2;
  const issueKey = formatIssueKey(projectIdentifier, task.id);
  const pct = taskProgressPercent(task);

  return (
    <div
      className={cn(
        "rounded-lg border border-border/75 bg-card p-3 w-full text-left space-y-2 select-none",
        !isOverlay && "hover:border-primary/45 transition-colors duration-150",
        isOverlay && "huly-kanban-card-dragging w-[244px] pointer-events-none",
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

      {/* Title */}
      <div className="flex items-start gap-1">
        {canDrag &&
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
          onClick={() => onOpenTask(task)}
          className="flex-1 text-left text-[13px] font-medium text-foreground leading-snug line-clamp-2 hover:text-primary cursor-pointer focus-visible:outline-none focus-visible:underline"
        >
          {task.title}
        </button>
      </div>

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

      {/* Progress Ring + Issue Key + GitHub PR Icon (Huly placement) + Hours */}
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
          <span className="huly-mono-key text-[10.5px] ml-1 truncate">{issueKey}</span>
          {!isOverlay && linkedPrs && linkedPrs.length > 0 && (
            <TaskGitHubPrBadge prs={linkedPrs} compact className="ml-0.5" />
          )}
        </div>
        {formatHours(task.estimated_hours) && (
          <span className="font-mono-num text-[10px] text-muted-foreground shrink-0">
            {formatHours(task.estimated_hours)}
          </span>
        )}
      </div>

      {/* Bottom Assignee + Due Date + Assigned By Footer */}
      <div className="pt-2 border-t border-border/45 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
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
                  "inline-flex items-center gap-1 font-mono-num",
                  isOverdue ? "text-destructive font-semibold" : "text-muted-foreground",
                )}
              >
                <Calendar className="h-2.5 w-2.5" aria-hidden />
                {formatDateIST(task.due_date)}
              </span>
            )}
          </div>
        </div>

        {task.creator_name && (
          <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
            <UserCheck className="h-3 w-3 shrink-0 text-muted-foreground/75" aria-hidden="true" />
            <span className="truncate">
              Assigned by <span className="font-medium text-foreground/85">{task.creator_name}</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

const DraggableProjectCard = memo(function DraggableProjectCard(props: ProjectCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: props.task.id,
    disabled: !props.canDrag,
    data: { task: props.task },
  });

  // Restrict touch-none and ARIA button attributes to the explicit grip handle so touch
  // users retain full horizontal/vertical board scrolling and no interactive elements nest.
  const handleCardMousePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!props.canDrag || e.pointerType === "touch") return;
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
        props.canDrag && "cursor-grab active:cursor-grabbing",
        isDragging && "opacity-30 ring-1 ring-dashed ring-primary/45",
      )}
    >
      <ProjectCardSurface
        {...props}
        dragHandleRef={props.canDrag ? setActivatorNodeRef : undefined}
        dragHandleProps={props.canDrag ? { ...listeners, ...attributes } : undefined}
      />
    </div>
  );
});

interface ProjectColumnProps {
  col: (typeof PROJECT_BOARD_COLUMNS)[number];
  nextCol?: (typeof PROJECT_BOARD_COLUMNS)[number];
  colTasks: TaskRow[];
  visibleLimit: number;
  isFocused: boolean;
  activeTask: TaskRow | null;
  canDropActive: boolean;
  projectIdentifier: string;
  sectionTitles: Record<string, string>;
  prsByTaskId?: Map<string, TaskGitHubPr[]>;
  today: string;
  userId?: string;
  isAdminOrMD: boolean;
  managedDepartments: string[];
  allowDragOverride?: boolean;
  columnRefs: MutableRefObject<Partial<Record<ProjectPipelineStatus, HTMLElement | null>>>;
  onFocusState: (status: ProjectPipelineStatus) => void;
  onCreateInStatus: (status: ProjectPipelineStatus) => void;
  onOpenTask: (task: TaskRow) => void;
  onShowMore: (status: ProjectPipelineStatus) => void;
}

const ProjectBoardColumn = memo(function ProjectBoardColumn({
  col,
  nextCol,
  colTasks,
  visibleLimit,
  isFocused,
  activeTask,
  canDropActive,
  projectIdentifier,
  sectionTitles,
  prsByTaskId,
  today,
  userId,
  isAdminOrMD,
  managedDepartments,
  allowDragOverride = false,
  columnRefs,
  onFocusState,
  onCreateInStatus,
  onOpenTask,
  onShowMore,
}: ProjectColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: col.status,
    data: { status: col.status },
  });

  const isSourceCol = activeTask ? taskMatchesStatus(activeTask.status, col.status) : false;
  const showDropBanner = Boolean(activeTask && isOver && !isSourceCol);
  const transitionLabel = nextCol ? taskProcessTransition(col.status) : null;
  const shownTasks = colTasks.slice(0, visibleLimit);
  const remaining = colTasks.length - shownTasks.length;

  return (
    <section
      id={`project-step-${col.status}`}
      aria-label={col.label}
      ref={(el) => {
        setNodeRef(el);
        columnRefs.current[col.status] = el;
      }}
      className={cn(
        "w-[258px] md:min-w-0 xl:flex-1 xl:min-w-[238px] shrink-0 flex flex-col rounded-lg border overflow-hidden transition-colors duration-150 bg-muted/20",
        showDropBanner && canDropActive
          ? "border-primary/60 ring-1 ring-primary/35 ring-inset bg-primary/[0.05]"
          : showDropBanner && !canDropActive
            ? "border-destructive/55 ring-1 ring-destructive/30 ring-inset bg-destructive/[0.04]"
            : isFocused
              ? cn("bg-background ring-1 ring-inset", col.ring)
              : "border-border/60",
      )}
    >
      {/* Huly Column Header */}
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-1.5 shrink-0">
        <span
          aria-hidden="true"
          className={cn("h-2 w-2 rounded-full shrink-0", COLUMN_DOT_CLASS[col.status])}
        />
        <button
          type="button"
          onClick={() => onFocusState(col.status)}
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
      <div className="flex-1 space-y-2.5 overflow-y-auto px-2 pb-2.5 min-h-0">
        {shownTasks.map((task) => {
          const allowed = allowDragOverride
            ? ["todo", "in_progress", "pending_review", "done", "blocked"]
            : allowedStatusesForUser(task, userId, isAdminOrMD, managedDepartments);
          const sectionTag =
            task.section_name || (task.section_id ? sectionTitles[task.section_id] : null);
          return (
            <DraggableProjectCard
              key={task.id}
              task={task}
              projectIdentifier={projectIdentifier}
              sectionTag={sectionTag}
              linkedPrs={prsByTaskId?.get(task.id)}
              today={today}
              canDrag={allowed.length > 0}
              onOpenTask={onOpenTask}
            />
          );
        })}

        {remaining > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full h-7 text-[11px] cursor-pointer"
            onClick={() => onShowMore(col.status)}
          >
            Show {Math.min(remaining, INITIAL_COLUMN_WINDOW)} more ({remaining} left)
          </Button>
        )}

        {colTasks.length === 0 && !showDropBanner && (
          <p className="text-[11px] text-muted-foreground text-center py-8">No issues</p>
        )}
      </div>
    </section>
  );
});

/**
 * Huly-styled Project Kanban Board powered by @dnd-kit/core:
 * GPU-accelerated floating DragOverlay with smooth tilt lift, instant column hit-testing,
 * progressive windowing for large columns, and Assigned By attribution on every card.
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
  prsByTaskId,
  allowDragOverride = false,
}: ProjectBoardViewProps) {
  const { user, isAdminOrMD, managedDepartments } = useAuth();
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<ProjectPipelineStatus | null>(null);
  const [limits, setLimits] = useState<Record<ProjectPipelineStatus, number>>({
    todo: INITIAL_COLUMN_WINDOW,
    in_progress: INITIAL_COLUMN_WINDOW,
    pending_review: INITIAL_COLUMN_WINDOW,
    done: INITIAL_COLUMN_WINDOW,
    blocked: INITIAL_COLUMN_WINDOW,
  });

  const today = todayIST();
  const managedList = useMemo(() => managedDepartments || [], [managedDepartments]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const canMoveToStatus = useCallback(
    (task: TaskRow, newStatus: string) =>
      allowDragOverride ||
      allowedStatusesForUser(task, user?.id, isAdminOrMD, managedList).includes(newStatus),
    [allowDragOverride, user?.id, isAdminOrMD, managedList],
  );

  const activeTask = useMemo(
    () => (activeTaskId ? tasks.find((t) => t.id === activeTaskId) || null : null),
    [activeTaskId, tasks],
  );

  const tasksByColumn = useMemo(() => {
    const map: Record<ProjectPipelineStatus, TaskRow[]> = {
      todo: [],
      in_progress: [],
      pending_review: [],
      done: [],
      blocked: [],
    };
    for (const col of PROJECT_BOARD_COLUMNS) {
      map[col.status] = tasks.filter((t) => taskMatchesStatus(t.status, col.status));
    }
    return map;
  }, [tasks]);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveTaskId(String(event.active.id));
  }, []);

  const handleDragOver = useCallback((event: DragOverEvent) => {
    const nextOver = event.over?.id ? (String(event.over.id) as ProjectPipelineStatus) : null;
    setOverCol(nextOver);
  }, []);

  const handleDragCancel = useCallback(() => {
    setActiveTaskId(null);
    setOverCol(null);
  }, []);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      const taskId = String(event.active.id);
      const newStatus = event.over?.id ? (String(event.over.id) as ProjectPipelineStatus) : null;
      setActiveTaskId(null);
      setOverCol(null);
      if (!newStatus) return;

      const task = tasks.find((t) => t.id === taskId);
      if (!task || taskMatchesStatus(task.status, newStatus)) return;
      if (!canMoveToStatus(task, newStatus)) {
        toast.error("You are not allowed to move this task to that status");
        return;
      }
      if (newStatus === "done" && task.due_date && task.due_date.slice(0, 10) < today) {
        toast.info("Late completion will be recorded and may affect performance score.");
      }
      await onMoveTask(taskId, newStatus);
    },
    [tasks, canMoveToStatus, today, onMoveTask],
  );

  const focusState = useCallback(
    (status: ProjectPipelineStatus) => {
      onFocusStatus?.(status);
      document.getElementById(`project-step-${status}`)?.scrollIntoView({ block: "nearest" });
    },
    [onFocusStatus],
  );

  const handleShowMore = useCallback((status: ProjectPipelineStatus) => {
    setLimits((prev) => ({ ...prev, [status]: prev[status] + INITIAL_COLUMN_WINDOW }));
  }, []);

  const overlayHint = useMemo(() => {
    if (!activeTask || !overCol) return null;
    if (taskMatchesStatus(activeTask.status, overCol)) return null;
    const label = PROJECT_BOARD_COLUMNS.find((c) => c.status === overCol)?.label || overCol;
    if (!canMoveToStatus(activeTask, overCol)) {
      return { text: `Cannot move to ${label}`, tone: "blocked" as const };
    }
    return { text: `Move to ${label}`, tone: "valid" as const };
  }, [activeTask, overCol, canMoveToStatus]);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={projectBoardCollision}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={(e) => void handleDragEnd(e)}
      onDragCancel={handleDragCancel}
    >
      <div className="flex gap-3 overflow-x-auto overflow-y-hidden flex-1 min-h-0 pb-1">
        {PROJECT_BOARD_COLUMNS.map((col, index) => (
          <ProjectBoardColumn
            key={col.status}
            col={col}
            nextCol={PROJECT_BOARD_COLUMNS[index + 1]}
            colTasks={tasksByColumn[col.status]}
            visibleLimit={limits[col.status]}
            isFocused={focusStatus === col.status}
            activeTask={activeTask}
            canDropActive={activeTask ? canMoveToStatus(activeTask, col.status) : true}
            projectIdentifier={projectIdentifier}
            sectionTitles={sectionTitles}
            prsByTaskId={prsByTaskId}
            today={today}
            userId={user?.id}
            isAdminOrMD={isAdminOrMD}
            managedDepartments={managedList}
            allowDragOverride={allowDragOverride}
            columnRefs={columnRefs}
            onFocusState={focusState}
            onCreateInStatus={onCreateInStatus}
            onOpenTask={onOpenTask}
            onShowMore={handleShowMore}
          />
        ))}
      </div>

      <DragOverlay dropAnimation={DROP_ANIMATION}>
        {activeTask ? (
          <ProjectCardSurface
            task={activeTask}
            projectIdentifier={projectIdentifier}
            sectionTag={
              activeTask.section_name ||
              (activeTask.section_id ? sectionTitles[activeTask.section_id] : null)
            }
            today={today}
            canDrag
            onOpenTask={() => {}}
            isOverlay
            overlayHint={overlayHint}
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

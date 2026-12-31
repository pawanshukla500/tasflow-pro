import { useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  MoreHorizontal,
  Calendar,
  ArrowRight,
  Trash2,
  User,
  Building2,
  LayoutGrid,
  MessageSquare,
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
import { useAuth } from "@/contexts/AuthContext";
import { useAccessScope } from "@/hooks/useAccessScope";
import { ScopeBanner } from "@/components/ScopeBanner";
import { ProjectBadge } from "@/components/ProjectBadge";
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

type BoardViewMode = "user" | "department";

const Board = () => {
  const { tasks: allTasks, loading, fetchTasks, updateTaskStatus, deleteTask } = useTasks();
  const { user, isAdminOrMD, managedDepartments, accessScope } = useAuth();
  const { filterBoardTasks, filterDepartments, filterProfiles } = useAccessScope();
  const queryClient = useQueryClient();
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const pointerDragRef = useRef<{
    taskId: string;
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const [inspectTask, setInspectTask] = useState<TaskRow | null>(null);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);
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

  const liveInspectTask = useMemo(() => {
    if (!inspectTask) return null;
    return tasks.find((t) => t.id === inspectTask.id) || inspectTask;
  }, [inspectTask, tasks]);

  const today = todayIST();
  const getInitials = (name: string) =>
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);

  const getTask = (id: string) => tasks.find((t) => t.id === id);

  const canMoveToStatus = (task: TaskRow, newStatus: string) =>
    allowedStatusesForUser(task, user?.id, isAdminOrMD, managedDepartments || []).includes(
      newStatus,
    );

  const clearPointerDrag = () => {
    pointerDragRef.current = null;
    setDraggedTaskId(null);
    setDragOverCol(null);
  };

  useEffect(() => {
    const onBlur = () => clearPointerDrag();
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  const findColumnStatusAtPoint = (clientX: number, clientY: number): TaskStatus | null => {
    if (typeof document.elementsFromPoint !== "function") return null;
    const hit = document.elementsFromPoint(clientX, clientY);
    for (const el of hit) {
      const colAttr = (el as HTMLElement).dataset?.boardStatus as TaskStatus | undefined;
      if (colAttr) return colAttr;
    }
    return null;
  };

  const handleCardPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    task: TaskRow,
    canDrag: boolean,
  ) => {
    if (!canDrag || (e.pointerType === "mouse" && e.button !== 0)) return;
    // Allow interactive buttons/menus inside the card to work normally on click/tap.
    if ((e.target as HTMLElement | null)?.closest("button, a, input, [role='menuitem']")) {
      return;
    }
    pointerDragRef.current = {
      taskId: task.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore if capture unavailable */
    }
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return;
      drag.active = true;
      setDraggedTaskId(drag.taskId);
    }
    const over = findColumnStatusAtPoint(e.clientX, e.clientY);
    setDragOverCol(over);
  };

  const handleCardPointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    const wasActive = drag.active;
    const taskId = drag.taskId;
    clearPointerDrag();
    if (!wasActive) return;

    const newStatus = findColumnStatusAtPoint(e.clientX, e.clientY);
    if (!newStatus) return;
    const task = getTask(taskId);
    if (!task || task.status === newStatus) return;
    if (!canMoveToStatus(task, newStatus)) {
      toast.error("You are not allowed to move this task to that status");
      return;
    }
    if (newStatus === "done" && task.due_date && task.due_date < today) {
      toast.info("Late completion will be recorded and may affect performance score.");
    }
    await updateTaskStatus(taskId, newStatus);
  };

  const handleStatusChange = async (task: TaskRow, newStatus: string) => {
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
  };

  const handleUpdateTaskFields = async (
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
  };

  const handleDelete = async (task: TaskRow) => {
    if (!canDeleteTask(task, user?.id, isAdminOrMD)) {
      toast.error("Only the task creator or Admin/MD can delete this task");
      return;
    }
    const err = await deleteTask(task.id);
    if (err) return;
    toast.success("Task deleted");
  };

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

      {/* Huly Kanban Columns */}
      <div className="flex gap-2.5 overflow-x-auto overflow-y-hidden flex-1 min-h-0 px-4 py-3">
        {columns.map((col) => {
          const colTasks = tasks.filter(
            (t) =>
              t.status === col.status ||
              (col.status === "pending_review" && t.status === "in_review"),
          );
          const isOver = dragOverCol === col.status;

          return (
            <div
              key={col.status}
              data-board-status={col.status}
              className={cn(
                "w-[272px] xl:flex-1 xl:min-w-[232px] shrink-0 flex flex-col rounded-lg border overflow-hidden transition-colors bg-muted/25",
                isOver
                  ? "border-primary/50 ring-1 ring-inset ring-primary/30 bg-primary/[0.04]"
                  : "border-border/70",
              )}
            >
              {/* Huly Column Header (colored status dot + title + count) */}
              <div className="flex items-center gap-2 px-3 pt-2.5 pb-2 shrink-0">
                <span aria-hidden="true" className={cn("h-2 w-2 rounded-full shrink-0", col.dot)} />
                <p className="text-[12.5px] font-semibold text-foreground leading-tight truncate">
                  {col.label}
                </p>
                <span className="text-[11px] font-mono-num text-muted-foreground tabular-nums">
                  {colTasks.length}
                </span>
              </div>

              {/* Full-width Huly `+` quick-add bar */}
              <div className="px-2 pb-2 shrink-0">
                <button
                  type="button"
                  aria-label={`Add task to ${col.label}`}
                  onClick={() => {
                    setCreateStatus(col.status);
                    setShowCreate(true);
                  }}
                  className="w-full h-7 rounded-md border border-border/50 bg-muted/35 hover:bg-muted/70 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Cards */}
              <div className="flex-1 space-y-2.5 overflow-y-auto px-2 pb-2.5 min-h-[120px]">
                {colTasks.map((task) => {
                  const isDragging = draggedTaskId === task.id;
                  const isOverdue =
                    task.due_date && task.due_date < today && task.status !== "done";
                  const allowed = allowedStatusesForUser(
                    task,
                    user?.id,
                    isAdminOrMD,
                    managedDepartments || [],
                  );
                  const canDelete = canDeleteTask(task, user?.id, isAdminOrMD);
                  const tier = taskPriorityToTier(task.priority);
                  const pillMeta = PRIORITY_PILL_STYLE[tier] || PRIORITY_PILL_STYLE.P2;
                  const prefix = task.project_name
                    ? deriveProjectIdentifier(task.project_name)
                    : "TSK";
                  const issueKey = formatIssueKey(prefix, task.id);
                  const pct = boardTaskProgress(task);

                  return (
                    <div
                      key={task.id}
                      onPointerDown={(e) => handleCardPointerDown(e, task, allowed.length > 0)}
                      onPointerMove={handleCardPointerMove}
                      onPointerUp={(e) => void handleCardPointerUp(e)}
                      onPointerCancel={clearPointerDrag}
                      onLostPointerCapture={clearPointerDrag}
                      className={cn(
                        "rounded-lg border border-border/75 bg-card p-3 hover:border-primary/45 transition-colors space-y-2.5 select-none",
                        allowed.length > 0
                          ? "touch-none cursor-grab active:cursor-grabbing"
                          : "cursor-pointer",
                        isDragging && "huly-kanban-card-dragging opacity-75",
                      )}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectTask(task)}
                          className="flex-1 text-left text-[13px] font-medium text-foreground leading-snug line-clamp-2 hover:text-primary cursor-pointer"
                        >
                          {task.title}
                        </button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 -mr-1 text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Actions for ${task.title}`}
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => setInspectTask(task)}>
                              Inspect issue
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setEditingTask(task)}>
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
                                      <DropdownMenuItem
                                        key={s}
                                        onClick={() => void handleStatusChange(task, s)}
                                      >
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
                                <DropdownMenuItem
                                  className="text-destructive"
                                  onClick={() => void handleDelete(task)}
                                >
                                  <Trash2 className="h-3.5 w-3.5 mr-2" />
                                  Delete
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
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

                      {/* Progress Ring (only when backed by completion or logged/estimated hours) + Issue Key */}
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        {pct !== null ? (
                          <>
                            <MiniProgressRing pct={pct} />
                            <span className="font-mono-num text-foreground/85">{pct}%</span>
                          </>
                        ) : (
                          <HulyStatusIcon status={task.status} />
                        )}
                        <span className="huly-mono-key text-[10.5px] ml-1">{issueKey}</span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/45">
                        <div className="flex items-center gap-1 min-w-0">
                          {task.assignees.slice(0, 3).map((a) => (
                            <span
                              key={a.user_id}
                              title={a.name}
                              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/18 text-primary text-[9px] font-semibold"
                            >
                              {getInitials(a.name)}
                            </span>
                          ))}
                          {task.assignees.length > 3 && (
                            <span
                              title={task.assignees
                                .slice(3)
                                .map((a) => a.name)
                                .join(", ")}
                              className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1 text-[9px] font-mono-num font-semibold text-muted-foreground"
                            >
                              +{task.assignees.length - 3}
                            </span>
                          )}
                          {task.assignees.length === 0 && (
                            <span className="text-[10px] text-muted-foreground">Unassigned</span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {(task.comment_count ?? 0) > 0 && (
                            <button
                              type="button"
                              className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                              onClick={() => setEditingTask(task)}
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
                                isOverdue
                                  ? "text-destructive font-semibold"
                                  : "text-muted-foreground",
                              )}
                            >
                              <Calendar className="h-2.5 w-2.5" aria-hidden />
                              {formatDateIST(task.due_date)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {colTasks.length === 0 && (
                  <p className="text-[11px] text-muted-foreground/70 text-center py-8">
                    {isOver ? "Drop issue here" : "No issues"}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showCreate && (
        <CreateTaskModal
          onClose={() => setShowCreate(false)}
          onCreated={fetchTasks}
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

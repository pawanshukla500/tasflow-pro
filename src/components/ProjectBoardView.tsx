import { useState, type MutableRefObject } from "react";
import { Plus, ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TaskRow } from "@/hooks/useTasks";
import { useAuth } from "@/contexts/AuthContext";
import { allowedStatusesForUser } from "@/lib/taskPermissions";
import {
  PROJECT_BOARD_COLUMNS,
  taskMatchesStatus,
  taskProcessTransition,
  type ProjectPipelineStatus,
} from "@/lib/projectPipeline";
import { todayIST, formatDateIST } from "@/lib/time";
import { formatHours } from "@/lib/projectBudget";
import { AssigneeDisplay } from "@/components/task/TaskPresentation";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ProjectBoardViewProps {
  tasks: TaskRow[];
  focusStatus: ProjectPipelineStatus | null;
  columnRefs: MutableRefObject<Partial<Record<ProjectPipelineStatus, HTMLElement | null>>>;
  onCreateInStatus: (status: ProjectPipelineStatus) => void;
  onOpenTask: (task: TaskRow) => void;
  onMoveTask: (taskId: string, status: ProjectPipelineStatus) => Promise<unknown>;
  onFocusStatus?: (status: ProjectPipelineStatus) => void;
  sectionTitles?: Record<string, string>;
}

export function ProjectBoardView({
  tasks,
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
    allowedStatusesForUser(task, user?.id, isAdminOrMD, managedDepartments || []).includes(newStatus);

  const handleDragStart = (e: React.DragEvent, task: TaskRow) => {
    setDraggedTaskId(task.id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", task.id);
    requestAnimationFrame(() => {
      if (e.currentTarget instanceof HTMLElement) e.currentTarget.style.opacity = "0.4";
    });
  };

  const handleDragEnd = (e: React.DragEvent) => {
    if (e.currentTarget instanceof HTMLElement) e.currentTarget.style.opacity = "1";
    setDraggedTaskId(null);
    setDragOverCol(null);
  };

  const handleDrop = async (e: React.DragEvent, newStatus: ProjectPipelineStatus) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData("text/plain");
    setDragOverCol(null);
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
    <div className="flex flex-1 min-h-0 gap-6 overflow-hidden">
      <nav aria-label="Process states" className="hidden md:flex w-44 shrink-0 flex-col pt-1">
        <p className="px-2 pb-2 text-[13px] text-muted-foreground">States</p>
        {PROJECT_BOARD_COLUMNS.map((col) => {
          const count = tasks.filter((task) => taskMatchesStatus(task.status, col.status)).length;
          const selected = focusStatus === col.status;
          return (
            <button
              key={col.status}
              type="button"
              onClick={() => focusState(col.status)}
              className={cn(
                "flex min-h-11 items-center justify-between gap-2 rounded-lg px-2 text-left text-[13px]",
                selected ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
              aria-current={selected ? "true" : undefined}
            >
              <span className="truncate">{col.shortLabel}</span>
              <span className="font-mono-num tabular-nums text-[12px]">{count}</span>
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-y-auto min-h-0">
        <div className="mx-auto flex w-full max-w-[32rem] flex-col pb-10">
          {PROJECT_BOARD_COLUMNS.map((col, index) => {
            const colTasks = tasks.filter((task) => taskMatchesStatus(task.status, col.status));
            const isOver = dragOverCol === col.status;
            const isFocused = focusStatus === col.status;
            const next = PROJECT_BOARD_COLUMNS[index + 1];
            return (
              <div key={col.status}>
                <section
                  id={`project-step-${col.status}`}
                  ref={(el) => {
                    columnRefs.current[col.status] = el;
                  }}
                  aria-label={col.label}
                  className={cn(
                    "rounded-2xl border bg-card transition-colors",
                    isOver && "border-primary ring-2 ring-primary/20",
                    isFocused && !isOver && "border-foreground/30",
                  )}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverCol(col.status);
                  }}
                  onDragLeave={(e) => {
                    const target = e.currentTarget;
                    const related = e.relatedTarget as HTMLElement | null;
                    if (related && target.contains(related)) return;
                    setDragOverCol(null);
                  }}
                  onDrop={(e) => void handleDrop(e, col.status)}
                >
                  <header className="flex items-center gap-2 border-b px-4 py-2">
                    <h2 className="flex-1 text-[15px] font-semibold leading-tight">{col.label}</h2>
                    <span className="font-mono-num text-[12px] tabular-nums text-muted-foreground">{colTasks.length}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11"
                      aria-label={`Add task to ${col.label}`}
                      onClick={() => onCreateInStatus(col.status)}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </header>
                  <div className="space-y-1 p-2">
                    {colTasks.length === 0 ? (
                      <p className="px-2 py-4 text-center text-[12px] text-muted-foreground">No cards</p>
                    ) : (
                      colTasks.map((task) => {
                        const isOverdue = task.due_date && task.due_date.slice(0, 10) < today && task.status !== "done";
                        const allowed = allowedStatusesForUser(task, user?.id, isAdminOrMD, managedDepartments || []);
                        const isDragging = draggedTaskId === task.id;
                        return (
                          <button
                            key={task.id}
                            type="button"
                            draggable={allowed.length > 0}
                            onDragStart={(e) => handleDragStart(e, task)}
                            onDragEnd={handleDragEnd}
                            onClick={() => onOpenTask(task)}
                            className={cn(
                              "w-full min-h-11 rounded-xl px-3 py-2.5 text-left hover:bg-muted/50",
                              allowed.length > 0 ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                              isDragging && "opacity-40",
                            )}
                          >
                            <p className="text-[13px] font-medium leading-snug">{task.title}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                              <span className="capitalize">{task.priority}</span>
                              {formatHours(task.estimated_hours) && (
                                <span className="font-mono-num tabular-nums">{formatHours(task.estimated_hours)}</span>
                              )}
                              {(task.section_name || (task.section_id && sectionTitles[task.section_id])) && (
                                <span className="truncate">{task.section_name || sectionTitles[task.section_id as string]}</span>
                              )}
                              {task.due_date && (
                                <span className={cn("font-mono-num tabular-nums", isOverdue && "font-semibold text-destructive")}>
                                  {isOverdue ? "Overdue " : "Due "}
                                  {formatDateIST(task.due_date)}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 space-y-1">
                              <AssigneeDisplay assignees={task.assignees} wrap />
                              <p className="text-[11px] text-muted-foreground">
                                Assigned by <span className="font-medium text-foreground">{task.creator_name || "Unknown"}</span>
                              </p>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </section>
                {next && taskProcessTransition(col.status) && (
                  <div className="flex items-center gap-2 px-4 py-3 text-[12px] text-muted-foreground">
                    <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>
                      {taskProcessTransition(col.status)}
                      <span className="text-foreground"> to {next.label}</span>
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

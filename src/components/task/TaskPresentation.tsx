import { CheckCircle2 } from "lucide-react";
import { ProjectBadge } from "@/components/ProjectBadge";
import { TASK_STATUS_LABELS } from "@/lib/taskPermissions";
import { PROJECT_BOARD_COLUMNS, countTasksByStatus, isIncompleteOverdue } from "@/lib/projectPipeline";
import { overdueTasks, summarizeByAssignee } from "@/lib/taskWorkload";
import { formatDateIST, formatDateTimeIST } from "@/lib/time";
import { cn, getInitials } from "@/lib/utils";

export type TaskPresentationTask = {
  id: string;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  updated_at?: string | null;
  project_name?: string | null;
  project_color?: string | null;
  project_icon?: string | null;
  assignees: { user_id: string; name: string }[];
  creator_name?: string | null;
};

const STATUS_CHIP: Record<string, string> = {
  todo: "bg-muted text-foreground",
  in_progress: "bg-primary/15 text-primary",
  pending_review: "bg-warning/15 text-warning",
  in_review: "bg-warning/15 text-warning",
  done: "bg-success/15 text-success",
  blocked: "bg-destructive/15 text-destructive",
};

const PRIORITY_TEXT: Record<string, string> = {
  critical: "text-destructive",
  high: "text-warning",
  medium: "text-primary",
  low: "text-success",
};

function assigneeNames(assignees: { name: string }[]): string {
  return assignees.length > 0 ? assignees.map((person) => person.name).join(", ") : "Unassigned";
}

export function TaskStatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold shrink-0",
        STATUS_CHIP[status] || STATUS_CHIP.todo,
        className,
      )}
    >
      {TASK_STATUS_LABELS[status] || status}
    </span>
  );
}

export function TaskPriorityBadge({ priority, className }: { priority: string; className?: string }) {
  const key = (priority || "medium").toLowerCase();
  const label = key.charAt(0).toUpperCase() + key.slice(1);
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px] font-medium shrink-0", PRIORITY_TEXT[key] || PRIORITY_TEXT.medium, className)}>
      <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" aria-hidden />
      {label}
    </span>
  );
}

export function AssigneeDisplay({
  assignees,
  wrap = false,
  className,
}: {
  assignees: { user_id: string; name: string }[];
  wrap?: boolean;
  className?: string;
}) {
  if (assignees.length === 0) {
    return <span className={cn("text-[11px] text-muted-foreground", className)}>Unassigned</span>;
  }

  const label = assignees.map((person) => person.name).join(", ");
  return (
    <span className={cn("inline-flex items-center gap-1.5 min-w-0 max-w-full", wrap && "flex-wrap", className)} title={label}>
      <span className="flex -space-x-1.5 shrink-0" aria-hidden>
        {assignees.slice(0, 3).map((person) => (
          <span
            key={person.user_id}
            className="w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[9px] font-bold border-2 border-card"
          >
            {getInitials(person.name)}
          </span>
        ))}
        {assignees.length > 3 && (
          <span className="w-6 h-6 rounded-full bg-muted text-muted-foreground flex items-center justify-center text-[9px] font-semibold border-2 border-card">
            +{assignees.length - 3}
          </span>
        )}
      </span>
      <span className={cn("text-[11px] font-medium text-foreground", wrap ? "break-words" : "truncate")}>{label}</span>
    </span>
  );
}

export function TaskMetaLine({
  task,
  today,
  showProject = true,
  showStatus = true,
  className,
}: {
  task: TaskPresentationTask;
  today: string;
  showProject?: boolean;
  showStatus?: boolean;
  className?: string;
}) {
  const overdue = isIncompleteOverdue(task, today);
  const dueToday = task.due_date?.slice(0, 10) === today && task.status !== "done";
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]", className)}>
      <AssigneeDisplay assignees={task.assignees} wrap />
      <span className="text-muted-foreground">
        Assigned by <span className="font-medium text-foreground">{task.creator_name || "Unknown"}</span>
      </span>
      <TaskPriorityBadge priority={task.priority} />
      {showStatus ? <TaskStatusBadge status={task.status} /> : null}
      {showProject && task.project_name ? (
        <ProjectBadge name={task.project_name} color={task.project_color} icon={task.project_icon} />
      ) : null}
      {task.due_date ? (
        <span
          className={cn(
            "font-mono-num tabular-nums",
            overdue ? "text-destructive font-semibold" : dueToday ? "text-warning font-medium" : "text-muted-foreground",
          )}
        >
          {overdue ? "Overdue " : "Due "}
          {formatDateIST(task.due_date.slice(0, 10))}
        </span>
      ) : null}
      {task.updated_at ? (
        <span className="text-muted-foreground">Updated {formatDateTimeIST(task.updated_at)}</span>
      ) : null}
    </div>
  );
}

export function TaskWorkloadRow({
  task,
  today,
  onOpen,
  showProject = true,
}: {
  task: TaskPresentationTask;
  today: string;
  onOpen: () => void;
  showProject?: boolean;
}) {
  const names = assigneeNames(task.assignees);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full flex-col gap-1 rounded-xl px-2.5 py-2 text-left hover:bg-muted/50 min-h-11"
      aria-label={`${task.title}, ${TASK_STATUS_LABELS[task.status] || task.status}, assigned to ${names}, assigned by ${task.creator_name || "Unknown"}`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="flex-1 text-sm font-medium text-foreground truncate">{task.title}</span>
        <TaskStatusBadge status={task.status} />
      </span>
      <TaskMetaLine task={task} today={today} showProject={showProject} showStatus={false} />
    </button>
  );
}

export function TaskCalendarChip({
  task,
  today,
  onClick,
}: {
  task: TaskPresentationTask;
  today: string;
  onClick?: () => void;
}) {
  const overdue = isIncompleteOverdue(task, today);
  const initials = task.assignees[0] ? getInitials(task.assignees[0].name) : "–";
  const names = assigneeNames(task.assignees);
  const className = cn(
    "flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[10px] font-medium leading-tight",
    STATUS_CHIP[task.status] || STATUS_CHIP.todo,
    overdue && "ring-1 ring-inset ring-destructive",
    onClick ? "min-h-11 hover:opacity-90" : "min-h-[18px]",
  );
  const label = `${task.title}, ${names}${overdue ? ", overdue" : ""}`;
  const body = (
    <>
      <span className="shrink-0 font-bold">{initials}</span>
      <span className="truncate">{task.title}</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={className} onClick={onClick} title={label} aria-label={label}>
        {body}
      </button>
    );
  }
  return (
    <span className={className} title={label}>
      {body}
    </span>
  );
}

export function WorkloadOverview({
  tasks,
  today,
  onOpenTask,
}: {
  tasks: TaskPresentationTask[];
  today: string;
  onOpenTask?: (task: TaskPresentationTask) => void;
}) {
  const counts = countTasksByStatus(tasks);
  const maxCount = Math.max(...PROJECT_BOARD_COLUMNS.map((col) => counts[col.status]), 1);
  const people = summarizeByAssignee(tasks, today);
  const late = overdueTasks(tasks, today);

  return (
    <section aria-label="Task overview" data-testid="workload-overview" className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <div className="card-premium p-4" data-testid="workload-by-status">
        <p className="section-label">Pipeline</p>
        <h3 className="text-base font-semibold text-foreground mt-0.5 mb-3">By status</h3>
        <div className="space-y-2.5">
          {PROJECT_BOARD_COLUMNS.map((col) => {
            const value = counts[col.status];
            return (
              <div key={col.status}>
                <div className="flex items-center justify-between gap-2 text-xs mb-1">
                  <span className="text-muted-foreground">{col.label}</span>
                  <span className="font-mono-num font-semibold text-foreground tabular-nums">{value}</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className={cn("h-full rounded-full", col.bar)}
                    style={{ width: `${Math.round((value / maxCount) * 100)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card-premium p-4" data-testid="workload-by-assignee">
        <p className="section-label">People</p>
        <h3 className="text-base font-semibold text-foreground mt-0.5 mb-3">By assignee</h3>
        {people.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">No tasks in this view</p>
        ) : (
          <ul className="space-y-2">
            {people.slice(0, 8).map((person) => (
              <li key={person.userId} className="flex items-center gap-2 min-h-11">
                <span className="w-7 h-7 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px] font-bold shrink-0" aria-hidden>
                  {person.userId === "unassigned" ? "–" : getInitials(person.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-foreground truncate">{person.name}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {person.open} open, {person.done} done
                    {person.overdue > 0 ? `, ${person.overdue} overdue` : ""}
                  </span>
                </span>
              </li>
            ))}
            {people.length > 8 && (
              <li className="text-[11px] text-muted-foreground text-center">+ {people.length - 8} more</li>
            )}
          </ul>
        )}
      </div>

      <div className="card-premium p-4" data-testid="workload-overdue">
        <p className="section-label">Needs attention</p>
        <h3 className="text-base font-semibold text-foreground mt-0.5 mb-3">Overdue</h3>
        {late.length === 0 ? (
          <div className="py-6 text-center">
            <CheckCircle2 className="h-7 w-7 text-success/60 mx-auto mb-2" aria-hidden />
            <p className="text-sm text-muted-foreground">Nothing overdue</p>
          </div>
        ) : (
          <ul className="space-y-1">
            {late.slice(0, 6).map((task) => (
              <li key={task.id}>
                {onOpenTask ? (
                  <TaskWorkloadRow task={task} today={today} onOpen={() => onOpenTask(task)} showProject />
                ) : (
                  <div className="px-2.5 py-2">
                    <p className="text-sm font-medium truncate">{task.title}</p>
                    <TaskMetaLine task={task} today={today} showStatus={false} />
                  </div>
                )}
              </li>
            ))}
            {late.length > 6 && (
              <li className="text-[11px] text-muted-foreground text-center pt-1">+ {late.length - 6} more overdue</li>
            )}
          </ul>
        )}
      </div>
    </section>
  );
}

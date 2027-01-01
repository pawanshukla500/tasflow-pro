import { isIncompleteOverdue, type ProjectPipelineStatus } from "@/lib/projectPipeline";

/** Hex fills for charts. Badges use theme tokens instead. */
export const TASK_STATUS_CHART_COLORS: Record<ProjectPipelineStatus, string> = {
  todo: "#94a3b8",
  in_progress: "#0d9488",
  pending_review: "#ea580c",
  done: "#059669",
  blocked: "#dc2626",
};

export const TASK_PRIORITY_CHART_COLORS: Record<string, string> = {
  critical: "#dc2626",
  high: "#ea580c",
  medium: "#0d9488",
  low: "#059669",
};

export interface WorkloadPerson {
  userId: string;
  name: string;
  open: number;
  done: number;
  overdue: number;
}

export interface ProjectMemberWorkload extends WorkloadPerson {
  assignedBy: number;
  isOwner: boolean;
}

type Assignee = { user_id: string; name: string };

export type WorkloadTask = {
  status: string;
  due_date: string | null;
  assignees: Assignee[];
  created_by?: string | null;
  creator_name?: string | null;
};

const UNASSIGNED_ID = "unassigned";
const PLACEHOLDER_NAMES = new Set(["", "Unknown", "Unassigned", "Project owner"]);

function preferName(current: string, next: string | null | undefined): string {
  const incoming = (next || "").trim();
  if (!incoming || PLACEHOLDER_NAMES.has(incoming)) return current;
  if (!current || PLACEHOLDER_NAMES.has(current)) return incoming;
  return current;
}

export function summarizeByAssignee(tasks: WorkloadTask[], today: string): WorkloadPerson[] {
  const map = new Map<string, WorkloadPerson>();

  const ensure = (id: string, name: string) => {
    const existing = map.get(id);
    if (!existing) {
      const row: WorkloadPerson = {
        userId: id,
        name: name.trim() || "Unknown",
        open: 0,
        done: 0,
        overdue: 0,
      };
      map.set(id, row);
      return row;
    }
    existing.name = preferName(existing.name, name);
    return existing;
  };

  for (const task of tasks) {
    const people = task.assignees.length > 0
      ? task.assignees
      : [{ user_id: UNASSIGNED_ID, name: "Unassigned" }];
    const overdue = isIncompleteOverdue(task, today);
    for (const person of people) {
      const row = ensure(person.user_id, person.name);
      if (task.status === "done") row.done += 1;
      else row.open += 1;
      if (overdue) row.overdue += 1;
    }
  }

  return [...map.values()].sort(
    (a, b) => b.open - a.open || b.overdue - a.overdue || a.name.localeCompare(b.name),
  );
}

export function summarizeProjectMembers(
  tasks: WorkloadTask[],
  ownerId: string | null,
  today: string,
): ProjectMemberWorkload[] {
  const map = new Map<string, ProjectMemberWorkload>();

  const ensure = (id: string, name: string, isOwner = false) => {
    const existing = map.get(id);
    if (!existing) {
      const row: ProjectMemberWorkload = {
        userId: id,
        name: name.trim() || "Unknown",
        open: 0,
        done: 0,
        overdue: 0,
        assignedBy: 0,
        isOwner,
      };
      map.set(id, row);
      return row;
    }
    existing.name = preferName(existing.name, name);
    if (isOwner) existing.isOwner = true;
    return existing;
  };

  if (ownerId) ensure(ownerId, "Project owner", true);

  for (const task of tasks) {
    if (task.created_by) {
      ensure(task.created_by, task.creator_name || "Unknown", task.created_by === ownerId);
      const creator = map.get(task.created_by);
      if (creator) creator.assignedBy += 1;
    }
    const overdue = isIncompleteOverdue(task, today);
    for (const person of task.assignees) {
      const row = ensure(person.user_id, person.name, person.user_id === ownerId);
      if (task.status === "done") row.done += 1;
      else row.open += 1;
      if (overdue) row.overdue += 1;
    }
  }

  return [...map.values()].sort(
    (a, b) => Number(b.isOwner) - Number(a.isOwner) || b.open - a.open || a.name.localeCompare(b.name),
  );
}

export function overdueTasks<T extends { status: string; due_date: string | null }>(tasks: T[], today: string): T[] {
  return tasks
    .filter((task) => isIncompleteOverdue(task, today))
    .sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
}

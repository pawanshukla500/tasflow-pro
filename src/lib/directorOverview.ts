import type { TaskRow } from "@/hooks/useTasks";
import type { ProjectRow } from "@/lib/projects";
import {
  deriveProjectIdentifier,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  taskPriorityToTier,
  TIER_META,
  type ProjectLifecycleStatus,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { pipelineStatusOf } from "@/lib/projectPipeline";

export interface DirectorDepartmentInput {
  id: string;
  name: string;
  color?: string | null;
  head_id?: string | null;
}

export interface DirectorProfileInput {
  id: string;
  name: string;
  position?: string | null;
  avatar_url?: string | null;
  department_id?: string | null;
  performance_score?: number | null;
}

export type StandingHealth = "on_track" | "at_risk" | "needs_attention";
export type PersonStanding = "blocked" | "overdue" | "working" | "reviewing" | "available";

export interface DepartmentStanding {
  id: string;
  name: string;
  color: string | null;
  leadName: string | null;
  memberCount: number;
  activeMembers: number;
  totalTasks: number;
  workingCount: number;
  reviewCount: number;
  todoCount: number;
  blockedCount: number;
  overdueCount: number;
  doneCount: number;
  completionPct: number;
  health: StandingHealth;
}

export interface PersonLiveStanding {
  userId: string;
  name: string;
  position: string;
  avatarUrl: string | null;
  departmentId: string | null;
  departmentName: string;
  departmentColor: string | null;
  performanceScore: number | null;
  standing: PersonStanding;
  workingCount: number;
  reviewCount: number;
  todoCount: number;
  blockedCount: number;
  overdueCount: number;
  doneCount: number;
  openCount: number;
  currentFocusTask: TaskRow | null;
  currentFocusProjectKey: string | null;
  activeTasks: TaskRow[];
}

export interface PortfolioProjectStanding {
  id: string;
  name: string;
  identifier: string;
  tier: ProjectPriorityTier;
  lifecycle: ProjectLifecycleStatus;
  departmentName: string;
  openCount: number;
  workingCount: number;
  overdueCount: number;
  doneCount: number;
  totalCount: number;
  completionPct: number;
  dueDate: string | null;
}

export interface DirectorOverviewData {
  summary: {
    totalMembers: number;
    activeWorkingMembers: number;
    totalDepartments: number;
    departmentsNeedingAttention: number;
    totalOpenTasks: number;
    workingTasks: number;
    reviewTasks: number;
    overdueTasks: number;
    blockedTasks: number;
    doneTasks: number;
    completionPct: number;
    activeProjectsCount: number;
    p0OpenTasks: number;
  };
  departments: DepartmentStanding[];
  people: PersonLiveStanding[];
  projects: PortfolioProjectStanding[];
}

function isOverdue(task: TaskRow, today: string): boolean {
  return task.status !== "done" && Boolean(task.due_date && task.due_date.slice(0, 10) < today);
}

const FOCUS_STATUS_WEIGHT: Record<string, number> = {
  blocked: 0,
  in_progress: 1,
  pending_review: 2,
  todo: 3,
  done: 4,
};

function compareFocusTasks(a: TaskRow, b: TaskRow, today: string): number {
  const aOver = isOverdue(a, today) ? 0 : 1;
  const bOver = isOverdue(b, today) ? 0 : 1;
  if (aOver !== bOver) return aOver - bOver;

  const aStatus = FOCUS_STATUS_WEIGHT[pipelineStatusOf(a.status)] ?? 3;
  const bStatus = FOCUS_STATUS_WEIGHT[pipelineStatusOf(b.status)] ?? 3;
  if (aStatus !== bStatus) return aStatus - bStatus;

  const aTier = TIER_META[taskPriorityToTier(a.priority)].rank;
  const bTier = TIER_META[taskPriorityToTier(b.priority)].rank;
  if (aTier !== bTier) return aTier - bTier;

  return (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31");
}

const STANDING_ORDER: Record<PersonStanding, number> = {
  blocked: 0,
  overdue: 1,
  working: 2,
  reviewing: 3,
  available: 4,
};

/**
 * Pure aggregator powering the Director Command Overview:
 *  - Every department's workload, completion rate, overdue/blocked alerts & health standing
 *  - Every person's department, exact current live focus task, workload breakdown & standing
 *  - Active P0-P3 project portfolio with MCP-ready project IDs
 */
export function buildDirectorOverview({
  departments,
  profiles,
  tasks,
  projects,
  today,
}: {
  departments: DirectorDepartmentInput[];
  profiles: DirectorProfileInput[];
  tasks: TaskRow[];
  projects: ProjectRow[];
  today: string;
}): DirectorOverviewData {
  const deptById = new Map(departments.map((d) => [d.id, d]));
  const profileById = new Map(profiles.map((p) => [p.id, p]));
  const projectKeyById = new Map(
    projects.map((p) => [p.id, deriveProjectIdentifier(p.name, p.identifier)]),
  );

  // Build people standings
  const tasksByUser = new Map<string, TaskRow[]>();
  for (const task of tasks) {
    for (const assignee of task.assignees || []) {
      const list = tasksByUser.get(assignee.user_id) || [];
      list.push(task);
      tasksByUser.set(assignee.user_id, list);
    }
  }

  // Include profiles AND any task assignee not in the profiles slice
  const knownUsers = new Map<string, DirectorProfileInput>();
  for (const p of profiles) knownUsers.set(p.id, p);
  for (const task of tasks) {
    for (const a of task.assignees || []) {
      if (!knownUsers.has(a.user_id)) {
        knownUsers.set(a.user_id, {
          id: a.user_id,
          name: a.name || "Team Member",
          position: "Team Member",
          department_id: task.department_id ?? null,
        });
      }
    }
  }

  const people: PersonLiveStanding[] = [...knownUsers.values()].map((person) => {
    const userTasks = tasksByUser.get(person.id) || [];
    const dept = person.department_id ? deptById.get(person.department_id) : undefined;
    let workingCount = 0;
    let reviewCount = 0;
    let todoCount = 0;
    let blockedCount = 0;
    let overdueCount = 0;
    let doneCount = 0;
    const activeTasks: TaskRow[] = [];

    for (const t of userTasks) {
      const st = pipelineStatusOf(t.status);
      if (st === "done") {
        doneCount += 1;
        continue;
      }
      activeTasks.push(t);
      if (st === "in_progress") workingCount += 1;
      else if (st === "pending_review") reviewCount += 1;
      else if (st === "blocked") blockedCount += 1;
      else todoCount += 1;
      if (isOverdue(t, today)) overdueCount += 1;
    }

    activeTasks.sort((a, b) => compareFocusTasks(a, b, today));
    const currentFocusTask = activeTasks[0] ?? null;
    const currentFocusProjectKey = currentFocusTask?.project_id
      ? projectKeyById.get(currentFocusTask.project_id) ||
        (currentFocusTask.project_name ? deriveProjectIdentifier(currentFocusTask.project_name) : null)
      : currentFocusTask?.project_name
        ? deriveProjectIdentifier(currentFocusTask.project_name)
        : null;

    let standing: PersonStanding = "available";
    if (blockedCount > 0) standing = "blocked";
    else if (overdueCount > 0) standing = "overdue";
    else if (workingCount > 0) standing = "working";
    else if (reviewCount > 0) standing = "reviewing";
    else if (todoCount > 0) standing = "working";

    return {
      userId: person.id,
      name: person.name,
      position: person.position?.trim() || "Team Member",
      avatarUrl: person.avatar_url ?? null,
      departmentId: person.department_id ?? null,
      departmentName: dept?.name || "Unassigned Dept",
      departmentColor: dept?.color ?? null,
      performanceScore:
        typeof person.performance_score === "number" ? Math.round(person.performance_score) : null,
      standing,
      workingCount,
      reviewCount,
      todoCount,
      blockedCount,
      overdueCount,
      doneCount,
      openCount: activeTasks.length,
      currentFocusTask,
      currentFocusProjectKey,
      activeTasks,
    };
  });

  people.sort(
    (a, b) =>
      STANDING_ORDER[a.standing] - STANDING_ORDER[b.standing] ||
      b.overdueCount - a.overdueCount ||
      b.workingCount - a.workingCount ||
      b.openCount - a.openCount ||
      a.name.localeCompare(b.name),
  );

  // Build department standings
  const departmentStandings: DepartmentStanding[] = departments.map((dept) => {
    const members = people.filter((p) => p.departmentId === dept.id);
    const memberIds = new Set(members.map((m) => m.userId));
    const deptTasks = tasks.filter(
      (t) =>
        t.department_id === dept.id ||
        (!t.department_id && (t.assignees || []).some((a) => memberIds.has(a.user_id))),
    );
    let workingCount = 0;
    let reviewCount = 0;
    let todoCount = 0;
    let blockedCount = 0;
    let overdueCount = 0;
    let doneCount = 0;
    for (const t of deptTasks) {
      const st = pipelineStatusOf(t.status);
      if (st === "done") doneCount += 1;
      else {
        if (st === "in_progress") workingCount += 1;
        else if (st === "pending_review") reviewCount += 1;
        else if (st === "blocked") blockedCount += 1;
        else todoCount += 1;
        if (isOverdue(t, today)) overdueCount += 1;
      }
    }
    const totalTasks = deptTasks.length;
    const completionPct = totalTasks > 0 ? Math.round((doneCount / totalTasks) * 100) : 0;
    let health: StandingHealth = "on_track";
    if (blockedCount >= 2 || overdueCount >= 3) health = "needs_attention";
    else if (blockedCount > 0 || overdueCount > 0) health = "at_risk";

    const leadProfile = dept.head_id ? profileById.get(dept.head_id) : undefined;
    const fallbackLead = members.find((m) => /head|lead|manager|director|hod/i.test(m.position));

    return {
      id: dept.id,
      name: dept.name,
      color: dept.color ?? null,
      leadName: leadProfile?.name || fallbackLead?.name || null,
      memberCount: members.length,
      activeMembers: members.filter((m) => m.workingCount > 0 || m.reviewCount > 0 || m.blockedCount > 0).length,
      totalTasks,
      workingCount,
      reviewCount,
      todoCount,
      blockedCount,
      overdueCount,
      doneCount,
      completionPct,
      health,
    };
  });

  const healthRank: Record<StandingHealth, number> = {
    needs_attention: 0,
    at_risk: 1,
    on_track: 2,
  };
  departmentStandings.sort(
    (a, b) =>
      healthRank[a.health] - healthRank[b.health] ||
      b.overdueCount - a.overdueCount ||
      b.totalTasks - a.totalTasks ||
      a.name.localeCompare(b.name),
  );

  // Build project portfolio standings (P0 -> P3)
  const activeProjects = projects.filter((p) => p.status === "active");
  const projectStandings: PortfolioProjectStanding[] = activeProjects.map((proj) => {
    const pTasks = tasks.filter((t) => t.project_id === proj.id);
    const doneCount = pTasks.filter((t) => pipelineStatusOf(t.status) === "done").length;
    const workingCount = pTasks.filter((t) => {
      const st = pipelineStatusOf(t.status);
      return st === "in_progress" || st === "pending_review";
    }).length;
    const overdueCount = pTasks.filter((t) => isOverdue(t, today)).length;
    const totalCount = pTasks.length;
    const openCount = totalCount - doneCount;
    const dept = proj.department_id ? deptById.get(proj.department_id) : undefined;

    return {
      id: proj.id,
      name: proj.name,
      identifier: deriveProjectIdentifier(proj.name, proj.identifier),
      tier: normalizeProjectTier(proj.priority_tier),
      lifecycle: normalizeProjectLifecycleStatus(proj.lifecycle_status),
      departmentName: dept?.name || "Cross-Functional",
      openCount,
      workingCount,
      overdueCount,
      doneCount,
      totalCount,
      completionPct: totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0,
      dueDate: proj.due_date,
    };
  });

  projectStandings.sort(
    (a, b) =>
      TIER_META[a.tier].rank - TIER_META[b.tier].rank ||
      b.overdueCount - a.overdueCount ||
      b.openCount - a.openCount ||
      a.name.localeCompare(b.name),
  );

  const doneTasks = tasks.filter((t) => pipelineStatusOf(t.status) === "done").length;
  const workingTasks = tasks.filter((t) => pipelineStatusOf(t.status) === "in_progress").length;
  const reviewTasks = tasks.filter((t) => pipelineStatusOf(t.status) === "pending_review").length;
  const blockedTasks = tasks.filter((t) => pipelineStatusOf(t.status) === "blocked").length;
  const overdueTasksCount = tasks.filter((t) => isOverdue(t, today)).length;
  const p0OpenTasks = tasks.filter(
    (t) => pipelineStatusOf(t.status) !== "done" && taskPriorityToTier(t.priority) === "P0",
  ).length;

  return {
    summary: {
      totalMembers: people.length,
      activeWorkingMembers: people.filter((p) => p.openCount > 0).length,
      totalDepartments: departmentStandings.length,
      departmentsNeedingAttention: departmentStandings.filter((d) => d.health !== "on_track").length,
      totalOpenTasks: tasks.length - doneTasks,
      workingTasks,
      reviewTasks,
      overdueTasks: overdueTasksCount,
      blockedTasks,
      doneTasks,
      completionPct: tasks.length > 0 ? Math.round((doneTasks / tasks.length) * 100) : 0,
      activeProjectsCount: projectStandings.length,
      p0OpenTasks,
    },
    departments: departmentStandings,
    people,
    projects: projectStandings,
  };
}

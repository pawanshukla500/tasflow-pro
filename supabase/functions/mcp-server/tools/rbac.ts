// Shared Role-Based Access Control (RBAC) engine for the TaskFlow Pro MCP server.
//
// Mirrors the exact web-app role semantics from `src/lib/accessControl.ts` and
// `src/lib/taskPermissions.ts` so every MCP client (ChatGPT, Claude, Grok,
// Cursor, Claude Code, Antigravity, Hermes, OpenBot, n8n, custom bots) obeys
// identical role boundaries regardless of broad table-level SELECT policies:
//
//  1. Admin / Managing Director (`system_admin`, `managing_director`) -> "full"
//     Full organization-wide visibility and write access.
//  2. HR (`hr`) -> "hr"
//     People-ops visibility across departments; cannot delete others' projects/tasks
//     or manage org goals unless explicitly allowed.
//  3. Department Manager / Team Leader (`department_manager`) -> "manager"
//     Strictly scoped to their managed department(s) (or own department fallback):
//     department projects, department team members, department tasks, department reports.
//  4. Team Member (`employee` or default) -> "member"
//     Strictly scoped to their OWN tasks, OWN profile/details, OWN KRAs/KPIs/notes,
//     and ONLY projects/workflows they created or are directly assigned to.

export const FULL_ACCESS_ROLES = ["system_admin", "managing_director"] as const;
export const MANAGER_ROLES = ["department_manager"] as const;
export const HR_ROLES = ["hr"] as const;

export const ALL_TASK_STATUSES = [
  "todo",
  "in_progress",
  "pending_review",
  "in_review",
  "done",
  "blocked",
] as const;

export type McpAccessTier = "full" | "hr" | "manager" | "member";

export interface McpAccessCapabilities {
  view_all_departments: boolean;
  view_department_overview: boolean;
  view_department_team: boolean;
  assign_other_users: boolean;
  create_projects: boolean;
  delete_any_project: boolean;
  manage_goals: boolean;
  view_org_reports: boolean;
}

export interface McpAccessContext {
  userId: string;
  organizationId: string | null;
  roles: string[];
  tier: McpAccessTier;
  primaryRole: string;
  primaryRoleLabel: string;
  /** System Admin or Managing Director — full org-wide access. */
  hasFullAccess: boolean;
  /** Department Manager (HOD / Team Leader). */
  isManager: boolean;
  /** HR people-ops role. */
  isHR: boolean;
  /** Standard Team Member (employee / default). */
  isMember: boolean;
  ownDepartmentId: string | null;
  managedDepartmentIds: string[];
  /**
   * Allowed department UUIDs:
   * - `null` = organization-wide (Admin / MD / HR)
   * - `string[]` = Manager's managed department(s) (or own department fallback)
   * - `string[]` = Member's own department (for own department display only)
   */
  departmentIds: string[] | null;
  departmentNames: string[];
  /**
   * Visible team member IDs:
   * - `null` = all users in the organization (Admin / MD / HR)
   * - `Set<string>` = Manager's department members + self
   * - `Set<string>` = Member's own `{ userId }` only
   */
  visibleUserIds: Set<string> | null;
  scopeSummary: string;
  capabilities: McpAccessCapabilities;
}

export interface BuildAccessInput {
  userId: string;
  organizationId: string | null;
  roles: string[];
  ownDepartmentId: string | null;
  managedDepartmentIds: string[];
  departmentNames?: string[];
  departmentMemberIds?: string[];
}

export interface TaskLike {
  id?: string;
  department_id?: string | null;
  project_id?: string | null;
  created_by?: string | null;
  reviewer_user_id?: string | null;
  requires_review?: boolean | null;
  status?: string | null;
  assignee_ids?: string[];
  assignees?: Array<{ user_id: string }>;
  task_assignees?: Array<{ user_id: string }>;
}

export interface ProjectLike {
  id: string;
  organization_id?: string | null;
  department_id?: string | null;
  created_by?: string | null;
  lead_id?: string | null;
}

export interface GoalLike {
  id?: string;
  department_id?: string | null;
  created_by?: string | null;
}

export interface WorkflowLike {
  id?: string;
  raised_by?: string | null;
  raised_by_department_id?: string | null;
  project_id?: string | null;
}

export interface WorkflowStageLike {
  assignee_user_id?: string | null;
  department_id?: string | null;
}

export function roleDisplayName(role: string): string {
  const map: Record<string, string> = {
    employee: "Team Member",
    department_manager: "Team Leader (HOD)",
    managing_director: "Managing Director",
    system_admin: "System Admin",
    hr: "HR",
  };
  return map[role] || String(role).replace(/_/g, " ");
}

export function extractTaskAssigneeIds(task: TaskLike): string[] {
  if (Array.isArray(task.assignee_ids)) {
    return [...new Set(task.assignee_ids.map(String).filter(Boolean))];
  }
  if (Array.isArray(task.assignees)) {
    return [...new Set(task.assignees.map((a) => String(a.user_id)).filter(Boolean))];
  }
  if (Array.isArray(task.task_assignees)) {
    return [...new Set(task.task_assignees.map((a) => String(a.user_id)).filter(Boolean))];
  }
  return [];
}

/** Pure builder matching `src/lib/accessControl.ts` `resolveAccessScope`. */
export function buildMcpAccessContext(input: BuildAccessInput): McpAccessContext {
  const roles = [...new Set((input.roles || []).map(String).filter(Boolean))];
  const full = roles.some((r) => (FULL_ACCESS_ROLES as readonly string[]).includes(r));
  const mgr = roles.includes("department_manager");
  const hr = roles.includes("hr");

  let tier: McpAccessTier = "member";
  if (full) tier = "full";
  else if (mgr) tier = "manager";
  else if (hr) tier = "hr";

  const isMember = tier === "member";
  const ownDept = input.ownDepartmentId ?? null;
  const managed = [...new Set((input.managedDepartmentIds || []).map(String).filter(Boolean))];

  let departmentIds: string[] | null = null;
  if (full || hr) {
    departmentIds = null;
  } else if (mgr) {
    departmentIds = managed.length > 0 ? managed : ownDept ? [ownDept] : [];
  } else if (ownDept) {
    departmentIds = [ownDept];
  } else {
    departmentIds = [];
  }

  let visibleUserIds: Set<string> | null = null;
  if (full || hr) {
    visibleUserIds = null;
  } else if (mgr) {
    const members = new Set<string>([input.userId]);
    for (const uid of input.departmentMemberIds || []) {
      if (uid) members.add(String(uid));
    }
    visibleUserIds = members;
  } else {
    visibleUserIds = new Set<string>([input.userId]);
  }

  const departmentNames = (input.departmentNames || []).filter(Boolean);
  const primaryRole = full
    ? (roles.find((r) => (FULL_ACCESS_ROLES as readonly string[]).includes(r)) ?? "system_admin")
    : mgr
      ? "department_manager"
      : hr
        ? "hr"
        : roles[0] ?? "employee";

  let scopeSummary: string;
  if (full) {
    scopeSummary = "Organization-wide (full access across all departments, projects, tasks & team)";
  } else if (hr) {
    scopeSummary = "People ops · all departments";
  } else if (mgr) {
    scopeSummary =
      departmentNames.length > 0
        ? `Department scope (${departmentNames.join(", ")})`
        : "Managed department scope";
  } else {
    scopeSummary = "Personal workspace (your own tasks and profile details only)";
  }

  return {
    userId: input.userId,
    organizationId: input.organizationId,
    roles,
    tier,
    primaryRole,
    primaryRoleLabel: roleDisplayName(primaryRole),
    hasFullAccess: full,
    isManager: mgr,
    isHR: hr,
    isMember,
    ownDepartmentId: ownDept,
    managedDepartmentIds: managed,
    departmentIds,
    departmentNames,
    visibleUserIds,
    scopeSummary,
    capabilities: {
      view_all_departments: full || hr,
      view_department_overview: full || mgr || hr,
      view_department_team: full || mgr || hr,
      assign_other_users: full || mgr || hr,
      create_projects: full || mgr || hr,
      delete_any_project: full,
      manage_goals: full || mgr,
      view_org_reports: full || hr,
    },
  };
}

/** Tool-level minimum role requirement (enforced on both `tools/list` and `tools/call`). */
export const TOOL_ROLE_POLICY: Record<string, readonly McpAccessTier[]> = {
  get_department_overview: ["full", "hr", "manager"],
  create_project: ["full", "hr", "manager"],
  create_goal: ["full", "manager"],
  update_goal: ["full", "manager"],
  update_goal_progress: ["full", "manager"],
  delete_goal: ["full", "manager"],
};

export function canUseToolForRole(
  access: McpAccessContext,
  toolName: string,
): { ok: true } | { ok: false; message: string } {
  const allowed = TOOL_ROLE_POLICY[toolName];
  if (!allowed || allowed.includes(access.tier)) return { ok: true };
  const needed = allowed
    .map((t) =>
      t === "full"
        ? "Admin / Managing Director"
        : t === "manager"
          ? "Department Manager"
          : t === "hr"
            ? "HR"
            : "Team Member",
    )
    .join(", ");
  return {
    ok: false,
    message: `Access denied for "${toolName}". Your role is ${access.primaryRoleLabel} (${access.tier}); this tool requires ${needed}.`,
  };
}

export function roleInstructionsSummary(access: McpAccessContext): string {
  if (access.hasFullAccess) {
    return `Connected role: ${access.primaryRoleLabel} (Organization-wide access). You can view and manage all departments, team members, projects, tasks, workflows, goals, and department overviews.`;
  }
  if (access.isHR) {
    return `Connected role: HR (People ops across departments). You can inspect team members, departments, tasks, and department overviews across the organization.`;
  }
  if (access.isManager) {
    const depts =
      access.departmentNames.length > 0
        ? access.departmentNames.join(", ")
        : "your managed department";
    return `Connected role: ${access.primaryRoleLabel} (Department-scoped: ${depts}). You can view and manage tasks, team members, projects, goals, and overviews for ${depts} only. Other departments are restricted.`;
  }
  return `Connected role: ${access.primaryRoleLabel} (Personal scope). You can access ONLY your own tasks, your own profile details, your own KRAs/KPIs/notes, and projects/workflows where you are assigned or the creator. Other teammates' tasks and department-wide reports are restricted.`;
}

// ── Department & Team Member Guards ──────────────────────────────────────────

export function canViewDepartment(
  access: McpAccessContext,
  departmentId: string | null | undefined,
): boolean {
  if (access.hasFullAccess || access.isHR) return true;
  if (!departmentId) return false;
  if (access.departmentIds === null) return true;
  return access.departmentIds.includes(departmentId);
}

export function assertDepartmentInScope(
  access: McpAccessContext,
  departmentId: string | null | undefined,
  action = "access this department",
): void {
  if (!departmentId) return;
  if (canViewDepartment(access, departmentId)) return;
  throw new Error(
    `Access denied: your role (${access.primaryRoleLabel}) does not permit you to ${action}.`,
  );
}

export function filterDepartmentsInScope<T extends { id: string }>(
  departments: T[],
  access: McpAccessContext,
): T[] {
  if (access.hasFullAccess || access.isHR || access.departmentIds === null) return departments;
  if (access.departmentIds.length === 0) return [];
  const allowed = new Set(access.departmentIds);
  return departments.filter((d) => allowed.has(d.id));
}

export function filterTeamMembersInScope<T extends { id: string; department_id?: string | null }>(
  profiles: T[],
  access: McpAccessContext,
): T[] {
  if (access.hasFullAccess || access.isHR) return profiles;
  if (access.isMember) {
    return profiles.filter((p) => p.id === access.userId);
  }
  // Department Manager: strictly own managed department(s) + self
  const allowedDepts = new Set(access.departmentIds || []);
  return profiles.filter(
    (p) => p.id === access.userId || (p.department_id != null && allowedDepts.has(p.department_id)),
  );
}

// ── Task RBAC Guards (mirrors `accessControl.ts` + `taskPermissions.ts`) ────

export function isTaskAssignee(task: TaskLike, userId: string): boolean {
  return extractTaskAssigneeIds(task).includes(userId);
}

export function canViewTask(access: McpAccessContext, task: TaskLike): boolean {
  if (access.hasFullAccess || access.isHR) return true;

  const assigneeIds = extractTaskAssigneeIds(task);
  if (access.isMember) {
    return task.created_by === access.userId || assigneeIds.includes(access.userId);
  }

  // Manager: task in managed department(s), OR created by / assigned to a department team member / self
  if (access.departmentIds && task.department_id && access.departmentIds.includes(task.department_id)) {
    return true;
  }
  if (task.created_by === access.userId || assigneeIds.includes(access.userId)) {
    return true;
  }
  if (access.visibleUserIds) {
    if (task.created_by && access.visibleUserIds.has(task.created_by)) return true;
    if (assigneeIds.some((uid) => access.visibleUserIds!.has(uid))) return true;
  }
  return false;
}

export function assertCanViewTask(access: McpAccessContext, task: TaskLike | null): void {
  if (!task || !canViewTask(access, task)) {
    throw new Error("Task not found or not accessible under your role.");
  }
}

export function canEditTaskMetadata(access: McpAccessContext, task: TaskLike): boolean {
  if (access.hasFullAccess || access.isHR) return true;
  if (task.created_by === access.userId) return true;
  return false;
}

export function canReviewTask(access: McpAccessContext, task: TaskLike): boolean {
  if (access.hasFullAccess) return true;
  if (task.created_by === access.userId) return true;
  if (task.reviewer_user_id === access.userId) return true;
  if (
    access.isManager &&
    task.department_id &&
    access.departmentIds?.includes(task.department_id)
  ) {
    return true;
  }
  return false;
}

export function isTaskInReviewStatus(status: string | null | undefined): boolean {
  return status === "pending_review" || status === "in_review";
}

export function allowedStatusesForTask(access: McpAccessContext, task: TaskLike): string[] {
  if (canEditTaskMetadata(access, task)) {
    return [...ALL_TASK_STATUSES];
  }
  if (isTaskInReviewStatus(task.status) && canReviewTask(access, task)) {
    return ["pending_review", "in_review", "in_progress", "todo", "blocked", "done"];
  }
  if (isTaskAssignee(task, access.userId)) {
    if (task.requires_review) {
      return ["todo", "in_progress", "blocked", "pending_review", "in_review"];
    }
    return ["todo", "in_progress", "blocked", "done"];
  }
  return [];
}

export function canDeleteTask(access: McpAccessContext, task: TaskLike): boolean {
  if (access.hasFullAccess) return true;
  return task.created_by === access.userId;
}

export function assertCanAssignUsers(access: McpAccessContext, assigneeIds: string[]): void {
  if (access.hasFullAccess || access.isHR) return;

  if (access.isMember) {
    const others = assigneeIds.filter((uid) => uid !== access.userId);
    if (others.length > 0) {
      throw new Error(
        "Access denied: Team Members can only assign tasks to themselves. Contact your Department Manager or Admin to assign teammates.",
      );
    }
    return;
  }

  // Manager: only self + members of their managed department(s)
  const disallowed = assigneeIds.filter(
    (uid) => uid !== access.userId && !(access.visibleUserIds?.has(uid) ?? false),
  );
  if (disallowed.length > 0) {
    throw new Error(
      "Access denied: Department Managers can only assign tasks to themselves or members of their managed department(s).",
    );
  }
}

export function resolveTaskDepartmentId(
  access: McpAccessContext,
  requestedDepartmentId: string | null | undefined,
  fallbackDepartmentId: string | null | undefined,
): string | null {
  if (requestedDepartmentId) {
    assertDepartmentInScope(access, requestedDepartmentId, "create or filter tasks in this department");
    return requestedDepartmentId;
  }
  if (access.hasFullAccess || access.isHR) {
    return fallbackDepartmentId ?? access.ownDepartmentId ?? null;
  }
  if (access.isManager) {
    if (fallbackDepartmentId && canViewDepartment(access, fallbackDepartmentId)) {
      return fallbackDepartmentId;
    }
    return access.departmentIds?.[0] ?? access.ownDepartmentId ?? null;
  }
  // Member: always own department
  return access.ownDepartmentId ?? null;
}

// ── Project RBAC Guards ──────────────────────────────────────────────────────

export function canViewProject(
  access: McpAccessContext,
  project: ProjectLike,
  accessibleTaskProjectIds?: Set<string>,
): boolean {
  if (
    access.organizationId &&
    project.organization_id &&
    project.organization_id !== access.organizationId
  ) {
    return false;
  }
  if (access.hasFullAccess || access.isHR) return true;
  if (project.created_by === access.userId || project.lead_id === access.userId) return true;
  if (accessibleTaskProjectIds?.has(project.id)) return true;

  if (access.isManager) {
    if (project.department_id && access.departmentIds?.includes(project.department_id)) {
      return true;
    }
    if (project.created_by && access.visibleUserIds?.has(project.created_by)) {
      return true;
    }
    if (project.lead_id && access.visibleUserIds?.has(project.lead_id)) {
      return true;
    }
    return false;
  }

  // Team Member: strictly projects they created, lead, or have tasks assigned/created in.
  return false;
}

export function canManageProject(access: McpAccessContext, project: ProjectLike): boolean {
  if (access.hasFullAccess || access.isHR) return true;
  if (project.created_by === access.userId) return true;
  if (
    access.isManager &&
    project.department_id &&
    access.departmentIds?.includes(project.department_id)
  ) {
    return true;
  }
  return false;
}

export function canDeleteProject(access: McpAccessContext, project: ProjectLike): boolean {
  if (access.hasFullAccess) return true;
  return project.created_by === access.userId;
}

export function resolveProjectDepartmentId(
  access: McpAccessContext,
  requestedDepartmentId: string | null | undefined,
): string | null {
  if (requestedDepartmentId) {
    assertDepartmentInScope(access, requestedDepartmentId, "create a project in this department");
    return requestedDepartmentId;
  }
  if (access.isManager) {
    return access.departmentIds?.[0] ?? access.ownDepartmentId ?? null;
  }
  return null;
}

// ── Goal, KRA/KPI, and Workflow RBAC Guards ──────────────────────────────────

export function canViewGoal(access: McpAccessContext, goal: GoalLike): boolean {
  if (access.hasFullAccess || access.isHR) return true;
  if (goal.created_by === access.userId) return true;
  if (goal.department_id && access.departmentIds?.includes(goal.department_id)) return true;
  // Managers may view org-wide (department_id == null) goals alongside their department goals.
  if (access.isManager && !goal.department_id) return true;
  return false;
}

export function canManageGoal(
  access: McpAccessContext,
  departmentId: string | null | undefined,
): boolean {
  if (access.hasFullAccess) return true;
  if (access.isManager) {
    return !!departmentId && (access.departmentIds?.includes(departmentId) ?? false);
  }
  return false;
}

export function canViewPerformanceRecord(
  access: McpAccessContext,
  ownerUserId: string | null | undefined,
): boolean {
  if (access.hasFullAccess || access.isHR) return true;
  if (!ownerUserId) return false;
  if (ownerUserId === access.userId) return true;
  if (access.isManager && access.visibleUserIds?.has(ownerUserId)) return true;
  return false;
}

export function canViewWorkflow(
  access: McpAccessContext,
  workflow: WorkflowLike,
  stageAssigneeIds: string[] = [],
): boolean {
  if (access.hasFullAccess || access.isHR) return true;
  if (workflow.raised_by === access.userId) return true;
  if (stageAssigneeIds.includes(access.userId)) return true;
  if (access.isManager) {
    if (
      workflow.raised_by_department_id &&
      access.departmentIds?.includes(workflow.raised_by_department_id)
    ) {
      return true;
    }
    if (workflow.raised_by && access.visibleUserIds?.has(workflow.raised_by)) return true;
    if (stageAssigneeIds.some((uid) => access.visibleUserIds?.has(uid))) return true;
  }
  return false;
}

export function canAdvanceWorkflowStage(
  access: McpAccessContext,
  workflow: WorkflowLike,
  stage: WorkflowStageLike,
): boolean {
  if (access.hasFullAccess) return true;
  if (stage.assignee_user_id === access.userId) return true;
  if (!stage.assignee_user_id && workflow.raised_by === access.userId) return true;
  if (access.isManager) {
    if (stage.department_id && access.departmentIds?.includes(stage.department_id)) return true;
    if (
      workflow.raised_by_department_id &&
      access.departmentIds?.includes(workflow.raised_by_department_id)
    ) {
      return true;
    }
    if (stage.assignee_user_id && access.visibleUserIds?.has(stage.assignee_user_id)) return true;
  }
  return false;
}

// ── Runtime Supabase Loader ──────────────────────────────────────────────────

// Structural client type avoids importing `npm:@supabase/supabase-js@2` here so
// both Deno Edge Functions and Node/Vitest unit tests import this module directly.
interface QueryClient {
  // deno-lint-ignore no-explicit-any
  from: (table: string) => any;
}

/**
 * Resolve the caller's full RBAC context from Postgres (`profiles`, `user_roles`,
 * `department_managers`, `departments`, and department teammates for managers).
 */
export async function resolveMcpAccessContext(
  client: QueryClient,
  userId: string,
  organizationId: string | null,
): Promise<McpAccessContext> {
  const [profileRes, rolesRes, deptMgrRes] = await Promise.all([
    client
      .from("profiles")
      .select("id, department_id, organization_id")
      .eq("id", userId)
      .maybeSingle(),
    client.from("user_roles").select("role").eq("user_id", userId),
    client.from("department_managers").select("department_id").eq("user_id", userId),
  ]);

  const ownDepartmentId = (profileRes.data?.department_id as string | null) ?? null;
  const resolvedOrgId = (profileRes.data?.organization_id as string | null) ?? organizationId ?? null;
  const roles = ((rolesRes.data as Array<{ role: string }> | null) || []).map((r) => r.role);
  const managedDepartmentIds = (
    (deptMgrRes.data as Array<{ department_id: string }> | null) || []
  ).map((d) => d.department_id);

  // Build preliminary context to know which departments & team members need loading.
  const preliminary = buildMcpAccessContext({
    userId,
    organizationId: resolvedOrgId,
    roles,
    ownDepartmentId,
    managedDepartmentIds,
  });

  let departmentNames: string[] = [];
  let departmentMemberIds: string[] = [userId];

  if (preliminary.departmentIds && preliminary.departmentIds.length > 0) {
    const deptQuery = client
      .from("departments")
      .select("id, name")
      .in("id", preliminary.departmentIds);

    if (preliminary.isManager) {
      let memberQuery = client
        .from("profiles")
        .select("id")
        .in("department_id", preliminary.departmentIds);
      if (resolvedOrgId) memberQuery = memberQuery.eq("organization_id", resolvedOrgId);

      const [deptRes, membersRes] = await Promise.all([deptQuery, memberQuery]);
      departmentNames = ((deptRes.data as Array<{ name: string }> | null) || []).map((d) => d.name);
      departmentMemberIds = [
        userId,
        ...((membersRes.data as Array<{ id: string }> | null) || []).map((m) => m.id),
      ];
    } else {
      const deptRes = await deptQuery;
      departmentNames = ((deptRes.data as Array<{ name: string }> | null) || []).map((d) => d.name);
    }
  }

  return buildMcpAccessContext({
    userId,
    organizationId: resolvedOrgId,
    roles,
    ownDepartmentId,
    managedDepartmentIds,
    departmentNames,
    departmentMemberIds,
  });
}

/**
 * Fetch the set of `project_id`s for tasks that are visible to a non-org-wide caller
 * (Department Manager or Team Member). Returns `undefined` for Admin/MD/HR since all
 * org projects are already visible.
 */
export async function fetchAccessibleTaskProjectIds(
  client: QueryClient,
  access: McpAccessContext,
): Promise<Set<string> | undefined> {
  if (access.hasFullAccess || access.isHR) return undefined;

  const projectIds = new Set<string>();
  const targetUserIds = access.isMember
    ? [access.userId]
    : [...(access.visibleUserIds || new Set([access.userId]))];

  const [assignedRes, createdRes, deptRes] = await Promise.all([
    targetUserIds.length > 0
      ? client.from("task_assignees").select("task_id").in("user_id", targetUserIds)
      : Promise.resolve({ data: [] }),
    targetUserIds.length > 0
      ? client
          .from("tasks")
          .select("project_id")
          .in("created_by", targetUserIds)
          .not("project_id", "is", null)
      : Promise.resolve({ data: [] }),
    access.isManager && access.departmentIds && access.departmentIds.length > 0
      ? client
          .from("tasks")
          .select("project_id")
          .in("department_id", access.departmentIds)
          .not("project_id", "is", null)
      : Promise.resolve({ data: [] }),
  ]);

  for (const row of (createdRes.data as Array<{ project_id: string | null }> | null) || []) {
    if (row.project_id) projectIds.add(row.project_id);
  }
  for (const row of (deptRes.data as Array<{ project_id: string | null }> | null) || []) {
    if (row.project_id) projectIds.add(row.project_id);
  }

  const assignedTaskIds = [
    ...new Set(
      ((assignedRes.data as Array<{ task_id: string }> | null) || []).map((a) => a.task_id),
    ),
  ];
  if (assignedTaskIds.length > 0) {
    const CHUNK = 150;
    for (let i = 0; i < assignedTaskIds.length; i += CHUNK) {
      const { data } = await client
        .from("tasks")
        .select("project_id")
        .in("id", assignedTaskIds.slice(i, i + CHUNK))
        .not("project_id", "is", null);
      for (const row of (data as Array<{ project_id: string | null }> | null) || []) {
        if (row.project_id) projectIds.add(row.project_id);
      }
    }
  }

  return projectIds;
}

/**
 * Fetch a task row with its assignees so write tools can check exact RBAC before mutating.
 */
export async function fetchTaskForRbac(
  client: QueryClient,
  taskId: string,
): Promise<(TaskLike & { id: string; title?: string }) | null> {
  const { data: task, error } = await client
    .from("tasks")
    .select("id, title, status, department_id, project_id, created_by, reviewer_user_id, requires_review")
    .eq("id", taskId)
    .maybeSingle();

  let baseTask = task;
  if (error && /reviewer_user_id|requires_review|42703/i.test(error.message)) {
    const fb = await client
      .from("tasks")
      .select("id, title, status, department_id, project_id, created_by")
      .eq("id", taskId)
      .maybeSingle();
    if (fb.error) throw new Error(fb.error.message);
    baseTask = fb.data;
  } else if (error) {
    throw new Error(error.message);
  }

  if (!baseTask) return null;

  const { data: assignees } = await client
    .from("task_assignees")
    .select("user_id")
    .eq("task_id", taskId);

  return {
    ...baseTask,
    assignee_ids: ((assignees as Array<{ user_id: string }> | null) || []).map((a) => a.user_id),
  };
}

/**
 * Fetch ALL matching rows from a simple paginated Supabase query without hitting
 * PostgREST's default 1000-row cap.
 */
async function fetchAllIds(
  buildPage: (from: number, to: number) => Promise<{ data: unknown[] | null; error: { message: string } | null }>,
  extractId: (row: Record<string, unknown>) => string | null,
): Promise<string[]> {
  const PAGE = 1000;
  const ids: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await buildPage(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = (data || []) as Record<string, unknown>[];
    for (const row of batch) {
      const id = extractId(row);
      if (id) ids.push(id);
    }
    if (batch.length < PAGE) break;
  }
  return ids;
}

/**
 * Resolve the complete set of task IDs visible to a Department Manager or Team Member
 * at the SQL layer (with zero 500-ID or 1000-row silent truncation).
 * Returns `null` for Admin/MD/HR callers who have organization-wide visibility.
 */
export async function fetchScopedTaskIds(
  client: QueryClient,
  access: McpAccessContext,
): Promise<string[] | null> {
  if (access.hasFullAccess || access.isHR) return null;

  const targetUserIds = access.isMember
    ? [access.userId]
    : [...(access.visibleUserIds || new Set([access.userId]))];

  const [assignedIds, createdIds, deptIds] = await Promise.all([
    targetUserIds.length > 0
      ? fetchAllIds(
          (from, to) =>
            client
              .from("task_assignees")
              .select("task_id")
              .in("user_id", targetUserIds)
              .range(from, to),
          (row) => (row.task_id ? String(row.task_id) : null),
        )
      : Promise.resolve([]),
    targetUserIds.length > 0
      ? fetchAllIds(
          (from, to) =>
            client
              .from("tasks")
              .select("id")
              .in("created_by", targetUserIds)
              .range(from, to),
          (row) => (row.id ? String(row.id) : null),
        )
      : Promise.resolve([]),
    access.isManager && access.departmentIds && access.departmentIds.length > 0
      ? fetchAllIds(
          (from, to) =>
            client
              .from("tasks")
              .select("id")
              .in("department_id", access.departmentIds)
              .range(from, to),
          (row) => (row.id ? String(row.id) : null),
        )
      : Promise.resolve([]),
  ]);

  return [...new Set([...assignedIds, ...createdIds, ...deptIds])];
}

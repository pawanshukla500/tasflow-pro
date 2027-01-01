import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowedStatusesForTask,
  assertCanAssignUsers,
  assertDepartmentInScope,
  buildMcpAccessContext,
  canAdvanceWorkflowStage,
  canDeleteProject,
  canDeleteTask,
  canEditTaskMetadata,
  canManageGoal,
  canManageProject,
  canUseToolForRole,
  canViewGoal,
  canViewPerformanceRecord,
  canViewProject,
  canViewTask,
  canViewWorkflow,
  filterDepartmentsInScope,
  filterTeamMembersInScope,
  resolveProjectDepartmentId,
  resolveTaskDepartmentId,
  roleInstructionsSummary,
} from "../../supabase/functions/mcp-server/tools/rbac";

const ORG = "org-1";
const DEPT_OPS = "dept-ops";
const DEPT_SALES = "dept-sales";
const DEPT_TECH = "dept-tech";

const ADMIN = buildMcpAccessContext({
  userId: "u-admin",
  organizationId: ORG,
  roles: ["system_admin"],
  ownDepartmentId: DEPT_OPS,
  managedDepartmentIds: [],
});

const DIRECTOR = buildMcpAccessContext({
  userId: "u-md",
  organizationId: ORG,
  roles: ["managing_director"],
  ownDepartmentId: DEPT_OPS,
  managedDepartmentIds: [],
});

const MANAGER_OPS = buildMcpAccessContext({
  userId: "u-mgr",
  organizationId: ORG,
  roles: ["department_manager"],
  ownDepartmentId: DEPT_OPS,
  managedDepartmentIds: [DEPT_OPS],
  departmentNames: ["Operations"],
  departmentMemberIds: ["u-mgr", "u-emp-ops-1", "u-emp-ops-2"],
});

const MEMBER_OPS = buildMcpAccessContext({
  userId: "u-emp-ops-1",
  organizationId: ORG,
  roles: ["employee"],
  ownDepartmentId: DEPT_OPS,
  managedDepartmentIds: [],
  departmentNames: ["Operations"],
});

describe("MCP Role-Based Access Control (RBAC)", () => {
  describe("Tier resolution & capabilities", () => {
    it("grants organization-wide full access to Admin and Managing Director", () => {
      for (const ctx of [ADMIN, DIRECTOR]) {
        expect(ctx.tier).toBe("full");
        expect(ctx.hasFullAccess).toBe(true);
        expect(ctx.departmentIds).toBeNull();
        expect(ctx.visibleUserIds).toBeNull();
        expect(ctx.capabilities.view_all_departments).toBe(true);
        expect(ctx.capabilities.view_department_overview).toBe(true);
        expect(ctx.capabilities.delete_any_project).toBe(true);
        expect(ctx.capabilities.manage_goals).toBe(true);
        expect(roleInstructionsSummary(ctx)).toMatch(/Organization-wide/i);
      }
    });

    it("scopes Department Manager strictly to managed department(s)", () => {
      expect(MANAGER_OPS.tier).toBe("manager");
      expect(MANAGER_OPS.hasFullAccess).toBe(false);
      expect(MANAGER_OPS.isManager).toBe(true);
      expect(MANAGER_OPS.departmentIds).toEqual([DEPT_OPS]);
      expect(MANAGER_OPS.visibleUserIds?.has("u-emp-ops-1")).toBe(true);
      expect(MANAGER_OPS.visibleUserIds?.has("u-emp-sales-1")).toBe(false);
      expect(MANAGER_OPS.capabilities.view_department_overview).toBe(true);
      expect(MANAGER_OPS.capabilities.view_all_departments).toBe(false);
      expect(MANAGER_OPS.capabilities.delete_any_project).toBe(false);
      expect(roleInstructionsSummary(MANAGER_OPS)).toContain("Operations");
    });

    it("scopes Team Member strictly to personal tasks and own details", () => {
      expect(MEMBER_OPS.tier).toBe("member");
      expect(MEMBER_OPS.isMember).toBe(true);
      expect([...(MEMBER_OPS.visibleUserIds || [])]).toEqual(["u-emp-ops-1"]);
      expect(MEMBER_OPS.capabilities.view_department_overview).toBe(false);
      expect(MEMBER_OPS.capabilities.assign_other_users).toBe(false);
      expect(MEMBER_OPS.capabilities.create_projects).toBe(false);
      expect(MEMBER_OPS.capabilities.manage_goals).toBe(false);
      expect(roleInstructionsSummary(MEMBER_OPS)).toMatch(/ONLY your own tasks/i);
    });
  });

  describe("Departments & Team Members visibility", () => {
    const depts = [
      { id: DEPT_OPS, name: "Operations" },
      { id: DEPT_SALES, name: "Sales" },
      { id: DEPT_TECH, name: "Tech" },
    ];
    const profiles = [
      { id: "u-admin", department_id: DEPT_OPS },
      { id: "u-mgr", department_id: DEPT_OPS },
      { id: "u-emp-ops-1", department_id: DEPT_OPS },
      { id: "u-emp-ops-2", department_id: DEPT_OPS },
      { id: "u-emp-sales-1", department_id: DEPT_SALES },
    ];

    it("Admin sees all departments and all team members", () => {
      expect(filterDepartmentsInScope(depts, ADMIN)).toHaveLength(3);
      expect(filterTeamMembersInScope(profiles, ADMIN)).toHaveLength(5);
      expect(() => assertDepartmentInScope(ADMIN, DEPT_SALES)).not.toThrow();
    });

    it("Manager sees ONLY managed department(s) and members inside them", () => {
      expect(filterDepartmentsInScope(depts, MANAGER_OPS).map((d) => d.id)).toEqual([DEPT_OPS]);
      expect(filterTeamMembersInScope(profiles, MANAGER_OPS).map((p) => p.id)).not.toContain(
        "u-emp-sales-1",
      );
      expect(() => assertDepartmentInScope(MANAGER_OPS, DEPT_OPS)).not.toThrow();
      expect(() => assertDepartmentInScope(MANAGER_OPS, DEPT_SALES)).toThrow(/Access denied/i);
    });

    it("Team Member sees ONLY own department and ONLY own profile", () => {
      expect(filterDepartmentsInScope(depts, MEMBER_OPS).map((d) => d.id)).toEqual([DEPT_OPS]);
      expect(filterTeamMembersInScope(profiles, MEMBER_OPS).map((p) => p.id)).toEqual([
        "u-emp-ops-1",
      ]);
      expect(() => assertDepartmentInScope(MEMBER_OPS, DEPT_SALES)).toThrow(/Access denied/i);
    });
  });

  describe("Task visibility, editing, review, assignment, and deletion", () => {
    const opsTeammateTask = {
      id: "t-ops-other",
      department_id: DEPT_OPS,
      created_by: "u-mgr",
      assignee_ids: ["u-emp-ops-2"],
      status: "in_progress",
    };
    const memberOwnAssignedTask = {
      id: "t-mine",
      department_id: DEPT_OPS,
      created_by: "u-mgr",
      assignee_ids: ["u-emp-ops-1"],
      status: "in_progress",
      requires_review: true,
    };
    const salesTask = {
      id: "t-sales",
      department_id: DEPT_SALES,
      created_by: "u-emp-sales-1",
      assignee_ids: ["u-emp-sales-1"],
      status: "todo",
    };

    it("Admin & Director see, edit, and delete all tasks across departments", () => {
      for (const task of [opsTeammateTask, memberOwnAssignedTask, salesTask]) {
        expect(canViewTask(ADMIN, task)).toBe(true);
        expect(canEditTaskMetadata(DIRECTOR, task)).toBe(true);
        expect(canDeleteTask(ADMIN, task)).toBe(true);
      }
      expect(() => assertCanAssignUsers(ADMIN, ["u-emp-ops-1", "u-emp-sales-1"])).not.toThrow();
    });

    it("Department Manager sees and manages Operations tasks but is blocked from Sales and matches web metadata edit rules", () => {
      const adminCreatedOpsTask = {
        id: "t-ops-admin",
        department_id: DEPT_OPS,
        created_by: "u-admin",
        assignee_ids: ["u-emp-ops-2"],
        status: "pending_review",
      };
      expect(canViewTask(MANAGER_OPS, opsTeammateTask)).toBe(true);
      expect(canViewTask(MANAGER_OPS, memberOwnAssignedTask)).toBe(true);
      expect(canViewTask(MANAGER_OPS, adminCreatedOpsTask)).toBe(true);
      expect(canViewTask(MANAGER_OPS, salesTask)).toBe(false);
      // Matches src/lib/taskPermissions.ts: manager edits metadata on own created tasks,
      // and may review/approve colleague tasks in their managed department without rewriting metadata.
      expect(canEditTaskMetadata(MANAGER_OPS, opsTeammateTask)).toBe(true); // created_by u-mgr
      expect(canEditTaskMetadata(MANAGER_OPS, adminCreatedOpsTask)).toBe(false);
      expect(allowedStatusesForTask(MANAGER_OPS, adminCreatedOpsTask)).toContain("done");
      expect(canEditTaskMetadata(MANAGER_OPS, salesTask)).toBe(false);
      expect(canDeleteTask(MANAGER_OPS, opsTeammateTask)).toBe(true); // created_by u-mgr
      expect(canDeleteTask(MANAGER_OPS, salesTask)).toBe(false);

      expect(() => assertCanAssignUsers(MANAGER_OPS, ["u-emp-ops-1", "u-emp-ops-2"])).not.toThrow();
      expect(() => assertCanAssignUsers(MANAGER_OPS, ["u-emp-sales-1"])).toThrow(/Access denied/i);
      expect(resolveTaskDepartmentId(MANAGER_OPS, null, null)).toBe(DEPT_OPS);
      expect(() => resolveTaskDepartmentId(MANAGER_OPS, DEPT_SALES, null)).toThrow(/Access denied/i);
    });

    it("Team Member sees ONLY their own tasks, cannot edit others' metadata, cannot bypass requires_review, and cannot assign teammates", () => {
      expect(canViewTask(MEMBER_OPS, memberOwnAssignedTask)).toBe(true);
      expect(canViewTask(MEMBER_OPS, opsTeammateTask)).toBe(false);
      expect(canViewTask(MEMBER_OPS, salesTask)).toBe(false);

      // Assigned to member, created by manager, requires_review = true -> cannot edit metadata or jump straight to done
      expect(canEditTaskMetadata(MEMBER_OPS, memberOwnAssignedTask)).toBe(false);
      expect(allowedStatusesForTask(MEMBER_OPS, memberOwnAssignedTask)).not.toContain("done");
      expect(allowedStatusesForTask(MEMBER_OPS, memberOwnAssignedTask)).toContain("pending_review");
      expect(canDeleteTask(MEMBER_OPS, memberOwnAssignedTask)).toBe(false);

      // Member can only assign themselves
      expect(() => assertCanAssignUsers(MEMBER_OPS, ["u-emp-ops-1"])).not.toThrow();
      expect(() => assertCanAssignUsers(MEMBER_OPS, ["u-emp-ops-2"])).toThrow(/Access denied/i);
    });
  });

  describe("Projects, Goals, KRAs/KPIs, Workflows, and Tool Policy", () => {
    const opsProject = { id: "p-ops", organization_id: ORG, department_id: DEPT_OPS, created_by: "u-mgr" };
    const salesProject = { id: "p-sales", organization_id: ORG, department_id: DEPT_SALES, created_by: "u-emp-sales-1" };
    const otherOrgProject = { id: "p-other-org", organization_id: "org-2", department_id: DEPT_OPS, created_by: "u-ext" };

    it("enforces project visibility, cross-org isolation, management, and deletion by role", () => {
      expect(canViewProject(ADMIN, salesProject)).toBe(true);
      expect(canViewProject(ADMIN, otherOrgProject)).toBe(false);
      expect(canDeleteProject(DIRECTOR, salesProject)).toBe(true);

      expect(canViewProject(MANAGER_OPS, opsProject)).toBe(true);
      expect(canViewProject(MANAGER_OPS, salesProject)).toBe(false);
      expect(canManageProject(MANAGER_OPS, opsProject)).toBe(true);
      expect(canManageProject(MANAGER_OPS, salesProject)).toBe(false);
      expect(resolveProjectDepartmentId(MANAGER_OPS, null)).toBe(DEPT_OPS);
      expect(() => resolveProjectDepartmentId(MANAGER_OPS, DEPT_SALES)).toThrow(/Access denied/i);

      // Team Member only sees project if they have an accessible task inside it (or created it)
      expect(canViewProject(MEMBER_OPS, opsProject, new Set())).toBe(false);
      expect(canViewProject(MEMBER_OPS, opsProject, new Set(["p-ops"]))).toBe(true);
      expect(canManageProject(MEMBER_OPS, opsProject)).toBe(false);
      expect(canDeleteProject(MEMBER_OPS, opsProject)).toBe(false);
    });

    it("enforces goals, KRAs/KPIs, workflows, and tool-level role gates", () => {
      expect(canViewGoal(MANAGER_OPS, { department_id: DEPT_OPS })).toBe(true);
      expect(canViewGoal(MANAGER_OPS, { department_id: DEPT_SALES })).toBe(false);
      expect(canManageGoal(MANAGER_OPS, DEPT_OPS)).toBe(true);
      expect(canManageGoal(MANAGER_OPS, DEPT_SALES)).toBe(false);
      expect(canManageGoal(MEMBER_OPS, DEPT_OPS)).toBe(false);

      expect(canViewPerformanceRecord(MEMBER_OPS, "u-emp-ops-1")).toBe(true);
      expect(canViewPerformanceRecord(MEMBER_OPS, "u-emp-ops-2")).toBe(false);
      expect(canViewPerformanceRecord(MANAGER_OPS, "u-emp-ops-2")).toBe(true);
      expect(canViewPerformanceRecord(MANAGER_OPS, "u-emp-sales-1")).toBe(false);

      const wf = { id: "w1", raised_by: "u-mgr", raised_by_department_id: DEPT_OPS };
      expect(canViewWorkflow(MEMBER_OPS, wf, ["u-emp-ops-2"])).toBe(false);
      expect(canViewWorkflow(MEMBER_OPS, wf, ["u-emp-ops-1"])).toBe(true);
      expect(canAdvanceWorkflowStage(MEMBER_OPS, wf, { assignee_user_id: "u-emp-ops-2" })).toBe(false);
      expect(canAdvanceWorkflowStage(MEMBER_OPS, wf, { assignee_user_id: "u-emp-ops-1" })).toBe(true);
      expect(canAdvanceWorkflowStage(MANAGER_OPS, wf, { assignee_user_id: "u-emp-ops-2" })).toBe(true);

      // Tool-level gates
      expect(canUseToolForRole(ADMIN, "get_department_overview").ok).toBe(true);
      expect(canUseToolForRole(MANAGER_OPS, "get_department_overview").ok).toBe(true);
      expect(canUseToolForRole(MEMBER_OPS, "get_department_overview").ok).toBe(false);
      expect(canUseToolForRole(MEMBER_OPS, "create_project").ok).toBe(false);
      expect(canUseToolForRole(MEMBER_OPS, "create_goal").ok).toBe(false);
      expect(canUseToolForRole(MEMBER_OPS, "list_tasks").ok).toBe(true);
    });
  });

  describe("MCP server tool registration & scope integrity", () => {
    const root = path.resolve(__dirname, "../..");

    it("registers all 11 tool modules and maps every registered tool in TOOL_REQUIRED_SCOPE", () => {
      const toolsIndexSrc = fs.readFileSync(
        path.join(root, "supabase/functions/mcp-server/tools/index.ts"),
        "utf8",
      );
      const serverIndexSrc = fs.readFileSync(
        path.join(root, "supabase/functions/mcp-server/index.ts"),
        "utf8",
      );

      for (const expectedImport of [
        "codingWorkTools",
        "projectTools",
        "taskTools",
        "dashboardTools",
        "reportTools",
        "goalTools",
        "noteTools",
        "attachmentTools",
        "inboxTools",
        "workflowTools",
        "orgTools",
      ]) {
        expect(toolsIndexSrc).toContain(expectedImport);
      }

      // Extract every `name: "..."` tool declaration across tools/*.ts
      const toolsDir = path.join(root, "supabase/functions/mcp-server/tools");
      const toolNames: string[] = [];
      for (const file of fs.readdirSync(toolsDir)) {
        if (!file.endsWith(".ts") || file === "index.ts" || file === "types.ts" || file === "rbac.ts" || file === "assign.ts") {
          continue;
        }
        const src = fs.readFileSync(path.join(toolsDir, file), "utf8");
        const re = /\bname:\s*["']([a-z0-9_]+)["']/g;
        let match: RegExpExecArray | null;
        while ((match = re.exec(src))) {
          toolNames.push(match[1]);
        }
      }

      expect(toolNames.length).toBeGreaterThanOrEqual(40);
      expect(toolNames).toContain("get_department_overview");
      expect(toolNames).toContain("get_dashboard");
      expect(toolNames).toContain("get_board");
      expect(toolNames).toContain("get_report");

      const missingScope = toolNames.filter(
        (name) => !new RegExp(`\\b${name}\\s*:\\s*["'][a-z]+:(read|write)["']`).test(serverIndexSrc),
      );
      expect(missingScope).toEqual([]);
    });
  });
});

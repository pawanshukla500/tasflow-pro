import { type McpTool, objectSchema } from "./types.ts";
import { istToday } from "../../_shared/ist.ts";
import {
  assertDepartmentInScope,
  canViewTask,
  fetchScopedTaskIds,
  filterDepartmentsInScope,
  filterTeamMembersInScope,
} from "./rbac.ts";

export const orgTools: McpTool[] = [
  {
    name: "whoami",
    description:
      "Return the current user's profile, roles, resolved RBAC tier (full / hr / manager / member), managed departments, and allowed capabilities.",
    inputSchema: objectSchema({}),
    handler: async ({ client, userId, email, access, authMethod, scope }) => {
      const [profileRes, deptsRes] = await Promise.all([
        client
          .from("profiles")
          .select("id, name, email, position, department_id, organization_id, active")
          .eq("id", userId)
          .maybeSingle(),
        access.departmentIds && access.departmentIds.length > 0
          ? client.from("departments").select("id, name").in("id", access.departmentIds)
          : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
      ]);

      const deptNameById = new Map(
        ((deptsRes.data as Array<{ id: string; name: string }> | null) || []).map((d) => [d.id, d.name]),
      );

      return {
        user_id: userId,
        email,
        auth_method: authMethod ?? "pat",
        oauth_scopes: scope ? scope.split(/[\s,]+/).filter(Boolean) : undefined,
        profile: profileRes.data ?? null,
        roles: access.roles,
        role_tier: access.tier,
        primary_role: access.primaryRole,
        primary_role_label: access.primaryRoleLabel,
        access_scope: access.scopeSummary,
        own_department_id: access.ownDepartmentId,
        managed_departments: access.managedDepartmentIds.map((id) => ({
          id,
          name: deptNameById.get(id) ?? null,
        })),
        allowed_department_ids: access.departmentIds,
        capabilities: access.capabilities,
      };
    },
  },
  {
    name: "list_departments",
    description:
      "List departments visible to the current user (Admin/MD/HR: all org departments; Department Manager: managed department(s) only; Team Member: own department only).",
    inputSchema: objectSchema({}),
    handler: async ({ client, access }) => {
      const { data, error } = await client
        .from("departments")
        .select("id, name, color, description")
        .order("name");
      if (error) throw new Error(error.message);
      return filterDepartmentsInScope(data || [], access);
    },
  },
  {
    name: "list_team_members",
    description:
      "List people (profiles) visible under your role (Admin/MD/HR: entire org; Department Manager: members of managed department(s) only; Team Member: your own profile only).",
    inputSchema: objectSchema({
      department_id: { type: "string", description: "Optional filter by department UUID (must be within your role scope)." },
    }),
    handler: async ({ client, access }, args) => {
      const requestedDept = args.department_id ? String(args.department_id).trim() : null;
      if (requestedDept) {
        if (access.isMember && requestedDept !== access.ownDepartmentId) {
          throw new Error(
            "Access denied: Team Members can only view their own details, not other departments or teammates.",
          );
        }
        assertDepartmentInScope(access, requestedDept, "view team members in this department");
      }

      let q = client
        .from("profiles")
        .select("id, name, email, position, department_id, active")
        .order("name");
      if (access.isMember) {
        q = q.eq("id", access.userId);
      } else if (requestedDept) {
        q = q.eq("department_id", requestedDept);
      } else if (access.isManager && access.departmentIds && access.departmentIds.length > 0) {
        q = q.in("department_id", access.departmentIds);
      }

      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return filterTeamMembersInScope(data || [], access);
    },
  },
  {
    name: "get_department_overview",
    description:
      "Department-wise workload, standing, active projects, and per-person breakdown. " +
      "Admin / Managing Director / HR see all departments (or filter by department_id); " +
      "Department Managers see ONLY their managed department(s). Not available to Team Members.",
    inputSchema: objectSchema({
      department_id: {
        type: "string",
        description: "Optional department UUID filter (Managers may only query departments they manage).",
      },
    }),
    handler: async ({ client, access }, args) => {
      if (access.isMember) {
        throw new Error(
          "Access denied: Department overview is available only to Admins, Managing Directors, HR, and Department Managers. Use get_dashboard or list_my_tasks for your own tasks.",
        );
      }

      const requestedDept = args.department_id ? String(args.department_id).trim() : null;
      if (requestedDept) {
        assertDepartmentInScope(access, requestedDept, "view this department's overview");
      }

      const [deptsRes, profilesRes, projectsRes] = await Promise.all([
        client.from("departments").select("id, name, color, head_id").order("name"),
        client
          .from("profiles")
          .select("id, name, email, position, department_id, active")
          .order("name"),
        client
          .from("projects")
          .select("id, name, identifier, priority_tier, lifecycle_status, status, department_id, created_by")
          .eq("status", "active"),
      ]);

      if (deptsRes.error) throw new Error(deptsRes.error.message);
      if (profilesRes.error) throw new Error(profilesRes.error.message);

      type OverviewTask = {
        id: string;
        title: string;
        status: string;
        priority: string;
        due_date: string | null;
        department_id: string | null;
        project_id: string | null;
        created_by: string | null;
        task_assignees?: Array<{ user_id: string }>;
      };
      const taskSelect =
        "id, title, status, priority, due_date, department_id, project_id, created_by, task_assignees ( user_id )";
      const rawTasks: OverviewTask[] = [];
      if (access.hasFullAccess || access.isHR) {
        const PAGE = 1000;
        for (let offset = 0; ; offset += PAGE) {
          let q = client.from("tasks").select(taskSelect).range(offset, offset + PAGE - 1);
          if (access.organizationId) q = q.eq("organization_id", access.organizationId);
          const { data, error } = await q;
          if (error) throw new Error(error.message);
          const batch = (data || []) as OverviewTask[];
          rawTasks.push(...batch);
          if (batch.length < PAGE) break;
        }
      } else {
        const scopedIds = await fetchScopedTaskIds(client, access);
        const CHUNK = 200;
        for (let i = 0; i < (scopedIds || []).length; i += CHUNK) {
          const { data, error } = await client
            .from("tasks")
            .select(taskSelect)
            .in("id", scopedIds!.slice(i, i + CHUNK));
          if (error) throw new Error(error.message);
          rawTasks.push(...((data || []) as OverviewTask[]));
        }
      }

      let departments = filterDepartmentsInScope(deptsRes.data || [], access);
      if (requestedDept) {
        departments = departments.filter((d) => d.id === requestedDept);
      }
      const deptIdSet = new Set(departments.map((d) => d.id));
      const deptNameById = new Map(departments.map((d) => [d.id, d.name]));

      let members = filterTeamMembersInScope(profilesRes.data || [], access).filter(
        (p) => p.active !== false,
      );
      if (requestedDept) {
        members = members.filter((m) => m.department_id === requestedDept);
      } else if (access.isManager) {
        members = members.filter(
          (m) => m.id === access.userId || (m.department_id != null && deptIdSet.has(m.department_id)),
        );
      }

      const memberIdSet = new Set(members.map((m) => m.id));

      const visibleTasks = rawTasks.filter((t) => {
        if (!canViewTask(access, t)) return false;
        if (!requestedDept) return true;
        if (t.department_id === requestedDept) return true;
        return (t.task_assignees || []).some((a) => memberIdSet.has(a.user_id));
      });

      const activeProjects = ((projectsRes.error ? [] : projectsRes.data) || []).filter((p) => {
        if (requestedDept) return p.department_id === requestedDept;
        if (access.hasFullAccess || access.isHR) return true;
        return (
          (p.department_id != null && deptIdSet.has(p.department_id)) ||
          p.created_by === access.userId
        );
      });

      const today = istToday();
      const isWorking = (st: string) =>
        st === "in_progress" || st === "pending_review" || st === "in_review";
      const isOverdue = (t: { status: string; due_date: string | null }) =>
        t.status !== "done" && !!t.due_date && t.due_date.slice(0, 10) < today;

      const departmentStandings = departments.map((dept) => {
        const deptMembers = members.filter((m) => m.department_id === dept.id);
        const deptMemberIds = new Set(deptMembers.map((m) => m.id));
        const deptTasks = visibleTasks.filter(
          (t) =>
            t.department_id === dept.id ||
            (t.task_assignees || []).some((a) => deptMemberIds.has(a.user_id)),
        );
        const done = deptTasks.filter((t) => t.status === "done").length;
        const working = deptTasks.filter((t) => isWorking(t.status)).length;
        const blocked = deptTasks.filter((t) => t.status === "blocked").length;
        const overdue = deptTasks.filter(isOverdue).length;
        const open = deptTasks.length - done;
        const completionPct = deptTasks.length ? Math.round((done / deptTasks.length) * 100) : 0;
        const health =
          blocked > 0 || overdue >= 3
            ? "needs_attention"
            : overdue > 0
              ? "at_risk"
              : "on_track";
        return {
          department_id: dept.id,
          name: dept.name,
          member_count: deptMembers.length,
          total_tasks: deptTasks.length,
          open_tasks: open,
          working_tasks: working,
          blocked_tasks: blocked,
          overdue_tasks: overdue,
          done_tasks: done,
          completion_pct: completionPct,
          health,
          active_projects: activeProjects.filter((p) => p.department_id === dept.id).length,
        };
      });

      const peopleStanding = members.map((m) => {
        const assigned = visibleTasks.filter((t) =>
          (t.task_assignees || []).some((a) => a.user_id === m.id),
        );
        const open = assigned.filter((t) => t.status !== "done");
        const working = open.filter((t) => isWorking(t.status));
        const blocked = open.filter((t) => t.status === "blocked");
        const overdue = open.filter(isOverdue);
        const done = assigned.length - open.length;
        const standing =
          blocked.length > 0
            ? "blocked"
            : overdue.length > 0
              ? "overdue"
              : working.length > 0
                ? "working"
                : open.length > 0
                  ? "todo"
                  : "available";
        const focus = blocked[0] || working[0] || overdue[0] || open[0] || null;
        return {
          user_id: m.id,
          name: m.name,
          position: m.position ?? null,
          department_id: m.department_id,
          department_name: m.department_id ? deptNameById.get(m.department_id) ?? null : null,
          standing,
          open_tasks: open.length,
          working_tasks: working.length,
          blocked_tasks: blocked.length,
          overdue_tasks: overdue.length,
          done_tasks: done,
          current_focus: focus
            ? { id: focus.id, title: focus.title, status: focus.status, due_date: focus.due_date }
            : null,
        };
      });

      const doneTotal = visibleTasks.filter((t) => t.status === "done").length;
      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        today,
        summary: {
          departments_count: departmentStandings.length,
          members_count: peopleStanding.length,
          active_projects_count: activeProjects.length,
          total_tasks: visibleTasks.length,
          open_tasks: visibleTasks.length - doneTotal,
          working_tasks: visibleTasks.filter((t) => isWorking(t.status)).length,
          blocked_tasks: visibleTasks.filter((t) => t.status === "blocked").length,
          overdue_tasks: visibleTasks.filter(isOverdue).length,
          done_tasks: doneTotal,
        },
        departments: departmentStandings,
        people: peopleStanding,
      };
    },
  },
];

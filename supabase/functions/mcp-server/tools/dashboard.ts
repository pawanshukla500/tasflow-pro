import { type McpTool, objectSchema } from "./types.ts";
import { istToday, istAddDays } from "../../_shared/ist.ts";
import {
  assertDepartmentInScope,
  canViewTask,
  extractTaskAssigneeIds,
  fetchScopedTaskIds,
} from "./rbac.ts";

interface DashboardTaskRow {
  id: string;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  department_id: string | null;
  created_by: string | null;
  task_assignees?: Array<{ user_id: string }>;
}

async function fetchScopedDashboardTasks(
  client: Parameters<McpTool["handler"]>[0]["client"],
  access: Parameters<McpTool["handler"]>[0]["access"],
  opts: { departmentId?: string | null; from?: string; to?: string } = {},
): Promise<DashboardTaskRow[]> {
  if (opts.departmentId) {
    assertDepartmentInScope(access, opts.departmentId, "view tasks in this department");
  }

  const selectCols =
    "id, title, status, priority, due_date, department_id, created_by, task_assignees ( user_id )";

  if (access.hasFullAccess || access.isHR) {
    const out: DashboardTaskRow[] = [];
    const PAGE = 1000;
    for (let offset = 0; ; offset += PAGE) {
      let q = client
        .from("tasks")
        .select(selectCols)
        .order("created_at", { ascending: false })
        .range(offset, offset + PAGE - 1);
      if (access.organizationId) q = q.eq("organization_id", access.organizationId);
      if (opts.departmentId) q = q.eq("department_id", opts.departmentId);
      if (opts.from) q = q.gte("due_date", opts.from);
      if (opts.to) q = q.lte("due_date", opts.to);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const batch = (data || []) as DashboardTaskRow[];
      out.push(...batch);
      if (batch.length < PAGE) break;
    }
    return out;
  }

  const scopedIds = await fetchScopedTaskIds(client, access);
  if (!scopedIds || scopedIds.length === 0) return [];

  const rows: DashboardTaskRow[] = [];
  const CHUNK = 200;
  for (let i = 0; i < scopedIds.length; i += CHUNK) {
    let q = client
      .from("tasks")
      .select(selectCols)
      .in("id", scopedIds.slice(i, i + CHUNK))
      .order("created_at", { ascending: false });
    if (opts.departmentId) q = q.eq("department_id", opts.departmentId);
    if (opts.from) q = q.gte("due_date", opts.from);
    if (opts.to) q = q.lte("due_date", opts.to);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    rows.push(...((data || []) as DashboardTaskRow[]));
  }
  return rows.filter((t) => canViewTask(access, t));
}

export const dashboardTools: McpTool[] = [
  {
    name: "get_dashboard",
    description:
      "Home dashboard summary scoped by your role (Admin/MD: org-wide; Manager: managed department(s); Team Member: your own tasks only).",
    inputSchema: objectSchema({}),
    handler: async ({ client, userId, access }) => {
      const today = istToday();
      const tasks = await fetchScopedDashboardTasks(client, access);
      const open = tasks.filter((t) => t.status !== "done");
      const myOpen = open.filter((t) => extractTaskAssigneeIds(t).includes(userId));
      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        today,
        total_visible: tasks.length,
        by_status: tasks.reduce((acc: Record<string, number>, t) => {
          acc[t.status] = (acc[t.status] || 0) + 1;
          return acc;
        }, {}),
        open: open.length,
        done: tasks.length - open.length,
        due_today: open.filter((t) => t.due_date === today).length,
        overdue: open.filter((t) => t.due_date && t.due_date < today).length,
        my_open_tasks: myOpen.length,
      };
    },
  },
  {
    name: "get_board",
    description:
      "Kanban board scoped by your role (Admin/MD: org-wide; Manager: managed department(s); Team Member: your own tasks only), grouped into status columns.",
    inputSchema: objectSchema({
      department_id: {
        type: "string",
        description: "Optional department UUID filter (must be within your role scope).",
      },
    }),
    handler: async ({ client, access }, args) => {
      const deptId = args.department_id ? String(args.department_id).trim() : null;
      const tasks = await fetchScopedDashboardTasks(client, access, { departmentId: deptId });
      const columns: Record<string, unknown[]> = {
        todo: [],
        in_progress: [],
        pending_review: [],
        in_review: [],
        done: [],
        blocked: [],
      };
      for (const t of tasks) {
        (columns[t.status] ||= []).push({
          id: t.id,
          title: t.title,
          priority: t.priority,
          due_date: t.due_date,
          department_id: t.department_id,
        });
      }
      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        columns,
      };
    },
  },
  {
    name: "list_calendar",
    description:
      "Tasks with a due date in a range, scoped by your role. Defaults to the next 30 days if no range is given.",
    inputSchema: objectSchema({
      from: { type: "string", description: "Start date YYYY-MM-DD (inclusive). Default: today." },
      to: { type: "string", description: "End date YYYY-MM-DD (inclusive). Default: today + 30 days." },
      department_id: {
        type: "string",
        description: "Optional department UUID filter (must be within your role scope).",
      },
    }),
    handler: async ({ client, access }, args) => {
      const from = args.from ? String(args.from) : istToday();
      const to = args.to ? String(args.to) : istAddDays(istToday(), 30);
      const deptId = args.department_id ? String(args.department_id).trim() : null;
      const tasks = await fetchScopedDashboardTasks(client, access, {
        departmentId: deptId,
        from,
        to,
      });
      tasks.sort((a, b) => String(a.due_date || "").localeCompare(String(b.due_date || "")));
      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        from,
        to,
        tasks: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          due_date: t.due_date,
          department_id: t.department_id,
        })),
      };
    },
  },
];

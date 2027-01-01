import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type McpTool, objectSchema } from "./types.ts";
import { istToday } from "../../_shared/ist.ts";
import {
  assertDepartmentInScope,
  canViewTask,
  extractTaskAssigneeIds,
  fetchScopedTaskIds,
  filterDepartmentsInScope,
  filterTeamMembersInScope,
  type McpAccessContext,
} from "./rbac.ts";

interface TaskRow {
  id: string;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  department_id: string | null;
  created_by: string | null;
  created_at: string;
  task_assignees?: Array<{ user_id: string }>;
}

async function fetchScopedReportTasks(
  client: SupabaseClient,
  access: McpAccessContext,
  args: Record<string, unknown>,
): Promise<TaskRow[]> {
  const deptId = args.department_id ? String(args.department_id).trim() : null;
  if (deptId) {
    assertDepartmentInScope(access, deptId, "generate a report for this department");
  }

  const selectCols =
    "id, title, status, priority, due_date, department_id, created_by, created_at, task_assignees ( user_id )";

  if (access.hasFullAccess || access.isHR) {
    const out: TaskRow[] = [];
    const PAGE = 1000;
    for (let offset = 0; ; offset += PAGE) {
      let q = client
        .from("tasks")
        .select(selectCols)
        .order("created_at", { ascending: false })
        .range(offset, offset + PAGE - 1);
      if (access.organizationId) q = q.eq("organization_id", access.organizationId);
      if (args.status) q = q.eq("status", String(args.status));
      if (deptId) q = q.eq("department_id", deptId);
      if (args.from) q = q.gte("created_at", String(args.from));
      if (args.to) q = q.lte("created_at", `${String(args.to)}T23:59:59`);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const batch = (data || []) as TaskRow[];
      out.push(...batch);
      if (batch.length < PAGE) break;
    }
    return out;
  }

  const scopedIds = await fetchScopedTaskIds(client, access);
  if (!scopedIds || scopedIds.length === 0) return [];

  const rows: TaskRow[] = [];
  const CHUNK = 200;
  for (let i = 0; i < scopedIds.length; i += CHUNK) {
    let q = client
      .from("tasks")
      .select(selectCols)
      .in("id", scopedIds.slice(i, i + CHUNK))
      .order("created_at", { ascending: false });
    if (args.status) q = q.eq("status", String(args.status));
    if (deptId) q = q.eq("department_id", deptId);
    if (args.from) q = q.gte("created_at", String(args.from));
    if (args.to) q = q.lte("created_at", `${String(args.to)}T23:59:59`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    rows.push(...((data || []) as TaskRow[]));
  }
  return rows.filter((t) => canViewTask(access, t));
}

export const reportTools: McpTool[] = [
  {
    name: "get_report",
    description:
      "Task report strictly scoped by your role (Admin/MD: entire org; Department Manager: managed department(s); Team Member: your own tasks only). Groups by status, department, priority, or assignee.",
    inputSchema: objectSchema({
      group_by: {
        type: "string",
        enum: ["status", "department", "priority", "assignee"],
        description: "Default 'status'.",
      },
      department_id: {
        type: "string",
        description: "Optional department UUID filter (must be within your role scope).",
      },
      from: { type: "string", description: "Created on/after (YYYY-MM-DD)." },
      to: { type: "string", description: "Created on/before (YYYY-MM-DD)." },
    }),
    handler: async ({ client, access }, args) => {
      const tasks = await fetchScopedReportTasks(client, access, args);
      const today = istToday();
      const groupBy = (args.group_by ? String(args.group_by) : "status") as
        | "status"
        | "department"
        | "priority"
        | "assignee";

      let nameOf: (t: TaskRow) => string[] = (t) => [t[groupBy as "status" | "priority"] || "unknown"];
      if (groupBy === "department") {
        const { data: depts } = await client.from("departments").select("id, name");
        const scopedDepts = filterDepartmentsInScope(depts || [], access);
        const deptNameById = new Map(scopedDepts.map((d) => [d.id, d.name]));
        nameOf = (t) => [
          t.department_id ? deptNameById.get(t.department_id) || "Department" : "No department",
        ];
      } else if (groupBy === "assignee") {
        const { data: profiles } = await client
          .from("profiles")
          .select("id, name, department_id");
        const scopedProfiles = filterTeamMembersInScope(profiles || [], access);
        const nameById = new Map(scopedProfiles.map((p) => [p.id, p.name]));
        nameOf = (t) => {
          const ids = extractTaskAssigneeIds(t);
          if (ids.length === 0) return ["Unassigned"];
          if (access.isMember) {
            return ids.includes(access.userId)
              ? [nameById.get(access.userId) || "You"]
              : ["You (Creator)"];
          }
          const names = ids.map((uid) => nameById.get(uid)).filter((n): n is string => Boolean(n));
          return names.length > 0 ? names : ["Other"];
        };
      }

      const groups: Record<string, { total: number; done: number; overdue: number }> = {};
      for (const t of tasks) {
        const isDone = t.status === "done";
        const isOverdue = !isDone && !!t.due_date && t.due_date < today;
        for (const key of nameOf(t)) {
          const g = (groups[key] ||= { total: 0, done: 0, overdue: 0 });
          g.total++;
          if (isDone) g.done++;
          if (isOverdue) g.overdue++;
        }
      }
      const rows = Object.entries(groups)
        .map(([key, g]) => ({
          group: key,
          ...g,
          completion_rate: g.total ? Math.round((g.done / g.total) * 100) : 0,
        }))
        .sort((a, b) => b.total - a.total);

      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        group_by: groupBy,
        total_tasks: tasks.length,
        completed: tasks.filter((t) => t.status === "done").length,
        overdue: tasks.filter((t) => t.status !== "done" && t.due_date && t.due_date < today).length,
        groups: rows,
      };
    },
  },
  {
    name: "export_tasks_csv",
    description:
      "Export tasks visible under your role as CSV text (Title, Status, Priority, Due Date, Created).",
    inputSchema: objectSchema({
      status: { type: "string" },
      department_id: { type: "string" },
      from: { type: "string", description: "Created on/after (YYYY-MM-DD)." },
      to: { type: "string", description: "Created on/before (YYYY-MM-DD)." },
    }),
    handler: async ({ client, access }, args) => {
      const tasks = await fetchScopedReportTasks(client, access, args);
      const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const csv = [
        "Title,Status,Priority,Due Date,Created",
        ...tasks.map((t) =>
          [esc(t.title), t.status, t.priority, t.due_date || "", t.created_at].join(","),
        ),
      ].join("\n");
      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        row_count: tasks.length,
        csv,
      };
    },
  },
];

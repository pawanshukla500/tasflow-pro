import { type McpTool, objectSchema, permissionError } from "./types.ts";
import {
  assertDepartmentInScope,
  canManageGoal,
  canViewGoal,
  canViewPerformanceRecord,
} from "./rbac.ts";

const PRIORITIES = ["low", "medium", "high", "urgent"];

// Goals (org/dept goals with RBAC-scoped reads & manager/admin writes) + KRAs/KPIs.

export const goalTools: McpTool[] = [
  {
    name: "list_goals",
    description:
      "List goals visible under your role (Admin/MD/HR: all org goals; Department Manager: managed department(s) & org-wide goals; Team Member: own department/created goals read-only).",
    inputSchema: objectSchema({
      status: { type: "string", description: "Filter by status (e.g. active, completed, at_risk)." },
      department_id: {
        type: "string",
        description: "Filter by department UUID (must be within your role scope).",
      },
    }),
    handler: async ({ client, access }, args) => {
      const requestedDept = args.department_id ? String(args.department_id).trim() : null;
      if (requestedDept) {
        assertDepartmentInScope(access, requestedDept, "list goals in this department");
      }

      let q = client
        .from("goals")
        .select("id, title, description, category, status, priority, current_value, target_value, unit, deadline, department_id, created_by, created_at")
        .order("created_at", { ascending: false });
      if (args.status) q = q.eq("status", String(args.status));
      if (requestedDept) q = q.eq("department_id", requestedDept);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data || []).filter((g) => canViewGoal(access, g));
    },
  },
  {
    name: "get_goal",
    description: "Get a single goal by id (strictly verified against your role).",
    inputSchema: objectSchema({ goal_id: { type: "string" } }, ["goal_id"]),
    handler: async ({ client, access }, args) => {
      const { data, error } = await client
        .from("goals")
        .select("*")
        .eq("id", String(args.goal_id))
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data || !canViewGoal(access, data)) {
        throw new Error("Goal not found or not accessible under your role.");
      }
      return data;
    },
  },
  {
    name: "create_goal",
    description:
      "Create a goal. Requires Admin/Managing Director, or a Department Manager creating in a department they manage.",
    inputSchema: objectSchema(
      {
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string", description: "Default 'general'." },
        target_value: { type: "number", description: "Default 100." },
        current_value: { type: "number", description: "Default 0." },
        unit: { type: "string", description: "e.g. %, tasks, ₹. Default '%'." },
        priority: { type: "string", enum: PRIORITIES, description: "Default 'medium'." },
        deadline: { type: "string", description: "ISO date (YYYY-MM-DD)." },
        department_id: { type: "string", description: "Department UUID. Defaults to your managed department." },
      },
      ["title"],
    ),
    handler: async ({ client, userId, access }, args) => {
      if (!access.capabilities.manage_goals) {
        throw new Error(
          "Access denied: Creating goals requires Admin/Managing Director or Department Manager role.",
        );
      }

      const requestedDept = args.department_id ? String(args.department_id).trim() : null;
      const departmentId = requestedDept
        ? requestedDept
        : access.isManager
          ? (access.departmentIds?.[0] ?? access.ownDepartmentId ?? null)
          : access.ownDepartmentId ?? null;

      if (!canManageGoal(access, departmentId)) {
        throw new Error(
          "Access denied: Department Managers can only create goals in departments they manage.",
        );
      }

      const { data, error } = await client
        .from("goals")
        .insert({
          title: String(args.title),
          description: args.description ? String(args.description) : null,
          category: args.category ? String(args.category) : "general",
          target_value: args.target_value !== undefined ? Number(args.target_value) : 100,
          current_value: args.current_value !== undefined ? Number(args.current_value) : 0,
          unit: args.unit ? String(args.unit) : "%",
          priority: args.priority ? String(args.priority) : "medium",
          deadline: args.deadline ? String(args.deadline) : null,
          department_id: departmentId,
          created_by: userId,
        })
        .select("*")
        .single();
      if (error) {
        throw new Error(
          `${error.message}. Goal creation needs admin/MD, or a manager creating in a department they manage.`,
        );
      }
      return data;
    },
  },
  {
    name: "update_goal",
    description:
      "Update fields on a goal. Requires Admin/Managing Director, or Department Manager of the goal's department.",
    inputSchema: objectSchema(
      {
        goal_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string" },
        priority: { type: "string", enum: PRIORITIES },
        target_value: { type: "number" },
        deadline: { type: "string" },
      },
      ["goal_id"],
    ),
    handler: async ({ client, userId, access }, args) => {
      const goalId = String(args.goal_id);
      const { data: existing, error: fetchErr } = await client
        .from("goals")
        .select("id, department_id, created_by")
        .eq("id", goalId)
        .maybeSingle();
      if (fetchErr) throw new Error(fetchErr.message);
      if (!existing || !canManageGoal(access, existing.department_id)) {
        throw new Error(
          "Access denied: Only Admins/Managing Directors or the Department Manager of this goal's department can update it.",
        );
      }

      const patch: Record<string, unknown> = { updated_by: userId };
      if (args.title !== undefined) patch.title = String(args.title);
      if (args.description !== undefined) patch.description = String(args.description) || null;
      if (args.status !== undefined) patch.status = String(args.status);
      if (args.priority !== undefined) patch.priority = String(args.priority);
      if (args.target_value !== undefined) patch.target_value = Number(args.target_value);
      if (args.deadline !== undefined) patch.deadline = String(args.deadline) || null;
      const { data, error } = await client
        .from("goals").update(patch).eq("id", goalId).select("*").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Goal not found or not allowed to update");
      return data;
    },
  },
  {
    name: "update_goal_progress",
    description:
      "Set a goal's current progress value. Requires Admin/Managing Director or Department Manager of the goal's department.",
    inputSchema: objectSchema(
      { goal_id: { type: "string" }, current_value: { type: "number" } },
      ["goal_id", "current_value"],
    ),
    handler: async ({ client, userId, access }, args) => {
      const goalId = String(args.goal_id);
      const { data: existing, error: fetchErr } = await client
        .from("goals")
        .select("id, department_id")
        .eq("id", goalId)
        .maybeSingle();
      if (fetchErr) throw new Error(fetchErr.message);
      if (!existing || !canManageGoal(access, existing.department_id)) {
        throw new Error(
          "Access denied: Only Admins/Managing Directors or the Department Manager of this goal's department can update progress.",
        );
      }

      const { data, error } = await client
        .from("goals")
        .update({ current_value: Number(args.current_value), updated_by: userId })
        .eq("id", goalId)
        .select("id, title, current_value, target_value, unit")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Goal not found or not allowed");
      return data;
    },
  },
  {
    name: "list_kras",
    description:
      "List Key Result Areas (KRAs) visible under your role (Admin/MD/HR: all org; Department Manager: managed department team + self; Team Member: ONLY your own KRAs).",
    inputSchema: objectSchema({}),
    handler: async ({ client, userId, access }) => {
      let q = client
        .from("kras")
        .select("id, title, description, period, status, weight, target_date, user_id")
        .order("created_at", { ascending: false });
      if (access.isMember) {
        q = q.eq("user_id", userId);
      }
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data || []).filter((row) => canViewPerformanceRecord(access, row.user_id));
    },
  },
  {
    name: "list_kpis",
    description:
      "List KPIs visible under your role (Admin/MD/HR: all org; Department Manager: managed department team + self; Team Member: ONLY your own KPIs).",
    inputSchema: objectSchema({
      kra_id: { type: "string", description: "Optional: only KPIs under this KRA." },
    }),
    handler: async ({ client, userId, access }, args) => {
      let q = client
        .from("kpis")
        .select("id, title, metric, period, status, current_value, target_value, unit, kra_id, user_id")
        .order("created_at", { ascending: false });
      if (args.kra_id) q = q.eq("kra_id", String(args.kra_id));
      if (access.isMember) {
        q = q.eq("user_id", userId);
      }
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data || []).filter((row) => canViewPerformanceRecord(access, row.user_id));
    },
  },
  {
    name: "delete_goal",
    description: "Delete a goal. Requires Admin/MD, or a Department Manager of the goal's department.",
    inputSchema: objectSchema({ goal_id: { type: "string" } }, ["goal_id"]),
    handler: async ({ client, access }, args) => {
      const goalId = String(args.goal_id);
      const { data: existing, error: fetchErr } = await client
        .from("goals")
        .select("id, department_id")
        .eq("id", goalId)
        .maybeSingle();
      if (fetchErr) throw new Error(fetchErr.message);
      if (!existing || !canManageGoal(access, existing.department_id)) {
        throw new Error(
          "Access denied: Only Admins/Managing Directors or the Department Manager of this goal's department can delete it.",
        );
      }

      const { error } = await client.from("goals").delete().eq("id", goalId);
      if (error) throw permissionError(error, "delete this goal");
      return { deleted: true, goal_id: goalId };
    },
  },
  // ── KRAs (your own; user_id = caller) ─────────────────────────────────────
  {
    name: "create_kra",
    description: "Create a Key Result Area (KRA) for yourself.",
    inputSchema: objectSchema(
      {
        title: { type: "string" },
        description: { type: "string" },
        period: { type: "string", description: "e.g. Q1-2026, monthly. Default 'quarterly'." },
        weight: { type: "number", description: "Relative weight. Default 1." },
        target_date: { type: "string", description: "ISO date (YYYY-MM-DD)." },
      },
      ["title"],
    ),
    handler: async ({ client, userId }, args) => {
      const { data, error } = await client
        .from("kras")
        .insert({
          user_id: userId,
          title: String(args.title),
          description: args.description ? String(args.description) : null,
          period: args.period ? String(args.period) : "quarterly",
          weight: args.weight !== undefined ? Number(args.weight) : 1,
          target_date: args.target_date ? String(args.target_date) : null,
        })
        .select("*")
        .single();
      if (error) throw permissionError(error, "create a KRA");
      return data;
    },
  },
  {
    name: "update_kra",
    description: "Update one of your own KRAs.",
    inputSchema: objectSchema(
      {
        kra_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string" },
        weight: { type: "number" },
        target_date: { type: "string" },
      },
      ["kra_id"],
    ),
    handler: async ({ client, userId }, args) => {
      const patch: Record<string, unknown> = {};
      if (args.title !== undefined) patch.title = String(args.title);
      if (args.description !== undefined) patch.description = String(args.description) || null;
      if (args.status !== undefined) patch.status = String(args.status);
      if (args.weight !== undefined) patch.weight = Number(args.weight);
      if (args.target_date !== undefined) patch.target_date = String(args.target_date) || null;
      const { data, error } = await client
        .from("kras")
        .update(patch)
        .eq("id", String(args.kra_id))
        .eq("user_id", userId)
        .select("*")
        .maybeSingle();
      if (error) throw permissionError(error, "update this KRA");
      if (!data) throw new Error("KRA not found or not yours");
      return data;
    },
  },
  {
    name: "delete_kra",
    description: "Delete one of your own KRAs.",
    inputSchema: objectSchema({ kra_id: { type: "string" } }, ["kra_id"]),
    handler: async ({ client, userId }, args) => {
      const { data, error } = await client
        .from("kras")
        .delete()
        .eq("id", String(args.kra_id))
        .eq("user_id", userId)
        .select("id");
      if (error) throw permissionError(error, "delete this KRA");
      if (!data || data.length === 0) throw new Error("KRA not found or not yours");
      return { deleted: true, kra_id: args.kra_id };
    },
  },
  // ── KPIs (your own; user_id = caller) ─────────────────────────────────────
  {
    name: "create_kpi",
    description: "Create a KPI for yourself, optionally linked to one of your KRAs.",
    inputSchema: objectSchema(
      {
        title: { type: "string" },
        metric: { type: "string", description: "What is measured." },
        target_value: { type: "number", description: "Default 100." },
        current_value: { type: "number", description: "Default 0." },
        unit: { type: "string" },
        period: { type: "string", description: "Default 'monthly'." },
        kra_id: { type: "string", description: "Optional parent KRA." },
      },
      ["title"],
    ),
    handler: async ({ client, userId }, args) => {
      const { data, error } = await client
        .from("kpis")
        .insert({
          user_id: userId,
          title: String(args.title),
          metric: args.metric ? String(args.metric) : null,
          target_value: args.target_value !== undefined ? Number(args.target_value) : 100,
          current_value: args.current_value !== undefined ? Number(args.current_value) : 0,
          unit: args.unit ? String(args.unit) : null,
          period: args.period ? String(args.period) : "monthly",
          kra_id: args.kra_id ? String(args.kra_id) : null,
        })
        .select("*")
        .single();
      if (error) throw permissionError(error, "create a KPI");
      return data;
    },
  },
  {
    name: "update_kpi",
    description: "Update one of your own KPIs (e.g. progress via current_value).",
    inputSchema: objectSchema(
      {
        kpi_id: { type: "string" },
        title: { type: "string" },
        metric: { type: "string" },
        status: { type: "string" },
        current_value: { type: "number" },
        target_value: { type: "number" },
        unit: { type: "string" },
      },
      ["kpi_id"],
    ),
    handler: async ({ client, userId }, args) => {
      const patch: Record<string, unknown> = {};
      if (args.title !== undefined) patch.title = String(args.title);
      if (args.metric !== undefined) patch.metric = String(args.metric) || null;
      if (args.status !== undefined) patch.status = String(args.status);
      if (args.current_value !== undefined) patch.current_value = Number(args.current_value);
      if (args.target_value !== undefined) patch.target_value = Number(args.target_value);
      if (args.unit !== undefined) patch.unit = String(args.unit) || null;
      const { data, error } = await client
        .from("kpis")
        .update(patch)
        .eq("id", String(args.kpi_id))
        .eq("user_id", userId)
        .select("*")
        .maybeSingle();
      if (error) throw permissionError(error, "update this KPI");
      if (!data) throw new Error("KPI not found or not yours");
      return data;
    },
  },
  {
    name: "delete_kpi",
    description: "Delete one of your own KPIs.",
    inputSchema: objectSchema({ kpi_id: { type: "string" } }, ["kpi_id"]),
    handler: async ({ client, userId }, args) => {
      const { data, error } = await client
        .from("kpis")
        .delete()
        .eq("id", String(args.kpi_id))
        .eq("user_id", userId)
        .select("id");
      if (error) throw permissionError(error, "delete this KPI");
      if (!data || data.length === 0) throw new Error("KPI not found or not yours");
      return { deleted: true, kpi_id: args.kpi_id };
    },
  },
];

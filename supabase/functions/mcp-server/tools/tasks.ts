import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type McpTool, objectSchema } from "./types.ts";
import { assigneeIdsForCaller } from "./assign.ts";
import { resolveProjectRef } from "./projects.ts";
import {
  allowedStatusesForTask,
  assertCanAssignUsers,
  assertCanViewTask,
  assertDepartmentInScope,
  canDeleteTask,
  canEditTaskMetadata,
  canViewTask,
  fetchScopedTaskIds,
  fetchTaskForRbac,
  resolveTaskDepartmentId,
  type McpAccessContext,
} from "./rbac.ts";

const STATUSES = ["todo", "in_progress", "pending_review", "in_review", "done", "blocked"];
const PRIORITY_INPUT_ENUM = ["P0", "P1", "P2", "P3", "urgent", "critical", "high", "medium", "low"];

function normalizeDbPriority(raw: unknown): string | null {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "p0" || s === "urgent" || s === "critical") return "urgent";
  if (s === "p1" || s === "high") return "high";
  if (s === "p2" || s === "medium") return "medium";
  if (s === "p3" || s === "low") return "low";
  return null;
}

const EMBED = `
  id, title, description, status, priority, due_date, start_date,
  department_id, project_id, section_id, created_by, completed_at, created_at,
  blocked_by, depends_on,
  departments ( id, name ),
  task_assignees ( user_id, profiles ( id, name ) ),
  task_subtasks ( id, title, completed, position )
`.replace(/\s+/g, " ").trim();

const EMBED_FALLBACKS = [
  EMBED,
  `
  id, title, description, status, priority, due_date, start_date,
  department_id, project_id, created_by, completed_at, created_at,
  blocked_by, depends_on,
  departments ( id, name ),
  task_assignees ( user_id ),
  task_subtasks ( id, title, completed, position )
`.replace(/\s+/g, " ").trim(),
  `
  id, title, description, status, priority, due_date, start_date,
  department_id, created_by, completed_at, created_at,
  departments ( id, name ),
  task_assignees ( user_id ),
  task_subtasks ( id, title, completed, position )
`.replace(/\s+/g, " ").trim(),
];

function mapRow(
  t: Record<string, unknown>,
  access?: McpAccessContext,
  creatorNameById?: Map<string, string>,
) {
  const dept = t.departments as { name?: string } | null;
  const rawAssignees =
    (t.task_assignees as { user_id: string; profiles?: { name?: string } | null }[]) || [];
  const assignees = rawAssignees
    .filter((a) => !access?.isMember || a.user_id === access.userId)
    .map((a) => ({
      user_id: a.user_id,
      name: a.profiles?.name || "Unknown",
    }));
  const subs = (t.task_subtasks as { completed?: boolean }[]) || [];
  const createdById = (t.created_by as string | null) ?? null;
  const creatorName = createdById ? creatorNameById?.get(createdById) ?? null : null;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    due_date: t.due_date,
    start_date: t.start_date,
    department: dept?.name ?? null,
    department_id: t.department_id,
    project_id: t.project_id ?? null,
    section_id: t.section_id ?? null,
    assignees,
    created_by: createdById,
    assigned_by: createdById ? { user_id: createdById, name: creatorName || "Unknown" } : null,
    created_at: t.created_at,
    completed_at: t.completed_at,
    blocked_by: (t.blocked_by as string[]) || [],
    depends_on: (t.depends_on as string[]) || [],
    subtasks_done: subs.filter((s) => s.completed).length,
    subtasks_total: subs.length,
  };
}

async function listEmbedded(
  client: SupabaseClient,
  access: McpAccessContext,
  apply: (q: ReturnType<SupabaseClient["from"]>) => ReturnType<SupabaseClient["from"]>,
  fetchLimit: number,
  pagination?: { offset: number; limit: number },
) {
  let data: unknown = null;
  let error: { message: string } | null = null;

  for (const select of EMBED_FALLBACKS) {
    // deno-lint-ignore no-explicit-any
    let q: any = client.from("tasks").select(select).order("created_at", { ascending: false }).limit(fetchLimit);
    q = apply(q);
    ({ data, error } = await q);
    if (!error) break;
    if (!/could not find|does not exist|PGRST200|42703|relationship/i.test(error.message)) break;
  }
  if (error) throw new Error(error.message);

  let rows = ((data || []) as Record<string, unknown>[]).filter((r) =>
    canViewTask(access, {
      id: String(r.id),
      department_id: (r.department_id as string | null) ?? null,
      project_id: (r.project_id as string | null) ?? null,
      created_by: (r.created_by as string | null) ?? null,
      task_assignees: (r.task_assignees as Array<{ user_id: string }>) || [],
    }),
  );

  if (pagination) {
    rows = rows.slice(pagination.offset, pagination.offset + pagination.limit);
  }

  // Resolve any missing assignee names and task creator ("assigned_by") names in one batched query.
  const lookupIds = new Set<string>();
  for (const r of rows) {
    if (r.created_by) lookupIds.add(String(r.created_by));
    for (const a of (r.task_assignees as { user_id: string; profiles?: { name?: string } | null }[]) || []) {
      if (!a.profiles?.name && (!access.isMember || a.user_id === access.userId)) {
        lookupIds.add(a.user_id);
      }
    }
  }
  const byId = new Map<string, string>();
  if (lookupIds.size > 0) {
    const { data: profiles } = await client
      .from("profiles")
      .select("id, name")
      .in("id", [...lookupIds]);
    for (const p of profiles || []) {
      byId.set(p.id, p.name);
    }
    for (const r of rows) {
      r.task_assignees = ((r.task_assignees as { user_id: string; profiles?: { name?: string } | null }[]) || []).map(
        (a) => ({
          user_id: a.user_id,
          profiles: a.profiles?.name
            ? a.profiles
            : { id: a.user_id, name: byId.get(a.user_id) || "Unknown" },
        }),
      );
    }
  }

  return rows.map((r) => mapRow(r, access, byId));
}

export const taskTools: McpTool[] = [
  {
    name: "list_tasks",
    description:
      "List tasks strictly scoped by your role (Admin/MD: all org tasks; Department Manager: managed department(s) tasks; Team Member: ONLY your own assigned or created tasks). Paginated (default 50, max 100).",
    inputSchema: objectSchema({
      status: { type: "string", enum: STATUSES, description: "Filter by task status." },
      priority: { type: "string", enum: PRIORITY_INPUT_ENUM, description: "Filter by priority (P0/urgent, P1/high, P2/medium, P3/low)." },
      department_id: { type: "string", description: "Filter by department UUID (must be within your role scope)." },
      project_id: { type: "string", description: "Filter by project UUID." },
      project_identifier: { type: "string", description: "Filter by short project key (e.g. OPS)." },
      limit: { type: "number", description: "Max rows (default 50, max 100)." },
      offset: { type: "number", description: "Offset for pagination (default 0)." },
    }),
    handler: async ({ client, access }, args) => {
      const limit = Math.min(Math.max(1, Number(args.limit) || 50), 100);
      const offset = Math.max(0, Number(args.offset) || 0);
      const requestedDept = args.department_id ? String(args.department_id).trim() : null;
      if (requestedDept) {
        assertDepartmentInScope(access, requestedDept, "list tasks in this department");
      }

      let resolvedProjectId = args.project_id ? String(args.project_id).trim() : null;
      if (resolvedProjectId || args.project_identifier) {
        const proj = await resolveProjectRef(
          client,
          { project_id: resolvedProjectId || undefined, project_identifier: args.project_identifier },
          access,
        );
        resolvedProjectId = String(proj.id);
      }

      const normP = normalizeDbPriority(args.priority);
      const applyFilters = (q: ReturnType<SupabaseClient["from"]>) => {
        // deno-lint-ignore no-explicit-any
        let qq: any = q;
        if (args.status) qq = qq.eq("status", String(args.status));
        if (normP) qq = qq.eq("priority", normP);
        if (requestedDept) qq = qq.eq("department_id", requestedDept);
        if (resolvedProjectId) qq = qq.eq("project_id", resolvedProjectId);
        return qq;
      };

      if (access.hasFullAccess || access.isHR) {
        return listEmbedded(
          client,
          access,
          (q) => applyFilters(q).range(offset, offset + limit - 1),
          limit,
        );
      }

      // Resolve the complete visible task ID set for Managers and Team Members at the SQL layer
      // so pagination covers 100% of their accessible tasks without silent truncation.
      const scopedIds = await fetchScopedTaskIds(client, access);
      if (!scopedIds || scopedIds.length === 0) return [];

      // Chunk IN(...) queries to stay well within PostgREST URL limits, apply SQL filters,
      // sort deterministically by created_at DESC, then paginate cleanly.
      const CHUNK = 200;
      const matchingMeta: Array<{ id: string; created_at: string }> = [];
      for (let i = 0; i < scopedIds.length; i += CHUNK) {
        const slice = scopedIds.slice(i, i + CHUNK);
        // deno-lint-ignore no-explicit-any
        let q: any = client.from("tasks").select("id, created_at").in("id", slice);
        q = applyFilters(q);
        const { data, error } = await q;
        if (error) throw new Error(error.message);
        for (const row of (data || []) as Array<{ id: string; created_at: string }>) {
          matchingMeta.push(row);
        }
      }

      matchingMeta.sort((a, b) =>
        String(b.created_at || "").localeCompare(String(a.created_at || "")),
      );
      const pageIds = matchingMeta.slice(offset, offset + limit).map((r) => r.id);
      if (pageIds.length === 0) return [];

      return listEmbedded(
        client,
        access,
        (q) => q.in("id", pageIds),
        pageIds.length,
      );
    },
  },
  {
    name: "list_my_tasks",
    description: "List tasks assigned to the current user.",
    inputSchema: objectSchema({
      include_done: { type: "boolean", description: "Include completed tasks (default false)." },
      limit: { type: "number", description: "Max rows (default 50, max 100)." },
    }),
    handler: async ({ client, userId, access }, args) => {
      const { data: mine, error: aErr } = await client
        .from("task_assignees").select("task_id").eq("user_id", userId);
      if (aErr) throw new Error(aErr.message);
      const ids = (mine || []).map((m) => m.task_id);
      if (ids.length === 0) return [];
      const limit = Math.min(Math.max(1, Number(args.limit) || 50), 100);
      return listEmbedded(
        client,
        access,
        (q) => {
          // deno-lint-ignore no-explicit-any
          let qq: any = q.in("id", ids).order("due_date", { ascending: true, nullsFirst: false });
          if (!args.include_done) qq = qq.neq("status", "done");
          return qq.limit(limit);
        },
        limit,
      );
    },
  },
  {
    name: "get_task",
    description: "Get a single task by id (strictly verified against your role) with its assignees and subtasks.",
    inputSchema: objectSchema({ task_id: { type: "string" } }, ["task_id"]),
    handler: async ({ client, access }, args) => {
      const taskId = String(args.task_id);
      const existing = await fetchTaskForRbac(client, taskId);
      assertCanViewTask(access, existing);

      const rows = await listEmbedded(
        client,
        access,
        (q) => q.eq("id", taskId).limit(1),
        1,
      );
      if (!rows[0]) throw new Error("Task not found or not accessible under your role.");
      const { data: subs } = await client
        .from("task_subtasks").select("id, title, completed, position")
        .eq("task_id", taskId).order("position");
      return {
        ...rows[0],
        allowed_statuses: existing ? allowedStatusesForTask(access, existing) : STATUSES,
        subtasks: subs || [],
      };
    },
  },
  {
    name: "create_task",
    description:
      "Create a task scoped by your role (Admin/MD: any org dept/assignee; Department Manager: managed department(s) & department team; Team Member: self-assigned in own department only).",
    inputSchema: objectSchema(
      {
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: STATUSES, description: "Default 'todo'." },
        priority: { type: "string", enum: PRIORITY_INPUT_ENUM, description: "Default 'medium' (accepts P0–P3 or urgent/high/medium/low)." },
        due_date: { type: "string", description: "ISO date (YYYY-MM-DD)." },
        estimated_hours: { type: "number", description: "Optional estimated hours." },
        department_id: {
          type: "string",
          description: "Department UUID (must be within your role scope). Defaults to your department.",
        },
        project_id: { type: "string", description: "Project UUID to attach this task to." },
        project_identifier: { type: "string", description: "Short project key (e.g. OPS) alternative to project_id." },
        section_id: { type: "string", description: "Optional project section UUID inside the target project." },
        assignee_ids: {
          type: "array",
          items: { type: "string" },
          description: "User UUIDs to assign (defaults to you; constrained by your role).",
        },
        blocked_by: {
          type: "array",
          items: { type: "string" },
          description: "Task UUIDs that block this task.",
        },
        depends_on: {
          type: "array",
          items: { type: "string" },
          description: "Task UUIDs this task depends on.",
        },
      },
      ["title"],
    ),
    handler: async ({ client, userId, organizationId, access }, args) => {
      const title = String(args.title || "").trim();
      if (!title) throw new Error("Title is required");

      const assigneeIds = assigneeIdsForCaller(userId, args.assignee_ids);
      assertCanAssignUsers(access, assigneeIds);

      const { data: profile } = await client
        .from("profiles").select("department_id, organization_id").eq("id", userId).maybeSingle();
      const status = STATUSES.includes(String(args.status || "")) ? String(args.status) : "todo";
      const priority = normalizeDbPriority(args.priority) || "medium";
      const orgId = profile?.organization_id ?? organizationId ?? access.organizationId ?? null;

      let projectId: string | null = null;
      let projectDepartmentId: string | null = null;
      if (args.project_id || args.project_identifier) {
        const proj = await resolveProjectRef(
          client,
          { project_id: args.project_id, project_identifier: args.project_identifier },
          access,
        );
        if (orgId && proj.organization_id && proj.organization_id !== orgId) {
          throw new Error("Project is not in your organization");
        }
        projectId = String(proj.id);
        projectDepartmentId = (proj.department_id as string | null) ?? null;
      }

      let sectionId: string | null = null;
      if (args.section_id) {
        const requestedSection = String(args.section_id).trim();
        const { data: sec, error: secErr } = await client
          .from("project_sections")
          .select("id, project_id")
          .eq("id", requestedSection)
          .maybeSingle();
        if (secErr) throw new Error(secErr.message);
        if (!sec) throw new Error("Project section not found or not accessible");
        if (projectId && sec.project_id !== projectId) {
          throw new Error("Section does not belong to the specified project");
        }
        if (!projectId) {
          const secProj = await resolveProjectRef(client, { project_id: sec.project_id }, access);
          projectId = String(secProj.id);
          projectDepartmentId = (secProj.department_id as string | null) ?? null;
        }
        sectionId = sec.id;
      }

      const resolvedDeptId = resolveTaskDepartmentId(
        access,
        args.department_id ? String(args.department_id).trim() : null,
        projectDepartmentId ?? profile?.department_id ?? null,
      );

      const insertRow: Record<string, unknown> = {
        title,
        description: args.description ? String(args.description) : null,
        status,
        priority,
        due_date: args.due_date ? String(args.due_date) : null,
        department_id: resolvedDeptId,
        organization_id: orgId,
        created_by: userId,
        blocked_by: Array.isArray(args.blocked_by) ? args.blocked_by.map(String) : [],
        depends_on: Array.isArray(args.depends_on) ? args.depends_on.map(String) : [],
      };
      if (projectId) insertRow.project_id = projectId;
      if (sectionId) insertRow.section_id = sectionId;
      if (typeof args.estimated_hours === "number" && Number.isFinite(args.estimated_hours) && args.estimated_hours >= 0) {
        insertRow.estimated_hours = args.estimated_hours;
      }

      let res = await client
        .from("tasks")
        .insert(insertRow)
        .select("id, title, status, priority, due_date, department_id, project_id, section_id, created_at")
        .maybeSingle();
      if (res.error && /estimated_hours|section_id|42703|PGRST204/i.test(res.error.message)) {
        const { estimated_hours: _eh, section_id: _sid, ...legacyRow } = insertRow;
        res = await client
          .from("tasks")
          .insert(legacyRow)
          .select("id, title, status, priority, due_date, department_id, project_id, created_at")
          .maybeSingle();
      }
      if (res.error) throw new Error(res.error.message);
      if (!res.data) throw new Error("Task creation failed");

      const { error: aErr } = await client
        .from("task_assignees")
        .insert(assigneeIds.map((uid) => ({ task_id: res.data.id, user_id: uid })));
      if (aErr) throw new Error(aErr.message);
      return { ...res.data, assignee_ids: assigneeIds };
    },
  },
  {
    name: "create_project_task",
    description:
      "Create a task directly inside an accessible project using project_id or project_identifier. Automatically enforces role-based assignment & department boundaries.",
    inputSchema: objectSchema(
      {
        project_id: { type: "string", description: "Target Project UUID." },
        project_identifier: { type: "string", description: "Target short project key (e.g. OPS) if project_id is omitted." },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: STATUSES, description: "Default 'todo'." },
        priority: { type: "string", enum: PRIORITY_INPUT_ENUM, description: "P0–P3 or urgent/high/medium/low." },
        due_date: { type: "string", description: "ISO date (YYYY-MM-DD)." },
        section_id: { type: "string", description: "Optional section UUID inside the project." },
        estimated_hours: { type: "number" },
        assignee_ids: { type: "array", items: { type: "string" } },
      },
      ["title"],
    ),
    handler: async (ctx, args) => {
      if (!args.project_id && !args.project_identifier) {
        throw new Error("Provide project_id or project_identifier");
      }
      const createTool = taskTools.find((t) => t.name === "create_task");
      if (!createTool) throw new Error("create_task handler unavailable");
      return createTool.handler(ctx, args);
    },
  },
  {
    name: "update_task",
    description:
      "Update fields on an existing task permitted by your role. Assignees who are not the creator or manager may only update status (respecting review rules).",
    inputSchema: objectSchema(
      {
        task_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: STATUSES },
        priority: { type: "string", enum: PRIORITY_INPUT_ENUM },
        due_date: { type: "string" },
        project_id: { type: "string", description: "Project UUID, or empty string to clear." },
        blocked_by: { type: "array", items: { type: "string" } },
        depends_on: { type: "array", items: { type: "string" } },
      },
      ["task_id"],
    ),
    handler: async ({ client, access }, args) => {
      const taskId = String(args.task_id);
      const existing = await fetchTaskForRbac(client, taskId);
      assertCanViewTask(access, existing);
      if (!existing) throw new Error("Task not found or not accessible under your role.");

      const wantsMetadataChange =
        args.title != null ||
        args.description != null ||
        args.priority != null ||
        args.due_date != null ||
        args.project_id != null ||
        Array.isArray(args.blocked_by) ||
        Array.isArray(args.depends_on);

      if (wantsMetadataChange && !canEditTaskMetadata(access, existing)) {
        throw new Error(
          `Access denied: your role (${access.primaryRoleLabel}) can only update status on tasks assigned to you, not edit task metadata. Only the creator, Department Manager, HR, or Admin/MD can edit metadata.`,
        );
      }

      const patch: Record<string, unknown> = {};
      if (args.title != null) patch.title = String(args.title).trim();
      if (args.description != null) patch.description = String(args.description);
      if (args.status != null && STATUSES.includes(String(args.status))) {
        const nextStatus = String(args.status);
        const allowed = allowedStatusesForTask(access, existing);
        if (!allowed.includes(nextStatus)) {
          throw new Error(
            `Access denied: status "${nextStatus}" is not permitted for your role on this task. Allowed statuses: ${allowed.join(", ") || "none"}.`,
          );
        }
        patch.status = nextStatus;
        if (nextStatus === "done") patch.completed_at = new Date().toISOString();
        else if (existing.status === "done") patch.completed_at = null;
      }
      const normPatchPriority = normalizeDbPriority(args.priority);
      if (args.priority != null && normPatchPriority) patch.priority = normPatchPriority;
      if (args.due_date != null) patch.due_date = String(args.due_date);
      if (args.project_id != null) {
        const nextProj = String(args.project_id).trim();
        if (nextProj) {
          await resolveProjectRef(client, { project_id: nextProj }, access);
          patch.project_id = nextProj;
        } else {
          patch.project_id = null;
        }
      }
      if (Array.isArray(args.blocked_by)) patch.blocked_by = args.blocked_by.map(String);
      if (Array.isArray(args.depends_on)) patch.depends_on = args.depends_on.map(String);
      if (Object.keys(patch).length === 0) throw new Error("No fields to update");

      const { data, error } = await client
        .from("tasks").update(patch).eq("id", taskId).select("*").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Task not found or not editable");
      return data;
    },
  },
  {
    name: "complete_task",
    description: "Mark an accessible task as done (enforces role & review permissions).",
    inputSchema: objectSchema({ task_id: { type: "string" } }, ["task_id"]),
    handler: async ({ client, access }, args) => {
      const taskId = String(args.task_id);
      const existing = await fetchTaskForRbac(client, taskId);
      assertCanViewTask(access, existing);
      if (!existing) throw new Error("Task not found or not accessible under your role.");

      const allowed = allowedStatusesForTask(access, existing);
      if (!allowed.includes("done")) {
        throw new Error(
          existing.requires_review
            ? "This task requires review before completion. Move it to 'pending_review' using update_task instead."
            : "Access denied: your role does not permit completing this task.",
        );
      }

      const { data, error } = await client
        .from("tasks")
        .update({ status: "done", completed_at: new Date().toISOString() })
        .eq("id", taskId).select("id, title, status").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Task not found or not editable");
      return data;
    },
  },
  {
    name: "delete_task",
    description:
      "Delete a task (only the creator or an Admin/Managing Director may delete). Dependency arrays on other tasks are scrubbed automatically by a database trigger.",
    inputSchema: objectSchema({ task_id: { type: "string" } }, ["task_id"]),
    handler: async ({ client, access }, args) => {
      const taskId = String(args.task_id);
      const existing = await fetchTaskForRbac(client, taskId);
      assertCanViewTask(access, existing);
      if (!existing || !canDeleteTask(access, existing)) {
        throw new Error(
          "Access denied: only the task creator or an Admin/Managing Director can delete this task.",
        );
      }

      const { data, error } = await client
        .from("tasks")
        .delete()
        .eq("id", taskId)
        .select("id");
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) {
        throw new Error("Task not found or you do not have permission to delete it");
      }
      return { deleted: true, task_id: taskId };
    },
  },
  {
    name: "add_subtask",
    description: "Add a subtask to an accessible task.",
    inputSchema: objectSchema(
      { task_id: { type: "string" }, title: { type: "string" } },
      ["task_id", "title"],
    ),
    handler: async ({ client, access }, args) => {
      const taskId = String(args.task_id);
      const existing = await fetchTaskForRbac(client, taskId);
      assertCanViewTask(access, existing);

      const { data: last } = await client
        .from("task_subtasks").select("position").eq("task_id", taskId)
        .order("position", { ascending: false }).limit(1).maybeSingle();
      const position = (last?.position ?? -1) + 1;
      const { data, error } = await client
        .from("task_subtasks")
        .insert({
          task_id: taskId,
          title: String(args.title).trim(),
          position,
          completed: false,
        })
        .select("id, title, completed, position")
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  },
  {
    name: "toggle_subtask",
    description: "Mark a subtask completed or not (requires access to the parent task).",
    inputSchema: objectSchema(
      { subtask_id: { type: "string" }, completed: { type: "boolean" } },
      ["subtask_id", "completed"],
    ),
    handler: async ({ client, access }, args) => {
      const subtaskId = String(args.subtask_id);
      const { data: sub, error: subErr } = await client
        .from("task_subtasks")
        .select("id, task_id")
        .eq("id", subtaskId)
        .maybeSingle();
      if (subErr) throw new Error(subErr.message);
      if (!sub) throw new Error("Subtask not found");

      const parentTask = await fetchTaskForRbac(client, sub.task_id);
      assertCanViewTask(access, parentTask);

      const { data, error } = await client
        .from("task_subtasks").update({ completed: Boolean(args.completed) })
        .eq("id", subtaskId).select("id, title, completed").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Subtask not found");
      return data;
    },
  },
];

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type McpTool, objectSchema } from "./types.ts";
import {
  canDeleteProject,
  canDeleteTask,
  canManageProject,
  canViewProject,
  canViewTask,
  canViewWorkflow,
  fetchAccessibleTaskProjectIds,
  resolveProjectDepartmentId,
  type McpAccessContext,
  type ProjectLike,
} from "./rbac.ts";

const PRIORITY_INPUT_ENUM = ["P0", "P1", "P2", "P3", "urgent", "critical", "high", "medium", "low"];
const STATUSES = ["todo", "in_progress", "pending_review", "in_review", "done", "blocked"];

function normalizeDbPriority(raw: unknown): string | null {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "p0" || s === "urgent" || s === "critical") return "urgent";
  if (s === "p1" || s === "high") return "high";
  if (s === "p2" || s === "medium") return "medium";
  if (s === "p3" || s === "low") return "low";
  return null;
}

function dbPriorityToTier(raw: unknown): "P0" | "P1" | "P2" | "P3" {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "urgent" || s === "critical" || s === "p0") return "P0";
  if (s === "high" || s === "p1") return "P1";
  if (s === "low" || s === "p3") return "P3";
  return "P2";
}

function deriveProjectKey(name: string, explicit?: string | null): string {
  const cleaned = String(explicit || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5);
  if (cleaned.length >= 2) return cleaned;
  const words = String(name || "")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "TFP";
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  const initials = words.map((w) => w[0]).join("").toUpperCase();
  if (initials.length >= 3) return initials.slice(0, 4);
  return (words[0].slice(0, 2) + words[1].slice(0, 1)).toUpperCase();
}

function enrichProjectRow(row: Record<string, unknown>) {
  const id = String(row.id || "");
  const name = String(row.name || "");
  const identifier = deriveProjectKey(name, row.identifier as string | null | undefined);
  return {
    ...row,
    project_id: id,
    identifier,
    mcp_reference: {
      project_id: id,
      project_identifier: identifier,
    },
  };
}

function toProjectLike(row: Record<string, unknown>): ProjectLike {
  return {
    id: String(row.id || ""),
    organization_id: (row.organization_id as string | null) ?? null,
    department_id: (row.department_id as string | null) ?? null,
    created_by: (row.created_by as string | null) ?? null,
    lead_id: (row.lead_id as string | null) ?? null,
  };
}

/**
 * Resolve a project by project_id (UUID), project_identifier (e.g. OPS), or project_name,
 * strictly verifying RBAC visibility when `access` is provided so inaccessible projects
 * are never leaked even in ambiguity errors.
 */
export async function resolveProjectRef(
  client: SupabaseClient,
  args: Record<string, unknown>,
  access?: McpAccessContext,
): Promise<Record<string, unknown>> {
  const projectId = String(args.project_id || "").trim();
  const projectIdentifier = String(args.project_identifier || "").trim().toUpperCase();
  const projectName = String(args.project_name || "").trim();

  const accessibleTaskProjectIds = access
    ? await fetchAccessibleTaskProjectIds(client, access)
    : undefined;

  const filterVisible = (rows: Record<string, unknown>[]) =>
    access
      ? rows.filter((r) => canViewProject(access, toProjectLike(r), accessibleTaskProjectIds))
      : rows;

  if (projectId) {
    const { data, error } = await client
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error(`Project not found or not accessible: ${projectId}`);
    const row = data as Record<string, unknown>;
    if (access && !canViewProject(access, toProjectLike(row), accessibleTaskProjectIds)) {
      throw new Error(`Project not found or not accessible under your role: ${projectId}`);
    }
    return row;
  }

  if (projectIdentifier) {
    const { data, error } = await client
      .from("projects")
      .select("*")
      .ilike("identifier", projectIdentifier)
      .limit(20);
    if (!error && data) {
      const visible = filterVisible(data as Record<string, unknown>[]);
      if (visible.length > 1) {
        const options = visible.slice(0, 4).map((r) => `${r.name} (${r.id})`).join(", ");
        throw new Error(
          `Multiple projects match identifier "${projectIdentifier}": ${options}. Pass an exact project_id instead.`,
        );
      }
      if (visible.length === 1) return visible[0];
    }
    if (error && !/identifier|42703/i.test(error.message)) {
      throw new Error(error.message);
    }

    const { data: allRows, error: allErr } = await client
      .from("projects")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (allErr) throw new Error(allErr.message);
    const visibleAll = filterVisible((allRows || []) as Record<string, unknown>[]);
    const matches = visibleAll.filter(
      (r) =>
        deriveProjectKey(String(r.name || ""), r.identifier as string | null | undefined) ===
        projectIdentifier,
    );
    if (matches.length > 1) {
      const options = matches.slice(0, 4).map((r) => `${r.name} (${r.id})`).join(", ");
      throw new Error(
        `Multiple projects match identifier "${projectIdentifier}": ${options}. Pass an exact project_id instead.`,
      );
    }
    if (matches.length === 1) return matches[0];
    throw new Error(`Project not found or not accessible for identifier: ${projectIdentifier}`);
  }

  if (projectName) {
    const { data, error } = await client
      .from("projects")
      .select("*")
      .ilike("name", projectName)
      .limit(20);
    if (error) throw new Error(error.message);
    const exactVisible = filterVisible((data || []) as Record<string, unknown>[]);
    if (exactVisible.length > 1) {
      const options = exactVisible.slice(0, 4).map((r) => `${r.name} (${r.id})`).join(", ");
      throw new Error(`Multiple projects match name "${projectName}": ${options}. Pass an exact project_id instead.`);
    }
    if (exactVisible.length === 1) return exactVisible[0];

    const { data: fuzzy, error: fuzzyErr } = await client
      .from("projects")
      .select("*")
      .ilike("name", `%${projectName}%`)
      .limit(20);
    if (fuzzyErr) throw new Error(fuzzyErr.message);
    const fuzzyVisible = filterVisible((fuzzy || []) as Record<string, unknown>[]);
    if (fuzzyVisible.length > 1) {
      const options = fuzzyVisible.slice(0, 4).map((r) => `${r.name} (${r.id})`).join(", ");
      throw new Error(`Multiple projects match "${projectName}": ${options}. Pass an exact project_id instead.`);
    }
    if (fuzzyVisible.length === 1) return fuzzyVisible[0];
    throw new Error(`Project not found or not accessible matching name: ${projectName}`);
  }

  throw new Error("Provide project_id, project_identifier, or project_name");
}

async function fetchProjectTasksWithDetails(
  client: SupabaseClient,
  projectId: string,
  access: McpAccessContext,
  options: {
    status?: string;
    priority?: string;
    section_id?: string;
    include_done?: boolean;
    limit?: number;
  } = {},
) {
  const limit = Math.min(Math.max(1, Number(options.limit) || 150), 250);
  const queryLimit = access.hasFullAccess || access.isHR ? limit : 500;
  const selects = [
    "id, title, description, status, priority, due_date, start_date, section_id, department_id, estimated_hours, logged_hours, created_by, completed_at, created_at, task_assignees ( user_id, profiles ( id, name ) )",
    "id, title, description, status, priority, due_date, start_date, section_id, department_id, created_by, completed_at, created_at, task_assignees ( user_id )",
    "id, title, description, status, priority, due_date, start_date, department_id, created_by, completed_at, created_at",
  ];

  let rows: Record<string, unknown>[] = [];
  let lastError: { message: string } | null = null;
  for (const select of selects) {
    // deno-lint-ignore no-explicit-any
    let q: any = client
      .from("tasks")
      .select(select)
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(queryLimit);
    if (options.status && STATUSES.includes(options.status)) {
      q = q.eq("status", options.status);
    }
    if (options.include_done === false) {
      q = q.neq("status", "done");
    }
    const normP = normalizeDbPriority(options.priority);
    if (normP) q = q.eq("priority", normP);
    if (options.section_id) q = q.eq("section_id", options.section_id);
    const { data, error } = await q;
    if (!error) {
      rows = (data || []) as Record<string, unknown>[];
      lastError = null;
      break;
    }
    lastError = error;
    if (!/could not find|does not exist|PGRST200|42703|relationship/i.test(error.message)) break;
  }
  if (lastError) throw new Error(lastError.message);

  // If task_assignees weren't embedded in fallback #3, resolve them before RBAC filtering.
  const missingAssignees = rows.some((r) => r.task_assignees === undefined);
  if (missingAssignees && rows.length > 0) {
    const taskIds = rows.map((r) => String(r.id));
    const { data: asg } = await client
      .from("task_assignees")
      .select("task_id, user_id")
      .in("task_id", taskIds);
    const byTask = new Map<string, Array<{ user_id: string }>>();
    for (const a of asg || []) {
      const list = byTask.get(a.task_id) || [];
      list.push({ user_id: a.user_id });
      byTask.set(a.task_id, list);
    }
    for (const r of rows) {
      r.task_assignees = byTask.get(String(r.id)) || [];
    }
  }

  // Enforce exact RBAC visibility on every project task BEFORE resolving profile names.
  const visibleRows = rows
    .filter((row) =>
      canViewTask(access, {
        id: String(row.id),
        department_id: (row.department_id as string | null) ?? null,
        project_id: projectId,
        created_by: (row.created_by as string | null) ?? null,
        task_assignees: (row.task_assignees as Array<{ user_id: string }>) || [],
      }),
    )
    .slice(0, limit);

  const missingProfileIds = new Set<string>();
  for (const row of visibleRows) {
    if (row.created_by) missingProfileIds.add(String(row.created_by));
    const rawAssignees = (row.task_assignees as { user_id: string; profiles?: { name?: string } | null }[]) || [];
    for (const a of rawAssignees) {
      if (!a.profiles?.name && a.user_id) missingProfileIds.add(a.user_id);
    }
  }
  const profileNameById = new Map<string, string>();
  if (missingProfileIds.size > 0) {
    const { data: profiles } = await client
      .from("profiles")
      .select("id, name")
      .in("id", [...missingProfileIds]);
    for (const p of profiles || []) {
      profileNameById.set(p.id, p.name);
    }
  }

  return visibleRows.map((row) => {
    const rawAssignees = (row.task_assignees as { user_id: string; profiles?: { name?: string } | null }[]) || [];
    const assignees = rawAssignees
      .filter((a) => !access.isMember || a.user_id === access.userId)
      .map((a) => ({
        user_id: a.user_id,
        name: a.profiles?.name || profileNameById.get(a.user_id) || "Unknown",
      }));
    const createdBy = (row.created_by as string | null) ?? null;
    return {
      id: String(row.id),
      title: String(row.title || ""),
      description: (row.description as string | null) ?? null,
      status: String(row.status || "todo"),
      priority: String(row.priority || "medium"),
      priority_tier: dbPriorityToTier(row.priority),
      due_date: (row.due_date as string | null) ?? null,
      start_date: (row.start_date as string | null) ?? null,
      section_id: (row.section_id as string | null) ?? null,
      department_id: (row.department_id as string | null) ?? null,
      estimated_hours: typeof row.estimated_hours === "number" ? row.estimated_hours : null,
      logged_hours: typeof row.logged_hours === "number" ? row.logged_hours : null,
      created_by: createdBy,
      assigned_by: createdBy
        ? { user_id: createdBy, name: profileNameById.get(createdBy) || "Unknown" }
        : null,
      completed_at: (row.completed_at as string | null) ?? null,
      created_at: (row.created_at as string | null) ?? null,
      assignees,
    };
  });
}

async function fetchVisibleProjectWorkflows(
  client: SupabaseClient,
  projectId: string,
  access: McpAccessContext,
) {
  const { data, error } = await client
    .from("workflows")
    .select("id, title, status, priority, current_stage_position, outcome_label, raised_by, raised_by_department_id")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  if (error || !data || data.length === 0) return [];
  if (access.hasFullAccess || access.isHR) return data;

  const wfIds = data.map((w) => w.id);
  const { data: stages } = await client
    .from("workflow_stages")
    .select("workflow_id, assignee_user_id")
    .in("workflow_id", wfIds);
  const assigneesByWf = new Map<string, string[]>();
  for (const s of stages || []) {
    if (!s.assignee_user_id) continue;
    const list = assigneesByWf.get(s.workflow_id) || [];
    list.push(s.assignee_user_id);
    assigneesByWf.set(s.workflow_id, list);
  }
  return data.filter((w) => canViewWorkflow(access, w, assigneesByWf.get(w.id) || []));
}

export const projectTools: McpTool[] = [
  {
    name: "list_projects",
    description:
      "List workspace projects visible under your role, segregated by P0/P1/P2/P3 tier (Admin/MD: all org projects; Manager: managed department(s); Team Member: only projects you created or have assigned tasks in).",
    inputSchema: objectSchema({
      priority_tier: {
        type: "string",
        enum: ["P0", "P1", "P2", "P3"],
        description: "Filter projects by priority tier (P0 Critical, P1 High, P2 Standard, P3 Low).",
      },
      include_archived: { type: "boolean", description: "Include archived projects (default false)." },
    }),
    handler: async ({ client, access }, args) => {
      const accessibleTaskProjectIds = await fetchAccessibleTaskProjectIds(client, access);
      let q = client
        .from("projects")
        .select("*")
        .order("created_at", { ascending: false });
      if (!args.include_archived) q = q.eq("status", "active");
      if (args.priority_tier && ["P0", "P1", "P2", "P3"].includes(String(args.priority_tier))) {
        q = q.eq("priority_tier", String(args.priority_tier));
      }
      const { data, error } = await q;
      let rows: Record<string, unknown>[];
      if (error) {
        if (/priority_tier|42703/i.test(error.message)) {
          let fb = client.from("projects").select("*").order("created_at", { ascending: false });
          if (!args.include_archived) fb = fb.eq("status", "active");
          const res = await fb;
          if (res.error) throw new Error(res.error.message);
          rows = (res.data || []) as Record<string, unknown>[];
        } else {
          throw new Error(error.message);
        }
      } else {
        rows = (data || []) as Record<string, unknown>[];
      }

      return rows
        .filter((r) => canViewProject(access, toProjectLike(r), accessibleTaskProjectIds))
        .map((row) => enrichProjectRow(row));
    },
  },
  {
    name: "get_project_document",
    description:
      "Fetch the structured project document (DOCX/Markdown ready) for an accessible project by project_id, project_identifier, or project_name. Tasks and members are filtered strictly by your role.",
    inputSchema: objectSchema({
      project_id: { type: "string", description: "Project UUID (preferred for exact MCP recognition)." },
      project_identifier: { type: "string", description: "Short project key such as OPS or TFP." },
      project_name: { type: "string", description: "Project name fallback if project_id is not provided." },
    }),
    handler: async ({ client, access }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args, access));
      const projectId = project.project_id;
      const [tasks, sectionsRes, workflows] = await Promise.all([
        fetchProjectTasksWithDetails(client, projectId, access, { limit: 250 }),
        client
          .from("project_sections")
          .select("id, title, description, sort_order")
          .eq("project_id", projectId)
          .order("sort_order", { ascending: true }),
        fetchVisibleProjectWorkflows(client, projectId, access),
      ]);
      const sections = (sectionsRes.error ? [] : sectionsRes.data) || [];
      const sectionById = new Map(sections.map((s) => [s.id, s.title]));

      const doneCount = tasks.filter((t) => t.status === "done").length;
      const workingCount = tasks.filter((t) =>
        ["in_progress", "pending_review", "in_review"].includes(t.status),
      ).length;
      const blockedCount = tasks.filter((t) => t.status === "blocked").length;
      const today = new Date().toISOString().slice(0, 10);
      const overdueCount = tasks.filter(
        (t) => t.status !== "done" && t.due_date && t.due_date.slice(0, 10) < today,
      ).length;
      const completionPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;

      const memberMap = new Map<string, { user_id: string; name: string; open: number; working: number; done: number }>();
      for (const task of tasks) {
        const people = task.assignees.length ? task.assignees : [{ user_id: "unassigned", name: "Unassigned" }];
        for (const a of people) {
          const cur = memberMap.get(a.user_id) || { user_id: a.user_id, name: a.name, open: 0, working: 0, done: 0 };
          if (task.status === "done") cur.done += 1;
          else {
            cur.open += 1;
            if (["in_progress", "pending_review", "in_review"].includes(task.status)) cur.working += 1;
          }
          memberMap.set(a.user_id, cur);
        }
      }

      const mdLines: string[] = [
        `# ${project.name} (${project.identifier})`,
        "",
        `- **Project ID:** \`${projectId}\``,
        `- **Key:** \`${project.identifier}\``,
        `- **Priority Tier:** ${String(project.priority_tier || "P2")}`,
        `- **Lifecycle Status:** ${String(project.lifecycle_status || "created")}`,
        `- **Health:** ${String(project.health_status || "on_track")}`,
        `- **Access Scope:** ${access.scopeSummary}`,
        `- **Completion (in scope):** ${doneCount}/${tasks.length} tasks (${completionPct}%)`,
        `- **Working Now:** ${workingCount} | **Blocked:** ${blockedCount} | **Overdue:** ${overdueCount}`,
        "",
        "## Overview & Charter",
        String(project.description || "No project charter provided yet."),
        "",
      ];

      if (sections.length > 0) {
        mdLines.push("## Workstreams & Sections", "");
        for (const s of sections) {
          mdLines.push(`- **${s.title}**${s.description ? `: ${s.description}` : ""}`);
        }
        mdLines.push("");
      }

      mdLines.push(`## Tasks (${tasks.length})`, "");
      if (tasks.length === 0) {
        mdLines.push("No accessible tasks under this project yet.");
      } else {
        mdLines.push("| ID | Title | Priority | Status | Section | Assignees | Due Date |");
        mdLines.push("| --- | --- | --- | --- | --- | --- | --- |");
        for (const t of tasks) {
          const sec = t.section_id ? sectionById.get(t.section_id) || "General" : "General";
          const people = t.assignees.map((a) => a.name).join(", ") || "Unassigned";
          const safeTitle = t.title.replace(/\|/g, "/").replace(/\r?\n/g, " ");
          mdLines.push(
            `| ${t.id.slice(0, 8)} | ${safeTitle} | ${t.priority_tier} | ${t.status} | ${sec} | ${people} | ${t.due_date || "Unset"} |`,
          );
        }
      }

      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        project_id: projectId,
        project_identifier: project.identifier,
        project,
        summary: {
          total_tasks: tasks.length,
          done_tasks: doneCount,
          open_tasks: tasks.length - doneCount,
          working_tasks: workingCount,
          blocked_tasks: blockedCount,
          overdue_tasks: overdueCount,
          completion_pct: completionPct,
        },
        sections,
        members: [...memberMap.values()],
        tasks: tasks.map((t) => ({
          ...t,
          section_title: t.section_id ? sectionById.get(t.section_id) || null : null,
        })),
        workflows,
        document_markdown: mdLines.join("\n"),
      };
    },
  },
  {
    name: "update_project_document",
    description:
      "Update a project's charter/document description, name, priority tier (P0–P3), lifecycle status, health status, or target dates. Requires Admin/MD, HR, Department Manager of the project's department, or the project creator.",
    inputSchema: objectSchema({
      project_id: { type: "string", description: "Project UUID." },
      project_identifier: { type: "string", description: "Short project key such as OPS." },
      name: { type: "string" },
      description: { type: "string", description: "Updated project charter / overview document text." },
      priority_tier: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
      lifecycle_status: { type: "string", enum: ["created", "working", "completed"] },
      health_status: { type: "string", enum: ["on_track", "at_risk", "off_track", "completed"] },
      start_date: { type: "string", description: "ISO date YYYY-MM-DD." },
      due_date: { type: "string", description: "ISO date YYYY-MM-DD." },
    }),
    handler: async ({ client, access }, args) => {
      const existing = await resolveProjectRef(client, args, access);
      if (!canManageProject(access, toProjectLike(existing))) {
        throw new Error(
          `Access denied: your role (${access.primaryRoleLabel}) cannot edit this project. Only the creator, its Department Manager, HR, or an Admin/Managing Director can update project details.`,
        );
      }
      const projectId = String(existing.id);

      const basePatch: Record<string, unknown> = {};
      if (args.name != null) basePatch.name = String(args.name).trim();
      if (args.description != null) basePatch.description = String(args.description);
      if (args.start_date != null) basePatch.start_date = String(args.start_date) || null;
      if (args.due_date != null) basePatch.due_date = String(args.due_date) || null;

      const extendedPatch: Record<string, unknown> = { ...basePatch };
      if (args.priority_tier && ["P0", "P1", "P2", "P3"].includes(String(args.priority_tier))) {
        extendedPatch.priority_tier = String(args.priority_tier);
      }
      if (args.lifecycle_status && ["created", "working", "completed"].includes(String(args.lifecycle_status))) {
        extendedPatch.lifecycle_status = String(args.lifecycle_status);
      }
      if (args.health_status && ["on_track", "at_risk", "off_track", "completed"].includes(String(args.health_status))) {
        extendedPatch.health_status = String(args.health_status);
      }

      if (Object.keys(extendedPatch).length === 0) {
        throw new Error("No document fields supplied to update");
      }

      let res = await client
        .from("projects")
        .update(extendedPatch)
        .eq("id", projectId)
        .select("*")
        .maybeSingle();
      if (res.error && /does not exist|42703|PGRST204|schema cache/i.test(res.error.message)) {
        if (Object.keys(basePatch).length === 0) {
          throw new Error("Extended project columns are not migrated on this database yet");
        }
        res = await client
          .from("projects")
          .update(basePatch)
          .eq("id", projectId)
          .select("*")
          .maybeSingle();
      }
      if (res.error) throw new Error(res.error.message);
      if (!res.data) throw new Error("Project not found or not editable");
      return enrichProjectRow(res.data as Record<string, unknown>);
    },
  },
  {
    name: "list_project_tasks",
    description:
      "List tasks under a specific project visible under your role (Admin/MD: all tasks; Manager: managed department tasks; Team Member: only your own tasks inside the project).",
    inputSchema: objectSchema({
      project_id: { type: "string", description: "Project UUID." },
      project_identifier: { type: "string", description: "Short project key such as OPS." },
      project_name: { type: "string", description: "Project name fallback." },
      status: { type: "string", enum: STATUSES, description: "Optional status filter." },
      priority: { type: "string", enum: PRIORITY_INPUT_ENUM, description: "Optional priority filter (P0–P3 or urgent/high/medium/low)." },
      section_id: { type: "string", description: "Optional project section UUID filter." },
      include_done: { type: "boolean", description: "Include completed tasks (default true)." },
      limit: { type: "number", description: "Max tasks to return (default 150, max 250)." },
    }),
    handler: async ({ client, access }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args, access));
      const projectId = project.project_id;
      const [tasks, sectionsRes] = await Promise.all([
        fetchProjectTasksWithDetails(client, projectId, access, {
          status: args.status ? String(args.status) : undefined,
          priority: args.priority ? String(args.priority) : undefined,
          section_id: args.section_id ? String(args.section_id) : undefined,
          include_done: args.include_done === false ? false : true,
          limit: typeof args.limit === "number" ? args.limit : 150,
        }),
        client
          .from("project_sections")
          .select("id, title")
          .eq("project_id", projectId),
      ]);
      const sectionById = new Map(((sectionsRes.error ? [] : sectionsRes.data) || []).map((s) => [s.id, s.title]));
      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        project_id: projectId,
        project_name: project.name,
        project_identifier: project.identifier,
        count: tasks.length,
        tasks: tasks.map((t) => ({
          ...t,
          section_title: t.section_id ? sectionById.get(t.section_id) || null : null,
        })),
      };
    },
  },
  {
    name: "get_project_overview",
    description:
      "Get a Huly-style project overview scoped by your role: project tier/health, Working Now tasks, Blocked tasks, P0–P3 breakdown, sections, and workflows.",
    inputSchema: objectSchema({
      project_id: { type: "string" },
      project_identifier: { type: "string" },
      project_name: { type: "string" },
    }),
    handler: async ({ client, access }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args, access));
      const id = project.project_id;

      const [tasks, sectionsRes, workflows] = await Promise.all([
        fetchProjectTasksWithDetails(client, id, access, { limit: 250 }),
        client
          .from("project_sections")
          .select("id, title, sort_order")
          .eq("project_id", id)
          .order("sort_order", { ascending: true }),
        fetchVisibleProjectWorkflows(client, id, access),
      ]);
      const workingNow = tasks.filter((t) =>
        ["in_progress", "pending_review", "in_review"].includes(String(t.status)),
      );
      const blocked = tasks.filter((t) => String(t.status) === "blocked");
      const doneCount = tasks.filter((t) => String(t.status) === "done").length;
      const byPriority = {
        P0: tasks.filter((t) => ["urgent", "critical"].includes(String(t.priority))).length,
        P1: tasks.filter((t) => String(t.priority) === "high").length,
        P2: tasks.filter((t) => String(t.priority) === "medium").length,
        P3: tasks.filter((t) => String(t.priority) === "low").length,
      };
      return {
        role_tier: access.tier,
        access_scope: access.scopeSummary,
        project_id: id,
        project_identifier: project.identifier,
        project,
        summary: {
          total_tasks: tasks.length,
          done_tasks: doneCount,
          open_tasks: tasks.length - doneCount,
          working_now_count: workingNow.length,
          blocked_count: blocked.length,
          priority_breakdown: byPriority,
        },
        working_now: workingNow.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          due_date: t.due_date,
          section_id: t.section_id,
        })),
        blocked: blocked.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          due_date: t.due_date,
          section_id: t.section_id,
        })),
        sections: (sectionsRes.error ? [] : sectionsRes.data) || [],
        workflows,
      };
    },
  },
  {
    name: "get_project",
    description: "Get an accessible project and role-scoped counts of its tasks and workflows.",
    inputSchema: objectSchema({
      project_id: { type: "string" },
      project_identifier: { type: "string" },
    }),
    handler: async ({ client, access }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args, access));
      const id = project.project_id;
      const [tasks, workflows] = await Promise.all([
        fetchProjectTasksWithDetails(client, id, access, { limit: 250 }),
        fetchVisibleProjectWorkflows(client, id, access),
      ]);
      return {
        ...project,
        role_tier: access.tier,
        task_count: tasks.length,
        workflow_count: workflows.length,
      };
    },
  },
  {
    name: "create_project",
    description:
      "Create a project space. Requires Admin/Managing Director, HR, or Department Manager (scoped to managed department). Name is required.",
    inputSchema: objectSchema(
      {
        name: { type: "string" },
        description: { type: "string" },
        identifier: { type: "string", description: "Short 2–5 letter key (e.g. OPS)." },
        priority_tier: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
        lifecycle_status: { type: "string", enum: ["created", "working", "completed"] },
        icon: { type: "string", description: "Icon key: folder, rocket, target, briefcase, box, or compass." },
        color: { type: "string", description: "Hex color (default #3364E2)." },
        department_id: { type: "string" },
        default_view: {
          type: "string",
          enum: ["overview", "issues", "board", "list", "calendar", "workflows"],
          description: "Default database view (default board).",
        },
      },
      ["name"],
    ),
    handler: async ({ client, userId, organizationId, access }, args) => {
      if (!access.capabilities.create_projects) {
        throw new Error(
          "Access denied: Creating workspace projects requires Department Manager, HR, or Admin/Managing Director role.",
        );
      }
      const name = String(args.name).trim();
      if (!name) throw new Error("Name is required");
      const views = ["overview", "issues", "board", "list", "calendar", "workflows"];
      const defaultView = views.includes(String(args.default_view || ""))
        ? String(args.default_view)
        : "board";
      const departmentId = resolveProjectDepartmentId(
        access,
        args.department_id ? String(args.department_id).trim() : null,
      );
      const baseRow: Record<string, unknown> = {
        name,
        description: args.description ? String(args.description) : null,
        icon: args.icon ? String(args.icon).slice(0, 16) : "rocket",
        color: args.color ? String(args.color) : "#3364E2",
        department_id: departmentId,
        default_view: defaultView,
        organization_id: organizationId,
        created_by: userId,
      };
      const extendedRow: Record<string, unknown> = {
        ...baseRow,
        identifier: deriveProjectKey(name, args.identifier ? String(args.identifier) : null),
        priority_tier: ["P0", "P1", "P2", "P3"].includes(String(args.priority_tier || ""))
          ? String(args.priority_tier)
          : "P2",
        lifecycle_status: ["created", "working", "completed"].includes(String(args.lifecycle_status || ""))
          ? String(args.lifecycle_status)
          : "created",
      };
      let res = await client.from("projects").insert(extendedRow).select("*").maybeSingle();
      if (res.error && /does not exist|42703|PGRST204|schema cache/i.test(res.error.message)) {
        res = await client.from("projects").insert(baseRow).select("*").maybeSingle();
      }
      if (res.error) throw new Error(res.error.message);
      if (!res.data) throw new Error("Project creation failed");
      return enrichProjectRow(res.data as Record<string, unknown>);
    },
  },
  {
    name: "update_project",
    description:
      "Update a project's name, description, icon, color, status, or default view. Requires Admin/MD, HR, its Department Manager, or the creator.",
    inputSchema: objectSchema(
      {
        project_id: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        icon: { type: "string" },
        color: { type: "string" },
        status: { type: "string", enum: ["active", "archived"] },
        default_view: { type: "string", enum: ["overview", "issues", "board", "list", "calendar", "workflows"] },
      },
      ["project_id"],
    ),
    handler: async ({ client, access }, args) => {
      const existing = await resolveProjectRef(client, { project_id: args.project_id }, access);
      if (!canManageProject(access, toProjectLike(existing))) {
        throw new Error(
          `Access denied: your role (${access.primaryRoleLabel}) cannot edit this project.`,
        );
      }

      const patch: Record<string, unknown> = {};
      if (args.name != null) patch.name = String(args.name).trim();
      if (args.description != null) patch.description = String(args.description);
      if (args.icon != null) patch.icon = String(args.icon).slice(0, 16);
      if (args.color != null) patch.color = String(args.color);
      if (args.status === "active" || args.status === "archived") patch.status = args.status;
      if (["overview", "issues", "board", "list", "calendar", "workflows"].includes(String(args.default_view || ""))) {
        patch.default_view = String(args.default_view);
      }
      if (Object.keys(patch).length === 0) throw new Error("No fields to update");
      const { data, error } = await client
        .from("projects")
        .update(patch)
        .eq("id", String(args.project_id))
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Project not found or not editable");
      return enrichProjectRow(data as Record<string, unknown>);
    },
  },
  {
    name: "delete_project",
    description:
      "Permanently delete a project (creator or Admin/Managing Director only). Tasks stay unlinked by default unless delete_tasks is set to true.",
    inputSchema: objectSchema({
      project_id: { type: "string", description: "Project UUID." },
      project_identifier: { type: "string", description: "Short project key fallback." },
      delete_tasks: {
        type: "boolean",
        description: "When true, permanently delete tasks you are permitted to delete inside this project (default false).",
      },
    }),
    handler: async ({ client, access }, args) => {
      const project = await resolveProjectRef(client, args, access);
      if (!canDeleteProject(access, toProjectLike(project))) {
        throw new Error(
          "Access denied: Only the project creator or an Admin/Managing Director can permanently delete this project.",
        );
      }
      const projectId = String(project.id);
      const deleteTasks = Boolean(args.delete_tasks);

      // Capture task IDs first, then delete the project BEFORE deleting tasks so a denied
      // project deletion can never cause irreversible task loss.
      let taskIdsToDelete: string[] = [];
      if (deleteTasks) {
        const { data: taskRows, error: listErr } = await client
          .from("tasks")
          .select("id, created_by")
          .eq("project_id", projectId);
        if (listErr) throw new Error(listErr.message);
        taskIdsToDelete = (taskRows || [])
          .filter((row) => canDeleteTask(access, { id: String(row.id), created_by: row.created_by }))
          .map((row) => String(row.id));
      }

      const { data, error } = await client
        .from("projects")
        .delete()
        .eq("id", projectId)
        .select("id");
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) {
        throw new Error("Project could not be deleted. Check that you are the creator, org admin, or Director.");
      }

      if (taskIdsToDelete.length > 0) {
        const CHUNK = 100;
        for (let i = 0; i < taskIdsToDelete.length; i += CHUNK) {
          const slice = taskIdsToDelete.slice(i, i + CHUNK);
          const { error: taskErr } = await client.from("tasks").delete().in("id", slice);
          if (taskErr) throw new Error(taskErr.message);
        }
      }
      return {
        deleted: true,
        project_id: projectId,
        project_name: String(project.name || ""),
        tasks_deleted: deleteTasks,
        deleted_task_count: taskIdsToDelete.length,
      };
    },
  },
  {
    name: "list_project_sections",
    description: "List ordered sections (workstreams) inside an accessible project.",
    inputSchema: objectSchema({
      project_id: { type: "string" },
      project_identifier: { type: "string" },
    }),
    handler: async ({ client, access }, args) => {
      const project = await resolveProjectRef(client, args, access);
      const { data, error } = await client
        .from("project_sections")
        .select("id, project_id, title, description, sort_order, created_at")
        .eq("project_id", String(project.id))
        .order("sort_order", { ascending: true });
      if (error) throw new Error(error.message);
      return data || [];
    },
  },
  {
    name: "create_project_section",
    description:
      "Add a named section to a project. Requires Admin/MD, HR, its Department Manager, or the project creator.",
    inputSchema: objectSchema(
      {
        project_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
      },
      ["project_id", "title"],
    ),
    handler: async ({ client, userId, access }, args) => {
      const title = String(args.title).trim();
      if (!title) throw new Error("Title is required");
      const existing = await resolveProjectRef(client, { project_id: args.project_id }, access);
      if (!canManageProject(access, toProjectLike(existing))) {
        throw new Error(
          `Access denied: your role (${access.primaryRoleLabel}) cannot add sections to this project.`,
        );
      }
      const projectId = String(existing.id);
      const { data, error } = await client
        .from("project_sections")
        .insert({
          project_id: projectId,
          title,
          description: args.description ? String(args.description) : null,
          created_by: userId,
        })
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Section creation failed");
      return data;
    },
  },
  {
    name: "lookup_entities",
    description:
      "Search accessible tasks and projects by title (strictly scoped by your role) for wiki-style lookups.",
    inputSchema: objectSchema({
      query: { type: "string", description: "Search text. Prefix with task: or project: to limit kind." },
    }, ["query"]),
    handler: async ({ client, access }, args) => {
      const raw = String(args.query || "").trim();
      const kind = raw.toLowerCase().startsWith("task:")
        ? "task"
        : raw.toLowerCase().startsWith("project:")
          ? "project"
          : null;
      const q = raw.replace(/^(task|project):/i, "").trim();
      const like = q ? `%${q}%` : "%";
      const out: { kind: string; id: string; title: string; status?: string }[] = [];

      if (kind !== "task") {
        const accessibleTaskProjectIds = await fetchAccessibleTaskProjectIds(client, access);
        const { data, error } = await client
          .from("projects")
          .select("id, name, status, department_id, created_by, lead_id")
          .eq("status", "active")
          .ilike("name", like)
          .limit(40);
        if (error) throw new Error(error.message);
        const visibleProjects = ((data || []) as Record<string, unknown>[])
          .filter((row) => canViewProject(access, toProjectLike(row), accessibleTaskProjectIds))
          .slice(0, 8);
        for (const row of visibleProjects) {
          out.push({
            kind: "project",
            id: String(row.id),
            title: String(row.name),
            status: String(row.status),
          });
        }
      }

      if (kind !== "project") {
        const { data, error } = await client
          .from("tasks")
          .select("id, title, status, department_id, created_by, task_assignees ( user_id )")
          .ilike("title", like)
          .limit(60);
        if (error) throw new Error(error.message);
        const visibleTasks = ((data || []) as Array<Record<string, unknown>>)
          .filter((row) =>
            canViewTask(access, {
              id: String(row.id),
              department_id: (row.department_id as string | null) ?? null,
              created_by: (row.created_by as string | null) ?? null,
              task_assignees: (row.task_assignees as Array<{ user_id: string }>) || [],
            }),
          )
          .slice(0, 8);
        for (const row of visibleTasks) {
          out.push({
            kind: "task",
            id: String(row.id),
            title: String(row.title),
            status: String(row.status),
          });
        }
      }

      return out;
    },
  },
];

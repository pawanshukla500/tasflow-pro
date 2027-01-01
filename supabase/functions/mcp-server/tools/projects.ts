import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type McpTool, objectSchema } from "./types.ts";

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

/** Resolve a project by project_id (UUID), project_identifier (e.g. OPS), or project_name. */
export async function resolveProjectRef(
  client: SupabaseClient,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const projectId = String(args.project_id || "").trim();
  const projectIdentifier = String(args.project_identifier || "").trim().toUpperCase();
  const projectName = String(args.project_name || "").trim();

  if (projectId) {
    const { data, error } = await client
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error(`Project not found or not accessible: ${projectId}`);
    return data as Record<string, unknown>;
  }

  if (projectIdentifier) {
    const { data, error } = await client
      .from("projects")
      .select("*")
      .ilike("identifier", projectIdentifier)
      .limit(2);
    if (!error && data && data.length > 1) {
      const options = data.map((r) => `${r.name} (${r.id})`).join(", ");
      throw new Error(
        `Multiple projects match identifier "${projectIdentifier}": ${options}. Pass an exact project_id instead.`,
      );
    }
    if (!error && data && data.length === 1) return data[0] as Record<string, unknown>;
    if (error && !/identifier|42703/i.test(error.message)) {
      throw new Error(error.message);
    }
    // Fallback when identifier column isn't populated: match derived key cleanly and reject ambiguity
    const { data: allRows, error: allErr } = await client
      .from("projects")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (allErr) throw new Error(allErr.message);
    const matches = (allRows || []).filter(
      (r) => deriveProjectKey(String(r.name || ""), r.identifier as string | null | undefined) === projectIdentifier,
    );
    if (matches.length > 1) {
      const options = matches.slice(0, 4).map((r) => `${r.name} (${r.id})`).join(", ");
      throw new Error(
        `Multiple projects match identifier "${projectIdentifier}": ${options}. Pass an exact project_id instead.`,
      );
    }
    if (matches.length === 1) return matches[0] as Record<string, unknown>;
    throw new Error(`Project not found for identifier: ${projectIdentifier}`);
  }

  if (projectName) {
    const { data, error } = await client
      .from("projects")
      .select("*")
      .ilike("name", projectName)
      .limit(2);
    if (error) throw new Error(error.message);
    if (data && data.length > 1) {
      const options = data.map((r) => `${r.name} (${r.id})`).join(", ");
      throw new Error(`Multiple projects match name "${projectName}": ${options}. Pass an exact project_id instead.`);
    }
    if (data && data.length === 1) return data[0] as Record<string, unknown>;
    const { data: fuzzy, error: fuzzyErr } = await client
      .from("projects")
      .select("*")
      .ilike("name", `%${projectName}%`)
      .limit(2);
    if (fuzzyErr) throw new Error(fuzzyErr.message);
    if (fuzzy && fuzzy.length > 1) {
      const options = fuzzy.map((r) => `${r.name} (${r.id})`).join(", ");
      throw new Error(`Multiple projects match "${projectName}": ${options}. Pass an exact project_id instead.`);
    }
    if (fuzzy && fuzzy.length === 1) return fuzzy[0] as Record<string, unknown>;
    throw new Error(`Project not found matching name: ${projectName}`);
  }

  throw new Error("Provide project_id, project_identifier, or project_name");
}

async function fetchProjectTasksWithDetails(
  client: SupabaseClient,
  projectId: string,
  options: {
    status?: string;
    priority?: string;
    section_id?: string;
    include_done?: boolean;
    limit?: number;
  } = {},
) {
  const limit = Math.min(Math.max(1, Number(options.limit) || 150), 250);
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
      .limit(limit);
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

  // Resolve assignee names in one batched query if profiles were not nested
  const missingProfileIds = new Set<string>();
  for (const row of rows) {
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

  return rows.map((row) => {
    const rawAssignees = (row.task_assignees as { user_id: string; profiles?: { name?: string } | null }[]) || [];
    const assignees = rawAssignees.map((a) => ({
      user_id: a.user_id,
      name: a.profiles?.name || profileNameById.get(a.user_id) || "Unknown",
    }));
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
      created_by: (row.created_by as string | null) ?? null,
      completed_at: (row.completed_at as string | null) ?? null,
      created_at: (row.created_at as string | null) ?? null,
      assignees,
    };
  });
}

export const projectTools: McpTool[] = [
  {
    name: "list_projects",
    description:
      "List workspace projects segregated by P0/P1/P2/P3 priority tier. Each item includes project_id (UUID) and identifier for MCP project tools. Active projects by default.",
    inputSchema: objectSchema({
      priority_tier: {
        type: "string",
        enum: ["P0", "P1", "P2", "P3"],
        description: "Filter projects by priority tier (P0 Critical, P1 High, P2 Standard, P3 Low).",
      },
      include_archived: { type: "boolean", description: "Include archived projects (default false)." },
    }),
    handler: async ({ client }, args) => {
      let q = client
        .from("projects")
        .select("*")
        .order("created_at", { ascending: false });
      if (!args.include_archived) q = q.eq("status", "active");
      if (args.priority_tier && ["P0", "P1", "P2", "P3"].includes(String(args.priority_tier))) {
        q = q.eq("priority_tier", String(args.priority_tier));
      }
      const { data, error } = await q;
      if (error) {
        if (/priority_tier|42703/i.test(error.message)) {
          let fb = client.from("projects").select("*").order("created_at", { ascending: false });
          if (!args.include_archived) fb = fb.eq("status", "active");
          const res = await fb;
          if (res.error) throw new Error(res.error.message);
          return (res.data || []).map((row) => enrichProjectRow(row as Record<string, unknown>));
        }
        throw new Error(error.message);
      }
      return (data || []).map((row) => enrichProjectRow(row as Record<string, unknown>));
    },
  },
  {
    name: "get_project_document",
    description:
      "Fetch the full structured project document (DOCX/Markdown ready) for a project by project_id, project_identifier (e.g. OPS), or project_name. Returns project metadata, charter, sections, members, tasks, workflows, and document_markdown.",
    inputSchema: objectSchema({
      project_id: { type: "string", description: "Project UUID (preferred for exact MCP recognition)." },
      project_identifier: { type: "string", description: "Short project key such as OPS or TFP." },
      project_name: { type: "string", description: "Project name fallback if project_id is not provided." },
    }),
    handler: async ({ client }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args));
      const projectId = project.project_id;
      const [tasks, sectionsRes, wfRes] = await Promise.all([
        fetchProjectTasksWithDetails(client, projectId, { limit: 250 }),
        client
          .from("project_sections")
          .select("id, title, description, sort_order")
          .eq("project_id", projectId)
          .order("sort_order", { ascending: true }),
        client
          .from("workflows")
          .select("id, title, status, priority, current_stage_position, outcome_label")
          .eq("project_id", projectId)
          .order("created_at", { ascending: false }),
      ]);
      const sections = (sectionsRes.error ? [] : sectionsRes.data) || [];
      const workflows = (wfRes.error ? [] : wfRes.data) || [];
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
        `- **Completion:** ${doneCount}/${tasks.length} tasks (${completionPct}%)`,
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
        mdLines.push("No tasks under this project yet.");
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
      "Update a project's charter/document description, name, priority tier (P0–P3), lifecycle status (created/working/completed), health status, or target dates via project_id or project_identifier.",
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
    handler: async ({ client }, args) => {
      const existing = await resolveProjectRef(client, args);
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
      "List all tasks under a specific project (by project_id, project_identifier, or project_name), with resolved assignees, section titles, priority tiers, and due dates.",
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
    handler: async ({ client }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args));
      const projectId = project.project_id;
      const [tasks, sectionsRes] = await Promise.all([
        fetchProjectTasksWithDetails(client, projectId, {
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
      "Get a Huly-style project overview: project tier/health, Working Now tasks (in_progress & in_review), Blocked tasks, P0–P3 issue breakdown, and workstream sections. Accepts project_id or project_identifier.",
    inputSchema: objectSchema({
      project_id: { type: "string" },
      project_identifier: { type: "string" },
      project_name: { type: "string" },
    }),
    handler: async ({ client }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args));
      const id = project.project_id;

      const [tasksRes, sectionsRes, wfRes] = await Promise.all([
        client
          .from("tasks")
          .select("id, title, status, priority, due_date, section_id")
          .eq("project_id", id)
          .limit(300),
        client
          .from("project_sections")
          .select("id, title, sort_order")
          .eq("project_id", id)
          .order("sort_order", { ascending: true }),
        client.from("workflows").select("id, title, status, current_stage_position").eq("project_id", id),
      ]);
      if (tasksRes.error) throw new Error(tasksRes.error.message);
      const tasks = tasksRes.data || [];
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
        working_now: workingNow,
        blocked,
        sections: sectionsRes.data || [],
        workflows: wfRes.data || [],
      };
    },
  },
  {
    name: "get_project",
    description: "Get a project and counts of its tasks and workflows.",
    inputSchema: objectSchema({
      project_id: { type: "string" },
      project_identifier: { type: "string" },
    }),
    handler: async ({ client }, args) => {
      const project = enrichProjectRow(await resolveProjectRef(client, args));
      const id = project.project_id;
      const [taskRes, wfRes] = await Promise.all([
        client.from("tasks").select("id", { count: "exact", head: true }).eq("project_id", id),
        client.from("workflows").select("id", { count: "exact", head: true }).eq("project_id", id),
      ]);
      if (taskRes.error) throw new Error(taskRes.error.message);
      if (wfRes.error) throw new Error(wfRes.error.message);
      return { ...project, task_count: taskRes.count ?? 0, workflow_count: wfRes.count ?? 0 };
    },
  },
  {
    name: "create_project",
    description:
      "Create a project space. Name is required. Optional identifier, priority_tier (P0–P3), lifecycle_status, icon, color, description, and default view.",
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
          enum: ["board", "list", "calendar", "workflows"],
          description: "Default database view (default board).",
        },
      },
      ["name"],
    ),
    handler: async ({ client, userId, organizationId }, args) => {
      const name = String(args.name).trim();
      if (!name) throw new Error("Name is required");
      const views = ["board", "list", "calendar", "workflows"];
      const defaultView = views.includes(String(args.default_view || ""))
        ? String(args.default_view)
        : "board";
      const baseRow: Record<string, unknown> = {
        name,
        description: args.description ? String(args.description) : null,
        icon: args.icon ? String(args.icon).slice(0, 16) : "rocket",
        color: args.color ? String(args.color) : "#3364E2",
        department_id: args.department_id ? String(args.department_id) : null,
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
    description: "Update a project's name, description, icon, color, status, or default view.",
    inputSchema: objectSchema(
      {
        project_id: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        icon: { type: "string" },
        color: { type: "string" },
        status: { type: "string", enum: ["active", "archived"] },
        default_view: { type: "string", enum: ["board", "list", "calendar", "workflows"] },
      },
      ["project_id"],
    ),
    handler: async ({ client }, args) => {
      const patch: Record<string, unknown> = {};
      if (args.name != null) patch.name = String(args.name).trim();
      if (args.description != null) patch.description = String(args.description);
      if (args.icon != null) patch.icon = String(args.icon).slice(0, 16);
      if (args.color != null) patch.color = String(args.color);
      if (args.status === "active" || args.status === "archived") patch.status = args.status;
      if (["board", "list", "calendar", "workflows"].includes(String(args.default_view || ""))) {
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
      "Permanently delete a project (instead of archiving). Tasks stay unlinked by default unless delete_tasks is set to true.",
    inputSchema: objectSchema({
      project_id: { type: "string", description: "Project UUID." },
      project_identifier: { type: "string", description: "Short project key fallback." },
      delete_tasks: {
        type: "boolean",
        description: "When true, permanently delete all tasks inside this project too (default false).",
      },
    }),
    handler: async ({ client }, args) => {
      const project = await resolveProjectRef(client, args);
      const projectId = String(project.id);
      const deleteTasks = Boolean(args.delete_tasks);

      // Capture task IDs first, then delete the project BEFORE deleting tasks so a denied
      // project deletion can never cause irreversible task loss.
      let taskIdsToDelete: string[] = [];
      if (deleteTasks) {
        const { data: taskRows, error: listErr } = await client
          .from("tasks")
          .select("id")
          .eq("project_id", projectId);
        if (listErr) throw new Error(listErr.message);
        taskIdsToDelete = (taskRows || []).map((row) => String(row.id));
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
      };
    },
  },
  {
    name: "list_project_sections",
    description: "List ordered sections (workstreams) inside a project.",
    inputSchema: objectSchema({
      project_id: { type: "string" },
      project_identifier: { type: "string" },
    }),
    handler: async ({ client }, args) => {
      const project = await resolveProjectRef(client, args);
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
    description: "Add a named section to a project. Tasks can look up this section by ID.",
    inputSchema: objectSchema(
      {
        project_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
      },
      ["project_id", "title"],
    ),
    handler: async ({ client, userId }, args) => {
      const title = String(args.title).trim();
      if (!title) throw new Error("Title is required");
      const projectId = String(args.project_id);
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
      "Search tasks and projects by title for wiki-style lookups ([[task:id|Label]] / [[project:id|Label]]).",
    inputSchema: objectSchema({
      query: { type: "string", description: "Search text. Prefix with task: or project: to limit kind." },
    }, ["query"]),
    handler: async ({ client }, args) => {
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
        const { data, error } = await client.from("projects").select("id, name, status").eq("status", "active").ilike("name", like).limit(8);
        if (error) throw new Error(error.message);
        for (const row of data || []) out.push({ kind: "project", id: row.id, title: row.name, status: row.status });
      }
      if (kind !== "project") {
        const { data, error } = await client.from("tasks").select("id, title, status").ilike("title", like).limit(8);
        if (error) throw new Error(error.message);
        for (const row of data || []) out.push({ kind: "task", id: row.id, title: row.title, status: row.status });
      }
      return out;
    },
  },
];

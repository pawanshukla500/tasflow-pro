import { type McpTool, objectSchema } from "./types.ts";

export const projectTools: McpTool[] = [
  {
    name: "list_projects",
    description:
      "List workspace projects segregated by P0/P1/P2/P3 priority tier. Active projects by default; optional priority_tier filter or include_archived.",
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
        // Fallback if priority_tier column isn't migrated yet
        if (/priority_tier|42703/i.test(error.message)) {
          let fb = client.from("projects").select("*").order("created_at", { ascending: false });
          if (!args.include_archived) fb = fb.eq("status", "active");
          const res = await fb;
          if (res.error) throw new Error(res.error.message);
          return res.data || [];
        }
        throw new Error(error.message);
      }
      return data || [];
    },
  },
  {
    name: "get_project_overview",
    description:
      "Get a Huly-style project overview: project tier/health, Working Now tasks (in_progress & in_review), Blocked tasks, P0–P3 issue breakdown, and workstream sections.",
    inputSchema: objectSchema({ project_id: { type: "string" } }, ["project_id"]),
    handler: async ({ client }, args) => {
      const id = String(args.project_id);
      const { data: project, error } = await client.from("projects").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!project) throw new Error("Project not found or not accessible");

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
    inputSchema: objectSchema({ project_id: { type: "string" } }, ["project_id"]),
    handler: async ({ client }, args) => {
      const id = String(args.project_id);
      const { data: project, error } = await client.from("projects").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!project) throw new Error("Project not found or not accessible");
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
    description: "Create a project space. Name is required. Optional icon (emoji), color, description, and default view.",
    inputSchema: objectSchema(
      {
        name: { type: "string" },
        description: { type: "string" },
        icon: { type: "string", description: "Icon key: folder, rocket, target, briefcase, box, or compass." },
        color: { type: "string", description: "Hex color (default #0D9488)." },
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
      const { data, error } = await client
        .from("projects")
        .insert({
          name,
          description: args.description ? String(args.description) : null,
          icon: args.icon ? String(args.icon).slice(0, 16) : "folder",
          color: args.color ? String(args.color) : "#0D9488",
          department_id: args.department_id ? String(args.department_id) : null,
          default_view: defaultView,
          organization_id: organizationId,
          created_by: userId,
        })
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Project creation failed");
      return data;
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
      if (args.icon != null) patch.icon = String(args.icon).slice(0, 8);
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
      return data;
    },
  },
  {
    name: "list_project_sections",
    description: "List ordered sections (workstreams) inside a project.",
    inputSchema: objectSchema({ project_id: { type: "string" } }, ["project_id"]),
    handler: async ({ client }, args) => {
      const { data, error } = await client
        .from("project_sections")
        .select("id, project_id, title, description, sort_order, created_at")
        .eq("project_id", String(args.project_id))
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

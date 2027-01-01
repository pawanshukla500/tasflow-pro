import { type McpTool, objectSchema, type ToolContext } from "./types.ts";
import {
  applyTaskWriteup,
  assigneeIdsForCaller,
  CODING_STATUSES,
  escapeIlikeExact,
  normalizeCodingStatus,
  requiredLabel,
  taskDeepLink,
} from "./assign.ts";
import {
  allowedStatusesForTask,
  assertCanViewTask,
  canEditTaskMetadata,
  canViewProject,
  fetchAccessibleTaskProjectIds,
  fetchTaskForRbac,
  isTaskAssignee,
  resolveProjectDepartmentId,
  resolveTaskDepartmentId,
} from "./rbac.ts";

const PRIORITIES = ["low", "medium", "high", "urgent"];

function appBaseUrl() {
  try {
    return (Deno.env.get("APP_URL") || "https://task.youthnic.shop").replace(/\/$/, "");
  } catch {
    return "https://task.youthnic.shop";
  }
}

async function findOrCreateProject(
  ctx: ToolContext,
  name: string,
  description?: string,
) {
  const { client, userId, organizationId, access } = ctx;
  const orgId = organizationId ?? access.organizationId ?? null;
  const accessibleTaskProjectIds = await fetchAccessibleTaskProjectIds(client, access);

  let q = client
    .from("projects")
    .select("id, name, description, status, organization_id, department_id, created_by, lead_id")
    .eq("status", "active")
    .ilike("name", escapeIlikeExact(name))
    .limit(10);
  if (orgId) q = q.eq("organization_id", orgId);

  const { data: candidates, error: findErr } = await q;
  if (findErr) throw new Error(findErr.message);

  const visibleMatch = (candidates || []).find((p) =>
    canViewProject(access, p, accessibleTaskProjectIds),
  );
  if (visibleMatch) {
    return {
      project: {
        id: visibleMatch.id,
        name: visibleMatch.name,
        description: visibleMatch.description,
        status: visibleMatch.status,
      },
      created: false,
    };
  }

  // Only create a new project in the caller's allowed department scope.
  // For Team Members, the created coding project has created_by = userId & department_id = ownDepartmentId,
  // so it remains private to them (plus their Department Manager & Admin/MD).
  const departmentId = access.isMember
    ? (access.ownDepartmentId ?? null)
    : resolveProjectDepartmentId(access, null);

  const { data, error } = await client
    .from("projects")
    .insert({
      name,
      description: description || null,
      icon: "💻",
      color: "#0D9488",
      department_id: departmentId,
      default_view: "board",
      organization_id: organizationId ?? access.organizationId,
      created_by: userId,
    })
    .select("id, name, description, status")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Project creation failed");
  return { project: data, created: true };
}

async function ensureAssigned(
  client: ToolContext["client"],
  taskId: string,
  userId: string,
) {
  const { data, error } = await client
    .from("task_assignees")
    .select("user_id")
    .eq("task_id", taskId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return;
  const { error: insErr } = await client
    .from("task_assignees")
    .insert({ task_id: taskId, user_id: userId });
  if (insErr && !/duplicate|unique|23505/i.test(insErr.message)) {
    throw new Error(insErr.message);
  }
}

async function addProgressComment(
  client: ToolContext["client"],
  taskId: string,
  userId: string,
  note: string | null,
) {
  if (!note) return;
  const { error } = await client.from("task_comments").insert({
    task_id: taskId,
    user_id: userId,
    body: note,
    comment_type: "note",
  });
  if (error) throw new Error(error.message);
}

type ExistingTask = {
  id: string;
  title: string;
  status: string;
  description: string | null;
  project_id: string | null;
};

async function findExistingTask(
  ctx: ToolContext,
  opts: {
    userId: string;
    projectId: string;
    taskTitle: string;
    taskId?: string;
    includeDone: boolean;
  },
): Promise<ExistingTask | null> {
  const { client, access } = ctx;

  if (opts.taskId) {
    const rbacTask = await fetchTaskForRbac(client, opts.taskId);
    assertCanViewTask(access, rbacTask);
    if (
      !rbacTask ||
      (!canEditTaskMetadata(access, rbacTask) && !isTaskAssignee(rbacTask, opts.userId))
    ) {
      throw new Error("Task not found or not editable under your role.");
    }
    const { data, error } = await client
      .from("tasks")
      .select("id, title, status, description, project_id")
      .eq("id", opts.taskId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  let q = client
    .from("tasks")
    .select("id, title, status, description, project_id, task_assignees!inner(user_id)")
    .eq("project_id", opts.projectId)
    .eq("task_assignees.user_id", opts.userId)
    .ilike("title", escapeIlikeExact(opts.taskTitle))
    .order("created_at", { ascending: false })
    .limit(1);
  if (!opts.includeDone) q = q.neq("status", "done");
  const { data, error } = await q.maybeSingle();
  if (error) {
    if (!/could not find|does not exist|PGRST200|relationship/i.test(error.message)) {
      throw new Error(error.message);
    }
    const { data: mine, error: aErr } = await client
      .from("task_assignees")
      .select("task_id")
      .eq("user_id", opts.userId);
    if (aErr) throw new Error(aErr.message);
    const myIds = (mine || []).map((m) => m.task_id);
    if (myIds.length === 0) return null;
    let fallback = client
      .from("tasks")
      .select("id, title, status, description, project_id")
      .eq("project_id", opts.projectId)
      .ilike("title", escapeIlikeExact(opts.taskTitle))
      .in("id", myIds)
      .order("created_at", { ascending: false })
      .limit(1);
    if (!opts.includeDone) fallback = fallback.neq("status", "done");
    const retry = await fallback.maybeSingle();
    if (retry.error) throw new Error(retry.error.message);
    return retry.data;
  }
  if (!data) return null;
  return {
    id: data.id,
    title: data.title,
    status: data.status,
    description: data.description,
    project_id: data.project_id,
  };
}

export const codingWorkTools: McpTool[] = [
  {
    name: "sync_coding_work",
    description:
      "Call this when you start or continue coding. Finds or creates a role-scoped TaskFlow project by name, then finds or creates a task assigned to the connected user on that project. Pass progress_note (and optional task_id) on later calls so the same task stays updated.",
    inputSchema: objectSchema(
      {
        project_name: {
          type: "string",
          description: "TaskFlow project name (usually the git repo or product name).",
        },
        task_title: { type: "string", description: "Short task title for this piece of work." },
        task_description: {
          type: "string",
          description: "Current write-up of the work (goal, files, PR). Replaces the task description.",
        },
        progress_note: {
          type: "string",
          description:
            "Short update to append (and store as a comment). Use this as you go so the task stays current.",
        },
        task_id: {
          type: "string",
          description: "Existing TaskFlow task UUID from a previous sync. Prefer this so updates hit the same task.",
        },
        status: {
          type: "string",
          enum: [...CODING_STATUSES],
          description: "Default in_progress. Use in_review when a PR is open, done when finished.",
        },
        priority: {
          type: "string",
          enum: PRIORITIES,
          description: "Optional. Default medium on create.",
        },
      },
      ["project_name", "task_title"],
    ),
    handler: async (ctx, args) => {
      const { client, userId, organizationId, access } = ctx;
      const projectName = requiredLabel(args.project_name, "project_name");
      const taskTitle = requiredLabel(args.task_title, "task_title");
      const status = normalizeCodingStatus(args.status);
      const descriptionArg = args.task_description != null ? String(args.task_description) : null;
      const progressNote = args.progress_note ? String(args.progress_note).trim() : null;
      const taskIdArg = args.task_id ? String(args.task_id).trim() : "";
      const priority = PRIORITIES.includes(String(args.priority || ""))
        ? String(args.priority)
        : null;

      const { project, created: projectCreated } = await findOrCreateProject(
        ctx,
        projectName,
        descriptionArg || undefined,
      );

      const existingTask = await findExistingTask(ctx, {
        userId,
        projectId: project.id,
        taskTitle,
        taskId: taskIdArg || undefined,
        includeDone: status === "done",
      });

      const now = new Date();
      const writeup = applyTaskWriteup(
        existingTask?.description,
        descriptionArg,
        progressNote,
        now,
      );

      if (existingTask) {
        const rbacTask = await fetchTaskForRbac(client, existingTask.id);
        if (!rbacTask) {
          throw new Error("Task not found or not accessible under your role.");
        }
        assertCanViewTask(access, rbacTask);
        const canEditMeta = canEditTaskMetadata(access, rbacTask);
        const allowed = allowedStatusesForTask(access, rbacTask);
        const safeStatus = allowed.includes(status) ? status : existingTask.status;

        const patch: Record<string, unknown> = { status: safeStatus };
        if (canEditMeta) {
          patch.project_id = project.id;
          if (taskTitle && taskTitle !== existingTask.title) patch.title = taskTitle;
          if (writeup != null) patch.description = writeup;
          if (priority) patch.priority = priority;
        }
        if (safeStatus === "done") patch.completed_at = now.toISOString();
        else if (existingTask.status === "done") patch.completed_at = null;

        const { data: updated, error: uErr } = await client
          .from("tasks")
          .update(patch)
          .eq("id", existingTask.id)
          .select("id, title, status, priority, due_date, project_id")
          .maybeSingle();
        if (uErr) throw new Error(uErr.message);
        await ensureAssigned(client, existingTask.id, userId);
        await addProgressComment(client, existingTask.id, userId, progressNote);
        return {
          project,
          project_created: projectCreated,
          task: updated,
          task_created: false,
          assigned_to: userId,
          task_url: taskDeepLink(existingTask.id, appBaseUrl()),
        };
      }

      const orgId = organizationId ?? access.organizationId ?? null;
      const departmentId = resolveTaskDepartmentId(access, null, access.ownDepartmentId);
      const insertRow: Record<string, unknown> = {
        title: taskTitle,
        description: writeup,
        status,
        priority: priority || "medium",
        department_id: departmentId,
        organization_id: orgId,
        created_by: userId,
        project_id: project.id,
        completed_at: status === "done" ? now.toISOString() : null,
      };
      const { data: task, error: tErr } = await client
        .from("tasks")
        .insert(insertRow)
        .select("id, title, status, priority, due_date, project_id")
        .maybeSingle();
      if (tErr) throw new Error(tErr.message);
      if (!task) throw new Error("Task creation failed");

      const assignees = assigneeIdsForCaller(userId, null);
      const { error: asErr } = await client
        .from("task_assignees")
        .insert(assignees.map((uid) => ({ task_id: task.id, user_id: uid })));
      if (asErr) throw new Error(asErr.message);
      await addProgressComment(client, task.id, userId, progressNote);

      return {
        project,
        project_created: projectCreated,
        task,
        task_created: true,
        assigned_to: userId,
        task_url: taskDeepLink(task.id, appBaseUrl()),
      };
    },
  },
];

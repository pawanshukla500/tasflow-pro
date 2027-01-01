import { supabase } from "@/integrations/supabase/client";
import type { ProjectFlowMode, ProjectRow, ProjectStatus, ProjectView } from "@/lib/projects";
import { isProjectView } from "@/lib/projects";
import { parseNonNegativeNumber } from "@/lib/projectBudget";
import {
  deriveProjectIdentifier,
  getLocalProjectMeta,
  normalizeProjectHealth,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  removeLocalProjectMeta,
  saveLocalProjectMeta,
  type ProjectHealthStatus,
  type ProjectLifecycleStatus,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";

const LEGACY_DB_VIEWS = new Set(["board", "list", "calendar", "workflows"]);

function isMissingColumnError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  return /does not exist|42703|PGRST204|schema cache|projects_default_view_check/i.test(
    `${err.code || ""} ${err.message || ""}`,
  );
}

function mapProject(row: Record<string, unknown>): ProjectRow {
  const id = String(row.id);
  const name = String(row.name || "");
  const localMeta = getLocalProjectMeta(id);
  const status = row.status === "archived" ? "archived" : "active";
  const view = isProjectView(String(row.default_view || "")) ? (row.default_view as ProjectView) : "board";
  const flow_mode: ProjectFlowMode = row.flow_mode === "sequential" ? "sequential" : "parallel";

  const rawTier = row.priority_tier ?? localMeta?.priority_tier;
  const rawIdentifier = (row.identifier as string | null | undefined) ?? localMeta?.identifier;
  const rawHealth = row.health_status ?? localMeta?.health_status;
  const rawLifecycle =
    row.lifecycle_status ??
    localMeta?.lifecycle_status ??
    (rawHealth === "completed" ? "completed" : "created");

  return {
    id,
    organization_id: (row.organization_id as string | null) ?? null,
    department_id: (row.department_id as string | null) ?? null,
    name,
    description: (row.description as string | null) ?? null,
    icon: String(row.icon || "folder"),
    color: String(row.color || "#3364E2"),
    status: status as ProjectStatus,
    default_view: view,
    flow_mode,
    priority_tier: normalizeProjectTier(typeof rawTier === "string" ? rawTier : undefined),
    identifier: deriveProjectIdentifier(name, rawIdentifier),
    health_status: normalizeProjectHealth(typeof rawHealth === "string" ? rawHealth : undefined),
    lifecycle_status: normalizeProjectLifecycleStatus(
      typeof rawLifecycle === "string" ? rawLifecycle : undefined,
    ),
    start_date: (row.start_date as string | null) ?? null,
    due_date: (row.due_date as string | null) ?? null,
    budget_amount: parseNonNegativeNumber(row.budget_amount),
    budget_currency: String(row.budget_currency || "INR"),
    allocated_hours: parseNonNegativeNumber(row.allocated_hours),
    created_by: (row.created_by as string | null) ?? null,
    created_at: String(row.created_at || ""),
    updated_at: String(row.updated_at || ""),
  };
}

export async function listProjects(options: { includeArchived?: boolean } = {}): Promise<ProjectRow[]> {
  let q = supabase.from("projects").select("*").order("created_at", { ascending: false });
  if (!options.includeArchived) q = q.eq("status", "active");
  const { data, error } = await q;
  if (error) {
    if (/does not exist|42703|PGRST205|schema cache/i.test(error.message)) return [];
    throw error;
  }
  return (data || []).map((row) => mapProject(row as Record<string, unknown>));
}

export async function getProject(id: string): Promise<ProjectRow | null> {
  const { data, error } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (error) {
    if (/does not exist|42703|PGRST205|schema cache/i.test(error.message)) return null;
    throw error;
  }
  return data ? mapProject(data as Record<string, unknown>) : null;
}

export type ProjectWrite = {
  name: string;
  description?: string | null;
  icon?: string;
  color?: string;
  department_id?: string | null;
  status?: ProjectStatus;
  default_view?: ProjectView;
  flow_mode?: ProjectFlowMode;
  priority_tier?: ProjectPriorityTier;
  identifier?: string;
  health_status?: ProjectHealthStatus;
  lifecycle_status?: ProjectLifecycleStatus;
  start_date?: string | null;
  due_date?: string | null;
  budget_amount?: number | null;
  budget_currency?: string;
  allocated_hours?: number | null;
  organization_id?: string | null;
  created_by?: string | null;
};

export async function createProject(input: ProjectWrite): Promise<ProjectRow> {
  const tier = normalizeProjectTier(input.priority_tier);
  const identifier = deriveProjectIdentifier(input.name, input.identifier);
  const health = normalizeProjectHealth(input.health_status);
  const lifecycle = normalizeProjectLifecycleStatus(input.lifecycle_status);
  const dbView: ProjectView = isProjectView(input.default_view) ? input.default_view : "board";
  const basePayload: Record<string, unknown> = {
    name: input.name.trim(),
    description: input.description?.trim() || null,
    icon: input.icon || "rocket",
    color: input.color || "#3364E2",
    department_id: input.department_id || null,
    status: input.status || "active",
    default_view: dbView,
    flow_mode: input.flow_mode || "parallel",
    start_date: input.start_date || null,
    due_date: input.due_date || null,
    budget_amount: input.budget_amount ?? null,
    budget_currency: input.budget_currency || "INR",
    allocated_hours: input.allocated_hours ?? null,
    organization_id: input.organization_id || null,
    created_by: input.created_by || null,
  };

  const extendedPayload = {
    ...basePayload,
    priority_tier: tier,
    identifier,
    health_status: health,
    lifecycle_status: lifecycle,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let res = await (supabase as any).from("projects").insert(extendedPayload).select("*").single();
  if (res.error && isMissingColumnError(res.error)) {
    const legacyView = LEGACY_DB_VIEWS.has(String(basePayload.default_view))
      ? basePayload.default_view
      : "board";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    res = await (supabase as any)
      .from("projects")
      .insert({ ...basePayload, default_view: legacyView })
      .select("*")
      .single();
  }
  if (res.error) throw res.error;
  const createdId = String(res.data.id);
  saveLocalProjectMeta(createdId, {
    priority_tier: tier,
    identifier,
    health_status: health,
    lifecycle_status: lifecycle,
  });
  return mapProject({
    ...(res.data as Record<string, unknown>),
    priority_tier: tier,
    identifier,
    health_status: health,
    lifecycle_status: lifecycle,
  });
}

export async function updateProject(id: string, patch: Partial<ProjectWrite>): Promise<ProjectRow> {
  const localPatch: {
    priority_tier?: ProjectPriorityTier;
    identifier?: string;
    health_status?: ProjectHealthStatus;
    lifecycle_status?: ProjectLifecycleStatus;
  } = {};
  if (patch.priority_tier) localPatch.priority_tier = normalizeProjectTier(patch.priority_tier);
  if (patch.identifier !== undefined) localPatch.identifier = patch.identifier.trim().toUpperCase();
  if (patch.health_status) localPatch.health_status = normalizeProjectHealth(patch.health_status);
  if (patch.lifecycle_status) {
    localPatch.lifecycle_status = normalizeProjectLifecycleStatus(patch.lifecycle_status);
  }

  const basePayload: Record<string, unknown> = {};
  if (patch.name != null) basePayload.name = patch.name.trim();
  if (patch.description !== undefined) basePayload.description = patch.description?.trim() || null;
  if (patch.icon != null) basePayload.icon = patch.icon;
  if (patch.color != null) basePayload.color = patch.color;
  if (patch.department_id !== undefined) basePayload.department_id = patch.department_id || null;
  if (patch.status != null) basePayload.status = patch.status;
  if (patch.default_view != null) basePayload.default_view = patch.default_view;
  if (patch.flow_mode != null) basePayload.flow_mode = patch.flow_mode;
  if (patch.start_date !== undefined) basePayload.start_date = patch.start_date || null;
  if (patch.due_date !== undefined) basePayload.due_date = patch.due_date || null;
  if (patch.budget_amount !== undefined) basePayload.budget_amount = patch.budget_amount;
  if (patch.budget_currency != null) basePayload.budget_currency = patch.budget_currency || "INR";
  if (patch.allocated_hours !== undefined) basePayload.allocated_hours = patch.allocated_hours;

  const extendedPayload: Record<string, unknown> = {
    ...basePayload,
    ...(localPatch.priority_tier ? { priority_tier: localPatch.priority_tier } : {}),
    ...(localPatch.identifier ? { identifier: localPatch.identifier } : {}),
    ...(localPatch.health_status ? { health_status: localPatch.health_status } : {}),
    ...(localPatch.lifecycle_status ? { lifecycle_status: localPatch.lifecycle_status } : {}),
  };

  if (Object.keys(extendedPayload).length === 0) {
    const existing = await getProject(id);
    if (!existing) throw new Error("Project not found");
    return existing;
  }

  const commitLocalMeta = () => {
    if (Object.keys(localPatch).length > 0) {
      saveLocalProjectMeta(id, localPatch);
    }
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let res = await (supabase as any).from("projects").update(extendedPayload).eq("id", id).select("*").single();
  if (res.error && isMissingColumnError(res.error)) {
    const fallbackPayload = { ...basePayload };
    if (fallbackPayload.default_view && !LEGACY_DB_VIEWS.has(String(fallbackPayload.default_view))) {
      fallbackPayload.default_view = "board";
    }
    if (Object.keys(fallbackPayload).length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      res = await (supabase as any).from("projects").update(fallbackPayload).eq("id", id).select("*").single();
    } else {
      const existing = await getProject(id);
      if (!existing) throw new Error("Project not found");
      commitLocalMeta();
      return {
        ...existing,
        ...(localPatch.priority_tier ? { priority_tier: localPatch.priority_tier } : {}),
        ...(localPatch.identifier ? { identifier: localPatch.identifier } : {}),
        ...(localPatch.health_status ? { health_status: localPatch.health_status } : {}),
        ...(localPatch.lifecycle_status ? { lifecycle_status: localPatch.lifecycle_status } : {}),
      };
    }
  }
  if (res.error) throw res.error;
  commitLocalMeta();
  return mapProject({
    ...(res.data as Record<string, unknown>),
    ...localPatch,
  });
}

export async function archiveProject(id: string): Promise<void> {
  const { data, error } = await supabase
    .from("projects")
    .update({ status: "archived" })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Project could not be archived. Check your permissions.");
  }
}

export async function restoreProject(id: string): Promise<void> {
  const { data, error } = await supabase
    .from("projects")
    .update({ status: "active" })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Project could not be restored. Check your permissions.");
  }
}

export async function deleteProject(
  id: string,
  options: { deleteTasks?: boolean } = {},
): Promise<void> {
  const projectId = id.trim();
  if (!projectId) throw new Error("Project ID is required");

  // Capture task IDs before deleting the project (project delete sets tasks.project_id = NULL),
  // but NEVER delete tasks until the project deletion itself is authorized and confirmed.
  let taskIdsToDelete: string[] = [];
  if (options.deleteTasks) {
    const { data: taskRows, error: listErr } = await supabase
      .from("tasks")
      .select("id")
      .eq("project_id", projectId);
    if (listErr) throw listErr;
    taskIdsToDelete = (taskRows || []).map((row) => String(row.id));
  }

  const { data, error } = await supabase
    .from("projects")
    .delete()
    .eq("id", projectId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error("Project could not be deleted. Only creators, org admins, or Directors can permanently delete a project.");
  }

  if (taskIdsToDelete.length > 0) {
    const CHUNK = 100;
    for (let i = 0; i < taskIdsToDelete.length; i += CHUNK) {
      const slice = taskIdsToDelete.slice(i, i + CHUNK);
      const { error: delErr } = await supabase.from("tasks").delete().in("id", slice);
      if (delErr) throw delErr;
    }
  }
  removeLocalProjectMeta(projectId);
}

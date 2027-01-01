import type { TaskRow } from "@/hooks/useTasks";
import type { ProjectRow } from "@/lib/projects";
import { pipelineStatusOf, type ProjectPipelineStatus } from "@/lib/projectPipeline";
import { todayIST } from "@/lib/time";

/**
 * Huly Platform Tracker Priority Segregation Model
 * Adapted from hcengineering/platform plugins/tracker/src/index.ts (IssuePriority, Project, Milestone)
 * extended with explicit P0 / P1 / P2 / P3 project & issue segregation.
 */

export const PROJECT_PRIORITY_TIERS = ["P0", "P1", "P2", "P3"] as const;
export type ProjectPriorityTier = (typeof PROJECT_PRIORITY_TIERS)[number];

export const PROJECT_LIFECYCLE_STATUSES = ["created", "working", "completed"] as const;
export type ProjectLifecycleStatus = (typeof PROJECT_LIFECYCLE_STATUSES)[number];

export const PROJECT_HEALTH_STATUSES = ["on_track", "at_risk", "off_track", "completed"] as const;
export type ProjectHealthStatus = (typeof PROJECT_HEALTH_STATUSES)[number];

export const LIFECYCLE_META: Record<
  ProjectLifecycleStatus,
  { label: string; description: string; dotClass: string; badgeClass: string }
> = {
  created: {
    label: "Created",
    description: "Scoped and queued before active execution starts",
    dotClass: "bg-muted-foreground",
    badgeClass: "bg-muted/70 text-foreground/80 border-border",
  },
  working: {
    label: "Working",
    description: "Actively in execution with live team deliverables",
    dotClass: "bg-primary",
    badgeClass: "bg-primary/12 text-primary border-primary/30",
  },
  completed: {
    label: "Completed",
    description: "Delivered, signed off, and wrapped up",
    dotClass: "bg-success",
    badgeClass: "bg-success/12 text-success border-success/30",
  },
};

export interface TierMeta {
  tier: ProjectPriorityTier;
  label: string;
  shortLabel: string;
  description: string;
  color: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
  dbPriority: "urgent" | "high" | "medium" | "low";
  rank: number;
}

export const TIER_META: Record<ProjectPriorityTier, TierMeta> = {
  P0: {
    tier: "P0",
    label: "P0 Critical",
    shortLabel: "P0",
    description: "Core operational initiatives and immediate blockers",
    color: "var(--huly-priority-urgent)",
    bgClass: "huly-tier-p0",
    textClass: "",
    borderClass: "",
    dbPriority: "urgent",
    rank: 0,
  },
  P1: {
    tier: "P1",
    label: "P1 High",
    shortLabel: "P1",
    description: "Core roadmap deliverables and high-impact tracks",
    color: "var(--huly-priority-high)",
    bgClass: "huly-tier-p1",
    textClass: "",
    borderClass: "",
    dbPriority: "high",
    rank: 1,
  },
  P2: {
    tier: "P2",
    label: "P2 Standard",
    shortLabel: "P2",
    description: "Scheduled operational work and steady improvements",
    color: "var(--huly-priority-medium)",
    bgClass: "huly-tier-p2",
    textClass: "",
    borderClass: "",
    dbPriority: "medium",
    rank: 2,
  },
  P3: {
    tier: "P3",
    label: "P3 Low",
    shortLabel: "P3",
    description: "Backlog exploration, polish and lower-urgency work",
    color: "var(--huly-priority-low)",
    bgClass: "huly-tier-p3",
    textClass: "",
    borderClass: "",
    dbPriority: "low",
    rank: 3,
  },
};

export const HEALTH_META: Record<
  ProjectHealthStatus,
  { label: string; dotClass: string; badgeClass: string }
> = {
  on_track: {
    label: "On Track",
    dotClass: "bg-success",
    badgeClass: "bg-success/12 text-success border-success/25",
  },
  at_risk: {
    label: "At Risk",
    dotClass: "bg-warning",
    badgeClass: "bg-warning/15 text-warning border-warning/30",
  },
  off_track: {
    label: "Off Track",
    dotClass: "bg-destructive",
    badgeClass: "bg-destructive/12 text-destructive border-destructive/30",
  },
  completed: {
    label: "Completed",
    dotClass: "bg-primary",
    badgeClass: "bg-primary/12 text-primary border-primary/25",
  },
};

/** Map TaskFlow Pro DB priority strings ('urgent' | 'critical' | 'high' | 'medium' | 'low') to P0–P3. */
export function taskPriorityToTier(priority: string | null | undefined): ProjectPriorityTier {
  const norm = String(priority || "").trim().toLowerCase();
  if (norm === "p0" || norm === "urgent" || norm === "critical") return "P0";
  if (norm === "p1" || norm === "high") return "P1";
  if (norm === "p3" || norm === "low") return "P3";
  return "P2";
}

/** Map P0–P3 tier to TaskFlow Pro DB priority string. */
export function tierToDbPriority(tier: ProjectPriorityTier): "urgent" | "high" | "medium" | "low" {
  return TIER_META[tier].dbPriority;
}

export function isProjectPriorityTier(value: string | null | undefined): value is ProjectPriorityTier {
  return !!value && (PROJECT_PRIORITY_TIERS as readonly string[]).includes(value.toUpperCase());
}

export function normalizeProjectTier(value: string | null | undefined): ProjectPriorityTier {
  const upper = String(value || "").trim().toUpperCase();
  if (upper === "P0" || upper === "URGENT" || upper === "CRITICAL") return "P0";
  if (upper === "P1" || upper === "HIGH") return "P1";
  if (upper === "P3" || upper === "LOW") return "P3";
  return "P2";
}

export function normalizeProjectHealth(value: string | null | undefined): ProjectHealthStatus {
  const lower = String(value || "").trim().toLowerCase();
  if (lower === "at_risk" || lower === "off_track" || lower === "completed") return lower;
  return "on_track";
}

export function isProjectLifecycleStatus(
  value: string | null | undefined,
): value is ProjectLifecycleStatus {
  return !!value && (PROJECT_LIFECYCLE_STATUSES as readonly string[]).includes(value.toLowerCase());
}

export function normalizeProjectLifecycleStatus(
  value: string | null | undefined,
): ProjectLifecycleStatus {
  const lower = String(value || "").trim().toLowerCase();
  if (lower === "working" || lower === "in_progress" || lower === "active") return "working";
  if (lower === "completed" || lower === "done" || lower === "finished") return "completed";
  return "created";
}

/** Derive a clean 2–4 letter Huly project identifier (e.g. "Operations Hub" -> "OPS"). */
export function deriveProjectIdentifier(name: string, explicit?: string | null): string {
  const cleanedExplicit = (explicit || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5);
  if (cleanedExplicit.length >= 2) return cleanedExplicit;

  const words = (name || "")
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

/** Deterministic collision-resistant numeric fallback when DB issue_number isn't populated yet. */
export function stableIssueNumber(taskId: string, explicitNumber?: number | null): number {
  if (typeof explicitNumber === "number" && Number.isFinite(explicitNumber) && explicitNumber > 0) {
    return Math.floor(explicitNumber);
  }
  // 32-bit FNV-1a mapped across 900,000 buckets (100000..999999) to avoid short-modulo collisions.
  let hash = 0x811c9dc5;
  for (let i = 0; i < taskId.length; i++) {
    hash ^= taskId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % 900_000) + 100_000;
}

export function formatIssueKey(
  projectIdentifier: string | null | undefined,
  taskId: string,
  issueNumber?: number | null,
): string {
  const prefix = (projectIdentifier || "TSK").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5) || "TSK";
  return `${prefix}-${stableIssueNumber(taskId, issueNumber)}`;
}

/** Local metadata cache for project P0–P3 tier / identifier / health when remote Supabase migration is pending. */
const LOCAL_PROJECT_META_KEY = "taskflow_huly_project_meta_v1";

export interface LocalProjectMeta {
  priority_tier?: ProjectPriorityTier;
  identifier?: string;
  health_status?: ProjectHealthStatus;
  lifecycle_status?: ProjectLifecycleStatus;
}

export function readAllLocalProjectMeta(): Record<string, LocalProjectMeta> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_PROJECT_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function getLocalProjectMeta(projectId: string): LocalProjectMeta | undefined {
  return readAllLocalProjectMeta()[projectId];
}

export function saveLocalProjectMeta(projectId: string, patch: LocalProjectMeta): void {
  if (typeof window === "undefined") return;
  try {
    const all = readAllLocalProjectMeta();
    all[projectId] = { ...(all[projectId] || {}), ...patch };
    window.localStorage.setItem(LOCAL_PROJECT_META_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

export function removeLocalProjectMeta(projectId: string): void {
  if (typeof window === "undefined") return;
  try {
    const all = readAllLocalProjectMeta();
    if (!(projectId in all)) return;
    delete all[projectId];
    window.localStorage.setItem(LOCAL_PROJECT_META_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

export function groupProjectsByTier<T extends Pick<ProjectRow, "priority_tier">>(
  projects: T[],
): Record<ProjectPriorityTier, T[]> {
  const buckets: Record<ProjectPriorityTier, T[]> = { P0: [], P1: [], P2: [], P3: [] };
  for (const p of projects) {
    buckets[normalizeProjectTier(p.priority_tier)].push(p);
  }
  return buckets;
}

export interface PriorityBucketStats {
  tier: ProjectPriorityTier;
  total: number;
  open: number;
  working: number;
  done: number;
}

export interface WorkstreamProgress {
  id: string;
  title: string;
  description: string | null;
  total: number;
  done: number;
  working: number;
  blocked: number;
  pct: number;
}

export interface MemberWorkload {
  userId: string;
  name: string;
  open: number;
  working: number;
  p0Open: number;
  done: number;
}

export interface ProjectOverviewSummary {
  totalTasks: number;
  openTasks: number;
  workingTasks: TaskRow[];
  reviewTasks: TaskRow[];
  blockedTasks: TaskRow[];
  overdueTasks: TaskRow[];
  doneCount: number;
  completionPct: number;
  priorityBreakdown: PriorityBucketStats[];
  statusCounts: Record<ProjectPipelineStatus, number>;
  workstreams: WorkstreamProgress[];
  teamWorkload: MemberWorkload[];
  computedHealth: ProjectHealthStatus;
}

export function computeProjectOverview(
  project: Pick<ProjectRow, "id" | "health_status" | "lifecycle_status" | "due_date">,
  tasks: TaskRow[],
  sections: { id: string; title: string; description?: string | null }[],
): ProjectOverviewSummary {
  const today = todayIST();
  const statusCounts: Record<ProjectPipelineStatus, number> = {
    todo: 0,
    in_progress: 0,
    pending_review: 0,
    done: 0,
    blocked: 0,
  };

  const priorityMap: Record<ProjectPriorityTier, PriorityBucketStats> = {
    P0: { tier: "P0", total: 0, open: 0, working: 0, done: 0 },
    P1: { tier: "P1", total: 0, open: 0, working: 0, done: 0 },
    P2: { tier: "P2", total: 0, open: 0, working: 0, done: 0 },
    P3: { tier: "P3", total: 0, open: 0, working: 0, done: 0 },
  };

  const workingTasks: TaskRow[] = [];
  const reviewTasks: TaskRow[] = [];
  const blockedTasks: TaskRow[] = [];
  const overdueTasks: TaskRow[] = [];
  const memberMap = new Map<string, MemberWorkload>();

  for (const task of tasks) {
    const st = pipelineStatusOf(task.status);
    statusCounts[st] += 1;
    const tier = taskPriorityToTier(task.priority);
    priorityMap[tier].total += 1;
    if (st === "done") {
      priorityMap[tier].done += 1;
    } else {
      priorityMap[tier].open += 1;
      if (st === "in_progress" || st === "pending_review") {
        priorityMap[tier].working += 1;
      }
    }

    if (st === "in_progress") workingTasks.push(task);
    if (st === "pending_review") reviewTasks.push(task);
    if (st === "blocked") blockedTasks.push(task);
    if (st !== "done" && task.due_date && task.due_date.slice(0, 10) < today) {
      overdueTasks.push(task);
    }

    const assignees = task.assignees?.length
      ? task.assignees
      : [{ user_id: "unassigned", name: "Unassigned" }];
    for (const a of assignees) {
      const entry = memberMap.get(a.user_id) || {
        userId: a.user_id,
        name: a.name || "Member",
        open: 0,
        working: 0,
        p0Open: 0,
        done: 0,
      };
      if (st === "done") {
        entry.done += 1;
      } else {
        entry.open += 1;
        if (st === "in_progress" || st === "pending_review") entry.working += 1;
        if (tier === "P0") entry.p0Open += 1;
      }
      memberMap.set(a.user_id, entry);
    }
  }

  const byPrioritySort = (a: TaskRow, b: TaskRow) =>
    TIER_META[taskPriorityToTier(a.priority)].rank - TIER_META[taskPriorityToTier(b.priority)].rank;

  workingTasks.sort(byPrioritySort);
  reviewTasks.sort(byPrioritySort);
  blockedTasks.sort(byPrioritySort);
  overdueTasks.sort(byPrioritySort);

  const workstreams: WorkstreamProgress[] = sections.map((sec) => {
    const secTasks = tasks.filter((t) => t.section_id === sec.id);
    const done = secTasks.filter((t) => pipelineStatusOf(t.status) === "done").length;
    const working = secTasks.filter((t) => {
      const st = pipelineStatusOf(t.status);
      return st === "in_progress" || st === "pending_review";
    }).length;
    const blocked = secTasks.filter((t) => pipelineStatusOf(t.status) === "blocked").length;
    const total = secTasks.length;
    return {
      id: sec.id,
      title: sec.title,
      description: sec.description ?? null,
      total,
      done,
      working,
      blocked,
      pct: total > 0 ? Math.round((done / total) * 100) : 0,
    };
  });

  const totalTasks = tasks.length;
  const doneCount = statusCounts.done;
  const openTasks = totalTasks - doneCount;
  const completionPct = totalTasks > 0 ? Math.round((doneCount / totalTasks) * 100) : 0;

  let computedHealth: ProjectHealthStatus = normalizeProjectHealth(project.health_status);
  if (project.lifecycle_status === "completed" || (totalTasks > 0 && doneCount === totalTasks)) {
    computedHealth = "completed";
  } else if (blockedTasks.length >= 2 || overdueTasks.length >= 3) {
    computedHealth = "off_track";
  } else if (blockedTasks.length > 0 || overdueTasks.length > 0) {
    computedHealth = "at_risk";
  }

  const teamWorkload = [...memberMap.values()].sort(
    (a, b) => b.p0Open - a.p0Open || b.working - a.working || b.open - a.open,
  );

  return {
    totalTasks,
    openTasks,
    workingTasks,
    reviewTasks,
    blockedTasks,
    overdueTasks,
    doneCount,
    completionPct,
    priorityBreakdown: PROJECT_PRIORITY_TIERS.map((tier) => priorityMap[tier]),
    statusCounts,
    workstreams,
    teamWorkload,
    computedHealth,
  };
}

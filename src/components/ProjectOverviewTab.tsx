import { useMemo } from "react";
import {
  Activity,
  AlertOctagon,
  Calendar,
  CheckCircle2,
  Clock,
  Copy,
  GitBranch,
  Layers,
  Plus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { shortProjectId } from "@/lib/projectDocx";
import { Button } from "@/components/ui/button";
import {
  HulyPriorityIcon,
  HulyStatusIcon,
  ProjectHealthBadge,
  ProjectLifecycleBadge,
  ProjectLifecycleIcon,
  ProjectTierBadge,
} from "@/components/HulyIcons";
import {
  computeProjectOverview,
  deriveProjectIdentifier,
  formatIssueKey,
  LIFECYCLE_META,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  PROJECT_LIFECYCLE_STATUSES,
  TIER_META,
  type ProjectLifecycleStatus,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import type { ProjectRow } from "@/lib/projects";
import type { TaskRow } from "@/hooks/useTasks";
import { formatDateIST } from "@/lib/time";
import { formatHours } from "@/lib/projectBudget";
import { cn } from "@/lib/utils";

interface ProjectOverviewTabProps {
  project: ProjectRow;
  tasks: TaskRow[];
  sections: { id: string; title: string; description?: string | null }[];
  workflows: {
    id: string;
    title: string;
    status: string;
    priority: string;
    current_stage_position: number;
    outcome_label?: string | null;
  }[];
  onOpenTask: (task: TaskRow) => void;
  onCreateTask: (status?: string) => void;
  onJumpToIssues: (priorityFilter?: ProjectPriorityTier) => void;
  onJumpToWorkflows: () => void;
  onUpdateTier?: (tier: ProjectPriorityTier) => void;
  onUpdateLifecycle?: (status: ProjectLifecycleStatus) => void;
}

/**
 * Huly-inspired Project Overview & Working Dashboard.
 * Answers at a glance:
 *  1. What is this project & its P0/P1/P2/P3 tier & health?
 *  2. What is actively being worked on RIGHT NOW (Working / In Review / Blocked)?
 *  3. How are issues segregated across P0 / P1 / P2 / P3?
 *  4. How are workstreams / milestones & team workload tracking?
 */
export function ProjectOverviewTab({
  project,
  tasks,
  sections,
  workflows,
  onOpenTask,
  onCreateTask,
  onJumpToIssues,
  onJumpToWorkflows,
  onUpdateTier,
  onUpdateLifecycle,
}: ProjectOverviewTabProps) {
  const identifier = deriveProjectIdentifier(project.name, project.identifier);
  const tier = normalizeProjectTier(project.priority_tier);
  const lifecycle = normalizeProjectLifecycleStatus(project.lifecycle_status);
  const summary = useMemo(
    () => computeProjectOverview(project, tasks, sections),
    [project, tasks, sections],
  );

  const activeWorkItems = useMemo(
    () => [...summary.blockedTasks, ...summary.workingTasks, ...summary.reviewTasks],
    [summary.blockedTasks, summary.workingTasks, summary.reviewTasks],
  );

  return (
    <div
      className="flex-1 overflow-y-auto px-4 md:px-6 py-5 space-y-5"
      data-testid="project-overview-tab"
    >
      {/* Top Charter & Health Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_296px] gap-4">
        <div className="huly-panel p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="huly-mono-key rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold">
                {identifier}
              </span>
              <ProjectTierBadge tier={tier} showLabel />
              <ProjectLifecycleBadge status={lifecycle} />
              <ProjectHealthBadge health={summary.computedHealth} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onUpdateLifecycle && (
                <div
                  className="inline-flex items-center rounded-md border border-border bg-background/60 p-0.5"
                  aria-label="Set project status"
                >
                  {PROJECT_LIFECYCLE_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      data-testid={`overview-lifecycle-${st}`}
                      onClick={() => onUpdateLifecycle(st)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                        lifecycle === st
                          ? LIFECYCLE_META[st].badgeClass
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <ProjectLifecycleIcon status={st} className="h-3 w-3" />
                      <span>{LIFECYCLE_META[st].label}</span>
                    </button>
                  ))}
                </div>
              )}
              {onUpdateTier && (
                <div className="flex items-center gap-1" aria-label="Set project priority tier">
                  {(["P0", "P1", "P2", "P3"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => onUpdateTier(t)}
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[11px] font-mono font-medium border transition-colors cursor-pointer",
                        tier === t
                          ? cn(TIER_META[t].bgClass, TIER_META[t].textClass, TIER_META[t].borderClass)
                          : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <p className="text-[13px] leading-relaxed text-foreground/85">
            {project.description?.trim() ||
              "Define the charter, deliverables, and ownership for this project space. Every task in Issues, Board, Calendar, and Workflows rolls up here automatically."}
          </p>

          {/* Segmented Completion Progress */}
          <div className="pt-1 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Overall completion</span>
              <span className="font-mono-num text-foreground font-semibold">
                {summary.doneCount}/{summary.totalTasks} issues ({summary.completionPct}%)
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden flex">
              {summary.totalTasks > 0 && (
                <>
                  <div
                    className="h-full bg-success transition-opacity"
                    style={{ width: `${(summary.statusCounts.done / summary.totalTasks) * 100}%` }}
                  />
                  <div
                    className="h-full bg-primary transition-opacity"
                    style={{ width: `${(summary.statusCounts.in_progress / summary.totalTasks) * 100}%` }}
                  />
                  <div
                    className="h-full bg-warning transition-opacity"
                    style={{ width: `${(summary.statusCounts.pending_review / summary.totalTasks) * 100}%` }}
                  />
                  <div
                    className="h-full bg-destructive transition-opacity"
                    style={{ width: `${(summary.statusCounts.blocked / summary.totalTasks) * 100}%` }}
                  />
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground pt-0.5">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-primary" />
                Working <strong className="font-mono-num text-foreground">{summary.statusCounts.in_progress}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-warning" />
                In Review <strong className="font-mono-num text-foreground">{summary.statusCounts.pending_review}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-muted-foreground/50" />
                Backlog / Todo <strong className="font-mono-num text-foreground">{summary.statusCounts.todo}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-destructive" />
                Blocked <strong className="font-mono-num text-foreground">{summary.statusCounts.blocked}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Right Metadata Card (Huly Properties Panel) */}
        <div className="huly-panel p-4 space-y-2.5 min-w-0">
          <p className="section-label">Project Properties</p>
          <dl className="grid grid-cols-[96px_1fr] gap-y-2 text-xs">
            <dt className="text-muted-foreground">Project ID</dt>
            <dd className="min-w-0">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(project.id)
                    .then(() => toast.success("Project ID copied for MCP"))
                    .catch(() => toast.error("Could not copy Project ID"));
                }}
                title={project.id}
                className="inline-flex items-center gap-1.5 font-mono text-[11px] text-foreground hover:text-primary transition-colors cursor-pointer max-w-full"
              >
                <span className="truncate">{shortProjectId(project.id)}</span>
                <Copy className="h-3 w-3 shrink-0 text-muted-foreground" />
              </button>
            </dd>

            <dt className="text-muted-foreground">Status</dt>
            <dd className="font-medium text-foreground">{LIFECYCLE_META[lifecycle].label}</dd>

            <dt className="text-muted-foreground">Priority Tier</dt>
            <dd className="font-medium text-foreground">{TIER_META[tier].label}</dd>

            <dt className="text-muted-foreground">Work Flow</dt>
            <dd className="capitalize text-foreground">{project.flow_mode || "parallel"}</dd>

            <dt className="text-muted-foreground">Timeline</dt>
            <dd className="text-foreground inline-flex items-center gap-1">
              <Calendar className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="font-mono-num">
                {project.start_date ? formatDateIST(project.start_date) : "Unset"}
              </span>
              <span className="text-muted-foreground">to</span>
              <span className="font-mono-num">
                {project.due_date ? formatDateIST(project.due_date) : "No target"}
              </span>
            </dd>

            <dt className="text-muted-foreground">Overdue</dt>
            <dd
              className={cn(
                "font-medium",
                summary.overdueTasks.length > 0 ? "text-destructive" : "text-success",
              )}
            >
              {summary.overdueTasks.length > 0 ? (
                <>
                  <span className="font-mono-num">{summary.overdueTasks.length}</span> overdue
                </>
              ) : (
                "None"
              )}
            </dd>

            <dt className="text-muted-foreground">Workflows</dt>
            <dd className="text-foreground">
              <span className="font-mono-num">{workflows.length}</span> linked
            </dd>
          </dl>
        </div>
      </div>

      {/* Main 2-Column Body: Working Now + Priority Breakdown / Workstreams / Team */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_304px] gap-4">
        {/* Left: Working Now + Blockers */}
        <div className="space-y-4 min-w-0">
          <section className="huly-panel overflow-hidden" data-testid="project-working-now">
            <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
              <div className="flex items-center gap-2">
                <Activity className="h-3.5 w-3.5 text-primary" />
                <h3 className="text-[13px] font-medium text-foreground">
                  Working Now & Active Review
                </h3>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
                  {activeWorkItems.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => onJumpToIssues()}
                >
                  View all issues
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => onCreateTask("in_progress")}
                >
                  <Plus className="h-3 w-3 mr-1" />
                  Add active issue
                </Button>
              </div>
            </div>

            {activeWorkItems.length === 0 ? (
              <div className="px-4 py-8 text-center space-y-1.5">
                <CheckCircle2 className="h-6 w-6 text-muted-foreground/50 mx-auto" />
                <p className="text-[13px] font-medium text-foreground">Nothing actively in progress</p>
                <p className="text-xs text-muted-foreground">
                  Move a task to In Progress or create a new active issue to track daily execution here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {activeWorkItems.slice(0, 10).map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onOpenTask(task)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-left huly-list-row cursor-pointer"
                  >
                    <HulyStatusIcon status={task.status} />
                    <span className="huly-mono-key w-[84px] whitespace-nowrap shrink-0">
                      {formatIssueKey(identifier, task.id)}
                    </span>
                    <HulyPriorityIcon priority={task.priority} />
                    <span className="flex-1 min-w-0 truncate text-[13px] font-medium text-foreground">
                      {task.title}
                    </span>
                    {task.status === "blocked" && (
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-destructive/12 text-destructive border border-destructive/25 shrink-0">
                        <AlertOctagon className="h-2.5 w-2.5" />
                        Blocked
                      </span>
                    )}
                    {formatHours(task.estimated_hours) && (
                      <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-mono-num text-muted-foreground shrink-0">
                        <Clock className="h-3 w-3" />
                        {formatHours(task.estimated_hours)}
                      </span>
                    )}
                    <span className="text-xs text-muted-foreground truncate max-w-[110px] shrink-0">
                      {task.assignees?.[0]?.name || "Unassigned"}
                    </span>
                    {task.due_date && (
                      <span className="text-[11px] font-mono-num text-muted-foreground shrink-0">
                        {formatDateIST(task.due_date)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Workstreams / Milestones Progress */}
          <section className="huly-panel overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
              <div className="flex items-center gap-2">
                <Layers className="h-3.5 w-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium text-foreground">
                  Workstreams & Milestones
                </h3>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
                  {summary.workstreams.length}
                </span>
              </div>
            </div>
            {summary.workstreams.length === 0 ? (
              <div className="px-4 py-6 text-xs text-muted-foreground">
                No workstream sections defined yet. Add sections in the Board or Issues view to track milestone progress.
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {summary.workstreams.map((ws) => (
                  <div key={ws.id} className="px-4 py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-foreground truncate">{ws.title}</p>
                        {ws.description && (
                          <p className="text-xs text-muted-foreground truncate">{ws.description}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0 text-xs">
                        {ws.working > 0 && (
                          <span className="text-primary">
                            <span className="font-mono-num">{ws.working}</span> working
                          </span>
                        )}
                        <span className="font-mono-num text-muted-foreground">
                          {ws.done}/{ws.total}
                        </span>
                        <span className="font-mono-num font-semibold text-foreground w-9 text-right">{ws.pct}%</span>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full bg-primary transition-opacity"
                        style={{ width: `${ws.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Priority Segregation Matrix (P0 to P3) + Team Workload + Linked Workflows */}
        <div className="space-y-4 min-w-0">
          <section className="huly-panel overflow-hidden" data-testid="project-priority-matrix">
            <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
              <h3 className="text-[13px] font-medium text-foreground">
                Priority segregation (P0 to P3)
              </h3>
              <span className="text-[11px] text-muted-foreground">Click to filter</span>
            </div>
            <div className="divide-y divide-border/60">
              {summary.priorityBreakdown.map((bucket) => {
                const meta = TIER_META[bucket.tier];
                const pct =
                  summary.totalTasks > 0
                    ? Math.round((bucket.total / summary.totalTasks) * 100)
                    : 0;
                return (
                  <button
                    key={bucket.tier}
                    type="button"
                    onClick={() => onJumpToIssues(bucket.tier)}
                    className="w-full px-4 py-2.5 text-left hover:bg-muted/40 transition-colors cursor-pointer space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <HulyPriorityIcon priority={bucket.tier} />
                        <span>{meta.label}</span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        <strong className="font-mono-num text-foreground">{bucket.open}</strong> open,{" "}
                        <span className="font-mono-num">{bucket.done}</span> done
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full transition-opacity"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: meta.color,
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Team Workload */}
          <section className="huly-panel overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
              <div className="flex items-center gap-2">
                <Users className="h-3.5 w-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium text-foreground">Team Workload</h3>
              </div>
              <span className="text-[11px] font-mono-num text-muted-foreground">
                {summary.teamWorkload.length}
              </span>
            </div>
            {summary.teamWorkload.length === 0 ? (
              <div className="px-4 py-5 text-xs text-muted-foreground">No assigned tasks yet.</div>
            ) : (
              <div className="divide-y divide-border/60">
                {summary.teamWorkload.slice(0, 6).map((member) => (
                  <div key={member.userId} className="flex items-center justify-between gap-2 px-4 py-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="h-6 w-6 rounded-full bg-primary/15 text-primary text-[10px] font-semibold flex items-center justify-center shrink-0">
                        {member.name
                          .trim()
                          .split(/\s+/)
                          .map((p) => p[0])
                          .join("")
                          .slice(0, 2)
                          .toUpperCase()}
                      </span>
                      <span className="text-xs font-medium text-foreground truncate">{member.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-[11px]">
                      {member.p0Open > 0 && (
                        <span className="rounded huly-tier-p0 border px-1.5 py-0.5 font-mono-num font-semibold">
                          {member.p0Open} P0
                        </span>
                      )}
                      <span className="text-primary whitespace-nowrap">
                        <span className="font-mono-num font-medium">{member.working}</span> active
                      </span>
                      <span className="text-muted-foreground whitespace-nowrap">
                        <span className="font-mono-num">{member.open}</span> open
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Linked Workflows */}
          <section className="huly-panel overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
              <div className="flex items-center gap-2">
                <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium text-foreground">Workflows</h3>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] text-muted-foreground"
                onClick={onJumpToWorkflows}
              >
                Open
              </Button>
            </div>
            {workflows.length === 0 ? (
              <div className="px-4 py-4 text-xs text-muted-foreground">
                No multi-stage workflows attached to this project.
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {workflows.slice(0, 4).map((wf) => (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={onJumpToWorkflows}
                    className="w-full flex items-center justify-between gap-2 px-4 py-2 text-left huly-list-row cursor-pointer"
                  >
                    <span className="text-xs font-medium text-foreground truncate">{wf.title}</span>
                    <span className="text-[11px] text-muted-foreground shrink-0">
                      Stage <span className="font-mono-num">{wf.current_stage_position}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

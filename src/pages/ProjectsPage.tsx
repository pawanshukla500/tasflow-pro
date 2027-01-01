import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Activity,
  Archive,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderKanban,
  LayoutGrid,
  List,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/EmptyState";
import { CreateProjectDialog } from "@/components/CreateProjectDialog";
import { DeleteProjectDialog } from "@/components/DeleteProjectDialog";
import { shortProjectId } from "@/lib/projectDocx";
import {
  HulyPriorityIcon,
  ProjectGlyph,
  ProjectHealthBadge,
  ProjectLifecycleBadge,
  ProjectLifecycleIcon,
  ProjectTierBadge,
} from "@/components/HulyIcons";
import { useProjects, useProjectMutations } from "@/hooks/useProjects";
import { useProjectGitHubRepos, useTaskGitHubPrs } from "@/hooks/useGitHubPrs";
import { ProjectGitHubSummaryPill } from "@/components/github/GitHubIcons";
import { supabase } from "@/integrations/supabase/client";
import { type ProjectRow, type ProjectStatusBreakdown, type ProjectWithStats } from "@/lib/projects";
import { PROJECT_FLOW_STEPS, PROJECT_BLOCKED_STEP, pipelineStatusOf } from "@/lib/projectPipeline";
import {
  deriveProjectIdentifier,
  groupProjectsByTier,
  isProjectLifecycleStatus,
  isProjectPriorityTier,
  LIFECYCLE_META,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  PROJECT_LIFECYCLE_STATUSES,
  PROJECT_PRIORITY_TIERS,
  taskPriorityToTier,
  TIER_META,
  type ProjectLifecycleStatus,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { formatDateIST } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";

interface TaskStatBucket {
  counts: ProjectStatusBreakdown;
  working: number;
  p0Open: number;
  p1Open: number;
}

export default function ProjectsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showArchived, setShowArchived] = useState(false);
  const [viewMode, setViewMode] = useState<"tiers" | "grid">("tiers");
  const [search, setSearch] = useState("");
  const [collapsedTiers, setCollapsedTiers] = useState<Record<string, boolean>>({});
  const { projects, loading } = useProjects(showArchived);
  const { reposByProjectId } = useProjectGitHubRepos();
  const { prStatsByProjectId } = useTaskGitHubPrs();
  const { update, archive, restore, remove } = useProjectMutations();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectRow | null>(null);
  const [deletingProject, setDeletingProject] = useState<ProjectWithStats | null>(null);

  const tierParam = searchParams.get("tier");
  const activeTierFilter: ProjectPriorityTier | "all" = isProjectPriorityTier(tierParam)
    ? (tierParam.toUpperCase() as ProjectPriorityTier)
    : "all";

  const lifecycleParam = searchParams.get("lifecycle");
  const activeLifecycleFilter: ProjectLifecycleStatus | "all" = isProjectLifecycleStatus(
    lifecycleParam,
  )
    ? (lifecycleParam.toLowerCase() as ProjectLifecycleStatus)
    : "all";

  const setTierFilter = (next: ProjectPriorityTier | "all") => {
    const p = new URLSearchParams(searchParams);
    if (next === "all") p.delete("tier");
    else p.set("tier", next);
    setSearchParams(p, { replace: true });
  };

  const setLifecycleFilter = (next: ProjectLifecycleStatus | "all") => {
    const p = new URLSearchParams(searchParams);
    if (next === "all") p.delete("lifecycle");
    else p.set("lifecycle", next);
    setSearchParams(p, { replace: true });
  };

  const { data: taskStats } = useQuery({
    queryKey: ["project-task-counts-v2"],
    queryFn: async () => {
      const { data, error } = await supabase.from("tasks").select("project_id, status, priority");
      if (error) {
        if (/does not exist|42703|PGRST205|schema cache/i.test(error.message)) {
          return new Map<string, TaskStatBucket>();
        }
        throw error;
      }
      const empty = (): TaskStatBucket => ({
        counts: { todo: 0, in_progress: 0, pending_review: 0, done: 0, blocked: 0 },
        working: 0,
        p0Open: 0,
        p1Open: 0,
      });
      const map = new Map<string, TaskStatBucket>();
      for (const row of data || []) {
        if (!row.project_id) continue;
        const cur = map.get(row.project_id) || empty();
        const st = pipelineStatusOf(row.status);
        cur.counts[st] += 1;
        if (st === "in_progress" || st === "pending_review") cur.working += 1;
        if (st !== "done") {
          const t = taskPriorityToTier(row.priority);
          if (t === "P0") cur.p0Open += 1;
          if (t === "P1") cur.p1Open += 1;
        }
        map.set(row.project_id, cur);
      }
      return map;
    },
    staleTime: 60_000,
  });

  const { data: workflowCounts } = useQuery({
    queryKey: ["project-workflow-counts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("workflows").select("project_id");
      if (error) {
        if (/does not exist|42703|PGRST205|schema cache/i.test(error.message)) return new Map<string, number>();
        throw error;
      }
      const map = new Map<string, number>();
      for (const row of data || []) {
        if (!row.project_id) continue;
        map.set(row.project_id, (map.get(row.project_id) || 0) + 1);
      }
      return map;
    },
    staleTime: 60_000,
  });

  const cards: ProjectWithStats[] = useMemo(() => {
    return projects.map((p) => {
      const stats = taskStats?.get(p.id);
      const statusCounts = stats?.counts || {
        todo: 0,
        in_progress: 0,
        pending_review: 0,
        done: 0,
        blocked: 0,
      };
      const doneTaskCount = statusCounts.done;
      const openTaskCount =
        statusCounts.todo + statusCounts.in_progress + statusCounts.pending_review + statusCounts.blocked;
      return {
        ...p,
        priority_tier: normalizeProjectTier(p.priority_tier),
        lifecycle_status: normalizeProjectLifecycleStatus(p.lifecycle_status),
        identifier: deriveProjectIdentifier(p.name, p.identifier),
        statusCounts,
        openTaskCount,
        doneTaskCount,
        workingTaskCount: stats?.working || 0,
        p0OpenCount: stats?.p0Open || 0,
        p1OpenCount: stats?.p1Open || 0,
        workflowCount: workflowCounts?.get(p.id) || 0,
      };
    });
  }, [projects, taskStats, workflowCounts]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cards.filter((c) => {
      if (!showArchived && c.status !== "active") return false;
      if (activeTierFilter !== "all" && normalizeProjectTier(c.priority_tier) !== activeTierFilter) {
        return false;
      }
      if (
        activeLifecycleFilter !== "all" &&
        normalizeProjectLifecycleStatus(c.lifecycle_status) !== activeLifecycleFilter
      ) {
        return false;
      }
      if (q) {
        const hit =
          c.name.toLowerCase().includes(q) ||
          (c.identifier || "").toLowerCase().includes(q) ||
          (c.description || "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [cards, showArchived, activeTierFilter, activeLifecycleFilter, search]);

  const groupedByTier = useMemo(() => groupProjectsByTier(visible), [visible]);

  const tierCounts = useMemo(() => {
    const activeOnly = showArchived ? cards : cards.filter((c) => c.status === "active");
    const grouped = groupProjectsByTier(activeOnly);
    return {
      all: activeOnly.length,
      P0: grouped.P0.length,
      P1: grouped.P1.length,
      P2: grouped.P2.length,
      P3: grouped.P3.length,
    };
  }, [cards, showArchived]);

  const lifecycleCounts = useMemo(() => {
    const activeOnly = showArchived ? cards : cards.filter((c) => c.status === "active");
    return {
      created: activeOnly.filter((c) => normalizeProjectLifecycleStatus(c.lifecycle_status) === "created").length,
      working: activeOnly.filter((c) => normalizeProjectLifecycleStatus(c.lifecycle_status) === "working").length,
      completed: activeOnly.filter((c) => normalizeProjectLifecycleStatus(c.lifecycle_status) === "completed").length,
    };
  }, [cards, showArchived]);

  const handleQuickTierChange = async (project: ProjectWithStats, tier: ProjectPriorityTier) => {
    try {
      await update(project.id, { priority_tier: tier });
      toast.success(`Moved ${project.name} to ${tier}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update tier");
    }
  };

  const handleQuickLifecycleChange = async (
    project: ProjectWithStats,
    lifecycle: ProjectLifecycleStatus,
  ) => {
    try {
      await update(project.id, {
        lifecycle_status: lifecycle,
        ...(lifecycle === "completed" ? { health_status: "completed" } : {}),
      });
      toast.success(`${project.name} marked ${LIFECYCLE_META[lifecycle].label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update project status");
    }
  };

  const handleCopyProjectId = async (project: ProjectRow) => {
    try {
      await navigator.clipboard.writeText(project.id);
      toast.success(`Copied MCP Project ID for ${project.name}`);
    } catch {
      toast.error("Could not copy Project ID");
    }
  };

  const renderProjectRow = (project: ProjectWithStats) => {
    const total = project.openTaskCount + project.doneTaskCount;
    const pct = total > 0 ? Math.round((project.doneTaskCount / total) * 100) : 0;
    const steps = [...PROJECT_FLOW_STEPS, PROJECT_BLOCKED_STEP];
    const identifier = deriveProjectIdentifier(project.name, project.identifier);
    const tier = normalizeProjectTier(project.priority_tier);

    return (
      <div
        key={project.id}
        data-testid={`project-row-${identifier}`}
        onClick={() => navigate(`/projects/${project.id}?view=overview`)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            navigate(`/projects/${project.id}?view=overview`);
          }
        }}
        role="link"
        tabIndex={0}
        className="group flex flex-wrap md:flex-nowrap items-center gap-3 px-4 py-2.5 huly-list-row cursor-pointer"
      >
        {/* Icon + Key + Name */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span
            className="h-7 w-7 rounded-md flex items-center justify-center shrink-0 border border-border/60"
            style={{ backgroundColor: `${project.color}18` }}
          >
            <ProjectGlyph icon={project.icon} color={project.color} className="h-3.5 w-3.5" />
          </span>
          <span className="huly-mono-key w-[44px] shrink-0">{identifier}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleCopyProjectId(project);
            }}
            title={`Copy MCP Project ID: ${project.id}`}
            aria-label={`Copy MCP Project ID for ${project.name}`}
            className="hidden md:inline-flex items-center gap-1 rounded border border-border/60 bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors shrink-0 cursor-pointer"
          >
            <span>{shortProjectId(project.id)}</span>
            <Copy className="h-2.5 w-2.5 opacity-70" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13.5px] font-medium text-foreground truncate group-hover:text-primary transition-colors">
                {project.name}
              </span>
              {project.status === "archived" && (
                <span className="text-[10px] rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                  Archived
                </span>
              )}
            </div>
            {project.description && (
              <p className="text-xs text-muted-foreground truncate mt-0.5">{project.description}</p>
            )}
          </div>
        </div>

        {/* Working + P0 alerts + Connected GitHub Repo & PR Status */}
        <div className="flex items-center gap-2 shrink-0">
          <ProjectGitHubSummaryPill
            repos={reposByProjectId.get(project.id) || []}
            prStats={prStatsByProjectId.get(project.id)}
          />
          {(project.p0OpenCount || 0) > 0 && (
            <span className="rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold huly-tier-p0 border">
              {project.p0OpenCount} P0
            </span>
          )}
          {(project.workingTaskCount || 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] bg-primary/10 text-primary">
              <Activity className="h-3 w-3" />
              <span className="font-mono-num font-medium">{project.workingTaskCount}</span> working
            </span>
          )}
        </div>

        {/* Inline Lifecycle Status Switcher (Created / Working / Completed) */}
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Change lifecycle status for ${project.name}`}
                className="cursor-pointer rounded hover:opacity-85 transition-opacity"
              >
                <ProjectLifecycleBadge status={project.lifecycle_status} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuLabel className="text-[11px] text-muted-foreground font-normal">
                Project status
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {PROJECT_LIFECYCLE_STATUSES.map((st) => (
                <DropdownMenuItem
                  key={st}
                  onClick={() => void handleQuickLifecycleChange(project, st)}
                  className="text-xs gap-2"
                >
                  <ProjectLifecycleIcon status={st} />
                  <span>{LIFECYCLE_META[st].label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Inline Tier Switcher */}
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Change priority tier for ${project.name}`}
                className="cursor-pointer rounded hover:opacity-85 transition-opacity"
              >
                <ProjectTierBadge tier={tier} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuLabel className="text-[11px] text-muted-foreground font-normal">
                Segregate project tier
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {PROJECT_PRIORITY_TIERS.map((t) => (
                <DropdownMenuItem
                  key={t}
                  onClick={() => void handleQuickTierChange(project, t)}
                  className="text-xs gap-2"
                >
                  <HulyPriorityIcon priority={t} />
                  <span>{TIER_META[t].label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Health */}
        <div className="hidden lg:block shrink-0">
          <ProjectHealthBadge health={project.health_status} />
        </div>

        {/* Progress Bar */}
        <div className="hidden sm:flex items-center gap-2 w-[132px] shrink-0">
          <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden flex">
            {total > 0 &&
              steps.map((step) => {
                const count = project.statusCounts[step.status];
                if (count <= 0) return null;
                return (
                  <div
                    key={step.id}
                    className={cn("h-full min-w-[2px]", step.bar)}
                    style={{ flexGrow: count }}
                  />
                );
              })}
          </div>
          <span className="text-[11px] font-mono-num text-muted-foreground w-[44px] text-right">
            {project.doneTaskCount}/{total}
          </span>
        </div>

        {/* Due date */}
        <span className="hidden xl:block text-[11px] font-mono-num text-muted-foreground w-[68px] text-right shrink-0">
          {project.due_date ? formatDateIST(project.due_date) : `${pct}%`}
        </span>

        {/* Actions */}
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                aria-label={`Project actions for ${project.name}`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => navigate(`/projects/${project.id}?view=overview`)}>
                Overview & Working
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate(`/projects/${project.id}?view=issues`)}>
                Issues List
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate(`/projects/${project.id}?view=board`)}>
                Kanban Board
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void handleCopyProjectId(project)}>
                <Copy className="h-3.5 w-3.5 mr-2" />
                Copy Project ID (MCP)
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setEditing(project);
                  setDialogOpen(true);
                }}
              >
                Edit project
              </DropdownMenuItem>
              {project.status === "active" ? (
                <DropdownMenuItem
                  onClick={async () => {
                    try {
                      await archive(project.id);
                      toast.success("Project archived");
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not archive");
                    }
                  }}
                >
                  <Archive className="h-3.5 w-3.5 mr-2" />
                  Archive
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  onClick={async () => {
                    try {
                      await restore(project.id);
                      toast.success("Project restored");
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not restore");
                    }
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-2" />
                  Restore
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setDeletingProject(project)}
              >
                <Trash2 className="h-3.5 w-3.5 mr-2" />
                Delete permanently
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter" data-testid="projects-directory-page">
      {/* Huly Compact SpaceHeader */}
      <header className="huly-space-header flex-wrap py-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <FolderKanban className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-[15px] font-semibold text-foreground tracking-tight">Projects</h1>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
            {visible.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-44 sm:w-56">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter projects or key…"
              className="h-7 pl-8 text-xs bg-background/70"
            />
          </div>

          <div className="inline-flex items-center rounded-md border bg-background/60 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("tiers")}
              className={cn(
                "inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer",
                viewMode === "tiers" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <List className="h-3.5 w-3.5" />
              P0 to P3 tiers
            </button>
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={cn(
                "inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer",
                viewMode === "grid" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Cards
            </button>
          </div>

          <Button
            variant={showArchived ? "secondary" : "outline"}
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={() => setShowArchived((v) => !v)}
          >
            <Archive className="h-3.5 w-3.5 mr-1" />
            {showArchived ? "Archived shown" : "Archived"}
          </Button>

          <Button
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            New project
          </Button>
        </div>
      </header>

      {/* P0 to P3 Priority + Created / Working / Completed Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b bg-card/40 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setTierFilter("all")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap",
              activeTierFilter === "all"
                ? "bg-primary/14 text-primary border-primary/30"
                : "border-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
          >
            <span>All Projects</span>
            <span className="font-mono-num text-[11px] opacity-80">{tierCounts.all}</span>
          </button>

          {PROJECT_PRIORITY_TIERS.map((tier) => {
            const meta = TIER_META[tier];
            const active = activeTierFilter === tier;
            return (
              <button
                key={tier}
                type="button"
                data-testid={`tier-filter-${tier}`}
                onClick={() => setTierFilter(active ? "all" : tier)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap",
                  active
                    ? cn(meta.bgClass, meta.textClass, meta.borderClass)
                    : "border-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                )}
              >
                <HulyPriorityIcon priority={tier} className="h-3 w-3" />
                <span>{meta.label}</span>
                <span className="font-mono-num text-[11px] opacity-80">{tierCounts[tier]}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto" role="group" aria-label="Filter by project status">
          <button
            type="button"
            data-testid="lifecycle-filter-all"
            onClick={() => setLifecycleFilter("all")}
            className={cn(
              "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap",
              activeLifecycleFilter === "all"
                ? "bg-muted text-foreground border-border"
                : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            Any status
          </button>
          {PROJECT_LIFECYCLE_STATUSES.map((st) => {
            const meta = LIFECYCLE_META[st];
            const active = activeLifecycleFilter === st;
            return (
              <button
                key={st}
                type="button"
                data-testid={`lifecycle-filter-${st}`}
                onClick={() => setLifecycleFilter(active ? "all" : st)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap",
                  active
                    ? meta.badgeClass
                    : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <ProjectLifecycleIcon status={st} className="h-3 w-3" />
                <span>{meta.label}</span>
                <span className="font-mono-num text-[11px] opacity-80">{lifecycleCounts[st]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex flex-col items-center justify-center min-h-[40vh] gap-2.5 text-muted-foreground">
            <div className="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            <p className="text-xs">Loading projects from Supabase…</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={FolderKanban}
              title={showArchived ? "No archived projects" : "No projects in this view"}
              description="Segregate initiatives into P0 (Critical), P1 (High), P2 (Standard), and P3 (Low). Every project includes Overview, Working stream, Issues, Board, Calendar, and Workflows."
              action={{
                label: "Create project",
                onClick: () => {
                  setEditing(null);
                  setDialogOpen(true);
                },
              }}
            />
          </div>
        ) : viewMode === "tiers" ? (
          <div>
            {PROJECT_PRIORITY_TIERS.map((tier) => {
              const items = groupedByTier[tier];
              if (items.length === 0 && activeTierFilter !== tier) return null;
              const meta = TIER_META[tier];
              const isCollapsed = Boolean(collapsedTiers[tier]);
              return (
                <section key={tier} data-testid={`project-tier-group-${tier}`} className="border-b border-border/50">
                  <div className="flex items-center justify-between px-4 h-9 huly-list-subheader select-none">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedTiers((prev) => ({ ...prev, [tier]: !prev[tier] }))
                      }
                      className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer min-w-0"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      )}
                      <HulyPriorityIcon priority={tier} />
                      <span className="font-semibold">{meta.label}</span>
                      <span className="hidden sm:inline text-[11px] font-normal text-muted-foreground truncate">
                        {meta.description}
                      </span>
                      <span className="font-mono-num text-[11px] text-muted-foreground ml-1">
                        {items.length}
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-muted-foreground hover:text-foreground"
                      aria-label={`New ${tier} project`}
                      onClick={() => {
                        setEditing(null);
                        setDialogOpen(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  {!isCollapsed && (
                    <div>
                      {items.length === 0 ? (
                        <p className="px-4 py-3 text-xs text-muted-foreground">
                          No {tier} projects assigned.
                        </p>
                      ) : (
                        items.map(renderProjectRow)
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        ) : (
          <div className="p-4 md:p-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {visible.map((project) => {
              const total = project.openTaskCount + project.doneTaskCount;
              const identifier = deriveProjectIdentifier(project.name, project.identifier);
              const tier = normalizeProjectTier(project.priority_tier);
              const pct = total > 0 ? Math.round((project.doneTaskCount / total) * 100) : 0;
              return (
                <div
                  key={project.id}
                  role="link"
                  tabIndex={0}
                  onClick={() => navigate(`/projects/${project.id}?view=overview`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      navigate(`/projects/${project.id}?view=overview`);
                    }
                  }}
                  className="huly-panel p-4 hover:border-primary/40 transition-colors cursor-pointer space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-8 w-8 rounded-md flex items-center justify-center shrink-0 border border-border/60"
                        style={{ backgroundColor: `${project.color}18` }}
                      >
                        <ProjectGlyph icon={project.icon} color={project.color} className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="huly-mono-key">{identifier}</span>
                          <ProjectTierBadge tier={tier} />
                          <ProjectLifecycleBadge status={project.lifecycle_status} />
                        </div>
                        <h3 className="text-[14px] font-medium text-foreground truncate mt-0.5">
                          {project.name}
                        </h3>
                      </div>
                    </div>
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <ProjectHealthBadge health={project.health_status} />
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-foreground"
                            aria-label={`Project actions for ${project.name}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onClick={() => void handleCopyProjectId(project)}>
                            <Copy className="h-3.5 w-3.5 mr-2" />
                            Copy Project ID (MCP)
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setEditing(project);
                              setDialogOpen(true);
                            }}
                          >
                            Edit project
                          </DropdownMenuItem>
                          {project.status === "active" ? (
                            <DropdownMenuItem
                              onClick={async () => {
                                try {
                                  await archive(project.id);
                                  toast.success("Project archived");
                                } catch (err) {
                                  toast.error(err instanceof Error ? err.message : "Could not archive");
                                }
                              }}
                            >
                              <Archive className="h-3.5 w-3.5 mr-2" />
                              Archive
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              onClick={async () => {
                                try {
                                  await restore(project.id);
                                  toast.success("Project restored");
                                } catch (err) {
                                  toast.error(err instanceof Error ? err.message : "Could not restore");
                                }
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5 mr-2" />
                              Restore
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => setDeletingProject(project)}
                          >
                            <Trash2 className="h-3.5 w-3.5 mr-2" />
                            Delete permanently
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground truncate">
                      ID: <code className="font-mono">{shortProjectId(project.id)}</code>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopyProjectId(project);
                      }}
                      className="inline-flex items-center gap-1 text-primary hover:underline shrink-0 cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      Copy ID
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground line-clamp-2 min-h-[2rem]">
                    {project.description || "No charter description"}
                  </p>
                  <ProjectGitHubSummaryPill
                    repos={reposByProjectId.get(project.id) || []}
                    prStats={prStatsByProjectId.get(project.id)}
                  />
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-2.5">
                        <span>
                          <strong className="font-mono-num text-foreground">{project.workingTaskCount || 0}</strong> working
                        </span>
                        <span className="font-mono-num">
                          {project.doneTaskCount}/{total} done
                        </span>
                      </span>
                      <span className="font-mono-num text-foreground font-semibold">{pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <CreateProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} project={editing} />
      <DeleteProjectDialog
        project={deletingProject}
        taskCount={deletingProject ? deletingProject.openTaskCount + deletingProject.doneTaskCount : 0}
        open={Boolean(deletingProject)}
        onOpenChange={(open) => {
          if (!open) setDeletingProject(null);
        }}
        onConfirm={async ({ deleteTasks }) => {
          if (!deletingProject) return;
          try {
            await remove(deletingProject.id, { deleteTasks });
            toast.success(`${deletingProject.name} permanently deleted`);
            setDeletingProject(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete project");
            throw err;
          }
        }}
      />
    </div>
  );
}

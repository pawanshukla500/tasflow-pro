import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Plus,
  Calendar as CalendarIcon,
  LayoutGrid,
  List,
  GitBranch,
  ChevronLeft,
  Archive,
  Pencil,
  Compass,
  ListTodo,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { EmptyState } from "@/components/EmptyState";
import CreateTaskModal from "@/components/CreateTaskModal";
import EditTaskModal from "@/components/EditTaskModal";
import { CreateProjectDialog } from "@/components/CreateProjectDialog";
import { ProjectPipelineBar } from "@/components/ProjectPipelineBar";
import { ProjectBoardView } from "@/components/ProjectBoardView";
import { ProjectSectionsEditor } from "@/components/ProjectSectionsEditor";
import { ProjectOverviewTab } from "@/components/ProjectOverviewTab";
import { HulyIssueListView } from "@/components/HulyIssueListView";
import { HulyIssueDetailPanel } from "@/components/HulyIssueDetailPanel";
import {
  ProjectGlyph,
  ProjectHealthBadge,
  ProjectLifecycleBadge,
  ProjectTierBadge,
} from "@/components/HulyIcons";
import { useProject, useProjectMutations } from "@/hooks/useProjects";
import { useTasks, type TaskRow } from "@/hooks/useTasks";
import { supabase } from "@/integrations/supabase/client";
import { useProjectSections } from "@/hooks/useProjectSections";
import { firstIncompleteSectionId } from "@/lib/projectLookup";
import { filterTasksForProject, projectMetricChips, sumProjectTaskHours } from "@/lib/projectBudget";
import { isProjectView, type ProjectView } from "@/lib/projects";
import {
  summarizeProjectPipeline,
  type ProjectPipelineStatus,
} from "@/lib/projectPipeline";
import {
  deriveProjectIdentifier,
  LIFECYCLE_META,
  normalizeProjectTier,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { formatDateIST, todayIST } from "@/lib/time";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const PRIORITY_COLORS: Record<string, string> = {
  urgent: "var(--huly-priority-urgent)",
  critical: "var(--huly-priority-urgent)",
  high: "var(--huly-priority-high)",
  medium: "var(--huly-priority-medium)",
  low: "var(--huly-priority-low)",
};

const TAB_CLASS =
  "h-8 rounded-md px-2.5 text-xs font-medium text-muted-foreground shadow-none gap-1.5 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs";

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { project, loading: projectLoading } = useProject(id);
  const {
    tasks: projectTasks,
    loading: tasksLoading,
    loadingMore,
    hasMore,
    loadMore,
    updateTaskStatus,
    deleteTask,
  } = useTasks({
    projectId: id,
    boundedMax: 800,
  });
  const { update, archive } = useProjectMutations();
  const { sections } = useProjectSections(id);
  const [showCreate, setShowCreate] = useState(false);
  const [createStatus, setCreateStatus] = useState("todo");
  const [inspectTask, setInspectTask] = useState<TaskRow | null>(null);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date());
  const [focusStatus, setFocusStatus] = useState<ProjectPipelineStatus | null>(null);
  const [issuesPrioritySeed, setIssuesPrioritySeed] = useState<ProjectPriorityTier | "all">("all");
  const columnRefs = useRef<Partial<Record<ProjectPipelineStatus, HTMLElement | null>>>({});

  const viewParam = searchParams.get("view");
  const view: ProjectView = isProjectView(viewParam)
    ? viewParam
    : project?.default_view || "overview";

  const setView = (next: ProjectView, options?: { persist?: boolean }) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("view", next);
    setSearchParams(nextParams, { replace: true });
    if (options?.persist === false) return;
    if (project && project.default_view !== next) {
      void update(project.id, { default_view: next }).catch(() => {});
    }
  };

  useEffect(() => {
    if (!viewParam && project?.default_view) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("view", project.default_view);
      setSearchParams(nextParams, { replace: true });
    }
  }, [project?.default_view, viewParam, searchParams, setSearchParams]);

  const { data: workflows } = useQuery({
    queryKey: ["project-workflows", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("workflows")
        .select("id, title, status, priority, current_stage_position, created_at, outcome_label")
        .eq("project_id", id as string)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },
    enabled: !!id,
  });

  const scopedTasks = useMemo(
    () => (id ? filterTasksForProject(projectTasks, id) : []),
    [id, projectTasks],
  );
  const pipeline = useMemo(
    () => summarizeProjectPipeline(scopedTasks),
    [scopedTasks],
  );
  const hourTotals = useMemo(
    () => (id ? sumProjectTaskHours(scopedTasks, id) : { estimated: 0, logged: 0 }),
    [id, scopedTasks],
  );
  const currentSectionId = useMemo(
    () => (project?.flow_mode === "sequential" ? firstIncompleteSectionId(sections, scopedTasks) : null),
    [project?.flow_mode, sections, scopedTasks],
  );
  const sectionTitles = useMemo(
    () => Object.fromEntries(sections.map((s) => [s.id, s.title])),
    [sections],
  );
  const today = todayIST();
  const metrics = useMemo(
    () =>
      projectMetricChips({
        budgetAmount: project?.budget_amount,
        budgetCurrency: project?.budget_currency,
        allocatedHours: project?.allocated_hours,
        estimatedHours: hourTotals.estimated,
        loggedHours: hourTotals.logged,
        hoursPending: tasksLoading || loadingMore || hasMore,
      }),
    [
      project?.budget_amount,
      project?.budget_currency,
      project?.allocated_hours,
      hourTotals,
      tasksLoading,
      loadingMore,
      hasMore,
    ],
  );

  useEffect(() => {
    if (tasksLoading || loadingMore || !hasMore) return;
    void loadMore();
  }, [tasksLoading, loadingMore, hasMore, loadMore]);

  useEffect(() => {
    if (!focusStatus) return;
    const target = document.getElementById(`project-step-${focusStatus}`);
    target?.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "center" });
  }, [focusStatus, view]);

  // Keep open inspector synchronized with fresh task updates
  const liveInspectTask = useMemo(() => {
    if (!inspectTask) return null;
    return scopedTasks.find((t) => t.id === inspectTask.id) || inspectTask;
  }, [inspectTask, scopedTasks]);

  const selectStep = (status: ProjectPipelineStatus) => {
    setFocusStatus(status);
    if (view !== "board" && view !== "list" && view !== "issues") {
      setView("board", { persist: false });
    }
  };

  const handleUpdateTaskFields = async (
    taskId: string,
    patch: { title?: string; description?: string; priority?: string },
  ) => {
    try {
      const { error } = await supabase.from("tasks").update(patch).eq("id", taskId);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["tasks"] });
      toast.success("Issue updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update issue");
    }
  };

  if (projectLoading) {
    return (
      <div className="p-6 flex flex-col items-center justify-center min-h-[50vh] gap-3 text-muted-foreground">
        <div className="w-7 h-7 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        <p className="text-xs">Loading project…</p>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="p-6">
        <EmptyState
          icon={LayoutGrid}
          title="Project not found"
          description="It may have been archived or you may not have access."
          action={{ label: "Back to projects", onClick: () => navigate("/projects") }}
        />
      </div>
    );
  }

  const projectIdentifier = deriveProjectIdentifier(project.name, project.identifier);
  const projectTier = normalizeProjectTier(project.priority_tier);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const days: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const showPipeline = view === "board" || view === "list";
  const showSections = view === "board" || view === "list" || view === "issues";
  const description = project.description?.trim() || "";

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter">
      <header className="sticky top-0 z-20 shrink-0 bg-card/95 backdrop-blur-sm border-b">
        <div className="px-4 md:px-6 pt-2.5 pb-0">
          <Breadcrumb>
            <BreadcrumbList className="text-[11px] font-medium">
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link to="/projects">Projects</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage className="font-mono text-muted-foreground">{projectIdentifier}</BreadcrumbPage>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage className="font-medium text-foreground">{project.name}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>

          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 py-2">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h1 className="flex items-center gap-2 min-w-0 text-[18px] md:text-[20px] font-semibold tracking-tight leading-snug text-foreground">
                  <span
                    className="h-8 w-8 rounded-md flex items-center justify-center shrink-0 border border-border/70 bg-muted/40"
                    style={{ backgroundColor: `${project.color}16` }}
                  >
                    <ProjectGlyph icon={project.icon} color={project.color} className="h-4 w-4" />
                  </span>
                  <span className="truncate">{project.name}</span>
                </h1>
                <ProjectTierBadge tier={projectTier} />
                <ProjectLifecycleBadge status={project.lifecycle_status} />
                <ProjectHealthBadge health={project.health_status} />
              </div>
              {description ? (
                <p className="text-xs leading-relaxed text-muted-foreground max-w-2xl line-clamp-2">
                  {description}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5" data-testid="project-metric-row">
                {metrics.map((chip) => (
                  <div
                    key={chip.label}
                    className="inline-flex items-baseline gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1"
                  >
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {chip.label}
                    </span>
                    <span className="text-xs font-semibold font-mono-num tabular-nums text-foreground">
                      {chip.value}
                    </span>
                  </div>
                ))}
                {project.due_date && (
                  <div className="inline-flex items-baseline gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Due
                    </span>
                    <span className="text-xs font-semibold font-mono-num tabular-nums text-foreground">
                      {formatDateIST(project.due_date)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={() => setEditProjectOpen(true)}>
                <Pencil className="h-3.5 w-3.5 mr-1" />
                Edit
              </Button>
              {project.status === "active" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  onClick={async () => {
                    try {
                      await archive(project.id);
                      toast.success("Project archived");
                      navigate("/projects");
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Could not archive");
                    }
                  }}
                >
                  <Archive className="h-3.5 w-3.5 mr-1" />
                  Archive
                </Button>
              )}
              <Button
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => {
                  setCreateStatus("todo");
                  setShowCreate(true);
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                New issue
              </Button>
            </div>
          </div>
        </div>

        <Tabs value={view} onValueChange={(v) => setView(v as ProjectView)} className="px-4 md:px-6 pb-2.5">
          <TabsList className="h-auto w-full justify-start gap-1 rounded-lg bg-muted/60 p-1 overflow-x-auto">
            <TabsTrigger value="overview" className={TAB_CLASS}>
              <Compass className="h-3.5 w-3.5" />
              Overview
            </TabsTrigger>
            <TabsTrigger value="issues" className={TAB_CLASS}>
              <ListTodo className="h-3.5 w-3.5" />
              Issues
            </TabsTrigger>
            <TabsTrigger value="board" className={TAB_CLASS}>
              <LayoutGrid className="h-3.5 w-3.5" />
              Board
            </TabsTrigger>
            <TabsTrigger value="list" className={TAB_CLASS}>
              <List className="h-3.5 w-3.5" />
              List
            </TabsTrigger>
            <TabsTrigger value="calendar" className={TAB_CLASS}>
              <CalendarIcon className="h-3.5 w-3.5" />
              Calendar
            </TabsTrigger>
            <TabsTrigger value="workflows" className={TAB_CLASS}>
              <GitBranch className="h-3.5 w-3.5" />
              Workflows
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      {view === "overview" ? (
        <ProjectOverviewTab
          project={project}
          tasks={scopedTasks}
          sections={sections}
          workflows={workflows || []}
          onOpenTask={setInspectTask}
          onCreateTask={(status) => {
            setCreateStatus(status || "in_progress");
            setShowCreate(true);
          }}
          onJumpToIssues={(tier) => {
            setIssuesPrioritySeed(tier || "all");
            setView("issues", { persist: false });
          }}
          onJumpToWorkflows={() => setView("workflows", { persist: false })}
          onUpdateTier={(tier) => {
            void update(project.id, { priority_tier: tier })
              .then(() => toast.success(`Project tier set to ${tier}`))
              .catch(() => {});
          }}
          onUpdateLifecycle={(lifecycle) => {
            void update(project.id, {
              lifecycle_status: lifecycle,
              ...(lifecycle === "completed" ? { health_status: "completed" } : {}),
            })
              .then(() => toast.success(`Project status set to ${LIFECYCLE_META[lifecycle].label}`))
              .catch(() => {});
          }}
        />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden px-4 md:px-6 pt-2.5 pb-3 gap-2">
          {showPipeline && (
            <div className="shrink-0">
              <ProjectPipelineBar
                summary={pipeline}
                focusStatus={focusStatus}
                onSelectStep={selectStep}
                variant={view === "board" ? "compact" : "stepper"}
              />
              {(hasMore || loadingMore) && (
                <p className="text-[11px] text-muted-foreground mt-1">Loading remaining tasks…</p>
              )}
            </div>
          )}

          {showSections && (
            <div className="shrink-0">
              <ProjectSectionsEditor projectId={project.id} currentSectionId={currentSectionId} />
            </div>
          )}

          {tasksLoading && view !== "workflows" ? (
            <p className="text-xs text-muted-foreground">Loading tasks…</p>
          ) : view === "board" ? (
            <ProjectBoardView
              tasks={scopedTasks}
              projectIdentifier={projectIdentifier}
              focusStatus={focusStatus}
              columnRefs={columnRefs}
              sectionTitles={sectionTitles}
              onCreateInStatus={(status) => {
                setCreateStatus(status);
                setShowCreate(true);
              }}
              onOpenTask={setInspectTask}
              onMoveTask={updateTaskStatus}
            />
          ) : view === "issues" || view === "list" ? (
            <div className="flex-1 min-h-0 flex flex-col rounded-lg border border-border overflow-hidden bg-card/30">
              <HulyIssueListView
                key={issuesPrioritySeed}
                tasks={scopedTasks}
                projectIdentifier={projectIdentifier}
                sectionTitles={sectionTitles}
                initialPriorityFilter={issuesPrioritySeed}
                onOpenTask={setInspectTask}
                onCreateTask={(status) => {
                  setCreateStatus(status || "todo");
                  setShowCreate(true);
                }}
                onChangeStatus={updateTaskStatus}
                onChangePriority={(taskId, dbPriority) =>
                  handleUpdateTaskFields(taskId, { priority: dbPriority })
                }
              />
            </div>
          ) : view === "calendar" ? (
            <div className="bg-card rounded-lg border overflow-auto flex-1 min-h-0">
              <div className="flex items-center justify-between px-3 py-2 border-b">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}
                  aria-label="Previous month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <p className="text-[13px] font-medium leading-tight">
                  {month.toLocaleString("en-IN", { month: "long", year: "numeric" })}
                </p>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}
                  aria-label="Next month"
                >
                  <ChevronLeft className="h-4 w-4 rotate-180" />
                </Button>
              </div>
              <div className="grid grid-cols-7">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div key={d} className="text-[11px] font-medium text-muted-foreground text-center py-2 border-b">
                    {d}
                  </div>
                ))}
                {days.map((day, i) => {
                  if (day === null) return <div key={i} className="min-h-[88px] border-b border-r bg-muted/20" />;
                  const dateStr = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                  const dayTasks = scopedTasks.filter((t) => t.due_date?.slice(0, 10) === dateStr);
                  const isToday = dateStr === today;
                  return (
                    <div key={i} className="min-h-[88px] border-b border-r p-1">
                      <span
                        className={cn(
                          "text-xs inline-flex w-6 h-6 items-center justify-center rounded-full font-mono-num",
                          isToday && "bg-primary text-primary-foreground font-semibold",
                        )}
                      >
                        {day}
                      </span>
                      <div className="space-y-0.5 mt-0.5">
                        {dayTasks.slice(0, 3).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setInspectTask(t)}
                            className="flex min-h-[26px] w-full items-center text-left text-[11px] truncate rounded px-1.5 hover:bg-muted cursor-pointer"
                            style={{ borderLeft: `2px solid ${PRIORITY_COLORS[t.priority] || PRIORITY_COLORS.medium}` }}
                          >
                            {t.title}
                          </button>
                        ))}
                        {dayTasks.length > 3 && (
                          <p className="text-[11px] text-muted-foreground px-1">+{dayTasks.length - 3}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-auto min-h-0" data-testid="project-workflows-view">
              {(workflows || []).length === 0 ? (
                <div className="max-w-md pt-6">
                  <h2 className="text-base font-semibold leading-[1.3] text-foreground">No workflows yet</h2>
                  <p className="text-[13px] leading-[1.45] text-muted-foreground mt-1">
                    Raise a multi-stage process for this project.
                  </p>
                  <Button
                    className="mt-4 h-9 text-xs"
                    size="sm"
                    onClick={() => navigate(`/workflows?project=${project.id}&raise=1`)}
                  >
                    <GitBranch className="h-3.5 w-3.5 mr-1.5" />
                    Raise workflow
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => navigate(`/workflows?project=${project.id}&raise=1`)}
                    >
                      <GitBranch className="h-3.5 w-3.5 mr-1.5" />
                      Raise workflow
                    </Button>
                  </div>
                  <div className="bg-card rounded-lg border divide-y">
                    {(workflows || []).map((wf) => (
                      <button
                        key={wf.id}
                        type="button"
                        className="w-full px-4 py-3 text-left huly-list-row cursor-pointer"
                        onClick={() => navigate(`/workflows?project=${project.id}&wf=${wf.id}`)}
                      >
                        <p className="text-[13px] font-medium leading-snug text-foreground">{wf.title}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="capitalize">{wf.status}</span>
                          <span>Stage <span className="font-mono-num">{wf.current_stage_position}</span></span>
                          <span className="font-mono-num">{formatDateIST(wf.created_at)}</span>
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {showCreate && (
        <CreateTaskModal
          onClose={() => setShowCreate(false)}
          initialStatus={createStatus}
          initialProjectId={project.id}
          onCreated={() => setShowCreate(false)}
        />
      )}
      <HulyIssueDetailPanel
        task={liveInspectTask}
        projectName={project.name}
        projectIdentifier={projectIdentifier}
        sectionName={liveInspectTask?.section_id ? sectionTitles[liveInspectTask.section_id] : null}
        onClose={() => setInspectTask(null)}
        onUpdateStatus={updateTaskStatus}
        onUpdateFields={handleUpdateTaskFields}
        onOpenFullEditor={(task) => {
          setInspectTask(null);
          setEditingTask(task);
        }}
        onDelete={deleteTask}
      />
      {editingTask && <EditTaskModal task={editingTask} onClose={() => setEditingTask(null)} />}
      <CreateProjectDialog open={editProjectOpen} onOpenChange={setEditProjectOpen} project={project} />
    </div>
  );
}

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
  Users,
  ArrowDown,
  MoreHorizontal,
  Copy,
  FileText,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { DeleteProjectDialog } from "@/components/DeleteProjectDialog";
import { ProjectMcpPopover } from "@/components/ProjectMcpPopover";
import { ProjectPipelineBar } from "@/components/ProjectPipelineBar";
import { ProjectBoardView } from "@/components/ProjectBoardView";
import { ProjectSectionsEditor } from "@/components/ProjectSectionsEditor";
import { ProjectOverviewTab } from "@/components/ProjectOverviewTab";
import { HulyIssueListView } from "@/components/HulyIssueListView";
import { HulyIssueDetailPanel } from "@/components/HulyIssueDetailPanel";
import { GitHubMarkIcon } from "@/components/github/GitHubIcons";
import { ProjectGitHubDialog } from "@/components/github/ProjectGitHubDialog";
import { useProjectGitHubRepos, useTaskGitHubPrs } from "@/hooks/useGitHubPrs";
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
import { filterTasksForProject, formatHours, projectMetricChips, sumProjectTaskHours } from "@/lib/projectBudget";
import { isProjectTab, isProjectView, type ProjectRow, type ProjectTab } from "@/lib/projects";
import { TaskCalendarChip, TaskMetaLine, WorkloadOverview } from "@/components/task/TaskPresentation";
import { ProjectMembersPanel } from "@/components/project/ProjectMembersPanel";
import { WorkflowProcessList, type WorkflowProcessStage } from "@/components/project/WorkflowProcessList";
import {
  PROJECT_BOARD_COLUMNS,
  isIncompleteOverdue,
  summarizeProjectPipeline,
  taskMatchesStatus,
  taskProcessTransition,
  type ProjectPipelineStatus,
} from "@/lib/projectPipeline";
import {
  deriveProjectIdentifier,
  LIFECYCLE_META,
  normalizeProjectTier,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { addDaysIST, formatDateIST, todayIST } from "@/lib/time";
import { downloadProjectDocx } from "@/lib/projectDocx";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";

const TAB_CLASS =
  "h-8 rounded-md px-2.5 text-xs font-medium text-muted-foreground shadow-none gap-1.5 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs";

export default function ProjectDetailPage() {
  const { id: routeId } = useParams<{ id: string }>();
  const fixture = import.meta.env.DEV && window.location.pathname.startsWith("/__dev__/project");
  const id = fixture ? "preview" : routeId;
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const remoteProject = useProject(fixture ? undefined : id);
  const {
    tasks: remoteTasks,
    loading: tasksLoading,
    loadingMore,
    hasMore,
    loadMore,
    updateTaskStatus,
    deleteTask,
  } = useTasks({
    projectId: fixture ? null : id,
    boundedMax: 800,
    enabled: !fixture,
  });
  const { update, archive, restore, remove } = useProjectMutations();
  const { sections } = useProjectSections(fixture ? undefined : id);
  const { repos: projectRepos, refetch: refetchRepos } = useProjectGitHubRepos(
    fixture ? undefined : id,
    !fixture && Boolean(id),
  );
  const {
    prsByTaskId,
    prStatsByProjectId,
    invalidate: invalidateGitHubPrs,
  } = useTaskGitHubPrs({ projectId: fixture ? undefined : id }, !fixture && Boolean(id));
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);
  const fixtureBundle = fixture ? buildProjectFixture() : null;
  const project = fixtureBundle?.project ?? remoteProject.project;
  const projectLoading = fixture ? false : remoteProject.loading;
  const projectTasks = fixtureBundle?.tasks ?? remoteTasks;
  const [showCreate, setShowCreate] = useState(false);
  const [createStatus, setCreateStatus] = useState("todo");
  const [inspectTask, setInspectTask] = useState<TaskRow | null>(null);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => todayIST());
  const [focusStatus, setFocusStatus] = useState<ProjectPipelineStatus | null>(null);
  const [issuesPrioritySeed, setIssuesPrioritySeed] = useState<ProjectPriorityTier | "all">("all");
  const columnRefs = useRef<Partial<Record<ProjectPipelineStatus, HTMLElement | null>>>({});

  const viewParam = searchParams.get("view");
  const view: ProjectTab = isProjectTab(viewParam)
    ? viewParam
    : project?.default_view || "overview";

  const setView = (next: ProjectTab, options?: { persist?: boolean }) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("view", next);
    setSearchParams(nextParams, { replace: true });
    if (fixture || options?.persist === false || !isProjectView(next)) return;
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

  const { data: remoteWorkflows } = useQuery({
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
    enabled: !!id && !fixture,
  });

  const workflows = fixtureBundle?.workflows ?? remoteWorkflows;
  const workflowIds = (workflows || []).map((workflow) => workflow.id);
  const { data: remoteStages } = useQuery({
    queryKey: ["project-workflow-stages", workflowIds],
    enabled: !fixture && view === "workflows" && workflowIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("workflow_stages")
        .select("id, workflow_id, position, name, status, tat_hours, is_decision, yes_next_position, no_next_position, is_terminal, outcome_label")
        .in("workflow_id", workflowIds);
      if (error) throw error;
      return (data || []) as WorkflowProcessStage[];
    },
  });
  const workflowStages = fixtureBundle?.stages ?? remoteStages;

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
  const showPipeline = view === "board";
  const showSections = view === "board" || view === "list" || view === "issues";
  const description = project.description?.trim() || "";

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter">
      {fixture && (
        <p className="bg-muted px-4 py-2 text-[12px] text-muted-foreground">
          Local preview of the project workspace. Nothing here is saved.
        </p>
      )}
      <header className="sticky top-0 z-20 shrink-0 bg-card border-b">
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
                <span className="font-mono text-muted-foreground">{projectIdentifier}</span>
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
                  <span
                    key={chip.label}
                    className="inline-flex items-baseline gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1"
                  >
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {chip.label}
                    </span>
                    {" "}
                    <span className="text-xs font-semibold font-mono-num tabular-nums text-foreground">
                      {chip.value}
                    </span>
                  </span>
                ))}
                {project.due_date && (
                  <span className="inline-flex items-baseline gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Due
                    </span>
                    {" "}
                    <span className="text-xs font-semibold font-mono-num tabular-nums text-foreground">
                      {formatDateIST(project.due_date)}
                    </span>
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
                data-testid="project-github-connect-btn"
                onClick={() => setGithubDialogOpen(true)}
              >
                <GitHubMarkIcon className="h-3.5 w-3.5 text-foreground" />
                <span>
                  {projectRepos.length > 0
                    ? projectRepos.length === 1
                      ? projectRepos[0].repo_name
                      : `${projectRepos.length} repos`
                    : "GitHub"}
                </span>
                {prStatsByProjectId.get(project.id)?.open ? (
                  <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-mono-num font-semibold text-emerald-700 dark:text-emerald-300">
                    {prStatsByProjectId.get(project.id)?.open} open
                  </span>
                ) : prStatsByProjectId.get(project.id)?.merged ? (
                  <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-mono-num font-semibold text-violet-700 dark:text-violet-300">
                    {prStatsByProjectId.get(project.id)?.merged} merged
                  </span>
                ) : null}
              </Button>
              <ProjectMcpPopover
                project={project}
                sections={sections}
                tasks={scopedTasks}
                workflows={workflows || []}
              />
              <Button
                size="sm"
                className="h-8 px-2.5 text-xs cursor-pointer"
                onClick={() => {
                  setCreateStatus("todo");
                  setShowCreate(true);
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                New issue
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8 cursor-pointer"
                    aria-label="Project actions"
                    data-testid="project-detail-actions-menu"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={() => setEditProjectOpen(true)}>
                    <Pencil className="h-3.5 w-3.5 mr-2" />
                    Edit project
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(project.id)
                        .then(() => toast.success("Project ID copied for MCP"))
                        .catch(() => toast.error("Could not copy Project ID"));
                    }}
                  >
                    <Copy className="h-3.5 w-3.5 mr-2" />
                    Copy Project ID
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      try {
                        const filename = downloadProjectDocx({
                          project,
                          sections,
                          tasks: scopedTasks,
                          workflows: workflows || [],
                        });
                        toast.success(`Exported ${filename}`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : "Could not export .docx");
                      }
                    }}
                  >
                    <FileText className="h-3.5 w-3.5 mr-2" />
                    Export Doc (.docx)
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {project.status === "active" ? (
                    <DropdownMenuItem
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
                      <Archive className="h-3.5 w-3.5 mr-2" />
                      Archive project
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      onClick={async () => {
                        try {
                          await restore?.(project.id);
                          toast.success("Project restored");
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Could not restore");
                        }
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-2" />
                      Restore project
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    data-testid="project-delete-permanently-item"
                    onClick={() => setDeleteDialogOpen(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-2" />
                    Delete permanently
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        <Tabs
          value={view}
          onValueChange={(v) => {
            if (isProjectTab(v)) setView(v);
          }}
          className="px-4 md:px-6 pb-2.5"
        >
          <TabsList className="h-auto w-full justify-start gap-1 rounded-lg bg-muted/60 p-1 overflow-x-auto">
            <TabsTrigger value="overview" className={TAB_CLASS}>
              <Compass className="h-3.5 w-3.5" aria-hidden />
              Overview
            </TabsTrigger>
            <TabsTrigger value="issues" className={TAB_CLASS}>
              <ListTodo className="h-3.5 w-3.5" aria-hidden />
              Issues
            </TabsTrigger>
            <TabsTrigger value="list" className={TAB_CLASS}>
              <List className="h-3.5 w-3.5" aria-hidden />
              Tasks
            </TabsTrigger>
            <TabsTrigger value="board" className={TAB_CLASS}>
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
              Board
            </TabsTrigger>
            <TabsTrigger value="calendar" className={TAB_CLASS}>
              <CalendarIcon className="h-3.5 w-3.5" aria-hidden />
              Calendar
            </TabsTrigger>
            <TabsTrigger value="members" className={TAB_CLASS}>
              <Users className="h-3.5 w-3.5" aria-hidden />
              Members
            </TabsTrigger>
            <TabsTrigger value="workflows" className={TAB_CLASS}>
              <GitBranch className="h-3.5 w-3.5" aria-hidden />
              Workflows
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      {view === "overview" ? (
        <div className="flex-1 overflow-y-auto min-h-0" data-testid="project-overview">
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
          <div className="px-4 md:px-6 pb-6">
            <WorkloadOverview
              tasks={scopedTasks}
              today={today}
              onOpenTask={(t) => {
                const found = scopedTasks.find((row) => row.id === t.id);
                if (found) setInspectTask(found);
              }}
            />
          </div>
        </div>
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
              prsByTaskId={prsByTaskId}
              onCreateInStatus={(status) => {
                setCreateStatus(status);
                setShowCreate(true);
              }}
              onOpenTask={setInspectTask}
              onMoveTask={updateTaskStatus}
              onFocusStatus={setFocusStatus}
            />
          ) : view === "issues" ? (
            <div className="flex-1 min-h-0 flex flex-col rounded-lg border border-border overflow-hidden bg-card/30">
              <HulyIssueListView
                key={issuesPrioritySeed}
                tasks={scopedTasks}
                projectIdentifier={projectIdentifier}
                sectionTitles={sectionTitles}
                prsByTaskId={prsByTaskId}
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
          ) : view === "members" ? (
            <ProjectMembersPanel tasks={scopedTasks} ownerId={project.created_by} today={today} />
          ) : view === "list" ? (
            <div className="w-full max-w-3xl flex-1 overflow-auto min-h-0 pb-8">
              {scopedTasks.length === 0 ? (
                <p className="text-[13px] text-muted-foreground text-center py-10">
                  No tasks in this project yet.
                </p>
              ) : (
                PROJECT_BOARD_COLUMNS.map((col, index) => {
                  const colTasks = scopedTasks.filter((t) => taskMatchesStatus(t.status, col.status));
                  const isFocused = focusStatus === col.status;
                  const next = PROJECT_BOARD_COLUMNS[index + 1];
                  const transition = taskProcessTransition(col.status);
                  return (
                    <div key={col.status}>
                      <section
                        id={`project-step-${col.status}`}
                        className={cn(
                          "rounded-xl border bg-card overflow-hidden",
                          isFocused && "border-foreground/30",
                        )}
                      >
                        <header className="flex items-center gap-2 px-4 py-2 border-b">
                          <h2 className="text-[14px] font-semibold leading-tight flex-1">{col.label}</h2>
                          <span className="text-[12px] font-mono-num text-muted-foreground tabular-nums">
                            {colTasks.length}
                          </span>
                        </header>
                        {colTasks.length === 0 ? (
                          <p className="text-[11px] text-muted-foreground text-center py-4">No cards</p>
                        ) : (
                          <div className="divide-y">
                            {colTasks.map((task) => (
                              <button
                                key={task.id}
                                type="button"
                                onClick={() => setInspectTask(task)}
                                className="w-full min-h-11 px-4 py-2.5 text-left hover:bg-muted/40 space-y-1 cursor-pointer"
                              >
                                <span className="flex items-center gap-3">
                                  <span
                                    className={cn(
                                      "flex-1 text-[13px] font-medium truncate",
                                      task.status === "done" && "line-through text-muted-foreground",
                                    )}
                                  >
                                    {task.title}
                                  </span>
                                  {(task.section_name || (task.section_id && sectionTitles[task.section_id])) && (
                                    <span className="text-[11px] text-muted-foreground w-24 truncate hidden lg:inline">
                                      {task.section_name || sectionTitles[task.section_id as string]}
                                    </span>
                                  )}
                                  {formatHours(task.estimated_hours) && (
                                    <span className="text-[11px] font-mono-num text-muted-foreground w-10 text-right tabular-nums">
                                      {formatHours(task.estimated_hours)}
                                    </span>
                                  )}
                                </span>
                                <TaskMetaLine task={task} today={today} showProject={false} />
                              </button>
                            ))}
                          </div>
                        )}
                      </section>
                      {next && transition && (
                        <div className="flex items-center gap-2 px-4 py-2.5 text-[12px] text-muted-foreground">
                          <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span>
                            {transition}
                            <span className="text-foreground"> to {next.label}</span>
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : view === "calendar" ? (
            <div className="flex flex-1 min-h-0 flex-col gap-4 overflow-hidden lg:flex-row">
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
                  <p className="text-[13px] font-semibold leading-tight">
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
                    const isSelected = dateStr === selectedDate;
                    const hasOverdue = dayTasks.some((task) => isIncompleteOverdue(task, today));
                    return (
                      <div key={i} className={cn("min-h-[88px] border-b border-r p-1", isSelected && "bg-muted/40")}>
                        <button
                          type="button"
                          onClick={() => setSelectedDate(dateStr)}
                          aria-pressed={isSelected}
                          className={cn(
                            "text-[12px] inline-flex w-7 h-7 items-center justify-center rounded-full tabular-nums cursor-pointer",
                            isToday && "bg-primary text-primary-foreground font-semibold",
                            !isToday && hasOverdue && "text-destructive font-semibold",
                          )}
                        >
                          {day}
                        </button>
                        <div className="space-y-0.5 mt-0.5">
                          {dayTasks.slice(0, 3).map((t) => (
                            <TaskCalendarChip key={t.id} task={t} today={today} onClick={() => setInspectTask(t)} />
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
              <aside className="flex max-h-56 w-full shrink-0 flex-col overflow-auto rounded-lg border bg-card p-4 lg:max-h-none lg:w-72">
                <p className="text-[12px] text-muted-foreground">Due this day</p>
                <h2 className="mt-1 text-sm font-semibold text-foreground">{formatDateIST(selectedDate)}</h2>
                <div className="mt-3 space-y-2">
                  {scopedTasks.filter((task) => task.due_date?.slice(0, 10) === selectedDate).length === 0 ? (
                    <p className="text-xs text-muted-foreground">Nothing due.</p>
                  ) : (
                    scopedTasks
                      .filter((task) => task.due_date?.slice(0, 10) === selectedDate)
                      .map((task) => (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => setInspectTask(task)}
                          className="w-full min-h-11 rounded-lg px-2 py-2 text-left hover:bg-muted/50 cursor-pointer"
                        >
                          <span className="block text-sm font-medium truncate text-foreground">{task.title}</span>
                          <TaskMetaLine task={task} today={today} showProject={false} showStatus={false} />
                        </button>
                      ))
                  )}
                </div>
              </aside>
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
                <WorkflowProcessList
                  workflows={workflows || []}
                  stages={workflowStages || []}
                  onOpen={(workflowId) => navigate(`/workflows?project=${project.id}&wf=${workflowId}`)}
                  onRaise={() => navigate(`/workflows?project=${project.id}&raise=1`)}
                />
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
        linkedPrs={liveInspectTask ? prsByTaskId.get(liveInspectTask.id) : undefined}
        readOnlyGitHub={fixture}
        onClose={() => setInspectTask(null)}
        onUpdateStatus={updateTaskStatus}
        onUpdateFields={handleUpdateTaskFields}
        onOpenFullEditor={(task) => {
          setInspectTask(null);
          setEditingTask(task);
        }}
        onDelete={deleteTask}
      />
      <ProjectGitHubDialog
        open={githubDialogOpen}
        onOpenChange={setGithubDialogOpen}
        projectId={project.id}
        projectName={project.name}
        projectIdentifier={projectIdentifier}
        connectedRepos={projectRepos}
        prStats={prStatsByProjectId.get(project.id)}
        readOnly={fixture}
        onChanged={() => {
          void refetchRepos();
          invalidateGitHubPrs();
        }}
      />
      {editingTask && <EditTaskModal task={editingTask} onClose={() => setEditingTask(null)} />}
      <CreateProjectDialog open={editProjectOpen} onOpenChange={setEditProjectOpen} project={project} />
      <DeleteProjectDialog
        project={project}
        taskCount={scopedTasks.length}
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        onConfirm={async ({ deleteTasks }) => {
          try {
            if (!fixture) {
              await remove?.(project.id, { deleteTasks });
            }
            toast.success("Project permanently deleted");
            navigate("/projects");
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete project");
            throw err;
          }
        }}
      />
    </div>
  );
}

function buildProjectFixture() {
  const today = todayIST();
  const project: ProjectRow = {
    id: "preview",
    organization_id: null,
    department_id: null,
    name: "Website rebuild",
    description: "Launch the new site without a status board.",
    icon: "rocket",
    color: "#0D9488",
    status: "active",
    default_view: "board",
    flow_mode: "parallel",
    start_date: null,
    due_date: addDaysIST(today, 10),
    budget_amount: 50000,
    budget_currency: "INR",
    allocated_hours: 80,
    created_by: "m1",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const base = {
    description: null,
    start_date: null,
    department_id: null,
    project_id: project.id,
    completed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    created_by: "m1",
    creator_name: "Meera Iyer",
  };
  const tasks: TaskRow[] = [
    {
      ...base,
      id: "t1",
      title: "Homepage copy",
      status: "todo",
      priority: "medium",
      due_date: today,
      assignees: [
        { user_id: "b", name: "Vikram Shah" },
        { user_id: "a", name: "Asha Rao" },
      ],
    },
    {
      ...base,
      id: "t2",
      title: "Vendor contract review",
      status: "in_progress",
      priority: "high",
      due_date: addDaysIST(today, -2),
      assignees: [{ user_id: "a", name: "Asha Rao" }],
    },
    {
      ...base,
      id: "t3",
      title: "QA the checkout",
      status: "pending_review",
      priority: "critical",
      due_date: addDaysIST(today, 3),
      assignees: [{ user_id: "c", name: "Neha Kapoor" }],
    },
    {
      ...base,
      id: "t4",
      title: "Ship the logo pack",
      status: "done",
      priority: "low",
      due_date: addDaysIST(today, -5),
      assignees: [{ user_id: "b", name: "Vikram Shah" }],
    },
  ];
  return {
    project,
    tasks,
    workflows: [{
      id: "wf1",
      title: "Vendor onboarding",
      status: "active",
      priority: "high",
      current_stage_position: 2,
      created_at: new Date().toISOString(),
      outcome_label: null,
    }],
    stages: [
      { id: "s1", workflow_id: "wf1", position: 1, name: "Collect documents", status: "done", tat_hours: 24, is_decision: false, yes_next_position: null, no_next_position: null, is_terminal: false, outcome_label: null },
      { id: "s2", workflow_id: "wf1", position: 2, name: "Finance review", status: "in_progress", tat_hours: 48, is_decision: true, yes_next_position: 3, no_next_position: 1, is_terminal: false, outcome_label: null },
      { id: "s3", workflow_id: "wf1", position: 3, name: "Approve vendor", status: "pending", tat_hours: 8, is_decision: false, yes_next_position: null, no_next_position: null, is_terminal: true, outcome_label: "Approved" },
    ] satisfies WorkflowProcessStage[],
  };
}

import { useState, useEffect, useMemo } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import {
  Clock,
  AlertTriangle,
  Loader2,
  CheckCircle2,
  Users,
  Download,
  Plus,
  Sparkles,
  TrendingUp,
  TrendingDown,
  GitBranch,
  ArrowRight,
  Activity,
  ListTodo,
  FolderKanban,
  CalendarClock,
  Search,
  UserCheck,
  ShieldAlert,
  Building2,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useAccessScope } from "@/hooks/useAccessScope";
import { ScopeBanner } from "@/components/ScopeBanner";
import { supabase } from "@/integrations/supabase/client";
import { usePerformance } from "@/hooks/usePerformance";
import { useUserRolesMap } from "@/hooks/useUserRolesMap";
import { filterPerformanceLeaderboardProfiles } from "@/lib/performanceVisibility";
import { useTasks, type TaskRow } from "@/hooks/useTasks";
import { useProjects } from "@/hooks/useProjects";
import CreateTaskModal from "@/components/CreateTaskModal";
import EditTaskModal from "@/components/EditTaskModal";
import { ProjectBadge } from "@/components/ProjectBadge";
import { AssigneeDisplay } from "@/components/task/TaskPresentation";
import {
  HulyPriorityIcon,
  HulyStatusIcon,
  ProjectGlyph,
  ProjectLifecycleBadge,
  ProjectTierBadge,
} from "@/components/HulyIcons";
import {
  LIFECYCLE_META,
  normalizeProjectLifecycleStatus,
  PROJECT_LIFECYCLE_STATUSES,
  taskPriorityToTier,
} from "@/lib/hulyTracker";
import { formatSlotRange, readWorkSlots, type WorkSlot } from "@/lib/timeBlocking";
import { CountUp } from "@/components/motion";
import { todayIST, formatDateIST, addDaysIST } from "@/lib/time";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HomeKpiCard } from "@/components/HomeKpiCard";
import { DirectorOverviewSection } from "@/components/DirectorOverviewSection";
import { PROJECT_BOARD_COLUMNS, countTasksByStatus } from "@/lib/projectPipeline";
import { TASK_STATUS_LABELS } from "@/lib/taskPermissions";
import { TASK_STATUS_CHART_COLORS } from "@/lib/taskWorkload";
import { cn } from "@/lib/utils";

type Scope = "all" | "my_department" | "assigned_to_me" | "assigned_by_me";

interface WorkflowRow {
  id: string;
  title: string;
  status: string;
  current_stage_position: number;
  priority: string;
  created_at: string;
  total_stages: number;
}

const istDateOf = (ts: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ts));

const Sparkline = ({ points, className = "" }: { points: number[]; className?: string }) => {
  if (points.length < 2) return null;
  const max = Math.max(...points, 1);
  const w = 72;
  const h = 24;
  const step = w / (points.length - 1);
  const d = points
    .map(
      (v, i) =>
        `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(h - (v / max) * (h - 3) - 1.5).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={className} aria-hidden>
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.7"
      />
    </svg>
  );
};

const TrendChip = ({
  current,
  previous,
  invert = false,
}: {
  current: number;
  previous: number;
  invert?: boolean;
}) => {
  if (previous === 0 && current === 0) return null;
  const pct = previous === 0 ? 100 : Math.round(((current - previous) / previous) * 100);
  const up = pct >= 0;
  const good = invert ? !up : up;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full",
        good ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive",
      )}
    >
      <Icon className="h-2.5 w-2.5" />
      {Math.abs(pct)}%
    </span>
  );
};

const ChartTooltip = ({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
}) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover border rounded-md shadow-md px-3 py-2 text-xs">
      {label && <p className="font-semibold text-foreground mb-1">{label}</p>}
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5 text-muted-foreground">
          <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
          {p.name}:{" "}
          <span className="font-mono-num font-semibold text-foreground">{p.value}</span>
        </p>
      ))}
    </div>
  );
};

const statusLabels: Record<string, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  pending_review: "Pending Review",
  in_review: "In Review",
  done: "Done",
  blocked: "Blocked",
};

const statusBadgeClasses: Record<string, string> = {
  todo: "bg-muted text-muted-foreground",
  in_progress: "bg-primary/12 text-primary",
  pending_review: "bg-warning/15 text-warning-ink",
  in_review: "bg-warning/15 text-warning-ink",
  done: "bg-success/12 text-success",
  blocked: "bg-destructive/12 text-destructive",
};
const workflowStatusStyle: Record<string, string> = {
  active: "bg-primary/10 text-primary",
  completed: "bg-success/10 text-success",
  on_hold: "bg-warning/15 text-warning-ink",
  cancelled: "bg-destructive/10 text-destructive",
};

const Dashboard = () => {
  const { tasks: allTasks, loading: tasksLoading, fetchTasks } = useTasks();
  const { projects } = useProjects(false);
  const { user, accessScope } = useAuth();
  const { filterDepartments, filterProfiles, filterTasks } = useAccessScope();
  const navigate = useNavigate();
  const [departments, setDepartments] = useState<
    { id: string; name: string; color?: string | null; head_id?: string | null }[]
  >([]);
  const [profiles, setProfiles] = useState<
    {
      id: string;
      name: string;
      position?: string | null;
      avatar_url?: string | null;
      department_id?: string | null;
      performance_score?: number | null;
    }[]
  >([]);
  const [workflows, setWorkflows] = useState<WorkflowRow[]>([]);
  const [workSlots, setWorkSlots] = useState<WorkSlot[]>(() => readWorkSlots());
  const [showCreate, setShowCreate] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [motivation, setMotivation] = useState<{ quote: string; author: string } | null>(null);
  const [scope, setScope] = useState<Scope>("all");
  const [userFilter, setUserFilter] = useState<string>("all");
  const [deptFilter, setDeptFilter] = useState<string>("all");
  const [taskFeedTab, setTaskFeedTab] = useState<
    "pending" | "assigned_to_me" | "assigned_by_me" | "recent"
  >("pending");
  const [taskFeedSearch, setTaskFeedSearch] = useState("");

  const today = todayIST();
  const firstName = user?.profile?.name?.split(" ")[0] || "User";

  const rolesByUserId = useUserRolesMap();
  const scopedProfiles = useMemo(
    () => filterProfiles(profiles),
    [profiles, filterProfiles],
  );
  const leaderboardProfiles = useMemo(
    () => filterPerformanceLeaderboardProfiles(scopedProfiles, rolesByUserId),
    [scopedProfiles, rolesByUserId],
  );
  const { metrics: perfMetrics } = usePerformance(
    leaderboardProfiles.map((p: { id: string }) => p.id),
  );

  const scopedDepartments = useMemo(
    () => filterDepartments(departments),
    [departments, filterDepartments],
  );

  const deptNames = useMemo(
    () => scopedDepartments.map((d: { name: string }) => d.name),
    [scopedDepartments],
  );

  const tasks = useMemo(() => {
    if (!user) return allTasks;
    let filtered = filterTasks(allTasks, profiles);
    if (scope === "assigned_to_me")
      filtered = filtered.filter((t) => t.assignees.some((a) => a.user_id === user.id));
    else if (scope === "assigned_by_me")
      filtered = filtered.filter((t) => t.created_by === user.id);
    else if (scope === "my_department" && accessScope.departmentIds?.length) {
      const teamIds = new Set(scopedProfiles.map((p: { id: string }) => p.id));
      filtered = filtered.filter(
        (t) =>
          (t.department_id && accessScope.departmentIds!.includes(t.department_id)) ||
          teamIds.has(t.created_by || "") ||
          t.assignees.some((a) => teamIds.has(a.user_id)),
      );
    }
    if (accessScope.canViewDeptPerformance && userFilter !== "all") {
      filtered = filtered.filter(
        (t) => t.assignees.some((a) => a.user_id === userFilter) || t.created_by === userFilter,
      );
    }
    if (accessScope.hasFullAccess && deptFilter !== "all") {
      filtered = filtered.filter((t) => t.department_id === deptFilter);
    }
    return filtered;
  }, [allTasks, scope, user, userFilter, deptFilter, accessScope, profiles, scopedProfiles, filterTasks]);

  useEffect(() => {
    const syncSlots = () => setWorkSlots(readWorkSlots());
    window.addEventListener("taskflow:workslots-updated", syncSlots);
    return () => window.removeEventListener("taskflow:workslots-updated", syncSlots);
  }, []);

  useEffect(() => {
    Promise.all([
      supabase.from("departments").select("*").order("name"),
      supabase
        .from("profiles")
        .select("*")
        .eq("active", true)
        .order("performance_score", { ascending: false }),
      supabase
        .from("workflows")
        .select("id, title, status, current_stage_position, priority, created_at")
        .order("created_at", { ascending: false })
        .limit(6),
      supabase.from("workflow_stages").select("workflow_id"),
    ]).then(([d, p, w, ws]) => {
      setDepartments(d.data || []);
      setProfiles(p.data || []);
      const stageCounts = new Map<string, number>();
      for (const s of ws.data || [])
        stageCounts.set(s.workflow_id, (stageCounts.get(s.workflow_id) || 0) + 1);
      setWorkflows(
        (w.data || []).map((wf) => ({ ...wf, total_stages: stageCounts.get(wf.id) || 0 })),
      );
    });

    const cacheKey = `motivation:${today}`;
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      try {
        setMotivation(JSON.parse(cached));
        return;
      } catch {
        /* ignore */
      }
    }
    supabase.functions
      .invoke("daily-motivation", { body: {} })
      .then(({ data }) => {
        if (data?.quote) {
          const m = { quote: data.quote, author: data.author || "TaskFlow Pro" };
          setMotivation(m);
          localStorage.setItem(cacheKey, JSON.stringify(m));
        }
      })
      .catch(() => {
        /* silent */
      });
  }, [today]);

  const dueTodayCount = tasks.filter((t) => t.due_date === today && t.status !== "done").length;
  const dueTomorrow = useMemo(() => {
    const tomorrow = addDaysIST(today, 1);
    return tasks.filter((t) => t.due_date === tomorrow && t.status !== "done").length;
  }, [tasks, today]);
  const overdueCount = tasks.filter(
    (t) => t.due_date && t.due_date < today && t.status !== "done",
  ).length;
  const overdueHigh = tasks.filter(
    (t) =>
      t.due_date &&
      t.due_date < today &&
      t.status !== "done" &&
      (t.priority === "high" || t.priority === "critical" || t.priority === "urgent"),
  ).length;
  const inProgressCount = tasks.filter((t) => t.status === "in_progress").length;
  const inReviewCount = tasks.filter(
    (t) => t.status === "pending_review" || t.status === "in_review",
  ).length;
  const blockedCount = tasks.filter((t) => t.status === "blocked").length;
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const completionPct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
  const urgentOpenCount = tasks.filter((t) => {
    if (t.status === "done") return false;
    const tier = taskPriorityToTier(t.priority);
    return tier === "P0" || tier === "P1";
  }).length;
  const assignedToMeOpen = useMemo(
    () =>
      tasks
        .filter((t) => t.status !== "done" && !!user && t.assignees.some((a) => a.user_id === user.id))
        .sort((a, b) => (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31")),
    [tasks, user],
  );
  const assignedByMeOpen = useMemo(
    () =>
      tasks
        .filter((t) => t.status !== "done" && !!user && t.created_by === user.id)
        .sort((a, b) => (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31")),
    [tasks, user],
  );
  const projectTaskStats = useMemo(() => {
    const map = new Map<string, { total: number; done: number; overdue: number }>();
    for (const t of tasks) {
      if (!t.project_id) continue;
      const cur = map.get(t.project_id) || { total: 0, done: 0, overdue: 0 };
      cur.total += 1;
      if (t.status === "done") cur.done += 1;
      else if (t.due_date && t.due_date < today) cur.overdue += 1;
      map.set(t.project_id, cur);
    }
    return map;
  }, [tasks, today]);

  const { activitySeries, createdSpark, completedSpark, completedThisWeek, completedLastWeek } =
    useMemo(() => {
      const days: string[] = [];
      for (let i = 13; i >= 0; i--) {
        days.push(addDaysIST(today, -i));
      }
      const createdBy = new Map<string, number>();
      const completedBy = new Map<string, number>();
      for (const t of tasks) {
        if (t.created_at) {
          const k = istDateOf(t.created_at);
          createdBy.set(k, (createdBy.get(k) || 0) + 1);
        }
        if (t.completed_at) {
          const k = istDateOf(t.completed_at);
          completedBy.set(k, (completedBy.get(k) || 0) + 1);
        }
      }
      const series = days.map((d) => ({
        day: formatDateIST(d, { day: "numeric", month: "short" }),
        Created: createdBy.get(d) || 0,
        Completed: completedBy.get(d) || 0,
      }));
      const last7 = days.slice(7);
      const prev7 = days.slice(0, 7);
      const sum = (ds: string[], m: Map<string, number>) =>
        ds.reduce((a, d) => a + (m.get(d) || 0), 0);
      return {
        activitySeries: series,
        createdSpark: last7.map((d) => createdBy.get(d) || 0),
        completedSpark: last7.map((d) => completedBy.get(d) || 0),
        completedThisWeek: sum(last7, completedBy),
        completedLastWeek: sum(prev7, completedBy),
      };
    }, [tasks, today]);

  const statusData = useMemo(() => {
    const counts = countTasksByStatus(tasks);
    return PROJECT_BOARD_COLUMNS.map((col) => ({
      key: col.status,
      name: col.label,
      value: counts[col.status],
      color: TASK_STATUS_CHART_COLORS[col.status],
    })).filter((s) => s.value > 0);
  }, [tasks]);

  const lifecycleSummary = useMemo(() => {
    return {
      created: projects.filter(
        (p) => normalizeProjectLifecycleStatus(p.lifecycle_status) === "created",
      ).length,
      working: projects.filter(
        (p) => normalizeProjectLifecycleStatus(p.lifecycle_status) === "working",
      ).length,
      completed: projects.filter(
        (p) => normalizeProjectLifecycleStatus(p.lifecycle_status) === "completed",
      ).length,
    };
  }, [projects]);

  const todaySlots = useMemo(
    () =>
      workSlots
        .filter((s) => s.date === today)
        .sort((a, b) => a.startHour - b.startHour),
    [workSlots, today],
  );
  const todayBookedHours = todaySlots.reduce((sum, s) => sum + s.durationHours, 0);

  const kpis = [
    {
      label: "Due Today",
      value: dueTodayCount,
      icon: Clock,
      tone: "warning" as const,
      caption: `${dueTomorrow} due tomorrow`,
      spark: createdSpark,
      focus: "today",
    },
    {
      label: "Overdue",
      value: overdueCount,
      icon: AlertTriangle,
      tone: "danger" as const,
      caption: overdueHigh > 0 ? `${overdueHigh} high priority` : "none high priority",
      spark: null,
      focus: "overdue",
    },
    {
      label: "In Progress",
      value: inProgressCount,
      icon: Loader2,
      tone: "primary" as const,
      caption: `${inReviewCount} in review`,
      spark: createdSpark,
      focus: null,
    },
    {
      label: "Completed",
      value: doneCount,
      icon: CheckCircle2,
      tone: "success" as const,
      caption: `${completedThisWeek} this week`,
      spark: completedSpark,
      trend: { current: completedThisWeek, previous: completedLastWeek },
      focus: "completed",
    },
  ];

  const activeWorkflows = workflows.filter((w) => w.status === "active");
  const topPerformers = useMemo(() => {
    const metricsByUser = new Map(perfMetrics.map((m) => [m.user_id, m]));
    return leaderboardProfiles
      .slice()
      .sort((a, b) => {
        const ma = metricsByUser.get(a.id);
        const mb = metricsByUser.get(b.id);
        const aHas = ma?.has_sufficient_data ?? false;
        const bHas = mb?.has_sufficient_data ?? false;
        if (aHas !== bHas) return aHas ? -1 : 1;
        return (mb?.performance_score ?? 0) - (ma?.performance_score ?? 0);
      })
      .slice(0, 5);
  }, [leaderboardProfiles, perfMetrics]);

  const getInitials = (name: string) =>
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);

  const handleExport = () => {
    const cell = (value: string) => {
      const neutralized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };
    const csv = [
      ["Title", "Status", "Priority", "Due Date", "Project", "Assignees", "Assigned By", "Updated", "Department"].join(","),
      ...tasks.map((t) => [
        cell(t.title),
        cell(TASK_STATUS_LABELS[t.status] || t.status),
        cell(t.priority),
        cell(t.due_date || ""),
        cell(t.project_name || ""),
        cell(t.assignees.map((a) => a.name).join("; ") || "Unassigned"),
        cell(t.creator_name || ""),
        t.updated_at || "",
        cell(t.department_name || ""),
      ].join(",")),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `report-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Report exported");
  };

  const canCreateTask = accessScope.canCreateTasks;
  const showLeadershipPanels = accessScope.canViewDeptPerformance;
  const ongoing = useMemo(
    () =>
      tasks
        .filter((t) => t.status !== "done")
        .sort((a, b) => (a.due_date || "9999-12-31").localeCompare(b.due_date || "9999-12-31")),
    [tasks],
  );

  const activeFeedTasks = useMemo(() => {
    const base =
      taskFeedTab === "pending"
        ? ongoing
        : taskFeedTab === "assigned_to_me"
          ? assignedToMeOpen
          : taskFeedTab === "assigned_by_me"
            ? assignedByMeOpen
            : tasks;
    const q = taskFeedSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.creator_name || "").toLowerCase().includes(q) ||
        (t.department_name || "").toLowerCase().includes(q) ||
        (t.project_name || "").toLowerCase().includes(q) ||
        t.assignees.some((a) => a.name.toLowerCase().includes(q)),
    );
  }, [taskFeedTab, ongoing, assignedToMeOpen, assignedByMeOpen, tasks, taskFeedSearch]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter">
      {/* Huly SpaceHeader */}
      <header className="huly-space-header flex-wrap py-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-[15px] font-semibold text-foreground tracking-tight">
            Hello, {firstName}
          </h1>
          <span className="hidden sm:inline text-xs text-muted-foreground">
            {formatDateIST(new Date(), {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs cursor-pointer"
            onClick={() => navigate("/calendar")}
          >
            <CalendarClock className="h-3.5 w-3.5 mr-1" />
            Team Planner
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs cursor-pointer"
            onClick={handleExport}
          >
            <Download className="h-3.5 w-3.5 mr-1" />
            Export
          </Button>
          {canCreateTask && (
            <Button
              size="sm"
              className="h-7 px-2.5 text-xs cursor-pointer"
              onClick={() => setShowCreate(true)}
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              New Task
            </Button>
          )}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-6xl mx-auto space-y-5">
          <ScopeBanner scope={accessScope} departmentNames={deptNames} />

          {motivation && (
            <p className="text-xs text-muted-foreground flex items-start gap-2 animate-fade-in border-l-2 border-primary/40 pl-3">
              <Sparkles className="h-3.5 w-3.5 mt-0.5 shrink-0 text-primary/70" />
              <span>
                <span className="text-foreground/85">"{motivation.quote}"</span>{" "}
                <span className="text-muted-foreground">({motivation.author})</span>
              </span>
            </p>
          )}

          {/* Scope filter toolbar */}
          <div className="huly-panel flex flex-col sm:flex-row sm:items-center gap-2.5 px-3 py-2">
            <div
              className="flex flex-wrap items-center gap-1 bg-muted/70 rounded-md p-0.5 w-fit"
              role="group"
              aria-label="Home scope"
            >
              {(
                [
                  { id: "all", label: accessScope.hasFullAccess ? "All Tasks" : "Team Tasks" },
                  ...(accessScope.isManager && accessScope.departmentIds?.length
                    ? [{ id: "my_department" as Scope, label: "My Department" }]
                    : []),
                  { id: "assigned_to_me", label: "Assigned to me" },
                  { id: "assigned_by_me", label: "Assigned by me" },
                ] as { id: Scope; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  aria-pressed={scope === opt.id}
                  className={cn(
                    "cursor-pointer h-7 px-2.5 rounded text-xs font-medium transition-colors",
                    scope === opt.id
                      ? "bg-card text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {accessScope.hasFullAccess && scopedDepartments.length > 0 && (
              <Select value={deptFilter} onValueChange={setDeptFilter}>
                <SelectTrigger className="h-8 w-full sm:w-[184px] text-xs cursor-pointer">
                  <Building2 className="h-3.5 w-3.5 mr-1.5 text-muted-foreground shrink-0" />
                  <SelectValue placeholder="All departments" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All departments</SelectItem>
                  {scopedDepartments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {accessScope.canViewDeptPerformance && (
              <Select value={userFilter} onValueChange={setUserFilter}>
                <SelectTrigger className="h-8 w-full sm:w-[196px] text-xs cursor-pointer">
                  <SelectValue placeholder="Filter by member…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All team members</SelectItem>
                  {scopedProfiles.map((p: { id: string; name: string }) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <span className="text-xs text-muted-foreground font-mono-num sm:ml-auto">
              {tasks.length} task{tasks.length === 1 ? "" : "s"} · {completionPct}% delivered
            </span>
          </div>

          {/* KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {kpis.map((kpi) => (
              <HomeKpiCard
                key={kpi.label}
                label={kpi.label}
                value={kpi.value}
                caption={kpi.caption}
                icon={kpi.icon}
                tone={kpi.tone}
                onClick={() =>
                  navigate(kpi.focus ? `/my-tasks?focus=${kpi.focus}` : "/my-tasks")
                }
                trendSlot={
                  kpi.trend ? (
                    <TrendChip current={kpi.trend.current} previous={kpi.trend.previous} />
                  ) : kpi.spark ? (
                    <Sparkline
                      points={kpi.spark}
                      className={
                        kpi.tone === "success"
                          ? "text-success"
                          : kpi.tone === "warning"
                            ? "text-warning"
                            : kpi.tone === "danger"
                              ? "text-destructive"
                              : kpi.tone === "primary"
                                ? "text-primary"
                                : "text-muted-foreground"
                      }
                    />
                  ) : null
                }
              />
            ))}
          </div>

          {/* Operational Health Breakdown Strip */}
          <div
            className="huly-panel grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-border/60 overflow-hidden"
            data-testid="home-operational-health-strip"
          >
            <button
              type="button"
              onClick={() => navigate("/board")}
              className="px-3.5 py-2.5 text-left hover:bg-muted/35 transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-muted-foreground">Pending Review</p>
              <p className="text-sm font-semibold font-mono-num text-warning mt-0.5">
                {inReviewCount}
              </p>
            </button>
            <button
              type="button"
              onClick={() => navigate("/board")}
              className="px-3.5 py-2.5 text-left hover:bg-muted/35 transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-muted-foreground">Blocked</p>
              <p
                className={cn(
                  "text-sm font-semibold font-mono-num mt-0.5",
                  blockedCount > 0 ? "text-destructive" : "text-foreground",
                )}
              >
                {blockedCount}
              </p>
            </button>
            <button
              type="button"
              onClick={() => navigate("/my-tasks")}
              className="px-3.5 py-2.5 text-left hover:bg-muted/35 transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-muted-foreground">P0 / P1 Open</p>
              <p className="text-sm font-semibold font-mono-num text-foreground mt-0.5">
                {urgentOpenCount}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setTaskFeedTab("assigned_by_me")}
              className="px-3.5 py-2.5 text-left hover:bg-muted/35 transition-colors cursor-pointer"
            >
              <p className="text-[11px] text-muted-foreground">Assigned by Me (Open)</p>
              <p className="text-sm font-semibold font-mono-num text-primary mt-0.5">
                {assignedByMeOpen.length}
              </p>
            </button>
            <div className="px-3.5 py-2.5 col-span-2 sm:col-span-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">Delivery Rate</span>
                <span className="font-mono-num font-semibold text-success">{completionPct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden mt-1.5">
                <div
                  className="h-full rounded-full bg-success transition-all duration-300"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Director / Department Command Overview */}
          {showLeadershipPanels && (
            <DirectorOverviewSection
              departments={scopedDepartments}
              profiles={scopedProfiles}
              tasks={tasks}
              projects={projects}
              today={today}
              title={
                accessScope.hasFullAccess
                  ? "Director Command Overview"
                  : accessScope.isHR
                    ? "People Operations Overview"
                    : "Department Command Overview"
              }
              subtitle={
                accessScope.hasFullAccess
                  ? "Live org standings across departments, people, and active projects"
                  : `Live standings across ${deptNames.join(", ") || "your managed department"}`
              }
              onOpenTask={setEditingTask}
              onOpenProject={(projectId) => navigate(`/projects/${projectId}?view=overview`)}
            />
          )}

          {/* Detailed Actionable Tasks & Assignments Feed (shows Assigned To + Assigned By + Project + Dept) */}
          <section className="huly-panel overflow-hidden" data-testid="home-assignments-overview">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 huly-list-subheader">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "pending", label: "Pending & Priority", count: ongoing.length },
                    { id: "assigned_to_me", label: "Assigned to Me", count: assignedToMeOpen.length },
                    { id: "assigned_by_me", label: "Assigned by Me", count: assignedByMeOpen.length },
                    { id: "recent", label: "All Recent", count: tasks.length },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTaskFeedTab(tab.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                      taskFeedTab === tab.id
                        ? "bg-primary/14 text-primary"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                    )}
                  >
                    <span>{tab.label}</span>
                    <span className="font-mono-num text-[10.5px] opacity-80">{tab.count}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative w-44 sm:w-52">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={taskFeedSearch}
                    onChange={(e) => setTaskFeedSearch(e.target.value)}
                    placeholder="Filter task, person, dept…"
                    className="h-7 pl-8 text-xs bg-background/70"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => navigate("/my-tasks")}
                >
                  Open My Tasks
                  <ArrowRight className="h-3 w-3 ml-1" />
                </Button>
              </div>
            </div>

            {tasksLoading ? (
              <p className="text-xs text-muted-foreground text-center py-8">Loading tasks…</p>
            ) : activeFeedTasks.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <CheckCircle2 className="h-7 w-7 text-success/60 mx-auto" />
                <p className="text-xs text-muted-foreground">
                  {taskFeedSearch.trim()
                    ? "No tasks match your search filter."
                    : "All caught up in this view."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border/60 text-[11px] font-medium text-muted-foreground">
                      <th className="py-2 pl-4 pr-3">Task & Scope</th>
                      <th className="py-2 px-2.5">Assigned To</th>
                      <th className="py-2 px-2.5">Assigned By</th>
                      <th className="py-2 px-2.5">Status</th>
                      <th className="py-2 pl-2 pr-4 text-right">Due Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50 text-xs">
                    {activeFeedTasks.slice(0, 12).map((task) => {
                      const isOverdue = Boolean(
                        task.due_date && task.due_date < today && task.status !== "done",
                      );
                      const isDueToday = task.due_date === today && task.status !== "done";
                      const tier = taskPriorityToTier(task.priority);
                      return (
                        <tr key={task.id} className="huly-list-row transition-colors">
                          <td className="py-2.5 pl-4 pr-3 max-w-[360px]">
                            <div className="flex items-start gap-2 min-w-0">
                              <HulyStatusIcon status={task.status} className="mt-0.5 shrink-0" />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <HulyPriorityIcon priority={task.priority} className="h-3.5 w-3.5 shrink-0" />
                                  <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                                    {tier}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setEditingTask(task)}
                                    className="font-medium text-foreground truncate text-left hover:text-primary cursor-pointer focus-visible:outline-none focus-visible:underline"
                                  >
                                    {task.title}
                                  </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {task.project_name && (
                                    <ProjectBadge
                                      name={task.project_name}
                                      color={task.project_color}
                                      icon={task.project_icon}
                                    />
                                  )}
                                  {task.department_name && (
                                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                      {task.department_name}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-2.5 max-w-[190px]">
                            <AssigneeDisplay assignees={task.assignees} />
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
                              <UserCheck className="h-3 w-3 shrink-0 text-muted-foreground/75" />
                              <span className="font-medium text-foreground/90">
                                {task.creator_name || "Unknown"}
                              </span>
                            </span>
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <span
                              className={cn(
                                "text-[10.5px] font-medium rounded px-2 py-0.5 inline-flex",
                                statusBadgeClasses[task.status] || "bg-muted text-muted-foreground",
                              )}
                            >
                              {statusLabels[task.status] || task.status}
                            </span>
                          </td>
                          <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                            {task.due_date ? (
                              <span
                                className={cn(
                                  "font-mono-num text-[11px] inline-flex items-center justify-end gap-1",
                                  isOverdue
                                    ? "text-destructive font-semibold"
                                    : isDueToday
                                      ? "text-warning font-medium"
                                      : "text-muted-foreground",
                                )}
                              >
                                {isOverdue && <AlertTriangle className="h-3 w-3" />}
                                {formatDateIST(task.due_date)}
                              </span>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {activeFeedTasks.length > 12 && (
                  <div className="px-4 py-2 border-t border-border/50 flex items-center justify-between text-[11px] text-muted-foreground bg-muted/15">
                    <span>
                      Showing 12 of {activeFeedTasks.length} matching tasks
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate("/my-tasks")}
                      className="text-primary hover:underline cursor-pointer font-medium"
                    >
                      View all in My Tasks
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Huly Project Lifecycle Spaces + Today's Time-Blocks */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-3.5">
            <section className="huly-panel overflow-hidden lg:col-span-3">
              <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
                <div className="flex items-center gap-2">
                  <FolderKanban className="h-3.5 w-3.5 text-primary" />
                  <h2 className="text-[13px] font-medium text-foreground">
                    Project Spaces by Status
                  </h2>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => navigate("/projects")}
                >
                  All projects
                  <ArrowRight className="h-3 w-3 ml-1" />
                </Button>
              </div>
              <div className="px-4 py-2.5 border-b border-border/50 flex flex-wrap items-center gap-2">
                {PROJECT_LIFECYCLE_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => navigate(`/projects?lifecycle=${st}`)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors",
                      LIFECYCLE_META[st].badgeClass,
                    )}
                  >
                    <span>{LIFECYCLE_META[st].label}</span>
                    <span className="font-mono-num font-semibold">{lifecycleSummary[st]}</span>
                  </button>
                ))}
              </div>
              {projects.length === 0 ? (
                <div className="px-4 py-6 text-xs text-muted-foreground">
                  No project spaces yet. Create your first project to organize work by P0 to P3 tiers.
                </div>
              ) : (
                <div className="divide-y divide-border/60">
                  {projects.slice(0, 5).map((proj) => {
                    const stats = projectTaskStats.get(proj.id) || { total: 0, done: 0, overdue: 0 };
                    const pct = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => navigate(`/projects/${proj.id}?view=overview`)}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left huly-list-row cursor-pointer"
                      >
                        <ProjectGlyph icon={proj.icon} color={proj.color} className="h-3.5 w-3.5 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-foreground truncate">{proj.name}</p>
                          <div className="flex items-center gap-2 mt-1">
                            <div className="w-20 h-1 rounded-full bg-muted overflow-hidden">
                              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-[10.5px] font-mono-num text-muted-foreground">
                              {stats.done}/{stats.total} done
                            </span>
                            {stats.overdue > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-num font-semibold text-destructive">
                                <ShieldAlert className="h-2.5 w-2.5" />
                                {stats.overdue} overdue
                              </span>
                            )}
                          </div>
                        </div>
                        <ProjectTierBadge tier={proj.priority_tier} />
                        <ProjectLifecycleBadge status={proj.lifecycle_status} />
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="huly-panel overflow-hidden lg:col-span-2">
              <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-3.5 w-3.5 text-primary" />
                  <h2 className="text-[13px] font-medium text-foreground">Today’s Time-Blocks</h2>
                </div>
                <span className="text-[11px] font-mono-num text-muted-foreground">
                  {todayBookedHours}h booked
                </span>
              </div>
              {todaySlots.length === 0 ? (
                <div className="px-4 py-6 space-y-2.5">
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    No focus blocks scheduled for today yet. Plan deep work slots in Team Planner.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => navigate("/calendar")}
                  >
                    Open Team Planner
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border/60">
                  {todaySlots.slice(0, 4).map((slot) => (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => navigate("/calendar")}
                      className="w-full flex items-center gap-2.5 px-4 py-2 text-left huly-list-row cursor-pointer"
                    >
                      <HulyPriorityIcon priority={slot.priority} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-foreground truncate">{slot.title}</p>
                        <p className="text-[11px] font-mono-num text-muted-foreground">
                          {formatSlotRange(slot.startHour, slot.durationHours)}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono-num text-muted-foreground shrink-0">
                        {slot.durationHours}h
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Analytics band */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-3.5">
            <div className="huly-panel p-4 lg:col-span-3">
              <div className="flex items-center justify-between mb-1 gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-[14px] font-semibold text-foreground flex items-center gap-1.5">
                    <Activity className="h-4 w-4 text-primary" />
                    Daily Activity
                  </h2>
                  <span className="text-[11px] text-muted-foreground">Last 14 days</span>
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-primary" />
                    Created
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-success" />
                    Completed
                  </span>
                </div>
              </div>
              <div className="h-[195px] mt-3 -ml-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={activitySeries} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
                    <defs>
                      <linearGradient id="gradCreated" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="gradCompleted" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="hsl(var(--success))" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="hsl(var(--success))" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="day"
                      tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                      minTickGap={24}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                      width={34}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ stroke: "hsl(var(--border))", strokeDasharray: "4 4" }}
                    />
                    <Area
                      type="monotone"
                      dataKey="Created"
                      stroke="hsl(var(--primary))"
                      strokeWidth={2}
                      fill="url(#gradCreated)"
                      dot={false}
                      activeDot={{ r: 3.5 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="Completed"
                      stroke="hsl(var(--success))"
                      strokeWidth={2}
                      fill="url(#gradCompleted)"
                      dot={false}
                      activeDot={{ r: 3.5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="huly-panel p-4 lg:col-span-2">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-[14px] font-semibold text-foreground flex items-center gap-1.5">
                  <ListTodo className="h-4 w-4 text-primary" />
                  Task Status
                </h2>
                <span className="text-[11px] text-muted-foreground">By stage</span>
              </div>
              {statusData.length === 0 ? (
                <div className="h-[180px] flex flex-col items-center justify-center text-center gap-2">
                  <p className="text-xs text-muted-foreground">No tasks yet</p>
                  {canCreateTask && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="cursor-pointer h-7 text-xs"
                      onClick={() => setShowCreate(true)}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      Create one
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="relative h-[170px] w-1/2 min-w-[130px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={statusData}
                          dataKey="value"
                          nameKey="name"
                          innerRadius="62%"
                          outerRadius="92%"
                          paddingAngle={3}
                          strokeWidth={0}
                        >
                          {statusData.map((s) => (
                            <Cell key={s.key} fill={s.color} />
                          ))}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <p className="text-stat text-2xl text-foreground leading-none">
                        <CountUp value={tasks.length} />
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">tasks</p>
                    </div>
                  </div>
                  <div className="flex-1 space-y-1.5">
                    {statusData.map((s) => (
                      <div key={s.key} className="flex items-center justify-between text-xs gap-2">
                        <span className="flex items-center gap-1.5 text-muted-foreground min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ background: s.color }}
                          />
                          <span className="truncate">{s.name}</span>
                        </span>
                        <span className="font-mono-num font-semibold text-foreground">
                          {s.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Active Workflows + Team Performance (no duplicate Department panel) */}
          <div className={cn("grid grid-cols-1 gap-3.5", showLeadershipPanels && "lg:grid-cols-2")}>
            <section className="huly-panel overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 text-primary" />
                  <h2 className="text-[13px] font-medium text-foreground">Active Workflows</h2>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => navigate("/workflows")}
                >
                  View all
                  <ArrowRight className="h-3 w-3 ml-1" />
                </Button>
              </div>
              {activeWorkflows.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-xs text-muted-foreground">No active workflows</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3 h-7 text-xs cursor-pointer"
                    onClick={() => navigate("/workflows")}
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    Raise a workflow
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border/60">
                  {activeWorkflows.slice(0, 5).map((wf) => {
                    const pct =
                      wf.total_stages > 0
                        ? Math.round(((wf.current_stage_position - 1) / wf.total_stages) * 100)
                        : 0;
                    return (
                      <button
                        key={wf.id}
                        type="button"
                        onClick={() => navigate(`/workflows?wf=${wf.id}`)}
                        className="cursor-pointer w-full text-left px-4 py-2.5 huly-list-row group"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-[13px] font-medium text-foreground truncate group-hover:text-primary transition-colors">
                            {wf.title}
                          </span>
                          <span
                            className={cn(
                              "text-[10px] font-medium px-1.5 py-0.5 rounded capitalize shrink-0",
                              workflowStatusStyle[wf.status] || "bg-muted text-muted-foreground",
                            )}
                          >
                            {wf.status.replace("_", " ")}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${Math.max(pct, 4)}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono-num text-muted-foreground shrink-0">
                            Stage {wf.current_stage_position}/{wf.total_stages || "?"}
                          </span>
                          <HulyPriorityIcon priority={wf.priority} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {showLeadershipPanels && (
              <section className="huly-panel overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
                  <div className="flex items-center gap-2">
                    <Users className="h-3.5 w-3.5 text-primary" />
                    <h2 className="text-[13px] font-medium text-foreground">Team Performance</h2>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    onClick={() => navigate("/team")}
                  >
                    Team directory
                  </Button>
                </div>
                {topPerformers.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">No team members yet</p>
                ) : (
                  <div className="divide-y divide-border/60">
                    {topPerformers.map((u, i) => {
                      const m = perfMetrics.find((pm) => pm.user_id === u.id);
                      const hasData = m?.has_sufficient_data ?? false;
                      const score = hasData ? u.performance_score : null;
                      return (
                        <div key={u.id} className="flex items-center gap-3 px-4 py-2.5">
                          <span className="w-5 text-center text-[11px] font-mono-num text-muted-foreground font-semibold">
                            {i + 1}
                          </span>
                          <div className="w-7 h-7 rounded-full bg-primary/15 text-primary flex items-center justify-center text-[10px] font-semibold overflow-hidden shrink-0">
                            {u.avatar_url ? (
                              <img
                                src={u.avatar_url}
                                alt=""
                                className="w-full h-full object-cover"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              getInitials(u.name)
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-foreground truncate">{u.name}</p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {u.position || "Team Member"}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {score === null ? (
                              <span className="text-[11px] text-muted-foreground">N/A</span>
                            ) : (
                              <>
                                <div className="w-20 h-1.5 bg-muted rounded-full overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-success"
                                    style={{ width: `${score}%` }}
                                  />
                                </div>
                                <span className="text-[11px] font-mono-num text-foreground font-semibold w-8 text-right">
                                  {score}%
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>

      {showCreate && (
        <CreateTaskModal onClose={() => setShowCreate(false)} onCreated={() => void fetchTasks()} />
      )}
      {editingTask && (
        <EditTaskModal
          task={editingTask}
          onClose={() => setEditingTask(null)}
          onSaved={fetchTasks}
        />
      )}
    </div>
  );
};

export default Dashboard;

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronRight,
  Copy,
  FolderKanban,
  Search,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  HulyPriorityIcon,
  HulyStatusIcon,
  ProjectLifecycleBadge,
  ProjectTierBadge,
} from "@/components/HulyIcons";
import {
  buildDirectorOverview,
  type DirectorDepartmentInput,
  type DirectorProfileInput,
  type PersonLiveStanding,
  type PersonStanding,
  type StandingHealth,
} from "@/lib/directorOverview";
import { shortProjectId } from "@/lib/projectDocx";
import type { ProjectRow } from "@/lib/projects";
import type { TaskRow } from "@/hooks/useTasks";
import { TASK_STATUS_LABELS } from "@/lib/taskPermissions";
import { formatDateIST } from "@/lib/time";
import { cn, getInitials } from "@/lib/utils";
import { toast } from "sonner";

interface DirectorOverviewSectionProps {
  departments: DirectorDepartmentInput[];
  profiles: DirectorProfileInput[];
  tasks: TaskRow[];
  projects: ProjectRow[];
  today: string;
  title?: string;
  subtitle?: string;
  onOpenTask: (task: TaskRow) => void;
  onOpenProject: (projectId: string) => void;
}

const HEALTH_BADGE: Record<StandingHealth, { label: string; cls: string }> = {
  on_track: { label: "On Track", cls: "bg-success/12 text-success border-success/25" },
  at_risk: { label: "At Risk", cls: "bg-warning/15 text-warning-ink border-warning/30" },
  needs_attention: {
    label: "Needs Attention",
    cls: "bg-destructive/12 text-destructive border-destructive/25",
  },
};

const PERSON_STANDING_META: Record<PersonStanding, { label: string; cls: string }> = {
  blocked: { label: "Blocked", cls: "bg-destructive/12 text-destructive border-destructive/25" },
  overdue: { label: "Overdue", cls: "bg-warning/15 text-warning-ink border-warning/30" },
  working: { label: "Working", cls: "bg-primary/12 text-primary border-primary/25" },
  reviewing: { label: "In Review", cls: "bg-accent text-accent-foreground border-border" },
  available: { label: "Available", cls: "bg-success/12 text-success border-success/25" },
};

type StandingFilter = "all" | "attention" | "working" | "available";

/**
 * Director & Leadership Command Overview:
 *  1. Executive Standings Strip (people active, in progress, overdue/blocked, delivery %, P0 open)
 *  2. Department Standings Matrix (lead, headcount, working/review/overdue/blocked/done, health)
 *  3. People & Live Focus Roster (who belongs to which department and what exact task they are on)
 *  4. P0-P3 Portfolio Standing with 1-click copyable MCP Project IDs
 */
export function DirectorOverviewSection({
  departments,
  profiles,
  tasks,
  projects,
  today,
  title = "Director Command Overview",
  subtitle = "Live org standings across departments, people, and active projects",
  onOpenTask,
  onOpenProject,
}: DirectorOverviewSectionProps) {
  const [selectedDeptId, setSelectedDeptId] = useState<string>("all");
  const [standingFilter, setStandingFilter] = useState<StandingFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);

  const overview = useMemo(
    () => buildDirectorOverview({ departments, profiles, tasks, projects, today }),
    [departments, profiles, tasks, projects, today],
  );

  const filteredPeople = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return overview.people.filter((person) => {
      if (selectedDeptId !== "all" && person.departmentId !== selectedDeptId) return false;
      if (standingFilter === "attention" && person.standing !== "blocked" && person.standing !== "overdue") {
        return false;
      }
      if (standingFilter === "working" && person.standing !== "working" && person.standing !== "reviewing") {
        return false;
      }
      if (standingFilter === "available" && person.standing !== "available") {
        return false;
      }
      if (q) {
        const hit =
          person.name.toLowerCase().includes(q) ||
          person.position.toLowerCase().includes(q) ||
          person.departmentName.toLowerCase().includes(q) ||
          (person.currentFocusTask?.title.toLowerCase().includes(q) ?? false);
        if (!hit) return false;
      }
      return true;
    });
  }, [overview.people, selectedDeptId, standingFilter, searchQuery]);

  const inspectedPerson: PersonLiveStanding | null = useMemo(() => {
    if (!selectedPersonId) return null;
    return overview.people.find((p) => p.userId === selectedPersonId) || null;
  }, [overview.people, selectedPersonId]);

  const selectedDeptName = useMemo(() => {
    if (selectedDeptId === "all") return null;
    return overview.departments.find((d) => d.id === selectedDeptId)?.name || null;
  }, [overview.departments, selectedDeptId]);

  const filteredProjects = useMemo(() => {
    if (!selectedDeptName) return overview.projects;
    return overview.projects.filter((p) => p.departmentName === selectedDeptName);
  }, [overview.projects, selectedDeptName]);

  const copyProjectId = async (projectId: string, name: string) => {
    try {
      await navigator.clipboard.writeText(projectId);
      toast.success(`Copied MCP Project ID for ${name}`);
    } catch {
      toast.error("Could not copy Project ID");
    }
  };

  return (
    <section
      aria-label="Director command overview"
      data-testid="director-overview-section"
      className="space-y-4"
    >
      {/* Executive Command Header & Standings Strip */}
      <div className="huly-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 huly-list-subheader">
          <div className="flex items-center gap-2">
            <Building2 className="h-3.5 w-3.5 text-primary" />
            <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>
            <span className="hidden sm:inline text-[11px] text-muted-foreground">
              {subtitle}
            </span>
          </div>
          {selectedDeptName && (
            <button
              type="button"
              onClick={() => setSelectedDeptId("all")}
              className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary cursor-pointer hover:bg-primary/15"
            >
              <span>Filtered: {selectedDeptName}</span>
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-border/60">
          <div className="px-4 py-3">
            <p className="text-[11px] text-muted-foreground">Active Teammates</p>
            <p className="text-lg font-semibold font-mono-num text-foreground mt-0.5">
              {overview.summary.activeWorkingMembers}
              <span className="text-xs font-normal text-muted-foreground">
                /{overview.summary.totalMembers}
              </span>
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              across {overview.summary.totalDepartments} dept{overview.summary.totalDepartments === 1 ? "" : "s"}
            </p>
          </div>

          <div className="px-4 py-3">
            <p className="text-[11px] text-muted-foreground">In Progress / Review</p>
            <p className="text-lg font-semibold font-mono-num text-primary mt-0.5">
              {overview.summary.workingTasks}
              <span className="text-xs font-normal text-muted-foreground ml-1.5">
                +{overview.summary.reviewTasks} review
              </span>
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {overview.summary.totalOpenTasks} open total
            </p>
          </div>

          <div className="px-4 py-3">
            <p className="text-[11px] text-muted-foreground">Overdue / Blocked</p>
            <p
              className={cn(
                "text-lg font-semibold font-mono-num mt-0.5",
                overview.summary.overdueTasks > 0 || overview.summary.blockedTasks > 0
                  ? "text-destructive"
                  : "text-success",
              )}
            >
              {overview.summary.overdueTasks}
              <span className="text-xs font-normal text-muted-foreground ml-1.5">
                / {overview.summary.blockedTasks} blocked
              </span>
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {overview.summary.p0OpenTasks} P0 critical open
            </p>
          </div>

          <div className="px-4 py-3">
            <p className="text-[11px] text-muted-foreground">Delivery Rate</p>
            <p className="text-lg font-semibold font-mono-num text-success mt-0.5">
              {overview.summary.completionPct}%
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {overview.summary.doneTasks} completed
            </p>
          </div>

          <div className="px-4 py-3 col-span-2 sm:col-span-1">
            <p className="text-[11px] text-muted-foreground">Active Projects</p>
            <p className="text-lg font-semibold font-mono-num text-foreground mt-0.5">
              {overview.summary.activeProjectsCount}
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {overview.summary.departmentsNeedingAttention > 0
                ? `${overview.summary.departmentsNeedingAttention} ${overview.summary.departmentsNeedingAttention === 1 ? "dept needs" : "depts need"} attention`
                : "All departments on track"}
            </p>
          </div>
        </div>
      </div>

      {/* Department Standings Matrix */}
      <div className="huly-panel overflow-hidden" data-testid="director-department-standings">
        <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
          <div className="flex items-center gap-2">
            <Building2 className="h-3.5 w-3.5 text-primary" />
            <h3 className="text-[13px] font-medium text-foreground">Department Standings</h3>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
              {overview.departments.length}
            </span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            Click a department to filter people below
          </span>
        </div>

        {overview.departments.length === 0 ? (
          <p className="px-4 py-6 text-xs text-muted-foreground text-center">
            No departments configured yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border/60 text-[11px] font-medium text-muted-foreground">
                  <th className="py-2 pl-4 pr-3">Department</th>
                  <th className="py-2 px-2">Team</th>
                  <th className="py-2 px-2 text-right">Open / Total</th>
                  <th className="py-2 px-2 text-right">Working</th>
                  <th className="py-2 px-2 text-right">Review</th>
                  <th className="py-2 px-2 text-right">Overdue</th>
                  <th className="py-2 px-2 text-right">Blocked</th>
                  <th className="py-2 px-3 w-[150px]">Completion</th>
                  <th className="py-2 pl-2 pr-4 text-right">Standing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50 text-xs">
                {overview.departments.map((dept) => {
                  const badge = HEALTH_BADGE[dept.health];
                  const isSelected = selectedDeptId === dept.id;
                  return (
                    <tr
                      key={dept.id}
                      onClick={() => setSelectedDeptId(isSelected ? "all" : dept.id)}
                      className={cn(
                        "cursor-pointer transition-colors",
                        isSelected ? "bg-primary/10" : "hover:bg-muted/40",
                      )}
                    >
                      <td className="py-2.5 pl-4 pr-3">
                        <div className="flex items-center gap-2 min-w-[140px]">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: dept.color || "hsl(var(--primary))" }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-foreground truncate">{dept.name}</p>
                            {dept.leadName && (
                              <p className="text-[11px] text-muted-foreground truncate">
                                Lead: {dept.leadName}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 font-mono-num text-muted-foreground whitespace-nowrap">
                        <span className="text-foreground font-medium">{dept.activeMembers}</span>
                        /{dept.memberCount}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num whitespace-nowrap">
                        <span className="text-foreground font-medium">
                          {Math.max(0, dept.totalTasks - dept.doneCount)}
                        </span>
                        <span className="text-muted-foreground">/{dept.totalTasks}</span>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num text-primary font-medium">
                        {dept.workingCount}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num text-muted-foreground">
                        {dept.reviewCount}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num">
                        <span
                          className={cn(
                            dept.overdueCount > 0
                              ? "text-destructive font-semibold"
                              : "text-muted-foreground",
                          )}
                        >
                          {dept.overdueCount}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-num">
                        <span
                          className={cn(
                            dept.blockedCount > 0
                              ? "text-destructive font-semibold"
                              : "text-muted-foreground",
                          )}
                        >
                          {dept.blockedCount}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                              className={cn(
                                "h-full rounded-full",
                                dept.completionPct >= 75
                                  ? "bg-success"
                                  : dept.completionPct >= 45
                                    ? "bg-primary"
                                    : "bg-warning",
                              )}
                              style={{ width: `${dept.completionPct}%` }}
                            />
                          </div>
                          <span className="font-mono-num text-[11px] text-foreground w-8 text-right">
                            {dept.completionPct}%
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap",
                            badge.cls,
                          )}
                        >
                          {badge.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* People & Live Focus Roster + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-4">
        <div className="huly-panel overflow-hidden" data-testid="director-people-roster">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 huly-list-subheader">
            <div className="flex items-center gap-2">
              <Users className="h-3.5 w-3.5 text-primary" />
              <h3 className="text-[13px] font-medium text-foreground">
                People & Live Focus Roster
              </h3>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
                {filteredPeople.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-44 sm:w-52">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search person, dept, task..."
                  className="h-7 pl-8 text-xs bg-background/70"
                />
              </div>
              <div className="inline-flex items-center rounded-md border border-border bg-background/60 p-0.5">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "attention", label: "Alerts" },
                    { id: "working", label: "Working" },
                    { id: "available", label: "Available" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStandingFilter(tab.id)}
                    className={cn(
                      "rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer transition-colors",
                      standingFilter === tab.id
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredPeople.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-muted-foreground">
              No teammates match the current department or status filter.
            </div>
          ) : (
            <div className="divide-y divide-border/50 max-h-[400px] overflow-y-auto">
              {filteredPeople.map((person) => {
                const stMeta = PERSON_STANDING_META[person.standing];
                const isInspected = inspectedPerson?.userId === person.userId;
                return (
                  <div
                    key={person.userId}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedPersonId(person.userId)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedPersonId(person.userId);
                      }
                    }}
                    className={cn(
                      "w-full flex flex-wrap md:flex-nowrap items-center gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer",
                      isInspected ? "bg-primary/10" : "hover:bg-muted/40",
                    )}
                  >
                    {/* Person Identity */}
                    <div className="flex items-center gap-2.5 w-[188px] shrink-0 min-w-0">
                      <span className="h-7 w-7 rounded-full bg-primary/15 text-primary text-[10px] font-semibold flex items-center justify-center shrink-0 overflow-hidden">
                        {person.avatarUrl ? (
                          <img
                            src={person.avatarUrl}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          getInitials(person.name)
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-foreground truncate">
                          {person.name}
                        </p>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {person.position}
                        </p>
                      </div>
                    </div>

                    {/* Department Pill */}
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-0.5 text-[11px] text-foreground/90 shrink-0 max-w-[138px]">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: person.departmentColor || "hsl(var(--primary))" }}
                      />
                      <span className="truncate">{person.departmentName}</span>
                    </span>

                    {/* Live Focus Task */}
                    <div className="flex-1 min-w-[180px] space-y-0.5">
                      {person.currentFocusTask ? (
                        <>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <HulyStatusIcon status={person.currentFocusTask.status} />
                            <HulyPriorityIcon priority={person.currentFocusTask.priority} />
                            {person.currentFocusProjectKey && (
                              <span className="huly-mono-key text-[10px] shrink-0">
                                {person.currentFocusProjectKey}
                              </span>
                            )}
                            <span className="text-xs text-foreground truncate">
                              {person.currentFocusTask.title}
                            </span>
                          </div>
                          {person.currentFocusTask.creator_name && (
                            <p className="text-[10.5px] text-muted-foreground truncate pl-5">
                              Assigned by{" "}
                              <span className="text-foreground/85 font-medium">
                                {person.currentFocusTask.creator_name}
                              </span>
                            </p>
                          )}
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          No open task assigned
                        </span>
                      )}
                    </div>

                    {/* Compact Counters */}
                    <div className="hidden lg:flex items-center gap-2 text-[11px] font-mono-num shrink-0">
                      <span className="text-primary" title="In progress">
                        {person.workingCount}W
                      </span>
                      <span className="text-muted-foreground" title="Open total">
                        {person.openCount}O
                      </span>
                      {person.overdueCount > 0 && (
                        <span className="text-destructive font-semibold" title="Overdue">
                          {person.overdueCount}!
                        </span>
                      )}
                      <span className="text-success" title="Done">
                        {person.doneCount}D
                      </span>
                    </div>

                    {/* Standing Badge */}
                    <span
                      className={cn(
                        "inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium shrink-0",
                        stMeta.cls,
                      )}
                    >
                      {stMeta.label}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0 hidden sm:block" />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Panel: Selected Person Inspector OR Active Portfolio Projects */}
        {inspectedPerson ? (
          <aside className="huly-panel overflow-hidden flex flex-col" data-testid="director-person-inspector">
            <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-foreground truncate">
                  {inspectedPerson.name}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {inspectedPerson.departmentName} | {inspectedPerson.position}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0"
                onClick={() => setSelectedPersonId(null)}
                aria-label="Close person details"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="grid grid-cols-4 divide-x divide-border/50 border-b border-border/50 text-center py-2 text-[11px]">
              <div>
                <p className="font-mono-num font-semibold text-primary">
                  {inspectedPerson.workingCount}
                </p>
                <p className="text-muted-foreground text-[10px]">Working</p>
              </div>
              <div>
                <p className="font-mono-num font-semibold text-foreground">
                  {inspectedPerson.reviewCount}
                </p>
                <p className="text-muted-foreground text-[10px]">Review</p>
              </div>
              <div>
                <p
                  className={cn(
                    "font-mono-num font-semibold",
                    inspectedPerson.overdueCount > 0 ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {inspectedPerson.overdueCount}
                </p>
                <p className="text-muted-foreground text-[10px]">Overdue</p>
              </div>
              <div>
                <p className="font-mono-num font-semibold text-success">
                  {inspectedPerson.doneCount}
                </p>
                <p className="text-muted-foreground text-[10px]">Done</p>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-border/50 max-h-[320px]">
              {inspectedPerson.activeTasks.length === 0 ? (
                <div className="px-4 py-8 text-center space-y-1.5">
                  <CheckCircle2 className="h-6 w-6 text-success/60 mx-auto" />
                  <p className="text-xs text-muted-foreground">No pending tasks assigned.</p>
                </div>
              ) : (
                inspectedPerson.activeTasks.map((task) => {
                  const overdue = Boolean(task.due_date && task.due_date.slice(0, 10) < today);
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => onOpenTask(task)}
                      className="w-full px-4 py-2.5 text-left hover:bg-muted/40 transition-colors cursor-pointer space-y-1"
                    >
                      <div className="flex items-start gap-2">
                        <HulyStatusIcon status={task.status} className="mt-0.5 shrink-0" />
                        <span className="text-xs font-medium text-foreground line-clamp-2 flex-1">
                          {task.title}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pl-5 text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <HulyPriorityIcon priority={task.priority} className="h-3 w-3 shrink-0" />
                          <span className="truncate">{TASK_STATUS_LABELS[task.status] || task.status}</span>
                        </span>
                        {task.due_date && (
                          <span
                            className={cn(
                              "font-mono-num inline-flex items-center gap-1 shrink-0",
                              overdue && "text-destructive font-semibold",
                            )}
                          >
                            {overdue && <AlertTriangle className="h-3 w-3" />}
                            {formatDateIST(task.due_date)}
                          </span>
                        )}
                      </div>
                      {(task.creator_name || task.project_name) && (
                        <div className="flex items-center justify-between gap-2 pl-5 text-[10.5px] text-muted-foreground">
                          {task.creator_name ? (
                            <span className="inline-flex items-center gap-1 truncate">
                              <UserCheck className="h-2.5 w-2.5 shrink-0" />
                              By <span className="text-foreground/85">{task.creator_name}</span>
                            </span>
                          ) : <span />}
                          {task.project_name && (
                            <span className="truncate text-foreground/75">{task.project_name}</span>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        ) : (
          <aside className="huly-panel overflow-hidden flex flex-col" data-testid="director-projects-portfolio">
            <div className="flex items-center justify-between px-4 py-2.5 huly-list-subheader">
              <div className="flex items-center gap-2">
                <FolderKanban className="h-3.5 w-3.5 text-primary" />
                <h3 className="text-[13px] font-medium text-foreground">
                  P0 to P3 Portfolio
                </h3>
              </div>
              <span className="text-[11px] font-mono-num text-muted-foreground">
                {filteredProjects.length}
              </span>
            </div>
            {filteredProjects.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                {selectedDeptName
                  ? `No active projects under ${selectedDeptName}.`
                  : "No active projects yet."}
              </div>
            ) : (
              <div className="divide-y divide-border/50 max-h-[360px] overflow-y-auto">
                {filteredProjects.slice(0, 8).map((proj) => (
                  <div
                    key={proj.id}
                    className="px-4 py-2.5 hover:bg-muted/35 transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id)}
                        className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer group"
                      >
                        <span className="huly-mono-key text-[10px] shrink-0">
                          {proj.identifier}
                        </span>
                        <span className="text-xs font-medium text-foreground truncate group-hover:text-primary">
                          {proj.name}
                        </span>
                      </button>
                      <ProjectTierBadge tier={proj.tier} />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ProjectLifecycleBadge status={proj.lifecycle} />
                        <span className="text-muted-foreground truncate">
                          {proj.departmentName}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyProjectId(proj.id, proj.name)}
                        title={`Copy MCP Project ID: ${proj.id}`}
                        className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground hover:text-primary shrink-0 cursor-pointer"
                      >
                        <span>{shortProjectId(proj.id)}</span>
                        <Copy className="h-2.5 w-2.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${proj.completionPct}%` }}
                        />
                      </div>
                      <span className="font-mono-num text-[10.5px] text-muted-foreground shrink-0">
                        {proj.doneCount}/{proj.totalCount}
                      </span>
                      {proj.overdueCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-num font-semibold text-destructive shrink-0">
                          <ShieldAlert className="h-3 w-3" />
                          {proj.overdueCount}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}

import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Layers,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HulyPriorityIcon, HulyStatusIcon } from "@/components/HulyIcons";
import { TaskGitHubPrBadge } from "@/components/github/TaskGitHubPrBadge";
import type { TaskGitHubPr } from "@/lib/githubApi";
import {
  formatIssueKey,
  PROJECT_PRIORITY_TIERS,
  taskPriorityToTier,
  TIER_META,
  tierToDbPriority,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import {
  PROJECT_BOARD_COLUMNS,
  pipelineStatusOf,
  type ProjectPipelineStatus,
} from "@/lib/projectPipeline";
import type { TaskRow } from "@/hooks/useTasks";
import { formatDateIST, todayIST } from "@/lib/time";
import { formatHours } from "@/lib/projectBudget";
import { cn } from "@/lib/utils";

export type IssueListScope = "all" | "working" | "backlog" | "urgent" | "done";
export type IssueGroupBy = "status" | "priority" | "section" | "assignee" | "none";

interface HulyIssueListViewProps {
  tasks: TaskRow[];
  projectIdentifier?: string;
  sectionTitles?: Record<string, string>;
  prsByTaskId?: Map<string, TaskGitHubPr[]>;
  initialPriorityFilter?: ProjectPriorityTier | "all";
  onOpenTask: (task: TaskRow) => void;
  onCreateTask: (status?: ProjectPipelineStatus) => void;
  onChangeStatus?: (taskId: string, status: ProjectPipelineStatus) => Promise<unknown> | void;
  onChangePriority?: (taskId: string, dbPriority: "urgent" | "high" | "medium" | "low") => Promise<unknown> | void;
}

const STATUS_LABELS: Record<ProjectPipelineStatus, string> = {
  todo: "Todo / Backlog",
  in_progress: "In Progress",
  pending_review: "In Review",
  done: "Done",
  blocked: "Blocked",
};

/**
 * Authentic Huly Platform Tracker Issues List View.
 * Modeled on plugins/tracker-resources/src/components/issues/IssuesView.svelte & List.svelte:
 *  - Scope pills (All / Working / Backlog / P0–P1 / Done)
 *  - Group by Status | Priority (P0–P3) | Workstream | Assignee | Flat
 *  - Ultra-crisp 40px rows with inline Status & Priority click-pickers + mono Issue Key
 */
export function HulyIssueListView({
  tasks,
  projectIdentifier = "TSK",
  sectionTitles = {},
  prsByTaskId,
  initialPriorityFilter = "all",
  onOpenTask,
  onCreateTask,
  onChangeStatus,
  onChangePriority,
}: HulyIssueListViewProps) {
  const [scope, setScope] = useState<IssueListScope>("all");
  const [groupBy, setGroupBy] = useState<IssueGroupBy>("status");
  const [priorityFilter, setPriorityFilter] = useState<ProjectPriorityTier | "all">(
    initialPriorityFilter,
  );
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const today = todayIST();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      const st = pipelineStatusOf(t.status);
      const tier = taskPriorityToTier(t.priority);
      if (scope === "working" && st !== "in_progress" && st !== "pending_review") return false;
      if (scope === "backlog" && st !== "todo") return false;
      if (scope === "urgent" && tier !== "P0" && tier !== "P1") return false;
      if (scope === "done" && st !== "done") return false;
      if (priorityFilter !== "all" && tier !== priorityFilter) return false;
      if (q) {
        const key = formatIssueKey(projectIdentifier, t.id).toLowerCase();
        const hit =
          t.title.toLowerCase().includes(q) ||
          key.includes(q) ||
          (t.creator_name || "").toLowerCase().includes(q) ||
          (t.assignees || []).some((a) => a.name.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [tasks, scope, priorityFilter, search, projectIdentifier]);

  const groups = useMemo(() => {
    const byPrioritySort = (a: TaskRow, b: TaskRow) =>
      TIER_META[taskPriorityToTier(a.priority)].rank -
      TIER_META[taskPriorityToTier(b.priority)].rank;

    if (groupBy === "none") {
      return [{ id: "all", label: "All Issues", tasks: [...filtered].sort(byPrioritySort) }];
    }

    if (groupBy === "priority") {
      return PROJECT_PRIORITY_TIERS.map((tier) => ({
        id: tier,
        label: TIER_META[tier].label,
        tier,
        tasks: filtered.filter((t) => taskPriorityToTier(t.priority) === tier),
      })).filter((g) => g.tasks.length > 0 || priorityFilter === g.tier);
    }

    if (groupBy === "status") {
      return PROJECT_BOARD_COLUMNS.map((col) => ({
        id: col.status,
        label: STATUS_LABELS[col.status],
        status: col.status,
        tasks: filtered
          .filter((t) => pipelineStatusOf(t.status) === col.status)
          .sort(byPrioritySort),
      })).filter((g) => g.tasks.length > 0);
    }

    if (groupBy === "section") {
      const map = new Map<string, TaskRow[]>();
      for (const t of filtered) {
        const key = t.section_id || "__unsectioned__";
        const arr = map.get(key) || [];
        arr.push(t);
        map.set(key, arr);
      }
      return [...map.entries()].map(([id, list]) => ({
        id,
        label: id === "__unsectioned__" ? "No workstream" : sectionTitles[id] || "Workstream",
        tasks: list.sort(byPrioritySort),
      }));
    }

    // assignee
    const map = new Map<string, { label: string; tasks: TaskRow[] }>();
    for (const t of filtered) {
      const first = t.assignees?.[0];
      const key = first?.user_id || "__unassigned__";
      const entry = map.get(key) || { label: first?.name || "Unassigned", tasks: [] };
      entry.tasks.push(t);
      map.set(key, entry);
    }
    return [...map.entries()].map(([id, v]) => ({
      id,
      label: v.label,
      tasks: v.tasks.sort(byPrioritySort),
    }));
  }, [filtered, groupBy, priorityFilter, sectionTitles]);

  const toggleGroup = (id: string) =>
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="huly-issue-list-view">
      {/* Huly SpaceHeader Filter & Grouping Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b bg-card/60 shrink-0">
        {/* Scope quick-mode pills */}
        <div className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: "all", label: "All" },
              { id: "working", label: "Working" },
              { id: "backlog", label: "Backlog" },
              { id: "urgent", label: "P0 / P1" },
              { id: "done", label: "Done" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setScope(item.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                scope === item.id
                  ? "bg-primary/14 text-primary"
                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Search + Priority Filter + Group By */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-44 sm:w-52">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter issues or key…"
              className="h-7 pl-8 text-xs bg-background/70"
            />
          </div>

          <Select
            value={priorityFilter}
            onValueChange={(v) => setPriorityFilter(v as ProjectPriorityTier | "all")}
          >
            <SelectTrigger className="h-7 w-[112px] text-xs bg-background/70" aria-label="Filter by priority">
              <SelectValue placeholder="Priority" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All tiers</SelectItem>
              {PROJECT_PRIORITY_TIERS.map((tier) => (
                <SelectItem key={tier} value={tier}>
                  <span className="inline-flex items-center gap-1.5">
                    <HulyPriorityIcon priority={tier} className="h-3 w-3" />
                    {TIER_META[tier].label}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as IssueGroupBy)}>
            <SelectTrigger className="h-7 w-[132px] text-xs bg-background/70" aria-label="Group issues by">
              <SlidersHorizontal className="h-3 w-3 mr-1 text-muted-foreground shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="status">Group: Status</SelectItem>
              <SelectItem value="priority">Group: P0 to P3</SelectItem>
              <SelectItem value="section">Group: Section</SelectItem>
              <SelectItem value="assignee">Group: Assignee</SelectItem>
              <SelectItem value="none">No grouping</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Grouped Huly Issue Rows */}
      <div className="flex-1 overflow-y-auto">
        {groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center space-y-2">
            <Layers className="h-7 w-7 text-muted-foreground/45" />
            <p className="text-[14px] font-medium text-foreground">No matching issues</p>
            <p className="text-xs text-muted-foreground max-w-sm">
              Adjust your scope or priority filter, or create a new issue in this project.
            </p>
            <Button size="sm" className="h-8 text-xs mt-1" onClick={() => onCreateTask("todo")}>
              <Plus className="h-3.5 w-3.5 mr-1" />
              New issue
            </Button>
          </div>
        ) : (
          groups.map((group) => {
            const isCollapsed = Boolean(collapsed[group.id]);
            const groupStatus = "status" in group ? group.status : undefined;
            const groupTier = "tier" in group ? group.tier : undefined;

            return (
              <div key={group.id} className="border-b border-border/50">
                {/* Huly Group Subheader */}
                <div className="flex items-center justify-between px-4 h-9 huly-list-subheader select-none">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    {groupStatus && <HulyStatusIcon status={groupStatus} />}
                    {groupTier && <HulyPriorityIcon priority={groupTier} />}
                    <span>{group.label}</span>
                    <span className="font-mono-num text-[11px] text-muted-foreground ml-0.5">
                      {group.tasks.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Add issue to ${group.label}`}
                    onClick={() => onCreateTask(groupStatus || "todo")}
                    className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Huly Crisp Issue Rows */}
                {!isCollapsed && (
                  <div>
                    {group.tasks.map((task) => {
                      const tier = taskPriorityToTier(task.priority);
                      const issueKey = formatIssueKey(projectIdentifier, task.id);
                      const isOverdue =
                        task.due_date && task.due_date.slice(0, 10) < today && task.status !== "done";
                      const sectionName =
                        task.section_name || (task.section_id ? sectionTitles[task.section_id] : null);

                      return (
                        <div
                          key={task.id}
                          data-testid={`huly-issue-row-${task.id}`}
                          className="group flex items-center gap-2.5 px-4 min-h-[40px] py-1.5 huly-list-row"
                        >
                          {/* Inline Priority Picker */}
                          {onChangePriority ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  aria-label={`Priority ${tier}`}
                                  className="h-6 w-6 rounded flex items-center justify-center hover:bg-muted cursor-pointer shrink-0"
                                >
                                  <HulyPriorityIcon priority={task.priority} />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start" className="w-40">
                                {PROJECT_PRIORITY_TIERS.map((p) => (
                                  <DropdownMenuItem
                                    key={p}
                                    onClick={() => void onChangePriority(task.id, tierToDbPriority(p))}
                                    className="text-xs gap-2"
                                  >
                                    <HulyPriorityIcon priority={p} />
                                    <span>{TIER_META[p].label}</span>
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : (
                            <HulyPriorityIcon priority={task.priority} />
                          )}

                          {/* Monospace Huly Issue Identifier */}
                          <span className="huly-mono-key w-[88px] whitespace-nowrap shrink-0">{issueKey}</span>

                          {/* Inline Status Picker */}
                          {onChangeStatus ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  aria-label={`Status ${task.status}`}
                                  className="h-6 w-6 rounded flex items-center justify-center hover:bg-muted cursor-pointer shrink-0"
                                >
                                  <HulyStatusIcon status={task.status} />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start" className="w-44">
                                {PROJECT_BOARD_COLUMNS.map((col) => (
                                  <DropdownMenuItem
                                    key={col.status}
                                    onClick={() => void onChangeStatus(task.id, col.status)}
                                    className="text-xs gap-2"
                                  >
                                    <HulyStatusIcon status={col.status} />
                                    <span>{col.label}</span>
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : (
                            <HulyStatusIcon status={task.status} />
                          )}

                          {/* Clickable Issue Title */}
                          <button
                            type="button"
                            onClick={() => onOpenTask(task)}
                            className="flex-1 min-w-0 text-left text-[13px] font-medium text-foreground truncate hover:text-primary transition-colors cursor-pointer"
                          >
                            {task.title}
                          </button>

                          {/* Clickable GitHub PR Icon beside linked task (Huly placement) */}
                          <TaskGitHubPrBadge
                            prs={prsByTaskId?.get(task.id)}
                            compact
                            className="hidden sm:inline-flex"
                          />

                          {/* Section / Workstream chip */}
                          {sectionName && (
                            <span className="hidden md:inline-flex items-center rounded border border-border/70 bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground truncate max-w-[130px] shrink-0">
                              {sectionName}
                            </span>
                          )}

                          {/* Priority short tag */}
                          <span
                            className={cn(
                              "hidden sm:inline-flex rounded px-1.5 py-0.5 text-[10px] font-mono font-medium border shrink-0",
                              TIER_META[tier].bgClass,
                              TIER_META[tier].textClass,
                              TIER_META[tier].borderClass,
                            )}
                          >
                            {tier}
                          </span>

                          {/* Estimated hours */}
                          {formatHours(task.estimated_hours) && (
                            <span className="hidden lg:inline-flex items-center gap-1 text-[11px] font-mono-num text-muted-foreground shrink-0">
                              <Clock className="h-3 w-3" />
                              {formatHours(task.estimated_hours)}
                            </span>
                          )}

                          {/* Assigned by chip */}
                          {task.creator_name && (
                            <span
                              className="hidden lg:inline-flex items-center gap-1 text-[11px] text-muted-foreground truncate max-w-[140px] shrink-0"
                              title={`Assigned by ${task.creator_name}`}
                            >
                              <span className="text-muted-foreground/70">By</span>
                              <span className="font-medium text-foreground/85 truncate">
                                {task.creator_name}
                              </span>
                            </span>
                          )}

                          {/* Due date */}
                          {task.due_date && (
                            <span
                              className={cn(
                                "text-[11px] font-mono-num shrink-0 w-[66px] text-right",
                                isOverdue ? "text-destructive font-semibold" : "text-muted-foreground",
                              )}
                            >
                              {formatDateIST(task.due_date)}
                            </span>
                          )}

                          {/* Assignee avatar pill */}
                          <span
                            title={`Assigned to: ${task.assignees?.map((a) => a.name).join(", ") || "Unassigned"}${task.creator_name ? ` · Assigned by: ${task.creator_name}` : ""}`}
                            className="h-6 w-6 rounded-full bg-muted border border-border text-[10px] font-medium text-foreground flex items-center justify-center shrink-0"
                          >
                            {task.assignees?.[0]?.name
                              ? task.assignees[0].name
                                  .split(" ")
                                  .map((n) => n[0])
                                  .join("")
                                  .slice(0, 2)
                                  .toUpperCase()
                              : "—"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

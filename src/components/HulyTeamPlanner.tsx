import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  GripVertical,
  Plus,
  Trash2,
  Users,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HulyPriorityIcon, HulyStatusIcon } from "@/components/HulyIcons";
import type { TaskRow } from "@/hooks/useTasks";
import type { GoogleCalendarEvent } from "@/lib/googleIntegration";
import { deriveProjectIdentifier, taskPriorityToTier } from "@/lib/hulyTracker";
import {
  buildWorkSlotFromTask,
  computeMemberDayHours,
  createWorkSlotId,
  cycleSlotDuration,
  DAILY_CAPACITY_HOURS,
  formatHourLabel,
  formatSlotRange,
  getWorkWeekDates,
  nextAvailableHour,
  readWorkSlots,
  saveWorkSlots,
  WORK_HOURS,
  type WorkSlot,
} from "@/lib/timeBlocking";
import { addDaysIST, formatDateIST, partsIST, todayIST } from "@/lib/time";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export interface PlannerMember {
  id: string;
  name: string;
  position?: string | null;
}

interface HulyTeamPlannerProps {
  mode: "time_blocking" | "team_planner";
  tasks: TaskRow[];
  members: PlannerMember[];
  currentUserId?: string;
  currentUserName?: string;
  googleEvents?: GoogleCalendarEvent[];
  /** Optional controlled/seeded work slots for DEV preview without mutating real localStorage */
  previewSlots?: WorkSlot[];
  onOpenTask?: (task: TaskRow) => void;
}

const PRIORITY_BORDER_CLASS: Record<string, string> = {
  P0: "border-l-destructive bg-destructive/10",
  P1: "border-l-warning bg-warning/10",
  P2: "border-l-primary bg-primary/10",
  P3: "border-l-muted-foreground bg-muted/60",
};

const HOUR_ROW_HEIGHT = 56;

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function googleEventSlot(ev: GoogleCalendarEvent): {
  date: string;
  startHour: number;
  durationHours: number;
} | null {
  if (ev.is_all_day || !ev.start_at) return null;
  const start = new Date(ev.start_at);
  if (Number.isNaN(start.getTime())) return null;
  const end = ev.end_at ? new Date(ev.end_at) : new Date(start.getTime() + 60 * 60 * 1000);
  const date = todayIST(start);
  const p = partsIST(start);
  const startHour = p.hour + p.minute / 60;
  const durationHours = Math.max(0.5, (end.getTime() - start.getTime()) / (60 * 60 * 1000));
  return { date, startHour, durationHours };
}

/**
 * Huly Platform Team Planner & Hourly Time-Blocking workbench.
 * Adapted from hcengineering/platform plugins/time-resources:
 * - Time-Blocking mode (PlanView.svelte + PlanningCalendar.svelte): To-Do backlog rail + 5-day hourly WorkSlot grid.
 * - Team Planner mode (Team.svelte + TeamCalendar.svelte + DayPlan.svelte): Teammate rows x 5-day capacity & agenda matrix.
 */
export function HulyTeamPlanner({
  mode,
  tasks,
  members,
  currentUserId = "me",
  currentUserName = "Workspace Member",
  googleEvents = [],
  previewSlots,
  onOpenTask,
}: HulyTeamPlannerProps) {
  const today = todayIST();
  const [weekAnchor, setWeekAnchor] = useState(today);
  const [todoTab, setTodoTab] = useState<"unplanned" | "scheduled" | "all">("unplanned");
  const [quickTitle, setQuickTitle] = useState("");
  const [dragPayload, setDragPayload] = useState<{
    kind: "task" | "slot";
    id: string;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  const [slots, setSlots] = useState<WorkSlot[]>(() =>
    previewSlots ? previewSlots : readWorkSlots(),
  );

  useEffect(() => {
    if (previewSlots) {
      setSlots(previewSlots);
      return;
    }
    const sync = () => setSlots(readWorkSlots());
    window.addEventListener("taskflow:workslots-updated", sync);
    return () => window.removeEventListener("taskflow:workslots-updated", sync);
  }, [previewSlots]);

  const commitSlots = (updater: (prev: WorkSlot[]) => WorkSlot[]) => {
    setSlots((prev) => {
      const next = updater(prev);
      if (!previewSlots) saveWorkSlots(next);
      return next;
    });
  };

  const weekDates = useMemo(() => getWorkWeekDates(weekAnchor), [weekAnchor]);

  const scheduledTaskIds = useMemo(
    () => new Set(slots.map((s) => s.taskId).filter(Boolean) as string[]),
    [slots],
  );

  const openTasks = useMemo(
    () => tasks.filter((t) => t.status !== "done"),
    [tasks],
  );

  const todoList = useMemo(() => {
    if (todoTab === "unplanned") {
      return openTasks.filter((t) => !scheduledTaskIds.has(t.id));
    }
    if (todoTab === "scheduled") {
      return openTasks.filter((t) => scheduledTaskIds.has(t.id));
    }
    return openTasks;
  }, [openTasks, scheduledTaskIds, todoTab]);

  const effectiveMembers = useMemo<PlannerMember[]>(() => {
    if (members.length > 0) return members;
    return [{ id: currentUserId, name: currentUserName, position: "Workspace Member" }];
  }, [members, currentUserId, currentUserName]);

  const weekSlots = useMemo(() => {
    const dateSet = new Set(weekDates);
    return slots.filter((s) => dateSet.has(s.date));
  }, [slots, weekDates]);

  const totalWeekHours = useMemo(
    () => weekSlots.reduce((sum, s) => sum + s.durationHours, 0),
    [weekSlots],
  );

  const scheduleTaskAt = (
    task: TaskRow,
    date: string,
    startHour?: number,
    assigneeOverride?: PlannerMember,
  ) => {
    const owner = assigneeOverride || {
      id: task.assignees?.[0]?.user_id || currentUserId,
      name: task.assignees?.[0]?.name || currentUserName,
    };
    const chosenHour =
      typeof startHour === "number"
        ? startHour
        : nextAvailableHour(
            slots,
            mode === "time_blocking" ? null : owner.id,
            date,
            10,
          );
    const projectKey = task.project_name
      ? deriveProjectIdentifier(task.project_name)
      : "TSK";
    const slot = buildWorkSlotFromTask({
      taskId: task.id,
      title: task.title,
      priority: task.priority,
      projectKey,
      assigneeId: owner.id,
      assigneeName: owner.name,
      date,
      startHour: chosenHour,
      durationHours: 1,
    });
    commitSlots((prev) => [...prev, slot]);
    toast.success(`Blocked ${formatHourLabel(chosenHour)} on ${formatDateIST(date, { weekday: "short", day: "numeric" })}`);
  };

  const handleQuickAddBlock = () => {
    const title = quickTitle.trim();
    if (!title) return;
    const targetDate = weekDates.includes(today) ? today : weekDates[0];
    const startHour = nextAvailableHour(
      slots,
      mode === "time_blocking" ? null : currentUserId,
      targetDate,
      10,
    );
    const newSlot: WorkSlot = {
      id: createWorkSlotId(),
      taskId: null,
      title,
      projectKey: "FOC",
      priority: "P2",
      assigneeId: currentUserId,
      assigneeName: currentUserName,
      date: targetDate,
      startHour,
      durationHours: 1,
      done: false,
    };
    commitSlots((prev) => [...prev, newSlot]);
    setQuickTitle("");
    toast.success(`Scheduled "${title}" at ${formatHourLabel(startHour)}`);
  };

  const handleCreateQuickSlotAtCell = (date: string, hour: number, member?: PlannerMember) => {
    const owner = member || { id: currentUserId, name: currentUserName };
    // Only pull an unscheduled task that belongs to this member (never reassign another teammate's task).
    const nextTodo = openTasks.find((t) => {
      if (scheduledTaskIds.has(t.id)) return false;
      const assignees = t.assignees || [];
      if (member) {
        return assignees.some((a) => a.user_id === owner.id);
      }
      return assignees.length === 0 || assignees.some((a) => a.user_id === owner.id);
    });
    if (nextTodo) {
      scheduleTaskAt(nextTodo, date, hour, owner);
      return;
    }
    const newSlot: WorkSlot = {
      id: createWorkSlotId(),
      taskId: null,
      title: "Focused execution block",
      projectKey: "FOC",
      priority: "P2",
      assigneeId: owner.id,
      assigneeName: owner.name,
      date,
      startHour: hour,
      durationHours: 1,
      done: false,
    };
    commitSlots((prev) => [...prev, newSlot]);
    toast.success(`Blocked ${formatHourLabel(hour)} (${owner.name})`);
  };

  const handleDropOnCell = (e: React.DragEvent, date: string, hour: number) => {
    e.preventDefault();
    setDropTarget(null);
    const raw = e.dataTransfer.getData("application/x-taskflow-planner") || "";
    const payload =
      raw && raw.includes(":")
        ? { kind: raw.split(":")[0] as "task" | "slot", id: raw.slice(raw.indexOf(":") + 1) }
        : dragPayload;
    setDragPayload(null);
    if (!payload) return;

    if (payload.kind === "task") {
      const task = tasks.find((t) => t.id === payload.id);
      if (task) scheduleTaskAt(task, date, hour);
      return;
    }
    if (payload.kind === "slot") {
      commitSlots((prev) =>
        prev.map((s) => (s.id === payload.id ? { ...s, date, startHour: hour } : s)),
      );
      toast.success(`Moved block to ${formatDateIST(date, { weekday: "short" })} ${formatHourLabel(hour)}`);
    }
  };

  const toggleSlotDone = (slotId: string) => {
    commitSlots((prev) =>
      prev.map((s) => (s.id === slotId ? { ...s, done: !s.done } : s)),
    );
  };

  const cycleDuration = (slotId: string) => {
    commitSlots((prev) =>
      prev.map((s) =>
        s.id === slotId ? { ...s, durationHours: cycleSlotDuration(s.durationHours) } : s,
      ),
    );
  };

  const removeSlot = (slotId: string) => {
    commitSlots((prev) => prev.filter((s) => s.id !== slotId));
  };

  const weekLabel = `${formatDateIST(weekDates[0], { day: "numeric", month: "short" })} to ${formatDateIST(weekDates[4], { day: "numeric", month: "short", year: "numeric" })}`;

  const renderWeekControls = () => (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-border/60 bg-card/40 shrink-0">
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="icon"
          className="h-7 w-7 cursor-pointer"
          aria-label="Previous work week"
          onClick={() => setWeekAnchor((prev) => addDaysIST(prev, -7))}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs cursor-pointer"
          onClick={() => setWeekAnchor(today)}
        >
          Today
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="h-7 w-7 cursor-pointer"
          aria-label="Next work week"
          onClick={() => setWeekAnchor((prev) => addDaysIST(prev, 7))}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
        <span className="text-xs font-medium text-foreground ml-1.5 font-mono-num">
          {weekLabel}
        </span>
      </div>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-primary" />
          <strong className="font-mono-num text-foreground">{totalWeekHours}h</strong> planned this week
        </span>
        <span className="hidden sm:inline-flex items-center gap-1.5">
          <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
          <strong className="font-mono-num text-foreground">{weekSlots.length}</strong> blocks
        </span>
      </div>
    </div>
  );

  if (mode === "team_planner") {
    const selectedMember =
      effectiveMembers.find((m) => m.id === selectedMemberId) || effectiveMembers[0] || null;
    const selectedMemberTasks = selectedMember
      ? openTasks.filter((t) =>
          t.assignees.some((a) => a.user_id === selectedMember.id),
        )
      : [];

    return (
      <div
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
        data-testid="huly-team-planner-view"
      >
        {renderWeekControls()}

        <div className="flex-1 min-h-0 flex flex-col xl:flex-row overflow-hidden">
          {/* Team Capacity Matrix */}
          <div className="flex-1 min-w-0 overflow-auto">
            <div className="min-w-[760px]">
              {/* Sticky header row */}
              <div className="grid grid-cols-[220px_repeat(5,minmax(0,1fr))] border-b border-border/70 huly-list-subheader sticky top-0 z-10">
                <div className="px-3.5 py-2 text-xs font-medium text-muted-foreground flex items-center gap-1.5 border-r border-border/60">
                  <Users className="h-3.5 w-3.5" />
                  <span>Team member</span>
                  <span className="font-mono-num ml-auto">{effectiveMembers.length}</span>
                </div>
                {weekDates.map((d) => {
                  const isToday = d === today;
                  return (
                    <div
                      key={d}
                      className={cn(
                        "px-2.5 py-2 text-xs border-r border-border/60 last:border-r-0 flex items-center justify-between",
                        isToday && "bg-primary/8",
                      )}
                    >
                      <span
                        className={cn(
                          "font-medium",
                          isToday ? "text-primary" : "text-foreground",
                        )}
                      >
                        {formatDateIST(d, { weekday: "short", day: "numeric" })}
                      </span>
                      {isToday && (
                        <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
                          Today
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Member rows */}
              <div className="divide-y divide-border/60">
                {effectiveMembers.map((member) => {
                  const memberWeekHours = weekDates.reduce(
                    (sum, d) => sum + computeMemberDayHours(slots, member.id, d),
                    0,
                  );
                  const weeklyCapacity = DAILY_CAPACITY_HOURS * 5;
                  const utilPct = Math.min(
                    100,
                    Math.round((memberWeekHours / weeklyCapacity) * 100),
                  );
                  const memberOpen = openTasks.filter((t) =>
                    t.assignees.some((a) => a.user_id === member.id),
                  );
                  const p0Count = memberOpen.filter(
                    (t) => taskPriorityToTier(t.priority) === "P0",
                  ).length;
                  const isSelected = selectedMember?.id === member.id;

                  return (
                    <div
                      key={member.id}
                      data-testid={`team-planner-row-${member.id}`}
                      className={cn(
                        "grid grid-cols-[220px_repeat(5,minmax(0,1fr))] transition-colors",
                        isSelected ? "bg-primary/[0.04]" : "bg-card/20",
                      )}
                    >
                      {/* Member summary column */}
                      <button
                        type="button"
                        onClick={() => setSelectedMemberId(member.id)}
                        className="p-3 text-left border-r border-border/60 hover:bg-muted/40 transition-colors cursor-pointer space-y-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="h-7 w-7 rounded-full bg-primary/15 text-primary text-[10px] font-semibold flex items-center justify-center shrink-0">
                            {initialsOf(member.name)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-foreground truncate">
                              {member.name}
                            </p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {member.position || "Member"}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                            <span className="font-mono-num">
                              {memberWeekHours}h / {weeklyCapacity}h
                            </span>
                            {p0Count > 0 && (
                              <span className="rounded huly-tier-p0 border px-1 py-0.2 font-mono-num font-semibold">
                                {p0Count} P0
                              </span>
                            )}
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                            <div
                              className={cn(
                                "h-full rounded-full",
                                memberWeekHours > weeklyCapacity
                                  ? "bg-destructive"
                                  : utilPct >= 75
                                    ? "bg-warning"
                                    : "bg-primary",
                              )}
                              style={{ width: `${utilPct}%` }}
                            />
                          </div>
                        </div>
                      </button>

                      {/* Mon–Fri daily cells */}
                      {weekDates.map((d) => {
                        const daySlots = slots
                          .filter((s) => s.assigneeId === member.id && s.date === d)
                          .sort((a, b) => a.startHour - b.startHour);
                        const dayDueTasks = memberOpen.filter(
                          (t) => t.due_date?.slice(0, 10) === d,
                        );
                        const dayHours = computeMemberDayHours(slots, member.id, d);

                        return (
                          <div
                            key={d}
                            className={cn(
                              "p-2 border-r border-border/60 last:border-r-0 min-h-[104px] flex flex-col gap-1.5",
                              d === today && "bg-primary/[0.03]",
                            )}
                          >
                            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                              <span className="font-mono-num">
                                {dayHours > 0 ? `${dayHours}h` : ""}
                              </span>
                              <button
                                type="button"
                                aria-label={`Block focus time for ${member.name} on ${d}`}
                                onClick={() =>
                                  handleCreateQuickSlotAtCell(
                                    d,
                                    nextAvailableHour(slots, member.id, d, 10),
                                    member,
                                  )
                                }
                                className="h-5 w-5 rounded flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>

                            {daySlots.map((slot) => (
                              <div
                                key={slot.id}
                                className={cn(
                                  "rounded border border-border/60 border-l-2 px-2 py-1 text-[11px] space-y-0.5",
                                  PRIORITY_BORDER_CLASS[slot.priority] || PRIORITY_BORDER_CLASS.P2,
                                  slot.done && "opacity-60 line-through",
                                )}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-mono-num text-[10px] text-muted-foreground">
                                    {formatHourLabel(slot.startHour)} ({slot.durationHours}h)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleSlotDone(slot.id)}
                                    aria-label={`Toggle done for ${slot.title}`}
                                    className="h-3.5 w-3.5 rounded border border-border/80 flex items-center justify-center cursor-pointer bg-background/70"
                                  >
                                    {slot.done && <Check className="h-2.5 w-2.5 text-success" />}
                                  </button>
                                </div>
                                <p className="font-medium text-foreground truncate">{slot.title}</p>
                              </div>
                            ))}

                            {dayDueTasks.slice(0, 2).map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => onOpenTask?.(t)}
                                className="w-full text-left rounded border border-dashed border-border px-1.5 py-1 text-[10px] text-muted-foreground hover:text-foreground hover:border-primary/40 flex items-center gap-1 cursor-pointer"
                              >
                                <HulyPriorityIcon priority={t.priority} className="h-2.5 w-2.5" />
                                <span className="truncate">{t.title}</span>
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right DayPlan Agenda Panel (Huly team/agenda/DayPlan.svelte) */}
          {selectedMember && (
            <aside className="w-full xl:w-72 shrink-0 border-t xl:border-t-0 xl:border-l border-border/70 bg-card/35 flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-border/60">
                <p className="section-label">Member Agenda</p>
                <p className="text-sm font-semibold text-foreground mt-0.5 truncate">
                  {selectedMember.name}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {selectedMemberTasks.length} open assigned issues
                </p>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-border/50">
                {selectedMemberTasks.length === 0 ? (
                  <p className="px-4 py-6 text-xs text-muted-foreground">
                    No open tasks assigned to {selectedMember.name}.
                  </p>
                ) : (
                  selectedMemberTasks.slice(0, 10).map((task) => (
                    <div key={task.id} className="px-4 py-2.5 space-y-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenTask?.(task)}
                        className="w-full text-left flex items-start gap-2 cursor-pointer group"
                      >
                        <HulyStatusIcon status={task.status} className="mt-0.5" />
                        <span className="text-xs font-medium text-foreground group-hover:text-primary line-clamp-2">
                          {task.title}
                        </span>
                      </button>
                      <div className="flex items-center justify-between pl-5">
                        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                          <HulyPriorityIcon priority={task.priority} className="h-3 w-3" />
                          {task.due_date ? formatDateIST(task.due_date) : "No due date"}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-[10px] text-primary"
                          onClick={() =>
                            scheduleTaskAt(
                              task,
                              weekDates.includes(today) ? today : weekDates[0],
                              undefined,
                              selectedMember,
                            )
                          }
                        >
                          + Block 1h
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    );
  }

  // Mode 1: Huly Time-Blocking (PlanView.svelte + PlanningCalendar.svelte)
  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden"
      data-testid="huly-time-blocking-view"
    >
      {renderWeekControls()}

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left: Huly To-Dos Rail */}
        <aside className="w-full lg:w-72 xl:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-border/70 bg-card/30 flex flex-col max-h-[260px] lg:max-h-none overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-border/60 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-foreground">To-Dos to Time-Block</h2>
              <span className="text-[11px] font-mono-num text-muted-foreground">
                {todoList.length}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-md bg-muted/60 p-0.5">
              {(
                [
                  { id: "unplanned", label: "Unplanned" },
                  { id: "scheduled", label: "Scheduled" },
                  { id: "all", label: "All" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTodoTab(t.id)}
                  className={cn(
                    "rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                    todoTab === t.id
                      ? "bg-card text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex gap-1.5">
              <Input
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleQuickAddBlock()}
                placeholder="Quick focus block…"
                className="h-7 text-xs bg-background/80"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-7 px-2 text-xs shrink-0 cursor-pointer"
                onClick={handleQuickAddBlock}
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-border/50">
            {todoList.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                {todoTab === "unplanned"
                  ? "Every open task has a time block."
                  : "No tasks in this bucket."}
              </div>
            ) : (
              todoList.slice(0, 25).map((task) => {
                const isScheduled = scheduledTaskIds.has(task.id);
                return (
                  <div
                    key={task.id}
                    draggable
                    onDragStart={(e) => {
                      setDragPayload({ kind: "task", id: task.id });
                      e.dataTransfer.setData("application/x-taskflow-planner", `task:${task.id}`);
                      e.dataTransfer.effectAllowed = "copyMove";
                    }}
                    onDragEnd={() => {
                      setDragPayload(null);
                      setDropTarget(null);
                    }}
                    className="group px-3 py-2.5 huly-list-row cursor-grab active:cursor-grabbing space-y-1.5"
                  >
                    <div className="flex items-start gap-2">
                      <GripVertical className="h-3.5 w-3.5 text-muted-foreground/60 mt-0.5 shrink-0" />
                      <HulyStatusIcon status={task.status} className="mt-0.5" />
                      <button
                        type="button"
                        onClick={() => onOpenTask?.(task)}
                        className="flex-1 text-left text-xs font-medium text-foreground hover:text-primary line-clamp-2 cursor-pointer"
                      >
                        {task.title}
                      </button>
                    </div>
                    <div className="flex items-center justify-between pl-5 gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <HulyPriorityIcon priority={task.priority} className="h-3 w-3" />
                        {task.due_date && (
                          <span className="text-[10px] font-mono-num text-muted-foreground">
                            {formatDateIST(task.due_date)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        data-testid={`quick-block-task-${task.id}`}
                        onClick={() =>
                          scheduleTaskAt(
                            task,
                            weekDates.includes(today) ? today : weekDates[0],
                          )
                        }
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer shrink-0",
                          isScheduled
                            ? "bg-success/12 text-success"
                            : "bg-primary/12 text-primary hover:bg-primary/20",
                        )}
                      >
                        {isScheduled ? "+ Another block" : "+ Block 1h"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right: 5-Day Hourly PlanningCalendar Grid */}
        <div className="flex-1 min-w-0 overflow-auto bg-background">
          <div className="min-w-[680px]">
            {/* Day headers */}
            <div className="grid grid-cols-[58px_repeat(5,minmax(0,1fr))] border-b border-border/70 huly-list-subheader sticky top-0 z-10">
              <div className="px-2 py-2 text-[11px] font-medium text-muted-foreground text-right border-r border-border/60">
                IST
              </div>
              {weekDates.map((d) => {
                const isToday = d === today;
                const dayHours = weekSlots
                  .filter((s) => s.date === d)
                  .reduce((sum, s) => sum + s.durationHours, 0);
                return (
                  <div
                    key={d}
                    className={cn(
                      "px-2.5 py-2 border-r border-border/60 last:border-r-0 flex items-center justify-between gap-1",
                      isToday && "bg-primary/10",
                    )}
                  >
                    <span
                      className={cn(
                        "text-xs font-medium",
                        isToday ? "text-primary font-semibold" : "text-foreground",
                      )}
                    >
                      {formatDateIST(d, { weekday: "short", day: "numeric" })}
                    </span>
                    <span className="text-[10px] font-mono-num text-muted-foreground">
                      {dayHours}h / {DAILY_CAPACITY_HOURS}h
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Hourly grid */}
            <div className="grid grid-cols-[58px_repeat(5,minmax(0,1fr))] relative">
              {/* Hour gutter */}
              <div className="border-r border-border/60">
                {WORK_HOURS.map((hour) => (
                  <div
                    key={hour}
                    style={{ height: `${HOUR_ROW_HEIGHT}px` }}
                    className="pr-2 pt-1 text-right text-[10px] font-mono-num text-muted-foreground border-b border-border/40"
                  >
                    {formatHourLabel(hour)}
                  </div>
                ))}
              </div>

              {/* 5 day columns */}
              {weekDates.map((d) => {
                const daySlots = weekSlots.filter((s) => s.date === d);
                const dayMeetings = googleEvents
                  .map((ev) => ({ ev, parsed: googleEventSlot(ev) }))
                  .filter(
                    (x): x is { ev: GoogleCalendarEvent; parsed: NonNullable<ReturnType<typeof googleEventSlot>> } =>
                      Boolean(x.parsed && x.parsed.date === d),
                  );

                return (
                  <div
                    key={d}
                    className={cn(
                      "relative border-r border-border/60 last:border-r-0",
                      d === today && "bg-primary/[0.025]",
                    )}
                  >
                    {WORK_HOURS.map((hour) => {
                      const cellKey = `${d}-${hour}`;
                      const isOver = dropTarget === cellKey;
                      return (
                        <button
                          key={hour}
                          type="button"
                          aria-label={`Schedule focus block on ${d} at ${formatHourLabel(hour)}`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDropTarget(cellKey);
                          }}
                          onDragLeave={() => {
                            if (dropTarget === cellKey) setDropTarget(null);
                          }}
                          onDrop={(e) => handleDropOnCell(e, d, hour)}
                          onClick={() => handleCreateQuickSlotAtCell(d, hour)}
                          style={{ height: `${HOUR_ROW_HEIGHT}px` }}
                          className={cn(
                            "block w-full border-b border-border/40 text-left transition-colors cursor-pointer",
                            isOver ? "bg-primary/15" : "hover:bg-muted/35",
                          )}
                        />
                      );
                    })}

                    {/* Synced Google Calendar Events */}
                    {dayMeetings.map(({ ev, parsed }) => {
                      const top = Math.max(0, (parsed.startHour - WORK_HOURS[0]) * HOUR_ROW_HEIGHT);
                      const height = Math.max(26, parsed.durationHours * HOUR_ROW_HEIGHT - 4);
                      if (parsed.startHour < WORK_HOURS[0] || parsed.startHour > 19) return null;
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => {
                            const url = ev.hangout_link || ev.html_link;
                            if (url) window.open(url, "_blank", "noopener,noreferrer");
                          }}
                          style={{ top: `${top + 2}px`, height: `${height}px` }}
                          className="absolute inset-x-1 z-10 rounded border border-accent-foreground/25 bg-accent/70 px-2 py-1 text-left text-[10px] text-accent-foreground overflow-hidden cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1 font-medium truncate w-full">
                            <Video className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{ev.title}</span>
                          </span>
                        </button>
                      );
                    })}

                    {/* WorkSlots with overlap-safe side-by-side lane placement */}
                    {(() => {
                      const sorted = [...daySlots].sort(
                        (a, b) => a.startHour - b.startHour || b.durationHours - a.durationHours,
                      );
                      const laneEnds: number[] = [];
                      const placed = sorted.map((slot) => {
                        let lane = laneEnds.findIndex((end) => end <= slot.startHour + 0.01);
                        if (lane === -1) {
                          lane = laneEnds.length;
                          laneEnds.push(slot.startHour + slot.durationHours);
                        } else {
                          laneEnds[lane] = slot.startHour + slot.durationHours;
                        }
                        return { slot, lane };
                      });
                      return placed.map(({ slot, lane }) => {
                        const overlapping = placed.filter(
                          (other) =>
                            other.slot.startHour < slot.startHour + slot.durationHours &&
                            slot.startHour < other.slot.startHour + other.slot.durationHours,
                        );
                        const colCount = Math.max(
                          1,
                          ...overlapping.map((o) => o.lane + 1),
                        );
                        const widthPct = 100 / colCount;
                        const leftPct = lane * widthPct;
                        const top = Math.max(
                          0,
                          (slot.startHour - WORK_HOURS[0]) * HOUR_ROW_HEIGHT,
                        );
                        const height = Math.max(40, slot.durationHours * HOUR_ROW_HEIGHT - 4);
                        return (
                          <div
                            key={slot.id}
                            draggable
                            data-testid={`work-slot-${slot.id}`}
                            onDragStart={(e) => {
                              setDragPayload({ kind: "slot", id: slot.id });
                              e.dataTransfer.setData(
                                "application/x-taskflow-planner",
                                `slot:${slot.id}`,
                              );
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            onDragEnd={() => {
                              setDragPayload(null);
                              setDropTarget(null);
                            }}
                            style={{
                              top: `${top + 2}px`,
                              height: `${height}px`,
                              left: `calc(${leftPct}% + 4px)`,
                              width: `calc(${widthPct}% - 8px)`,
                            }}
                            className={cn(
                              "absolute z-20 rounded-md border border-border/80 border-l-[3px] px-2 py-1.5 flex flex-col justify-between overflow-hidden cursor-grab active:cursor-grabbing",
                              PRIORITY_BORDER_CLASS[slot.priority] || PRIORITY_BORDER_CLASS.P2,
                              slot.done && "opacity-60",
                            )}
                          >
                            <div className="flex items-start gap-1.5 min-w-0">
                              <button
                                type="button"
                                aria-label={`Mark ${slot.title} done`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSlotDone(slot.id);
                                }}
                                className="mt-0.5 h-3.5 w-3.5 rounded border border-border bg-background/80 flex items-center justify-center shrink-0 cursor-pointer"
                              >
                                {slot.done && <Check className="h-2.5 w-2.5 text-success" />}
                              </button>
                              <p
                                className={cn(
                                  "text-[11px] font-medium text-foreground leading-snug line-clamp-2 flex-1",
                                  slot.done && "line-through",
                                )}
                              >
                                {slot.title}
                              </p>
                            </div>

                            <div className="flex items-center justify-between gap-1 text-[10px] text-muted-foreground">
                              <span className="font-mono-num truncate">
                                {formatSlotRange(slot.startHour, slot.durationHours)}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    cycleDuration(slot.id);
                                  }}
                                  title="Cycle duration"
                                  className="rounded bg-background/70 px-1 py-0.2 font-mono-num text-foreground hover:bg-background cursor-pointer"
                                >
                                  {slot.durationHours}h
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeSlot(slot.id);
                                  }}
                                  aria-label={`Remove ${slot.title}`}
                                  className="rounded p-0.5 hover:bg-destructive/15 hover:text-destructive cursor-pointer"
                                >
                                  <Trash2 className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import {
  Calendar as CalendarIcon,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  Users,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useAccessScope } from "@/hooks/useAccessScope";
import { useTasks, type TaskRow } from "@/hooks/useTasks";
import EditTaskModal from "@/components/EditTaskModal";
import { HulyTeamPlanner, type PlannerMember } from "@/components/HulyTeamPlanner";
import { HulyPriorityIcon } from "@/components/HulyIcons";
import { supabase } from "@/integrations/supabase/client";
import { todayIST, formatDateIST, partsIST } from "@/lib/time";
import {
  calendarRangeForMonth,
  getGoogleConnection,
  listGoogleCalendarEvents,
  syncGoogleCalendar,
  type GoogleCalendarEvent,
} from "@/lib/googleIntegration";
import { cn } from "@/lib/utils";
import { TaskCalendarChip, TaskMetaLine, TaskStatusBadge } from "@/components/task/TaskPresentation";
import { isIncompleteOverdue } from "@/lib/projectPipeline";
import { toast } from "sonner";

type CalendarViewMode = "time_blocking" | "team_planner" | "month";
function istMonth(now = new Date()) {
  const parts = partsIST(now);
  return { year: parts.year, month: parts.month - 1 };
}

const CalendarPage = () => {
  const { user } = useAuth();
  const { filterProfiles } = useAccessScope();
  const { tasks, loading, fetchTasks } = useTasks();
  const [viewMode, setViewMode] = useState<CalendarViewMode>("time_blocking");
  const [openTask, setOpenTask] = useState<TaskRow | null>(null);
  const [members, setMembers] = useState<PlannerMember[]>([]);
  const [cursor, setCursor] = useState(istMonth);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);
  const [googleLoading, setGoogleLoading] = useState(false);
  const today = todayIST();
  const [selectedDate, setSelectedDate] = useState(today);
  const { year, month } = cursor;
  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const firstDay = new Date(`${monthKey}-01T12:00:00+05:30`).getUTCDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  useEffect(() => {
    if (!user?.id) return;
    supabase
      .from("profiles")
      .select("id, name, position, department_id")
      .eq("active", true)
      .order("name")
      .then(({ data }) => {
        const scoped = filterProfiles(data || []);
        setMembers(
          scoped.map((p: { id: string; name: string; position?: string | null }) => ({
            id: p.id,
            name: p.name,
            position: p.position ?? null,
          })),
        );
      });
  }, [user?.id, filterProfiles]);

  const prev = () =>
    setCursor(({ year: y, month: m }) =>
      m === 0 ? { year: y - 1, month: 11 } : { year: y, month: m - 1 },
    );
  const next = () =>
    setCursor(({ year: y, month: m }) =>
      m === 11 ? { year: y + 1, month: 0 } : { year: y, month: m + 1 },
    );
  const goToday = () => {
    setCursor(istMonth());
    setSelectedDate(todayIST());
  };

  const loadGoogleEvents = useCallback(
    async (syncFirst = false) => {
      setGoogleLoading(true);
      try {
        const connection = await getGoogleConnection();
        setGoogleConnected(Boolean(connection));
        if (!connection) {
          setGoogleEvents([]);
          return;
        }
        if (syncFirst) {
          await syncGoogleCalendar(
            calendarRangeForMonth(new Date(`${monthKey}-15T12:00:00+05:30`)),
          );
        }
        setGoogleEvents(await listGoogleCalendarEvents());
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to load Google Calendar");
      } finally {
        setGoogleLoading(false);
      }
    },
    [monthKey],
  );

  useEffect(() => {
    void loadGoogleEvents(true);
  }, [loadGoogleEvents]);

  const handleSyncGoogle = async () => {
    await loadGoogleEvents(true);
    toast.success("Google Calendar synced");
  };

  const days = Array.from({ length: 42 }, (_, i) => {
    const d = i - firstDay + 1;
    if (d < 1 || d > daysInMonth) return null;
    return d;
  });

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter"
      data-testid="calendar-planner-page"
    >
      {/* Huly SpaceHeader with Time-Blocking / Team Planner / Month switcher */}
      <header className="huly-space-header flex-wrap py-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <CalendarClock className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-[15px] font-semibold text-foreground tracking-tight">
            Team Planner & Time-Blocking
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-md border border-border bg-background/60 p-0.5">
            <button
              type="button"
              data-testid="planner-mode-time-blocking"
              onClick={() => setViewMode("time_blocking")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors",
                viewMode === "time_blocking"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Time-Blocking</span>
            </button>
            <button
              type="button"
              data-testid="planner-mode-team-planner"
              onClick={() => setViewMode("team_planner")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors",
                viewMode === "team_planner"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Team Planner</span>
            </button>
            <button
              type="button"
              data-testid="planner-mode-month"
              onClick={() => setViewMode("month")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors",
                viewMode === "month"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <CalendarIcon className="h-3.5 w-3.5" />
              <span>Month</span>
            </button>
          </div>

          {googleConnected && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs cursor-pointer"
              onClick={() => void handleSyncGoogle()}
              disabled={googleLoading}
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5 mr-1", googleLoading && "animate-spin")}
              />
              Sync Google
            </Button>
          )}
        </div>
      </header>

      {loading ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-muted-foreground">
          <div className="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
          <p className="text-xs">Loading planner…</p>
        </div>
      ) : viewMode === "time_blocking" || viewMode === "team_planner" ? (
        <HulyTeamPlanner
          mode={viewMode}
          tasks={tasks}
          members={members}
          currentUserId={user?.id}
          currentUserName={user?.profile?.name || user?.email || "You"}
          googleEvents={googleEvents}
          onOpenTask={setOpenTask}
        />
      ) : (
        <div className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="max-w-6xl mx-auto space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 cursor-pointer"
                  onClick={prev}
                  aria-label="Previous month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-sm font-semibold text-foreground min-w-[9.5rem] text-center">
                  {formatDateIST(`${monthKey}-01`, { month: "long", year: "numeric" })}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 cursor-pointer"
                  onClick={next}
                  aria-label="Next month"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs cursor-pointer ml-1"
                  onClick={goToday}
                >
                  Today
                </Button>
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
              <div className="huly-panel overflow-hidden">
                <div className="grid grid-cols-7 huly-list-subheader">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                    <div
                      key={d}
                      className="text-xs font-medium text-muted-foreground text-center py-2 border-b border-border/60"
                    >
                      {d}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7">
                  {days.map((day, i) => {
                    if (day === null) {
                      return (
                        <div
                          key={i}
                          className="min-h-[96px] border-b border-r border-border/50 bg-muted/20"
                        />
                      );
                    }
                    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                    const dayTasks = tasks.filter((t) => t.due_date === dateStr);
                    const dayMeetings = googleEvents.filter(
                      (event) => eventDate(event) === dateStr,
                    );
                    const isToday = dateStr === today;
                    const isSelected = dateStr === selectedDate;
                    const hasOverdue = dayTasks.some((task) => isIncompleteOverdue(task, today));
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setSelectedDate(dateStr)}
                        className={cn(
                          "min-h-[96px] border-b border-r border-border/50 p-1.5 text-left transition-colors cursor-pointer",
                          isSelected ? "bg-primary/10" : "hover:bg-muted/40",
                        )}
                        aria-pressed={isSelected}
                        aria-label={`${dateStr}, ${dayTasks.length} tasks`}
                      >
                        <span
                          className={cn(
                            "text-xs inline-flex items-center justify-center w-6 h-6 rounded-full font-mono-num",
                            isToday
                              ? "bg-primary text-primary-foreground font-semibold"
                              : hasOverdue
                                ? "text-destructive font-semibold"
                                : "text-foreground",
                          )}
                        >
                          {day}
                        </span>
                        <div className="mt-1 space-y-0.5">
                          {dayTasks.slice(0, 2).map((t) => (
                            <TaskCalendarChip key={t.id} task={t} today={today} />
                          ))}
                          {dayMeetings.length + dayTasks.length > 2 && (
                            <span className="block text-[10px] text-muted-foreground px-1 font-mono-num">
                              +{dayMeetings.length + Math.max(dayTasks.length - 2, 0)} more
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <aside className="huly-panel p-4 h-fit space-y-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    {formatDateIST(selectedDate)}
                  </h2>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Scheduled items</p>
                </div>
                <div className="space-y-2">
                  {tasks.filter((task) => task.due_date === selectedDate).length === 0 &&
                  googleEvents.filter((event) => eventDate(event) === selectedDate).length === 0 ? (
                    <p className="text-xs text-muted-foreground">Nothing due on this day.</p>
                  ) : null}
                  {googleEvents
                    .filter((event) => eventDate(event) === selectedDate)
                    .map((event) => (
                      <button
                        key={event.id}
                        type="button"
                        onClick={() => {
                          const url = event.hangout_link || event.html_link;
                          if (url) window.open(url, "_blank", "noopener,noreferrer");
                        }}
                        className="w-full text-left text-xs px-3 py-2 rounded-md border border-accent-foreground/20 bg-accent/60 text-accent-foreground hover:bg-accent cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {event.hangout_link ? (
                            <Video className="h-3.5 w-3.5" />
                          ) : (
                            <CalendarClock className="h-3.5 w-3.5" />
                          )}
                          {eventTime(event)} {event.title}
                        </span>
                      </button>
                    ))}
                  {tasks
                    .filter((task) => task.due_date === selectedDate)
                    .map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => setOpenTask(task)}
                        className="w-full text-left text-xs px-3 py-2 rounded-md border border-border bg-background hover:border-primary/40 space-y-1 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <HulyPriorityIcon priority={task.priority} />
                            <span className="truncate font-medium text-foreground">{task.title}</span>
                          </span>
                          <TaskStatusBadge status={task.status} />
                        </div>
                        <TaskMetaLine task={task} today={today} showStatus={false} />
                      </button>
                    ))}
                </div>
              </aside>
            </div>
          </div>
        </div>
      )}

      {openTask && (
        <EditTaskModal task={openTask} onClose={() => setOpenTask(null)} onSaved={fetchTasks} />
      )}
    </div>
  );
};

function eventDate(event: GoogleCalendarEvent): string | null {
  if (event.is_all_day) return event.start_date;
  if (!event.start_at) return null;
  const date = new Date(event.start_at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function eventTime(event: GoogleCalendarEvent): string {
  if (event.is_all_day || !event.start_at) return "";
  return new Date(event.start_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default CalendarPage;

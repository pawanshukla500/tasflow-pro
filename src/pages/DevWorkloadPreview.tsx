/**
 * DEV-only preview of assignee visibility: overview, task rows, calendar chips, members.
 * Visit http://localhost:8080/__dev__/workload while `npm run dev` is running.
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ProjectMembersPanel } from "@/components/project/ProjectMembersPanel";
import {
  TaskCalendarChip,
  TaskWorkloadRow,
  WorkloadOverview,
  type TaskPresentationTask,
} from "@/components/task/TaskPresentation";
import { addDaysIST, formatDateIST, todayIST } from "@/lib/time";

function sampleTasks(today: string): TaskPresentationTask[] {
  return [
    {
      id: "t1",
      title: "Vendor contract review",
      status: "in_progress",
      priority: "high",
      due_date: addDaysIST(today, -2),
      updated_at: new Date().toISOString(),
      project_name: "Website rebuild",
      project_color: "#0D9488",
      project_icon: "🚀",
      assignees: [{ user_id: "a", name: "Asha Rao" }],
      creator_name: "Meera Iyer",
    },
    {
      id: "t2",
      title: "Homepage copy",
      status: "todo",
      priority: "medium",
      due_date: today,
      updated_at: new Date().toISOString(),
      project_name: "Website rebuild",
      project_color: "#0D9488",
      project_icon: "🚀",
      assignees: [
        { user_id: "b", name: "Vikram Shah" },
        { user_id: "a", name: "Asha Rao" },
      ],
      creator_name: "Meera Iyer",
    },
    {
      id: "t3",
      title: "QA the checkout",
      status: "pending_review",
      priority: "critical",
      due_date: addDaysIST(today, 3),
      updated_at: new Date().toISOString(),
      project_name: "Website rebuild",
      project_color: "#0D9488",
      assignees: [{ user_id: "c", name: "Neha Kapoor" }],
      creator_name: "Meera Iyer",
    },
    {
      id: "t4",
      title: "Ship the logo pack",
      status: "done",
      priority: "low",
      due_date: addDaysIST(today, -5),
      updated_at: new Date().toISOString(),
      project_name: "Website rebuild",
      assignees: [{ user_id: "b", name: "Vikram Shah" }],
      creator_name: "Meera Iyer",
    },
  ];
}

const TABS = ["Overview", "Tasks", "Calendar", "Members"] as const;

export default function DevWorkloadPreview() {
  const today = todayIST();
  const tasks = useMemo(() => sampleTasks(today), [today]);
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = (searchParams.get("tab") || "overview").toLowerCase();
  const tab = TABS.find((name) => name.toLowerCase() === requested) || "Overview";
  const [openTitle, setOpenTitle] = useState<string | null>(null);
  const setTab = (name: (typeof TABS)[number]) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", name.toLowerCase());
    setSearchParams(next, { replace: true });
  };

  const year = Number(today.slice(0, 4));
  const monthIndex = Number(today.slice(5, 7)) - 1;
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const days: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  return (
    <div className="min-h-screen bg-background p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <header>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Preview</p>
          <h1 className="text-2xl font-semibold tracking-tight">Who is working on what</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Fixture data for the dashboard overview, task rows, calendar chips, and project members. Nothing here is saved.
          </p>
          {openTitle ? (
            <p className="mt-2 text-sm text-foreground" role="status">Opened {openTitle}</p>
          ) : null}
        </header>

        <div className="flex flex-wrap gap-1 rounded-xl bg-muted/70 p-1 w-fit" role="tablist" aria-label="Preview sections">
          {TABS.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              className={`min-h-11 rounded-lg px-3 text-[13px] font-semibold ${tab === name ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
              onClick={() => setTab(name)}
            >
              {name}
            </button>
          ))}
        </div>

        {tab === "Overview" && (
          <WorkloadOverview tasks={tasks} today={today} onOpenTask={(task) => setOpenTitle(task.title)} />
        )}

        {tab === "Tasks" && (
          <div className="card-premium p-2">
            {tasks.map((task) => (
              <TaskWorkloadRow key={task.id} task={task} today={today} onOpen={() => setOpenTitle(task.title)} />
            ))}
          </div>
        )}

        {tab === "Calendar" && (
          <div className="bg-card rounded-2xl border overflow-hidden">
            <p className="px-3 py-2 text-sm font-semibold border-b">
              {formatDateIST(`${today.slice(0, 7)}-01`, { month: "long", year: "numeric" })}
            </p>
            <div className="grid grid-cols-7">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
                <div key={day} className="text-[11px] font-medium text-muted-foreground text-center py-2 border-b">{day}</div>
              ))}
              {days.map((day, index) => {
                if (day === null) return <div key={index} className="min-h-[88px] border-b border-r bg-muted/20" />;
                const dateStr = `${today.slice(0, 7)}-${String(day).padStart(2, "0")}`;
                const dayTasks = tasks.filter((task) => task.due_date === dateStr);
                return (
                  <div key={index} className="min-h-[88px] border-b border-r p-1">
                    <span className={`text-[12px] inline-flex w-6 h-6 items-center justify-center rounded-full ${dateStr === today ? "bg-primary text-primary-foreground font-semibold" : ""}`}>
                      {day}
                    </span>
                    <div className="mt-0.5 space-y-0.5">
                      {dayTasks.map((task) => (
                        <TaskCalendarChip key={task.id} task={task} today={today} onClick={() => setOpenTitle(task.title)} />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === "Members" && (
          <ProjectMembersPanel
            tasks={tasks.map((task) => ({
              ...task,
              created_by: "m1",
            }))}
            ownerId="m1"
            today={today}
          />
        )}
      </div>
    </div>
  );
}

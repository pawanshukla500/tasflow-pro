/**
 * DEV-only preview of assignee visibility: overview, task rows, calendar chips, members.
 * Visit http://localhost:8080/__dev__/workload while `npm run dev` is running.
 */
import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ProjectBoardView } from "@/components/ProjectBoardView";
import { ProjectMembersPanel } from "@/components/project/ProjectMembersPanel";
import { WorkflowProcessList } from "@/components/project/WorkflowProcessList";
import {
  TaskCalendarChip,
  TaskMetaLine,
  TaskWorkloadRow,
  WorkloadOverview,
  type TaskPresentationTask,
} from "@/components/task/TaskPresentation";
import type { TaskRow } from "@/lib/tasksApi";
import type { ProjectPipelineStatus } from "@/lib/projectPipeline";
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

const TABS = ["Overview", "Tasks", "Process", "Calendar", "Members"] as const;

export default function DevWorkloadPreview() {
  const today = todayIST();
  const tasks = useMemo(() => sampleTasks(today), [today]);
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = (searchParams.get("tab") || "overview").toLowerCase();
  const tab = TABS.find((name) => name.toLowerCase() === requested) || "Overview";
  const [openTitle, setOpenTitle] = useState<string | null>(null);
  const [pickedDay, setPickedDay] = useState(today);
  const columnRefs = useRef<Partial<Record<ProjectPipelineStatus, HTMLElement | null>>>({});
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

        <div className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-muted/70 p-1" role="tablist" aria-label="Preview sections">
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

        {tab === "Process" && (
          <div className="space-y-10">
          <div className="flex h-[36rem] overflow-hidden rounded-2xl border bg-background p-4">
            <ProjectBoardView
              tasks={tasks.map((task) => ({
                ...task,
                description: null,
                start_date: null,
                department_id: null,
                created_by: "m1",
                completed_at: null,
                created_at: task.updated_at || new Date().toISOString(),
                updated_at: task.updated_at || new Date().toISOString(),
              })) as TaskRow[]}
              focusStatus={null}
              columnRefs={columnRefs}
              onCreateInStatus={() => setOpenTitle("New task")}
              onOpenTask={(task) => setOpenTitle(task.title)}
              onMoveTask={async () => undefined}
            />
          </div>
          <WorkflowProcessList
            workflows={[{
              id: "wf1",
              title: "Vendor onboarding",
              status: "active",
              priority: "high",
              current_stage_position: 2,
              created_at: new Date().toISOString(),
              outcome_label: null,
            }]}
            stages={[
              { id: "s1", workflow_id: "wf1", position: 1, name: "Collect documents", status: "done", tat_hours: 24, is_decision: false, yes_next_position: null, no_next_position: null, is_terminal: false, outcome_label: null },
              { id: "s2", workflow_id: "wf1", position: 2, name: "Finance review", status: "in_progress", tat_hours: 48, is_decision: true, yes_next_position: 3, no_next_position: 1, is_terminal: false, outcome_label: null },
              { id: "s3", workflow_id: "wf1", position: 3, name: "Approve vendor", status: "pending", tat_hours: 8, is_decision: false, yes_next_position: null, no_next_position: null, is_terminal: true, outcome_label: "Approved" },
            ]}
            onOpen={(id) => setOpenTitle(id)}
            onRaise={() => setOpenTitle("Raise workflow")}
          />
          </div>
        )}

        {tab === "Calendar" && (
          <div className="flex gap-4 items-start">
          <div className="bg-card rounded-2xl border overflow-hidden flex-1">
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
                  <div key={index} className={`min-h-[88px] border-b border-r p-1 ${dateStr === pickedDay ? "bg-muted/40" : ""}`}>
                    <button
                      type="button"
                      onClick={() => setPickedDay(dateStr)}
                      className={`text-[12px] inline-flex h-7 w-7 items-center justify-center rounded-full ${dateStr === today ? "bg-primary text-primary-foreground font-semibold" : ""}`}
                    >
                      {day}
                    </button>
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
          <aside className="w-72 shrink-0 rounded-2xl border bg-card p-4">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Due this day</p>
            <h2 className="mt-1 text-base font-semibold">{formatDateIST(pickedDay)}</h2>
            <div className="mt-3 space-y-2">
              {tasks.filter((task) => task.due_date === pickedDay).length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing due.</p>
              ) : tasks.filter((task) => task.due_date === pickedDay).map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => setOpenTitle(task.title)}
                  className="w-full min-h-11 rounded-xl px-1 py-2 text-left hover:bg-muted/50"
                >
                  <span className="block text-sm font-medium">{task.title}</span>
                  <TaskMetaLine task={task} today={today} showProject={false} showStatus={false} />
                </button>
              ))}
            </div>
          </aside>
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

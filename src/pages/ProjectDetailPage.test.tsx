import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProjectDetailPage from "@/pages/ProjectDetailPage";
import type { ProjectRow } from "@/lib/projects";
import type { TaskRow } from "@/lib/tasksApi";
import { todayIST } from "@/lib/time";

const project: ProjectRow = {
  id: "7ec222a8-99b2-4e62-b428-b6d585c8a7ef",
  organization_id: "org1",
  department_id: null,
  name: "Website rebuild",
  description: "Launch the new site",
  icon: "🚀",
  color: "#0D9488",
  status: "active",
  default_view: "board",
  flow_mode: "parallel",
  start_date: null,
  due_date: null,
  budget_amount: 50000,
  budget_currency: "INR",
  allocated_hours: 80,
  created_by: "u1",
  created_at: "2026-09-06T00:00:00Z",
  updated_at: "2026-09-06T00:00:00Z",
};

let currentProject: ProjectRow = { ...project };
let currentTasks: TaskRow[] = [];
let currentHasMore = false;

const { updateProject } = vi.hoisted(() => ({
  updateProject: vi.fn(async () => undefined),
}));

vi.mock("@/hooks/useProjects", () => ({
  useProject: () => ({
    project: currentProject,
    loading: false,
  }),
  useProjectMutations: () => ({
    update: updateProject,
    archive: vi.fn(),
    restore: vi.fn(),
    remove: vi.fn(),
  }),
}));

vi.mock("@/hooks/useTasks", () => ({
  useTasks: () => ({
    tasks: currentTasks,
    loading: false,
    loadingMore: false,
    hasMore: currentHasMore,
    loadMore: vi.fn(),
    updateTaskStatus: vi.fn(),
  }),
}));

vi.mock("@/hooks/useProjectSections", () => ({
  useProjectSections: () => ({ sections: [], loading: false }),
  useProjectSectionMutations: () => ({
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  }),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    isAdminOrMD: true,
    managedDepartments: [],
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
        }),
        in: async () => ({ data: [], error: null }),
      }),
    }),
  },
}));

function task(partial: Partial<TaskRow> & Pick<TaskRow, "id" | "title" | "status" | "project_id">): TaskRow {
  return {
    description: null,
    priority: "medium",
    due_date: null,
    start_date: null,
    department_id: null,
    created_by: "u1",
    completed_at: null,
    created_at: "2026-09-01T00:00:00Z",
    updated_at: "2026-09-01T00:00:00Z",
    assignees: [{ user_id: "u1", name: "Pawan" }],
    ...partial,
  };
}

function renderPage(path = "/projects/7ec222a8-99b2-4e62-b428-b6d585c8a7ef") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ProjectDetailPage", () => {
  it("opens a created project instead of crashing on a missing view helper", () => {
    currentProject = { ...project };
    currentTasks = [];
    currentHasMore = false;
    renderPage();
    expect(screen.getAllByText("Website rebuild").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: /Website rebuild/ })).toBeInTheDocument();
    expect(screen.getByText(/Sections/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /board/i })).toBeInTheDocument();
    expect(screen.getByText("Budget")).toBeInTheDocument();
    expect(screen.getByText("Allocated")).toBeInTheDocument();
    expect(screen.getByText("Launch the new site")).toBeInTheDocument();
  });

  it("hides sections and the full pipeline on workflows, and shows Raise workflow", async () => {
    currentProject = { ...project };
    currentTasks = [];
    currentHasMore = false;
    renderPage("/projects/7ec222a8-99b2-4e62-b428-b6d585c8a7ef?view=workflows");
    expect(screen.getByTestId("project-workflows-view")).toBeInTheDocument();
    expect(screen.queryByTestId("project-sections-editor")).not.toBeInTheDocument();
    expect(screen.queryByTestId("project-pipeline-bar")).not.toBeInTheDocument();
    expect(screen.queryByTestId("project-pipeline-compact")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No workflows yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /raise workflow/i })).toBeInTheDocument();
    expect(screen.getByText("Raise a multi-stage process for this project.")).toBeInTheDocument();
  });

  it("lists only project-scoped tasks on the board", () => {
    currentProject = { ...project };
    currentHasMore = false;
    currentTasks = [
      task({ id: "mine", title: "Consignments invoice", status: "todo", project_id: project.id, estimated_hours: 4 }),
      task({ id: "other", title: "Foreign Flipkart bill", status: "todo", project_id: "other-project" }),
    ];
    renderPage("/projects/7ec222a8-99b2-4e62-b428-b6d585c8a7ef?view=board");
    expect(screen.getByText("Consignments invoice")).toBeInTheDocument();
    expect(screen.queryByText("Foreign Flipkart bill")).not.toBeInTheDocument();
    expect(screen.getByTestId("project-pipeline-compact")).toBeInTheDocument();
    expect(screen.queryByTestId("project-pipeline-bar")).not.toBeInTheDocument();
  });

  it("renders unset budget as an em dash in the metric row", () => {
    currentProject = { ...project, budget_amount: null, allocated_hours: null };
    currentTasks = [];
    currentHasMore = false;
    renderPage();
    const row = screen.getByTestId("project-metric-row");
    expect(row).toHaveTextContent("Budget —");
    expect(row).toHaveTextContent("Allocated —");
    expect(row).not.toHaveTextContent("Budget—");
    expect(row).not.toHaveTextContent("Budget Allocated Estimated 0h Logged 0h");
  });

  it("shows who is assigned, who assigned the work, and overdue tasks on overview", () => {
    currentProject = { ...project };
    currentHasMore = false;
    currentTasks = [
      task({
        id: "mine",
        title: "Consignments invoice",
        status: "todo",
        project_id: project.id,
        due_date: "2020-01-01",
        creator_name: "Meera Iyer",
        assignees: [{ user_id: "u2", name: "Asha Rao" }],
      }),
    ];
    renderPage("/projects/7ec222a8-99b2-4e62-b428-b6d585c8a7ef?view=overview");
    expect(screen.getByTestId("project-overview")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("data-state", "active");
    expect(screen.getAllByText("Asha Rao").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Meera Iyer/).length).toBeGreaterThan(0);
    expect(screen.getByText("Consignments invoice")).toBeInTheDocument();
    expect(screen.getByTestId("workload-overdue")).toHaveTextContent("Consignments invoice");
  });

  it("lists project members without saving overview or members as the default view", () => {
    updateProject.mockClear();
    currentProject = { ...project };
    currentHasMore = false;
    currentTasks = [
      task({
        id: "mine",
        title: "Consignments invoice",
        status: "in_progress",
        project_id: project.id,
        creator_name: "Meera Iyer",
        created_by: "u9",
        assignees: [{ user_id: "u2", name: "Asha Rao" }],
      }),
    ];
    renderPage("/projects/7ec222a8-99b2-4e62-b428-b6d585c8a7ef?view=members");
    expect(screen.getByTestId("project-members")).toHaveTextContent("Asha Rao");
    expect(screen.getByTestId("project-members")).toHaveTextContent("Meera Iyer");
    expect(screen.getByTestId("project-members")).toHaveTextContent("Assigned 1");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Overview" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Tasks" }));
    expect(updateProject).toHaveBeenCalledTimes(1);
    expect(updateProject).toHaveBeenCalledWith(project.id, { default_view: "list" });
  });

  it("shows the task list as a process, with the move between states written out", () => {
    currentProject = { ...project };
    currentHasMore = false;
    currentTasks = [
      task({ id: "mine", title: "Consignments invoice", status: "todo", project_id: project.id }),
    ];
    renderPage("/projects/7ec222a8-99b2-4e62-b428-b6d585c8a7ef?view=list");
    expect(screen.getByRole("tab", { name: "Tasks" })).toHaveAttribute("data-state", "active");
    expect(screen.getByText("Consignments invoice")).toBeInTheDocument();
    expect(screen.getByText("Start work")).toBeInTheDocument();
    expect(screen.getByText("Submit for review")).toBeInTheDocument();
    expect(screen.getByText("Approve")).toBeInTheDocument();
  });

  it("opens a calendar day with the same assignee details as the task list", () => {
    currentProject = { ...project };
    currentHasMore = false;
    const currentMonthDay14 = `${todayIST().slice(0, 7)}-14`;
    currentTasks = [
      task({
        id: "mine",
        title: "Consignments invoice",
        status: "todo",
        project_id: project.id,
        due_date: currentMonthDay14,
        creator_name: "Meera Iyer",
        assignees: [{ user_id: "u2", name: "Asha Rao" }],
      }),
    ];
    renderPage("/projects/7ec222a8-99b2-4e62-b428-b6d585c8a7ef?view=calendar");
    expect(screen.getByText("Due this day")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "14" }));
    expect(screen.getAllByText("Consignments invoice").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Asha Rao/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Meera Iyer/).length).toBeGreaterThan(0);
  });

  it("does not show a partial hour total while more tasks are still loading", () => {
    currentProject = { ...project };
    currentHasMore = true;
    currentTasks = [
      task({ id: "mine", title: "Consignments invoice", status: "todo", project_id: project.id, estimated_hours: 4 }),
    ];
    renderPage();
    const row = screen.getByTestId("project-metric-row");
    expect(row).toHaveTextContent("Estimated …");
    expect(row).toHaveTextContent("Logged …");
    expect(row).not.toHaveTextContent("4h");
  });
});

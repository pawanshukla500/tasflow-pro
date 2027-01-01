import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProjectBoardView } from "@/components/ProjectBoardView";
import { HulyIssueDetailPanel } from "@/components/HulyIssueDetailPanel";
import { HulyIssueListView } from "@/components/HulyIssueListView";
import { DirectorOverviewSection } from "@/components/DirectorOverviewSection";
import type { TaskRow } from "@/lib/tasksApi";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", email: "pawan@youthnic.shop" },
    isAdminOrMD: true,
    managedDepartments: [],
  }),
}));

function makeTask(partial: Partial<TaskRow> & Pick<TaskRow, "id" | "title" | "status">): TaskRow {
  return {
    description: "Check order pipeline",
    priority: "high",
    due_date: "2027-01-05",
    start_date: null,
    department_id: "d-ops",
    department_name: "Operations",
    project_id: "p-1",
    project_name: "Consignment Packing",
    created_by: "u-dir",
    creator_name: "Rajesh Verma",
    completed_at: null,
    created_at: "2027-01-01T08:00:00Z",
    updated_at: "2027-01-01T09:00:00Z",
    assignees: [{ user_id: "u1", name: "Pawan Shukla" }],
    ...partial,
  };
}

describe("Assigned By visibility & smooth Kanban / Overview UI", () => {
  it("shows Assigned by creator on ProjectBoardView cards and supports windowing for large columns", () => {
    const columnRefs = { current: {} };
    const manyDone = Array.from({ length: 30 }, (_, i) =>
      makeTask({
        id: `done-${i}`,
        title: `Completed item ${i}`,
        status: "done",
        creator_name: "Rajesh Verma",
      }),
    );

    render(
      <ProjectBoardView
        tasks={[
          makeTask({ id: "t-1", title: "Verify dispatch", status: "todo", creator_name: "Anita Sharma" }),
          ...manyDone,
        ]}
        focusStatus={null}
        columnRefs={columnRefs}
        onCreateInStatus={() => {}}
        onOpenTask={() => {}}
        onMoveTask={async () => null}
      />,
    );

    expect(screen.getByText("Verify dispatch")).toBeInTheDocument();
    expect(screen.getByText("Anita Sharma")).toBeInTheDocument();
    // Large Done column is windowed initially (24 shown, 6 left) for smooth 60fps drag
    const moreBtn = screen.getByRole("button", { name: /Show 6 more \(6 left\)/i });
    expect(moreBtn).toBeInTheDocument();
    fireEvent.click(moreBtn);
    expect(screen.getByText("Completed item 29")).toBeInTheDocument();
  });

  it("displays Assigned to and Assigned by in HulyIssueDetailPanel properties", () => {
    const task = makeTask({
      id: "t-detail",
      title: "Fix OMS block order",
      status: "in_progress",
      creator_name: "Rajesh Verma",
    });

    render(
      <HulyIssueDetailPanel
        task={task}
        projectName="Operations"
        projectIdentifier="OPS"
        onClose={() => {}}
      />,
    );

    const assignedBySection = screen.getByTestId("issue-detail-assigned-by");
    expect(assignedBySection).toHaveTextContent("Assigned by");
    expect(assignedBySection).toHaveTextContent("Rajesh Verma");
    expect(screen.getByText("Pawan Shukla")).toBeInTheDocument();
  });

  it("shows Assigned by creator in HulyIssueListView and allows searching by assigner name", () => {
    render(
      <HulyIssueListView
        tasks={[
          makeTask({ id: "t-a", title: "Audit SKU fee", status: "todo", creator_name: "Neha Gupta" }),
          makeTask({ id: "t-b", title: "Sync invoice", status: "todo", creator_name: "Vikram Patel" }),
        ]}
        onOpenTask={() => {}}
        onCreateTask={() => {}}
      />,
    );

    expect(screen.getByText("Neha Gupta")).toBeInTheDocument();
    const search = screen.getByPlaceholderText(/Filter issues or key/i);
    fireEvent.change(search, { target: { value: "Vikram" } });
    expect(screen.getByText("Sync invoice")).toBeInTheDocument();
    expect(screen.queryByText("Audit SKU fee")).not.toBeInTheDocument();
  });

  it("displays Open / Total column and Assigned by details inside DirectorOverviewSection", () => {
    const focusTask = makeTask({
      id: "t-focus",
      title: "Resolve consignment packing bottleneck",
      status: "in_progress",
      creator_name: "Rajesh Verma",
    });

    render(
      <DirectorOverviewSection
        departments={[{ id: "d-ops", name: "Operations", color: "#3364E2" }]}
        profiles={[
          { id: "u1", name: "Pawan Shukla", position: "Lead Analyst", department_id: "d-ops" },
        ]}
        tasks={[focusTask]}
        projects={[
          {
            id: "p-1",
            name: "Consignment Packing",
            identifier: "COP",
            priority_tier: "P0",
            lifecycle_status: "working",
            status: "active",
            department_id: "d-ops",
            icon: "box",
            color: "#3364E2",
            default_view: "board",
            created_at: "2027-01-01T00:00:00Z",
            updated_at: "2027-01-01T00:00:00Z",
            organization_id: "org-1",
            created_by: "u-dir",
            description: null,
          },
        ]}
        today="2027-01-01"
        onOpenTask={() => {}}
        onOpenProject={() => {}}
      />,
    );

    expect(screen.getByText("Open / Total")).toBeInTheDocument();
    expect(screen.getByText("Resolve consignment packing bottleneck")).toBeInTheDocument();
    expect(screen.getByText("Rajesh Verma")).toBeInTheDocument();

    // Clicking person opens inspector with Assigned by visible
    fireEvent.click(screen.getByText("Pawan Shukla"));
    const inspector = screen.getByTestId("director-person-inspector");
    expect(inspector).toHaveTextContent("Rajesh Verma");
  });
});

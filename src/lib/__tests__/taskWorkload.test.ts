import { describe, expect, it } from "vitest";
import { overdueTasks, summarizeByAssignee, summarizeProjectMembers } from "@/lib/taskWorkload";

const today = "2026-12-14";

describe("summarizeByAssignee", () => {
  it("counts open, done, and overdue work for every assignee", () => {
    const rows = summarizeByAssignee(
      [
        {
          status: "todo",
          due_date: "2026-12-01",
          assignees: [
            { user_id: "a", name: "Asha Rao" },
            { user_id: "b", name: "Vikram Shah" },
          ],
        },
        {
          status: "done",
          due_date: "2026-12-01",
          assignees: [{ user_id: "a", name: "Asha Rao" }],
        },
        {
          status: "in_progress",
          due_date: null,
          assignees: [],
        },
      ],
      today,
    );

    expect(rows).toEqual([
      { userId: "a", name: "Asha Rao", open: 1, done: 1, overdue: 1 },
      { userId: "b", name: "Vikram Shah", open: 1, done: 0, overdue: 1 },
      { userId: "unassigned", name: "Unassigned", open: 1, done: 0, overdue: 0 },
    ]);
  });
});

describe("summarizeProjectMembers", () => {
  it("keeps the assigner even when they are not an assignee, and prefers a real name", () => {
    const rows = summarizeProjectMembers(
      [
        {
          status: "in_review",
          due_date: "2026-12-10",
          created_by: "m1",
          creator_name: "Meera Iyer",
          assignees: [{ user_id: "a", name: "Asha Rao" }],
        },
      ],
      "owner",
      today,
    );

    expect(rows.map((row) => row.userId)).toEqual(["owner", "a", "m1"]);
    expect(rows.find((row) => row.userId === "owner")).toMatchObject({
      name: "Project owner",
      isOwner: true,
      open: 0,
      assignedBy: 0,
    });
    expect(rows.find((row) => row.userId === "a")).toMatchObject({
      name: "Asha Rao",
      open: 1,
      overdue: 1,
      assignedBy: 0,
    });
    expect(rows.find((row) => row.userId === "m1")).toMatchObject({
      name: "Meera Iyer",
      open: 0,
      assignedBy: 1,
    });
  });

  it("does not replace a known name with the owner placeholder", () => {
    const rows = summarizeProjectMembers(
      [
        {
          status: "todo",
          due_date: "2026-12-20",
          created_by: "a",
          creator_name: "Asha Rao",
          assignees: [{ user_id: "a", name: "Asha Rao" }],
        },
      ],
      "a",
      today,
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: "a",
      name: "Asha Rao",
      isOwner: true,
      open: 1,
      assignedBy: 1,
    });
  });
});

describe("overdueTasks", () => {
  it("returns incomplete tasks past their due date, earliest first", () => {
    const tasks = overdueTasks(
      [
        { id: "later", status: "todo", due_date: "2026-12-12" },
        { id: "done", status: "done", due_date: "2026-12-01" },
        { id: "earlier", status: "in_progress", due_date: "2026-12-02" },
        { id: "future", status: "todo", due_date: "2026-12-20" },
      ],
      today,
    );
    expect(tasks.map((task) => task.id)).toEqual(["earlier", "later"]);
  });
});

import { describe, expect, it } from "vitest";
import { buildDirectorOverview } from "@/lib/directorOverview";
import type { TaskRow } from "@/hooks/useTasks";
import type { ProjectRow } from "@/lib/projects";

const today = "2027-01-01";

const departments = [
  { id: "d-ops", name: "Operations", color: "#3364E2", head_id: "u-meera" },
  { id: "d-fin", name: "Finance", color: "#05A05C", head_id: "u-arjun" },
  { id: "d-hr", name: "People & HR", color: "#0D9488", head_id: "u-kavya" },
];

const profiles = [
  { id: "u-meera", name: "Meera Nair", position: "Operations Lead", department_id: "d-ops", performance_score: 90 },
  { id: "u-arjun", name: "Arjun Kulkarni", position: "Finance Controller", department_id: "d-fin", performance_score: 84 },
  { id: "u-kavya", name: "Kavya Menon", position: "HR Lead", department_id: "d-hr", performance_score: 95 },
];

const projects: ProjectRow[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "org-1",
    department_id: "d-ops",
    name: "Marketplace Fulfillment SLA",
    description: "Sub-24h dispatch SLA",
    icon: "rocket",
    color: "#3364E2",
    status: "active",
    default_view: "board",
    flow_mode: "sequential",
    priority_tier: "P0",
    identifier: "OPS",
    lifecycle_status: "working",
    health_status: "at_risk",
    start_date: "2026-12-01",
    due_date: "2027-01-31",
    budget_amount: 400000,
    budget_currency: "INR",
    allocated_hours: 120,
    created_by: "u-meera",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-31T00:00:00Z",
  },
];

function makeTask(partial: Partial<TaskRow> & Pick<TaskRow, "id" | "title" | "status">): TaskRow {
  return {
    description: null,
    priority: "medium",
    due_date: null,
    start_date: null,
    department_id: null,
    project_id: null,
    created_by: "u-meera",
    completed_at: null,
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-30T00:00:00Z",
    assignees: [],
    ...partial,
  };
}

describe("buildDirectorOverview", () => {
  it("computes department standings, person live focus, and P0-P3 portfolio accurately", () => {
    const tasks: TaskRow[] = [
      makeTask({
        id: "t-1",
        title: "Resolve carrier manifest block",
        status: "blocked",
        priority: "urgent",
        due_date: "2026-12-29",
        department_id: "d-ops",
        project_id: projects[0].id,
        assignees: [{ user_id: "u-meera", name: "Meera Nair" }],
      }),
      makeTask({
        id: "t-2",
        title: "Audit marketplace returns",
        status: "in_progress",
        priority: "high",
        due_date: "2027-01-05",
        department_id: "d-ops",
        project_id: projects[0].id,
        assignees: [{ user_id: "u-meera", name: "Meera Nair" }],
      }),
      makeTask({
        id: "t-3",
        title: "Reconcile December GST ledger",
        status: "in_progress",
        priority: "medium",
        due_date: "2027-01-06",
        department_id: "d-fin",
        assignees: [{ user_id: "u-arjun", name: "Arjun Kulkarni" }],
      }),
      makeTask({
        id: "t-4",
        title: "Publish monthly payroll",
        status: "done",
        priority: "medium",
        due_date: "2026-12-28",
        department_id: "d-fin",
        completed_at: "2026-12-28T10:00:00Z",
        assignees: [{ user_id: "u-arjun", name: "Arjun Kulkarni" }],
      }),
    ];

    const result = buildDirectorOverview({ departments, profiles, tasks, projects, today });

    expect(result.summary.totalMembers).toBe(3);
    expect(result.summary.activeWorkingMembers).toBe(2);
    expect(result.summary.blockedTasks).toBe(1);
    expect(result.summary.overdueTasks).toBe(1);
    expect(result.summary.p0OpenTasks).toBe(1);
    expect(result.summary.activeProjectsCount).toBe(1);

    // Operations should sort first because it has blocked + overdue items (at_risk)
    expect(result.departments[0].id).toBe("d-ops");
    expect(result.departments[0].health).toBe("at_risk");
    expect(result.departments[0].leadName).toBe("Meera Nair");
    expect(result.departments[0].overdueCount).toBe(1);
    expect(result.departments[0].blockedCount).toBe(1);

    // People standings: Meera (blocked) -> Arjun (working) -> Kavya (available)
    expect(result.people.map((p) => p.userId)).toEqual(["u-meera", "u-arjun", "u-kavya"]);
    expect(result.people[0].standing).toBe("blocked");
    expect(result.people[0].departmentName).toBe("Operations");
    expect(result.people[0].currentFocusTask?.id).toBe("t-1");
    expect(result.people[0].currentFocusProjectKey).toBe("OPS");

    expect(result.people[1].standing).toBe("working");
    expect(result.people[1].departmentName).toBe("Finance");
    expect(result.people[1].doneCount).toBe(1);

    expect(result.people[2].standing).toBe("available");
    expect(result.people[2].currentFocusTask).toBeNull();

    // Portfolio standings include MCP-ready project ID & key
    expect(result.projects[0].id).toBe("11111111-1111-4111-8111-111111111111");
    expect(result.projects[0].identifier).toBe("OPS");
    expect(result.projects[0].tier).toBe("P0");
    expect(result.projects[0].overdueCount).toBe(1);
  });
});

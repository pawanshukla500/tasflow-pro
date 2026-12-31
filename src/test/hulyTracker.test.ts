import { describe, expect, it } from "vitest";
import {
  computeProjectOverview,
  deriveProjectIdentifier,
  formatIssueKey,
  groupProjectsByTier,
  normalizeProjectTier,
  taskPriorityToTier,
  tierToDbPriority,
} from "@/lib/hulyTracker";
import type { ProjectRow } from "@/lib/projects";
import type { TaskRow } from "@/hooks/useTasks";

function makeProject(overrides: Partial<ProjectRow> & { id: string; name: string }): ProjectRow {
  return {
    organization_id: "org-1",
    department_id: null,
    description: null,
    icon: "🚀",
    color: "#3364E2",
    status: "active",
    default_view: "overview",
    flow_mode: "parallel",
    start_date: null,
    due_date: null,
    budget_amount: null,
    budget_currency: "INR",
    allocated_hours: null,
    created_by: "u-1",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskRow> & { id: string; title: string }): TaskRow {
  return {
    description: null,
    status: "todo",
    priority: "medium",
    due_date: null,
    start_date: null,
    department_id: null,
    project_id: "p1",
    created_by: "u-1",
    completed_at: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    assignees: [{ user_id: "u-1", name: "Pawan Shukla" }],
    ...overrides,
  };
}

describe("hulyTracker P0–P3 segregation & issue keys", () => {
  it("maps DB priority values bidirectionally with P0–P3 tiers", () => {
    expect(taskPriorityToTier("urgent")).toBe("P0");
    expect(taskPriorityToTier("critical")).toBe("P0");
    expect(taskPriorityToTier("high")).toBe("P1");
    expect(taskPriorityToTier("medium")).toBe("P2");
    expect(taskPriorityToTier("low")).toBe("P3");
    expect(tierToDbPriority("P0")).toBe("urgent");
    expect(tierToDbPriority("P1")).toBe("high");
    expect(tierToDbPriority("P2")).toBe("medium");
    expect(tierToDbPriority("P3")).toBe("low");
  });

  it("derives clean project identifiers and stable issue keys", () => {
    expect(deriveProjectIdentifier("Marketplace Fulfillment SLA")).toBe("MFS");
    expect(deriveProjectIdentifier("Operations", "OPS")).toBe("OPS");
    expect(deriveProjectIdentifier("Billing")).toBe("BIL");
    expect(formatIssueKey("OPS", "task-1", 42)).toBe("OPS-42");
    const fallbackA = formatIssueKey("OPS", "abc-123");
    const fallbackB = formatIssueKey("OPS", "abc-123");
    expect(fallbackA).toBe(fallbackB);
    expect(fallbackA).toMatch(/^OPS-\d+$/);
  });

  it("segregates projects cleanly into P0, P1, P2, P3 buckets", () => {
    const grouped = groupProjectsByTier([
      makeProject({ id: "1", name: "A", priority_tier: "P0" }),
      makeProject({ id: "2", name: "B", priority_tier: "P1" }),
      makeProject({ id: "3", name: "C" }), // defaults to P2
      makeProject({ id: "4", name: "D", priority_tier: "P3" }),
    ]);
    expect(grouped.P0.map((p) => p.id)).toEqual(["1"]);
    expect(grouped.P1.map((p) => p.id)).toEqual(["2"]);
    expect(grouped.P2.map((p) => p.id)).toEqual(["3"]);
    expect(grouped.P3.map((p) => p.id)).toEqual(["4"]);
    expect(normalizeProjectTier("critical")).toBe("P0");
  });

  it("computes Project Overview working tasks, P0–P3 breakdown, workstreams & health", () => {
    const project = makeProject({ id: "p1", name: "Fulfillment", priority_tier: "P0", health_status: "on_track" });
    const tasks = [
      makeTask({ id: "t1", title: "Dispatch SLA", status: "in_progress", priority: "urgent", section_id: "s1" }),
      makeTask({ id: "t2", title: "Vendor check", status: "blocked", priority: "high", section_id: "s1" }),
      makeTask({ id: "t3", title: "Done item", status: "done", priority: "medium", section_id: "s1" }),
    ];
    const overview = computeProjectOverview(project, tasks, [{ id: "s1", title: "SLA Engine" }]);

    expect(overview.totalTasks).toBe(3);
    expect(overview.doneCount).toBe(1);
    expect(overview.workingTasks.map((t) => t.id)).toEqual(["t1"]);
    expect(overview.blockedTasks.map((t) => t.id)).toEqual(["t2"]);
    expect(overview.computedHealth).toBe("at_risk");
    expect(overview.priorityBreakdown.find((b) => b.tier === "P0")?.open).toBe(1);
    expect(overview.workstreams[0]).toMatchObject({ title: "SLA Engine", total: 3, done: 1, blocked: 1 });
    expect(overview.teamWorkload[0].p0Open).toBe(1);
  });
});

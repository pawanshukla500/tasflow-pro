import { describe, expect, it } from "vitest";
import {
  computeProjectOverview,
  isProjectLifecycleStatus,
  LIFECYCLE_META,
  normalizeProjectLifecycleStatus,
  PROJECT_LIFECYCLE_STATUSES,
} from "@/lib/hulyTracker";
import {
  buildWorkSlotFromTask,
  computeMemberDayHours,
  cycleSlotDuration,
  formatSlotRange,
  getWorkWeekDates,
  nextAvailableHour,
} from "@/lib/timeBlocking";
import { PRIMARY_MODULES, resolveModuleForPath } from "@/lib/workspaceNav";

describe("Project lifecycle status (Created / Working / Completed)", () => {
  it("supports created, working, and completed with clean normalization", () => {
    expect(PROJECT_LIFECYCLE_STATUSES).toEqual(["created", "working", "completed"]);
    expect(isProjectLifecycleStatus("created")).toBe(true);
    expect(isProjectLifecycleStatus("working")).toBe(true);
    expect(isProjectLifecycleStatus("completed")).toBe(true);
    expect(isProjectLifecycleStatus("other")).toBe(false);

    expect(normalizeProjectLifecycleStatus("in_progress")).toBe("working");
    expect(normalizeProjectLifecycleStatus("done")).toBe("completed");
    expect(normalizeProjectLifecycleStatus(undefined)).toBe("created");
    expect(LIFECYCLE_META.working.label).toBe("Working");
  });

  it("marks computed project health as completed when lifecycle_status is completed", () => {
    const overview = computeProjectOverview(
      { id: "p1", health_status: "on_track", lifecycle_status: "completed", due_date: null },
      [],
      [],
    );
    expect(overview.computedHealth).toBe("completed");
  });
});

describe("Huly Time-Blocking & Team Planner utilities", () => {
  it("returns 5 Mon-Fri dates for any anchor date", () => {
    // 2026-12-31 is Thursday
    const week = getWorkWeekDates("2026-12-31");
    expect(week).toHaveLength(5);
    expect(week[0]).toBe("2026-12-28"); // Monday
    expect(week[4]).toBe("2027-01-01"); // Friday
  });

  it("finds next free work hour and computes daily booked capacity", () => {
    const s1 = buildWorkSlotFromTask({
      taskId: "t1",
      title: "SLA Audit",
      priority: "urgent",
      assigneeId: "u1",
      assigneeName: "Pawan",
      date: "2026-12-31",
      startHour: 10,
      durationHours: 2,
    });
    expect(s1.priority).toBe("P0");
    expect(formatSlotRange(s1.startHour, s1.durationHours)).toBe("10:00 to 12:00");
    expect(nextAvailableHour([s1], "u1", "2026-12-31", 10)).toBe(12);
    expect(computeMemberDayHours([s1], "u1", "2026-12-31")).toBe(2);
    expect(cycleSlotDuration(1)).toBe(1.5);
    expect(cycleSlotDuration(3)).toBe(0.5);
  });
});

describe("MCP & Integrations primary sidebar promotion", () => {
  it("exposes integrations module in primary rail and resolves /integrations", () => {
    const mod = PRIMARY_MODULES.find((m) => m.id === "integrations");
    expect(mod).toBeDefined();
    expect(mod?.defaultPath).toBe("/integrations");
    expect(resolveModuleForPath("/integrations")).toBe("integrations");
    expect(resolveModuleForPath("/integrations/mcp")).toBe("integrations");
  });
});

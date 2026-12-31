import { describe, expect, it } from "vitest";
import {
  isFullBleedRoute,
  PRIMARY_MODULES,
  resolveModuleForPath,
  visibleModulesForScope,
} from "@/lib/workspaceNav";

describe("workspaceNav dual-sidebar synchronization", () => {
  it("maps every application route to its owning primary module", () => {
    expect(resolveModuleForPath("/")).toBe("workspace");
    expect(resolveModuleForPath("/notes")).toBe("workspace");
    expect(resolveModuleForPath("/inbox")).toBe("inbox");
    expect(resolveModuleForPath("/inbox/thread-1")).toBe("inbox");
    expect(resolveModuleForPath("/projects")).toBe("projects");
    expect(resolveModuleForPath("/projects/abc-123")).toBe("projects");
    expect(resolveModuleForPath("/my-tasks")).toBe("planner");
    expect(resolveModuleForPath("/board")).toBe("planner");
    expect(resolveModuleForPath("/calendar")).toBe("planner");
    expect(resolveModuleForPath("/workflows")).toBe("operations");
    expect(resolveModuleForPath("/goals")).toBe("operations");
    expect(resolveModuleForPath("/performance")).toBe("operations");
    expect(resolveModuleForPath("/team")).toBe("organization");
    expect(resolveModuleForPath("/departments")).toBe("organization");
    expect(resolveModuleForPath("/reports")).toBe("organization");
    expect(resolveModuleForPath("/integrations")).toBe("integrations");
    expect(resolveModuleForPath("/settings")).toBe("settings");
  });

  it("filters leadership modules by access scope", () => {
    const memberMods = visibleModulesForScope({ hasFullAccess: false, isManagerOrAbove: false });
    expect(memberMods.some((m) => m.id === "organization")).toBe(false);
    expect(memberMods.some((m) => m.id === "inbox")).toBe(true);
    expect(memberMods.some((m) => m.id === "projects")).toBe(true);

    const managerMods = visibleModulesForScope({ hasFullAccess: false, isManagerOrAbove: true });
    expect(managerMods.some((m) => m.id === "organization")).toBe(true);
  });

  it("marks split-pane and board routes as full-bleed", () => {
    expect(isFullBleedRoute("/inbox")).toBe(true);
    expect(isFullBleedRoute("/projects/proj-1")).toBe(true);
    expect(isFullBleedRoute("/board")).toBe(true);
    expect(isFullBleedRoute("/")).toBe(false);
    expect(isFullBleedRoute("/settings")).toBe(false);
  });

  it("orders Inbox, Home, and Projects in the top rail group", () => {
    const topIds = PRIMARY_MODULES.filter((m) => m.group === "top").map((m) => m.id);
    expect(topIds).toEqual(["inbox", "workspace", "projects"]);
  });
});

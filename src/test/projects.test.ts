import { describe, expect, it } from "vitest";
import {
  isProjectView,
  isProjectTab,
  isProjectDetailPath,
  projectProgress,
  remapRetiredInboxPath,
  PROJECT_VIEWS,
} from "@/lib/projects";

describe("projectProgress", () => {
  it("returns 0 when there are no tasks", () => {
    expect(projectProgress(0, 0)).toBe(0);
  });

  it("rounds percent complete", () => {
    expect(projectProgress(1, 3)).toBe(33);
    expect(projectProgress(2, 3)).toBe(67);
    expect(projectProgress(3, 3)).toBe(100);
  });
});

describe("isProjectView", () => {
  it("accepts AppFlowy-style database views", () => {
    for (const view of PROJECT_VIEWS) {
      expect(isProjectView(view)).toBe(true);
    }
    expect(isProjectView("inbox")).toBe(false);
    expect(isProjectView("overview")).toBe(false);
    expect(isProjectView("members")).toBe(false);
    expect(isProjectView(undefined)).toBe(false);
  });
});

describe("isProjectTab", () => {
  it("accepts overview and members without treating them as a saved default view", () => {
    expect(isProjectTab("overview")).toBe(true);
    expect(isProjectTab("members")).toBe(true);
    expect(isProjectTab("list")).toBe(true);
    expect(isProjectTab("inbox")).toBe(false);
  });
});

describe("isProjectDetailPath", () => {
  it("matches a project id with or without a trailing slash", () => {
    expect(isProjectDetailPath("/projects/b1222b62-c4b5-44df-b031-bbe2c0775286")).toBe(true);
    expect(isProjectDetailPath("/projects/b1222b62-c4b5-44df-b031-bbe2c0775286/")).toBe(true);
  });

  it("does not match the projects index", () => {
    expect(isProjectDetailPath("/projects")).toBe(false);
    expect(isProjectDetailPath("/projects/")).toBe(false);
  });
});

describe("remapRetiredInboxPath", () => {
  it("preserves Inbox paths now that Inbox is a first-class workspace route", () => {
    expect(remapRetiredInboxPath("/inbox")).toBe("/inbox");
    expect(remapRetiredInboxPath("/inbox/abc")).toBe("/inbox/abc");
    expect(remapRetiredInboxPath("/inbox?tab=chat")).toBe("/inbox?tab=chat");
  });

  it("leaves other paths unchanged", () => {
    expect(remapRetiredInboxPath("/my-tasks")).toBe("/my-tasks");
  });
});

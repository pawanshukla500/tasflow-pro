import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("workspace navigation with projects and unified inbox", () => {
  it("exposes both Projects and Inbox in the Huly dual-sidebar primary rail model", () => {
    const navModel = readFileSync(resolve(root, "src/lib/workspaceNav.ts"), "utf8");
    expect(navModel).toContain('label: "Projects"');
    expect(navModel).toContain('defaultPath: "/projects"');
    expect(navModel).toContain('label: "Inbox"');
    expect(navModel).toContain('defaultPath: "/inbox"');
  });

  it("routes /projects, /projects/:id, and /inbox to first-class pages", () => {
    const app = readFileSync(resolve(root, "src/App.tsx"), "utf8");
    expect(app).toContain('path="/projects"');
    expect(app).toContain('path="/projects/:id"');
    expect(app).toContain('path="/inbox"');
    expect(app).toContain("InboxPage");
  });

  it("exposes project MCP tools", () => {
    const index = readFileSync(resolve(root, "supabase/functions/mcp-server/tools/index.ts"), "utf8");
    expect(index).toContain("projectTools");
    const tools = readFileSync(resolve(root, "supabase/functions/mcp-server/tools/projects.ts"), "utf8");
    expect(tools).toContain('name: "list_projects"');
    expect(tools).toContain('name: "create_project"');
    expect(tools).toContain('name: "list_project_sections"');
    expect(tools).toContain('name: "lookup_entities"');
    const coding = readFileSync(resolve(root, "supabase/functions/mcp-server/tools/coding-work.ts"), "utf8");
    expect(index).toContain("codingWorkTools");
    expect(coding).toContain('name: "sync_coding_work"');
    expect(coding).toContain("assigned_to");
    expect(coding).toContain("progress_note");
    expect(coding).toContain("task_url");
  });

  it("shows project status as pipeline steps on the detail board", () => {
    const page = readFileSync(resolve(root, "src/pages/ProjectDetailPage.tsx"), "utf8");
    expect(page).toContain('from "@/lib/projects"');
    expect(page).toContain("isProjectView");
    expect(page).toContain("filterTasksForProject");
    expect(page).toContain("sumProjectTaskHours");
    expect(page).toContain("ProjectBoardView");
    expect(page).not.toMatch(/%\} complete/);
    const board = readFileSync(resolve(root, "src/components/ProjectBoardView.tsx"), "utf8");
    expect(board).toContain("PROJECT_BOARD_COLUMNS");
    expect(board).toContain("taskProcessTransition");
    expect(board).toContain("DndContext");
    expect(board).toContain("DragOverlay");
    expect(board).toContain("onDragEnd");
  });
});

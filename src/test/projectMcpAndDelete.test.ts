import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildProjectDocumentMarkdown,
  buildProjectDocxBytes,
  buildProjectMcpSnippet,
  shortProjectId,
} from "@/lib/projectDocx";
import { MCP_CATALOG_TOOLS } from "@/lib/mcpTokens";
import type { ProjectRow } from "@/lib/projects";
import type { TaskRow } from "@/hooks/useTasks";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const sampleProject: ProjectRow = {
  id: "7ec222a8-99b2-4e62-b428-b6d585c8a7ef",
  organization_id: "org-1",
  department_id: "dept-ops",
  name: "Marketplace Fulfillment & Ops",
  description: "Track warehouse SLA < 24h & partner escalations.",
  icon: "rocket",
  color: "#3364E2",
  status: "active",
  default_view: "board",
  flow_mode: "sequential",
  priority_tier: "P0",
  identifier: "OPS",
  lifecycle_status: "working",
  health_status: "on_track",
  start_date: "2026-12-01",
  due_date: "2027-01-31",
  budget_amount: 450000,
  budget_currency: "INR",
  allocated_hours: 180,
  created_by: "u-1",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-31T00:00:00Z",
};

const sampleTasks: TaskRow[] = [
  {
    id: "task-101",
    title: "Enforce 24h Myntra dispatch alerts & webhook",
    description: "Escalates before SLA breach",
    status: "in_progress",
    priority: "urgent",
    due_date: "2027-01-05",
    start_date: "2026-12-28",
    department_id: "dept-ops",
    project_id: sampleProject.id,
    section_id: "sec-1",
    section_name: "SLA Engine",
    estimated_hours: 12,
    logged_hours: 6,
    created_by: "u-1",
    completed_at: null,
    created_at: "2026-12-28T00:00:00Z",
    updated_at: "2026-12-31T00:00:00Z",
    assignees: [{ user_id: "u-2", name: "Meera Nair" }],
  },
];

describe("Project ID MCP recognition & DOCX document export", () => {
  it("formats short IDs and MCP connection prompts with exact project UUID", () => {
    expect(shortProjectId(sampleProject.id)).toBe("7ec222a8");
    const prompt = buildProjectMcpSnippet(sampleProject);
    expect(prompt).toContain(sampleProject.id);
    expect(prompt).toContain("get_project_document");
    expect(prompt).toContain("list_project_tasks");
    expect(prompt).toContain("create_task");
  });

  it("builds structured markdown document including Project ID, charter, sections, and tasks", () => {
    const md = buildProjectDocumentMarkdown({
      project: sampleProject,
      sections: [{ id: "sec-1", title: "SLA Engine", description: "Dispatch cutoff monitoring" }],
      tasks: sampleTasks,
    });
    expect(md).toContain(sampleProject.id);
    expect(md).toContain("# Marketplace Fulfillment & Ops (OPS)");
    expect(md).toContain("SLA Engine");
    expect(md).toContain("Enforce 24h Myntra dispatch alerts & webhook");
    expect(md).toContain("Meera Nair");
  });

  it("generates a valid OOXML .docx ZIP archive with XML-escaped project data", () => {
    const bytes = buildProjectDocxBytes({
      project: sampleProject,
      sections: [{ id: "sec-1", title: "SLA Engine" }],
      tasks: sampleTasks,
    });
    // Local file header ZIP magic bytes: PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    // Since entries use STORE mode, XML payload is inspectable directly in UTF-8
    const decoded = new TextDecoder().decode(bytes);
    expect(decoded).toContain("[Content_Types].xml");
    expect(decoded).toContain("_rels/.rels");
    expect(decoded).toContain("word/document.xml");
    expect(decoded).toContain(sampleProject.id);
    expect(decoded).toContain("Marketplace Fulfillment &amp; Ops");
    expect(decoded).toContain("SLA &lt; 24h &amp; partner escalations");
    expect(decoded).toContain("Enforce 24h Myntra dispatch alerts &amp; webhook");
  });

  it("wires MCP project doc, project tasks, project task creation, and permanent project delete tools + scopes", () => {
    const mcpProjects = readFileSync(
      resolve(root, "supabase/functions/mcp-server/tools/projects.ts"),
      "utf8",
    );
    const mcpTasks = readFileSync(
      resolve(root, "supabase/functions/mcp-server/tools/tasks.ts"),
      "utf8",
    );
    const mcpServer = readFileSync(
      resolve(root, "supabase/functions/mcp-server/index.ts"),
      "utf8",
    );
    const api = readFileSync(resolve(root, "src/lib/projectsApi.ts"), "utf8");

    expect(mcpProjects).toContain('name: "get_project_document"');
    expect(mcpProjects).toContain('name: "update_project_document"');
    expect(mcpProjects).toContain('name: "list_project_tasks"');
    expect(mcpProjects).toContain('name: "delete_project"');
    expect(mcpTasks).toContain('name: "create_project_task"');
    expect(mcpServer).toContain('get_project_document: "projects:read"');
    expect(mcpServer).toContain('list_project_tasks: "tasks:read"');
    expect(mcpServer).toContain('delete_project: "projects:write"');
    expect(mcpServer).toContain('create_project_task: "tasks:write"');
    expect(api).toContain("export async function deleteProject");

    const catalogNames = MCP_CATALOG_TOOLS.map((t) => t.name);
    expect(catalogNames).toContain("get_project_document");
    expect(catalogNames).toContain("list_project_tasks");
    expect(catalogNames).toContain("create_project_task");
    expect(catalogNames).toContain("delete_project");
  });
});

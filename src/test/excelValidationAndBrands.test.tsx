import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { AiBrandIcon, resolveAiBrandFromHint, type AiBrandId } from "@/components/AiBrandIcon";
import { buildTaskImportWorkbook } from "@/lib/excelTemplate";
import { parseImportGrid, parseImportStatus, parsePriority } from "@/lib/taskImport";

describe("LobeHub AI brand icons (@lobehub/icons-static-svg)", () => {
  it("resolves AI client hints to canonical LobeHub brand ids", () => {
    expect(resolveAiBrandFromHint("ChatGPT MCP Connector")).toBe("chatgpt");
    expect(resolveAiBrandFromHint("Claude (Anthropic Connector)")).toBe("claude");
    expect(resolveAiBrandFromHint("Claude Code")).toBe("claude-code");
    expect(resolveAiBrandFromHint("Grok xAI")).toBe("grok");
    expect(resolveAiBrandFromHint("Cursor IDE")).toBe("cursor");
    expect(resolveAiBrandFromHint("Google Antigravity")).toBe("antigravity");
    expect(resolveAiBrandFromHint("OpenAI Codex CLI")).toBe("codex");
    expect(resolveAiBrandFromHint("VS Code / Windsurf")).toBe("windsurf");
    expect(resolveAiBrandFromHint("Hermes Agent")).toBe("hermes");
    expect(resolveAiBrandFromHint("OpenBot / OpenClaw")).toBe("openbot");
    expect(resolveAiBrandFromHint("n8n Workflow Bot")).toBe("n8n");
    expect(resolveAiBrandFromHint("Telegram Bot")).toBe("bot");
    expect(resolveAiBrandFromHint("unknown-client")).toBe("mcp");
  });

  it("renders inline SVG markup for all AI brands and scopes internal mask ids", () => {
    const brands: AiBrandId[] = [
      "chatgpt",
      "claude",
      "claude-code",
      "grok",
      "cursor",
      "antigravity",
      "codex",
      "windsurf",
      "mcp",
      "google",
      "microsoft",
      "hermes",
      "openbot",
      "n8n",
      "bot",
    ];
    for (const brand of brands) {
      const { container } = render(<AiBrandIcon brand={brand} size={20} />);
      const svg = container.querySelector("svg");
      expect(svg, `Expected inline <svg> for ${brand}`).toBeTruthy();
    }

    // Two Antigravity renders on the same screen must not share colliding mask ids
    const { container } = render(
      <div>
        <AiBrandIcon brand="antigravity" size={18} />
        <AiBrandIcon brand="antigravity" size={18} />
      </div>,
    );
    const ids = Array.from(container.querySelectorAll("[id]")).map((el) => el.getAttribute("id"));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("Excel bulk import template with native Data Validation", () => {
  it("parses Huly P0 to P3 priority labels and friendly statuses", () => {
    expect(parsePriority("P0 Critical")).toBe("critical");
    expect(parsePriority("p0")).toBe("critical");
    expect(parsePriority("P1 High")).toBe("high");
    expect(parsePriority("P2 Medium")).toBe("medium");
    expect(parsePriority("P2 Standard")).toBe("medium");
    expect(parsePriority("P3 Low")).toBe("low");

    expect(parseImportStatus("To Do")).toBe("todo");
    expect(parseImportStatus("In Progress")).toBe("in_progress");
    expect(parseImportStatus("In Review")).toBe("pending_review");
    expect(parseImportStatus("Completed")).toBe("done");
    expect(parseImportStatus("Blocked")).toBe("blocked");
  });

  it("generates an xlsx workbook with dropdown validations across Assignee, Project, Priority, Status, Date, and Hours", async () => {
    const profiles = [
      { id: "u1", name: "Meera Nair", email: "meera@youthnic.shop", department_id: "d1" },
      { id: "u2", name: "Arjun Kulkarni", email: "arjun@youthnic.shop", department_id: "d2" },
    ];
    const projects = [
      { id: "p1", name: "Marketplace Fulfillment SLA", status: "active" },
      { id: "p2", name: "Payment Reconciliation Engine", status: "active" },
    ];

    const wb = await buildTaskImportWorkbook({ profiles, projects, maxRows: 25 });
    const tasks = wb.getWorksheet("Tasks");
    const lists = wb.getWorksheet("Lists");
    const guide = wb.getWorksheet("Instructions");

    expect(tasks).toBeTruthy();
    expect(lists?.state).toBe("hidden");
    expect(guide).toBeTruthy();

    // Verify Excel Data Validation rules on row 3
    expect(tasks!.getCell("A3").dataValidation?.type).toBe("textLength");
    expect(tasks!.getCell("C3").dataValidation?.type).toBe("list");
    expect(tasks!.getCell("C3").dataValidation?.formulae?.[0]).toBe("Lists!$A$2:$A$3");
    expect(tasks!.getCell("E3").dataValidation?.type).toBe("date");
    expect(tasks!.getCell("F3").dataValidation?.type).toBe("list");
    expect(tasks!.getCell("F3").dataValidation?.formulae?.[0]).toBe("Lists!$D$2:$D$5");
    expect(tasks!.getCell("G3").dataValidation?.type).toBe("list");
    expect(tasks!.getCell("G3").dataValidation?.formulae?.[0]).toBe("Lists!$E$2:$E$6");
    expect(tasks!.getCell("H3").dataValidation?.type).toBe("list");
    expect(tasks!.getCell("H3").dataValidation?.formulae?.[0]).toBe("Lists!$C$2:$C$3");
    expect(tasks!.getCell("I3").dataValidation?.type).toBe("decimal");
    expect(tasks!.getCell("J3").dataValidation?.type).toBe("decimal");

    // Verify VLOOKUP formula in Email column
    const emailCellVal = tasks!.getCell("D3").value as { formula?: string };
    expect(emailCellVal?.formula).toContain("VLOOKUP(C3,Lists!$A$2:$B$3,2,FALSE)");

    // Ensure it serializes to a valid binary .xlsx buffer
    const buf = await wb.xlsx.writeBuffer();
    expect(buf.byteLength).toBeGreaterThan(3000);

    // Verify parseImportGrid round-trips P0 Critical rows
    const grid = [
      ["Title", "Description", "Assignee", "Email", "Due Date", "Priority", "Status", "Project", "Estimated hours", "Logged hours"],
      ["Audit dispatch SLA", "Check warehouse cutoffs", "Meera Nair", "meera@youthnic.shop", "30-Apr-2026", "P0 Critical", "in_progress", "Marketplace Fulfillment SLA", "6", "1.5"],
    ];
    const parsed = parseImportGrid(grid, {
      profiles,
      projects,
      xlsx: { SSF: { parse_date_code: () => null } },
    });
    expect(parsed.error).toBeUndefined();
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].priority).toBe("critical");
    expect(parsed.rows[0].status).toBe("in_progress");
    expect(parsed.rows[0].projectId).toBe("p1");
    expect(parsed.rows[0].matched[0]?.id).toBe("u1");
    expect(parsed.rows[0].estimatedHours).toBe(6);
    expect(parsed.rows[0].loggedHours).toBe(1.5);
  });
});

import type { ProjectRow } from "@/lib/projects";
import type { TaskRow } from "@/hooks/useTasks";
import {
  computeProjectOverview,
  deriveProjectIdentifier,
  formatIssueKey,
  HEALTH_META,
  LIFECYCLE_META,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  taskPriorityToTier,
  TIER_META,
} from "@/lib/hulyTracker";
import { TASK_STATUS_LABELS } from "@/lib/taskPermissions";
import { formatBudget, formatHours } from "@/lib/projectBudget";

export interface ProjectDocSection {
  id: string;
  title: string;
  description?: string | null;
}

export interface ProjectDocWorkflow {
  id: string;
  title: string;
  status: string;
  priority: string;
  current_stage_position: number;
  outcome_label?: string | null;
}

export interface ProjectDocumentInput {
  project: ProjectRow;
  sections: ProjectDocSection[];
  tasks: TaskRow[];
  workflows?: ProjectDocWorkflow[];
}

/** Short scannable representation of a project UUID for inline badges. */
export function shortProjectId(id: string): string {
  const trimmed = id.trim();
  if (trimmed.length <= 12) return trimmed;
  return trimmed.slice(0, 8);
}

/** Copy-ready prompt so ChatGPT, Claude, Grok, Cursor, or Antigravity can target this exact project via MCP. */
export function buildProjectMcpSnippet(
  project: Pick<ProjectRow, "id" | "name" | "identifier">,
): string {
  const key = deriveProjectIdentifier(project.name, project.identifier);
  return [
    `Use TaskFlow Pro MCP for project "${project.name}" (key: ${key}, project_id: "${project.id}").`,
    `1. Call get_project_document with {"project_id": "${project.id}"} to read the project charter, workstreams, members, and status.`,
    `2. Call list_project_tasks with {"project_id": "${project.id}"} to inspect all open and completed tasks.`,
    `3. Call create_task with {"project_id": "${project.id}", "title": "...", "priority": "P1"} to create tasks directly under this project.`,
  ].join("\n");
}

/** Build a rich structured Markdown project document (shared with MCP + DOCX preview). */
export function buildProjectDocumentMarkdown({
  project,
  sections,
  tasks,
  workflows = [],
}: ProjectDocumentInput): string {
  const key = deriveProjectIdentifier(project.name, project.identifier);
  const tier = normalizeProjectTier(project.priority_tier);
  const lifecycle = normalizeProjectLifecycleStatus(project.lifecycle_status);
  const summary = computeProjectOverview(project, tasks, sections);
  const sectionById = new Map(sections.map((s) => [s.id, s.title]));

  const lines: string[] = [
    `# ${project.name} (${key})`,
    "",
    `- **Project ID (MCP):** \`${project.id}\``,
    `- **Project Key:** \`${key}\``,
    `- **Priority Tier:** ${TIER_META[tier].label}`,
    `- **Project Status:** ${LIFECYCLE_META[lifecycle].label}`,
    `- **Health:** ${HEALTH_META[summary.computedHealth].label}`,
    `- **Progress:** ${summary.doneCount}/${summary.totalTasks} tasks done (${summary.completionPct}%)`,
    `- **Timeline:** ${project.start_date || "Unset"} to ${project.due_date || "No target date"}`,
    `- **Budget:** ${formatBudget(project.budget_amount, project.budget_currency) || "Unset"}`,
    `- **Allocated Hours:** ${formatHours(project.allocated_hours) || "Unset"}`,
    "",
    "## Project Charter & Overview",
    project.description?.trim() || "No charter description provided yet.",
    "",
  ];

  if (sections.length > 0) {
    lines.push("## Workstreams & Sections", "");
    for (const ws of summary.workstreams) {
      lines.push(
        `- **${ws.title}** (${ws.done}/${ws.total} done, ${ws.pct}%)${ws.description ? `: ${ws.description}` : ""}`,
      );
    }
    lines.push("");
  }

  if (summary.teamWorkload.length > 0) {
    lines.push("## Team & Ownership", "");
    for (const member of summary.teamWorkload) {
      lines.push(
        `- **${member.name}**: ${member.working} active, ${member.open} open, ${member.done} done${member.p0Open > 0 ? `, ${member.p0Open} P0` : ""}`,
      );
    }
    lines.push("");
  }

  lines.push(`## Tasks (${tasks.length})`, "");
  if (tasks.length === 0) {
    lines.push("No tasks under this project yet.", "");
  } else {
    lines.push("| Key | Title | Priority | Status | Section | Assignees | Due Date |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const t of tasks) {
      const issueKey = formatIssueKey(key, t.id);
      const tTier = taskPriorityToTier(t.priority);
      const statusLabel = TASK_STATUS_LABELS[t.status] || t.status;
      const sec = t.section_name || (t.section_id ? sectionById.get(t.section_id) : "") || "General";
      const people = t.assignees.map((a) => a.name).join(", ") || "Unassigned";
      const due = t.due_date ? t.due_date.slice(0, 10) : "Unset";
      const cleanTitle = t.title.replace(/\|/g, "/").replace(/\r?\n/g, " ");
      lines.push(`| ${issueKey} | ${cleanTitle} | ${tTier} | ${statusLabel} | ${sec} | ${people} | ${due} |`);
    }
    lines.push("");
  }

  if (workflows.length > 0) {
    lines.push(`## Linked Workflows (${workflows.length})`, "");
    for (const wf of workflows) {
      lines.push(`- **${wf.title}** (${wf.status}, stage ${wf.current_stage_position})`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wordParagraph(
  text: string,
  options: { bold?: boolean; sizeHalfPt?: number; colorHex?: string; spacingAfter?: number } = {},
): string {
  const rPrParts: string[] = [];
  if (options.bold) rPrParts.push("<w:b/>");
  if (options.sizeHalfPt) {
    rPrParts.push(`<w:sz w:val="${options.sizeHalfPt}"/><w:szCs w:val="${options.sizeHalfPt}"/>`);
  }
  if (options.colorHex) {
    rPrParts.push(`<w:color w:val="${options.colorHex}"/>`);
  }
  const pPr =
    options.spacingAfter != null
      ? `<w:pPr><w:spacing w:after="${options.spacingAfter}"/></w:pPr>`
      : "";
  const rPr = rPrParts.length ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function wordTableRow(cells: string[], header = false): string {
  const shading = header ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2F7"/>' : "";
  const cellsXml = cells
    .map(
      (cell) =>
        `<w:tc><w:tcPr>${shading}<w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar></w:tcPr>${wordParagraph(
          cell,
          { bold: header, sizeHalfPt: 19, spacingAfter: 0 },
        )}</w:tc>`,
    )
    .join("");
  return `<w:tr>${cellsXml}</w:tr>`;
}

function buildDocumentXml(input: ProjectDocumentInput): string {
  const { project, sections, tasks, workflows = [] } = input;
  const key = deriveProjectIdentifier(project.name, project.identifier);
  const tier = normalizeProjectTier(project.priority_tier);
  const lifecycle = normalizeProjectLifecycleStatus(project.lifecycle_status);
  const summary = computeProjectOverview(project, tasks, sections);
  const sectionById = new Map(sections.map((s) => [s.id, s.title]));

  const blocks: string[] = [
    wordParagraph(`${project.name} (${key})`, {
      bold: true,
      sizeHalfPt: 36,
      colorHex: "111827",
      spacingAfter: 120,
    }),
    wordParagraph(`TaskFlow Pro Project Document | MCP Project ID: ${project.id}`, {
      sizeHalfPt: 19,
      colorHex: "4B5563",
      spacingAfter: 200,
    }),
    wordParagraph("Project Summary", {
      bold: true,
      sizeHalfPt: 26,
      colorHex: "1F2937",
      spacingAfter: 80,
    }),
    `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/></w:tblBorders></w:tblPr>${[
      wordTableRow(["Field", "Value"], true),
      wordTableRow(["Project ID (MCP)", project.id]),
      wordTableRow(["Project Key", key]),
      wordTableRow(["Priority Tier", TIER_META[tier].label]),
      wordTableRow(["Lifecycle Status", LIFECYCLE_META[lifecycle].label]),
      wordTableRow(["Health", HEALTH_META[summary.computedHealth].label]),
      wordTableRow(["Completion", `${summary.doneCount}/${summary.totalTasks} tasks (${summary.completionPct}%)`]),
      wordTableRow(["Timeline", `${project.start_date || "Unset"} to ${project.due_date || "No target"}`]),
      wordTableRow(["Budget / Hours", `${formatBudget(project.budget_amount, project.budget_currency) || "Unset"} | ${formatHours(project.allocated_hours) || "Unset"}`]),
    ].join("")}</w:tbl>`,
    wordParagraph("", { spacingAfter: 120 }),
    wordParagraph("Charter & Overview", {
      bold: true,
      sizeHalfPt: 26,
      colorHex: "1F2937",
      spacingAfter: 80,
    }),
    wordParagraph(project.description?.trim() || "No charter description provided yet.", {
      sizeHalfPt: 21,
      spacingAfter: 180,
    }),
  ];

  if (sections.length > 0) {
    blocks.push(
      wordParagraph("Workstreams & Sections", {
        bold: true,
        sizeHalfPt: 26,
        colorHex: "1F2937",
        spacingAfter: 80,
      }),
    );
    for (const ws of summary.workstreams) {
      blocks.push(
        wordParagraph(
          `- ${ws.title}: ${ws.done}/${ws.total} done (${ws.pct}%)${ws.description ? ` | ${ws.description}` : ""}`,
          { sizeHalfPt: 20, spacingAfter: 60 },
        ),
      );
    }
    blocks.push(wordParagraph("", { spacingAfter: 100 }));
  }

  blocks.push(
    wordParagraph(`Tasks (${tasks.length})`, {
      bold: true,
      sizeHalfPt: 26,
      colorHex: "1F2937",
      spacingAfter: 80,
    }),
  );

  if (tasks.length === 0) {
    blocks.push(wordParagraph("No tasks under this project yet.", { sizeHalfPt: 20, spacingAfter: 140 }));
  } else {
    const rows = [
      wordTableRow(["Key", "Title", "Priority", "Status", "Section", "Assignees", "Due"], true),
      ...tasks.map((t) =>
        wordTableRow([
          formatIssueKey(key, t.id),
          t.title,
          taskPriorityToTier(t.priority),
          TASK_STATUS_LABELS[t.status] || t.status,
          t.section_name || (t.section_id ? sectionById.get(t.section_id) || "General" : "General"),
          t.assignees.map((a) => a.name).join(", ") || "Unassigned",
          t.due_date ? t.due_date.slice(0, 10) : "Unset",
        ]),
      ),
    ];
    blocks.push(
      `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/></w:tblBorders></w:tblPr>${rows.join("")}</w:tbl>`,
    );
    blocks.push(wordParagraph("", { spacingAfter: 120 }));
  }

  if (workflows.length > 0) {
    blocks.push(
      wordParagraph(`Linked Workflows (${workflows.length})`, {
        bold: true,
        sizeHalfPt: 26,
        colorHex: "1F2937",
        spacingAfter: 80,
      }),
    );
    for (const wf of workflows) {
      blocks.push(
        wordParagraph(`- ${wf.title} (${wf.status}, stage ${wf.current_stage_position})`, {
          sizeHalfPt: 20,
          spacingAfter: 60,
        }),
      );
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    `<w:body>${blocks.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body>`,
    "</w:document>",
  ].join("");
}

const CONTENT_TYPES_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
  '<Default Extension="xml" ContentType="application/xml"/>',
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
  "</Types>",
].join("");

const ROOT_RELS_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
  "</Relationships>",
].join("");

// Precomputed IEEE 802.3 CRC-32 lookup table for ZIP archive entries
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a standards-compliant uncompressed (STORE) ZIP buffer from UTF-8 file entries. */
function buildZipArchive(files: { name: string; content: string }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0, true); // Mod date
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

/** Generate valid WordprocessingML (.docx) bytes for any project and its tasks. */
export function buildProjectDocxBytes(input: ProjectDocumentInput): Uint8Array {
  return buildZipArchive([
    { name: "[Content_Types].xml", content: CONTENT_TYPES_XML },
    { name: "_rels/.rels", content: ROOT_RELS_XML },
    { name: "word/document.xml", content: buildDocumentXml(input) },
  ]);
}

export function buildProjectDocxBlob(input: ProjectDocumentInput): Blob {
  const bytes = buildProjectDocxBytes(input);
  return new Blob([bytes.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

export function downloadProjectDocx(input: ProjectDocumentInput): string {
  const slug = input.project.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "project";
  const key = deriveProjectIdentifier(input.project.name, input.project.identifier).toLowerCase();
  const filename = `${key}-${slug}-brief.docx`;
  const blob = buildProjectDocxBlob(input);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
  return filename;
}

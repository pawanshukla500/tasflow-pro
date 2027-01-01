import {
  TASK_IMPORT_HEADERS,
  type ImportProfile,
  type ImportProject,
} from "@/lib/taskImport";

export const EXCEL_PRIORITY_OPTIONS = [
  "P0 Critical",
  "P1 High",
  "P2 Medium",
  "P3 Low",
] as const;

export const EXCEL_STATUS_OPTIONS = [
  "todo",
  "in_progress",
  "pending_review",
  "done",
  "blocked",
] as const;

export const EXCEL_VALIDATION_LAST_ROW = 500;

/**
 * Builds an enterprise .xlsx bulk task import workbook with native Excel
 * Data Validation dropdowns across Assignee, Project, Priority (P0 to P3),
 * Status, Due Date, and Hours, plus automatic VLOOKUP email resolution.
 */
export async function buildTaskImportWorkbook(options: {
  profiles: ImportProfile[];
  projects: ImportProject[];
  maxRows?: number;
}) {
  const ExcelJS = (await import("exceljs")).default;
  const maxRows = options.maxRows ?? EXCEL_VALIDATION_LAST_ROW;
  const { profiles, projects } = options;

  const wb = new ExcelJS.Workbook();
  wb.creator = "TaskFlow Pro";
  wb.created = new Date();

  const ws = wb.addWorksheet("Tasks", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  const guide = wb.addWorksheet("Instructions");
  const lists = wb.addWorksheet("Lists");
  lists.state = "hidden";

  // Populate hidden Lists sheet for Excel Data Validation dropdown ranges
  lists.addRow(["Member Name", "Member Email", "Active Project", "Priority Tier", "Status"]);
  const maxListLen = Math.max(
    profiles.length,
    projects.length,
    EXCEL_PRIORITY_OPTIONS.length,
    EXCEL_STATUS_OPTIONS.length,
    1,
  );
  for (let i = 0; i < maxListLen; i++) {
    lists.addRow([
      profiles[i]?.name ?? "",
      profiles[i]?.email ?? "",
      projects[i]?.name ?? "",
      EXCEL_PRIORITY_OPTIONS[i] ?? "",
      EXCEL_STATUS_OPTIONS[i] ?? "",
    ]);
  }

  // Configure Tasks columns
  ws.columns = [
    { header: TASK_IMPORT_HEADERS[0], key: "title", width: 38 },
    { header: TASK_IMPORT_HEADERS[1], key: "description", width: 44 },
    { header: TASK_IMPORT_HEADERS[2], key: "assignee", width: 26 },
    { header: TASK_IMPORT_HEADERS[3], key: "email", width: 28 },
    { header: TASK_IMPORT_HEADERS[4], key: "due", width: 16 },
    { header: TASK_IMPORT_HEADERS[5], key: "priority", width: 15 },
    { header: TASK_IMPORT_HEADERS[6], key: "status", width: 16 },
    { header: TASK_IMPORT_HEADERS[7], key: "project", width: 26 },
    { header: TASK_IMPORT_HEADERS[8], key: "estimated", width: 16 },
    { header: TASK_IMPORT_HEADERS[9], key: "logged", width: 14 },
  ];

  // Styled header row
  const headerRow = ws.getRow(1);
  headerRow.height = 24;
  headerRow.font = { bold: true, size: 11, color: { argb: "FF0F172A" } };
  headerRow.alignment = { vertical: "middle", horizontal: "left" };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
  headerRow.eachCell((cell) => {
    cell.border = {
      bottom: { style: "thin", color: { argb: "FF94A3B8" } },
    };
  });

  // Sample row 2 (shows exact format and uses the live dropdown values)
  const sampleDate = new Date(Date.UTC(2026, 3, 30));
  ws.addRow([
    "Prepare Q2 sales report",
    "Compile sales numbers from all regions and prepare summary deck for review.",
    profiles[0]?.name || "Meera Nair",
    profiles.length > 0
      ? { formula: `IFERROR(VLOOKUP(C2,Lists!$A$2:$B$${profiles.length + 1},2,FALSE),"")`, result: profiles[0]?.email || "" }
      : "",
    sampleDate,
    "P2 Medium",
    "todo",
    projects[0]?.name || "",
    4,
    0,
  ]);

  const lastMemberRow = profiles.length + 1;
  const lastProjectRow = projects.length + 1;
  const lastPriorityRow = EXCEL_PRIORITY_OPTIONS.length + 1;
  const lastStatusRow = EXCEL_STATUS_OPTIONS.length + 1;

  for (let row = 2; row <= maxRows; row++) {
    // Column A: Title required (text length >= 1)
    ws.getCell(`A${row}`).dataValidation = {
      type: "textLength",
      operator: "greaterThanOrEqual",
      allowBlank: true,
      formulae: [1],
      showInputMessage: true,
      promptTitle: "Task Title (Required)",
      prompt: "Enter a short, clear action item. Rows without a title are skipped on import.",
      showErrorMessage: true,
      errorStyle: "warning",
      errorTitle: "Title required",
      error: "Provide a task title before importing.",
    } as never;

    // Column B: Description wrap
    ws.getCell(`B${row}`).alignment = { wrapText: true, vertical: "top" };

    // Column C: Assignee dropdown from hidden Lists!$A$2:$A$N
    if (profiles.length > 0) {
      ws.getCell(`C${row}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`Lists!$A$2:$A$${lastMemberRow}`],
        showErrorMessage: false,
        showInputMessage: true,
        promptTitle: "Select Assignee",
        prompt: "Pick a teammate from the dropdown, or enter comma-separated names for multiple assignees.",
      } as never;

      // Column D: Auto-fill email via VLOOKUP when a single teammate is picked in C
      if (row > 2) {
        ws.getCell(`D${row}`).value = {
          formula: `IFERROR(VLOOKUP(C${row},Lists!$A$2:$B$${lastMemberRow},2,FALSE),"")`,
          result: "",
        };
      }
    }

    // Column E: Valid date with DD-MMM-YYYY format
    const dueCell = ws.getCell(`E${row}`);
    dueCell.numFmt = "dd-mmm-yyyy";
    dueCell.dataValidation = {
      type: "date",
      operator: "between",
      allowBlank: true,
      formulae: [new Date(Date.UTC(2020, 0, 1)), new Date(Date.UTC(2035, 11, 31))],
      showInputMessage: true,
      promptTitle: "Due Date",
      prompt: "Enter a date such as 30-Apr-2026 or 2026-04-30.",
      showErrorMessage: true,
      errorStyle: "warning",
      errorTitle: "Check date format",
      error: "Enter a valid calendar date between 2020 and 2035.",
    } as never;

    // Column F: Strict Priority (P0 Critical to P3 Low) dropdown
    ws.getCell(`F${row}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [`Lists!$D$2:$D$${lastPriorityRow}`],
      showInputMessage: true,
      promptTitle: "Priority Tier",
      prompt: "Choose P0 Critical, P1 High, P2 Medium, or P3 Low.",
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid priority",
      error: "Select one of: P0 Critical, P1 High, P2 Medium, P3 Low.",
    } as never;

    // Column G: Strict Status dropdown
    ws.getCell(`G${row}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: [`Lists!$E$2:$E$${lastStatusRow}`],
      showInputMessage: true,
      promptTitle: "Task Status",
      prompt: "Choose todo, in_progress, pending_review, done, or blocked.",
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Invalid status",
      error: "Select one of: todo, in_progress, pending_review, done, blocked.",
    } as never;

    // Column H: Active Project dropdown from hidden Lists!$C$2:$C$M
    if (projects.length > 0) {
      ws.getCell(`H${row}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`Lists!$C$2:$C$${lastProjectRow}`],
        showInputMessage: true,
        promptTitle: "Project Space",
        prompt: "Pick an active project space from the dropdown.",
        showErrorMessage: true,
        errorStyle: "warning",
        errorTitle: "Unknown project",
        error: "Choose an active project from the dropdown list so tasks link cleanly.",
      } as never;
    }

    // Column I & J: Non-negative numeric hours
    for (const col of ["I", "J"] as const) {
      const cell = ws.getCell(`${col}${row}`);
      cell.numFmt = "0.##";
      cell.dataValidation = {
        type: "decimal",
        operator: "greaterThanOrEqual",
        allowBlank: true,
        formulae: [0],
        showInputMessage: true,
        promptTitle: col === "I" ? "Estimated Hours" : "Logged Hours",
        prompt: "Enter a non-negative number (e.g. 2.5).",
        showErrorMessage: true,
        errorStyle: "stop",
        errorTitle: "Invalid hours",
        error: "Hours must be 0 or greater.",
      } as never;
    }
  }

  // Build visible Instructions sheet
  guide.columns = [
    { header: "Column", key: "col", width: 20 },
    { header: "Required", key: "req", width: 12 },
    { header: "Excel Data Validation", key: "val", width: 34 },
    { header: "Notes", key: "notes", width: 56 },
  ];
  guide.getRow(1).font = { bold: true };
  guide.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
  [
    ["Title", "Yes", "Text length >= 1", "Clear action title. Rows without a title are skipped."],
    ["Description", "No", "Free text (wrapped)", "Optional implementation notes or checklist details."],
    ["Assignee", "No", `Dropdown (${profiles.length} active teammates)`, "Pick one teammate, or type comma-separated names for multiple assignees."],
    ["Email", "No", "Auto VLOOKUP from Assignee", "Auto-fills when a single teammate is selected in Assignee; you may also type emails directly."],
    ["Due Date", "No", "Date between 2020 and 2035", "Formatted DD-MMM-YYYY (e.g. 30-Apr-2026)."],
    ["Priority", "No", "Dropdown: P0 Critical, P1 High, P2 Medium, P3 Low", "Defaults to P2 Medium when blank. Also accepts critical/high/medium/low."],
    ["Status", "No", "Dropdown: todo, in_progress, pending_review, done, blocked", "Defaults to todo when blank."],
    ["Project", "No", `Dropdown (${projects.length} active projects)`, "Links each task directly to a P0 to P3 project space."],
    ["Estimated hours", "No", "Decimal >= 0", "Planned effort in hours."],
    ["Logged hours", "No", "Decimal >= 0", "Hours already spent."],
  ].forEach((r) => guide.addRow(r));

  return wb;
}

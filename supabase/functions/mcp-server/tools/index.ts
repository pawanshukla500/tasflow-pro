import type { McpTool } from "./types.ts";
import { taskTools } from "./tasks.ts";
import { workflowTools } from "./workflows.ts";
import { orgTools } from "./org.ts";
import { projectTools } from "./projects.ts";
import { codingWorkTools } from "./coding-work.ts";
import { inboxTools } from "./inbox.ts";
import { dashboardTools } from "./dashboard.ts";
import { reportTools } from "./reports.ts";
import { goalTools } from "./goals.ts";
import { noteTools } from "./notes.ts";
import { attachmentTools } from "./attachments.ts";

export const allTools: McpTool[] = [
  ...codingWorkTools,
  ...projectTools,
  ...taskTools,
  ...dashboardTools,
  ...reportTools,
  ...goalTools,
  ...noteTools,
  ...attachmentTools,
  ...inboxTools,
  ...workflowTools,
  ...orgTools,
];

export const toolsByName: Record<string, McpTool> = Object.fromEntries(
  allTools.map((t) => [t.name, t]),
);

export type { McpTool, ToolContext } from "./types.ts";

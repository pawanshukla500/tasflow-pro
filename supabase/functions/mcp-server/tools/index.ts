import type { McpTool } from "./types.ts";
import { taskTools } from "./tasks.ts";
import { workflowTools } from "./workflows.ts";
import { orgTools } from "./org.ts";
import { projectTools } from "./projects.ts";
import { codingWorkTools } from "./coding-work.ts";
import { inboxTools } from "./inbox.ts";

export const allTools: McpTool[] = [
  ...codingWorkTools,
  ...projectTools,
  ...taskTools,
  ...inboxTools,
  ...workflowTools,
  ...orgTools,
];

export const toolsByName: Record<string, McpTool> = Object.fromEntries(
  allTools.map((t) => [t.name, t]),
);

export type { McpTool, ToolContext } from "./types.ts";

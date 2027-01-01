// TaskFlow Pro MCP server — lets external AI clients (Claude, ChatGPT, …) connect
// in over Streamable HTTP and act on TaskFlow data as a specific user.
//
// Auth: a Personal Access Token (PAT) in the Authorization header. We resolve it
// to a user, mint a user-scoped Supabase session, and run every tool through RLS.
// MCP over HTTP is plain JSON-RPC 2.0, so we handle it directly (no SDK) to stay
// compatible with Deno's serverless runtime.

import { adminClient, getUserScopedSession, validatePat } from "../_shared/mcp-auth.ts";
import { allTools, toolsByName, type ToolContext } from "./tools/index.ts";
import {
  canUseToolForRole,
  resolveMcpAccessContext,
  roleInstructionsSummary,
} from "./tools/rbac.ts";

const PROTOCOL_VERSION = "2025-06-18";
const SERVER_INFO = { name: "taskflow-pro", version: "2.2.0", title: "TaskFlow Pro" };
const APP_URL = (Deno.env.get("APP_URL") || "https://task.youthnic.shop").replace(/\/$/, "");
const RESOURCE_METADATA_URL = `${APP_URL}/.well-known/oauth-protected-resource/mcp`;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, mcp-session-id, mcp-protocol-version",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version, www-authenticate",
};

interface JsonRpcMessage {
  jsonrpc: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}
function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

const TOOL_REQUIRED_SCOPE: Record<string, string> = {
  // Projects
  list_projects: "projects:read",
  get_project: "projects:read",
  get_project_overview: "projects:read",
  get_project_document: "projects:read",
  list_project_sections: "projects:read",
  lookup_entities: "projects:read",
  create_project: "projects:write",
  update_project: "projects:write",
  update_project_document: "projects:write",
  delete_project: "projects:write",
  create_project_section: "projects:write",
  // Inbox & Chat
  list_notifications: "inbox:read",
  list_conversations: "inbox:read",
  list_messages: "inbox:read",
  mark_notification_read: "inbox:write",
  mark_all_notifications_read: "inbox:write",
  send_message: "inbox:write",
  start_conversation: "inbox:write",
  mark_conversation_read: "inbox:write",
  delete_conversation: "inbox:write",
  delete_message: "inbox:write",
  // Workflows
  list_workflows: "workflows:read",
  get_workflow: "workflows:read",
  advance_workflow_stage: "workflows:write",
  // Tasks, Org, Notes, Goals, Reports, Coding Sync
  whoami: "tasks:read",
  list_departments: "tasks:read",
  list_team_members: "tasks:read",
  get_department_overview: "tasks:read",
  list_tasks: "tasks:read",
  list_project_tasks: "tasks:read",
  list_my_tasks: "tasks:read",
  get_task: "tasks:read",
  list_task_attachments: "tasks:read",
  get_dashboard: "tasks:read",
  get_board: "tasks:read",
  list_calendar: "tasks:read",
  get_report: "tasks:read",
  export_tasks_csv: "tasks:read",
  list_notes: "tasks:read",
  list_goals: "tasks:read",
  get_goal: "tasks:read",
  list_kras: "tasks:read",
  list_kpis: "tasks:read",
  create_task: "tasks:write",
  create_project_task: "tasks:write",
  update_task: "tasks:write",
  complete_task: "tasks:write",
  delete_task: "tasks:write",
  add_subtask: "tasks:write",
  toggle_subtask: "tasks:write",
  sync_coding_work: "tasks:write",
  add_task_attachment: "tasks:write",
  delete_task_attachment: "tasks:write",
  create_note: "tasks:write",
  update_note: "tasks:write",
  delete_note: "tasks:write",
  create_goal: "tasks:write",
  update_goal: "tasks:write",
  update_goal_progress: "tasks:write",
  delete_goal: "tasks:write",
  create_kra: "tasks:write",
  update_kra: "tasks:write",
  delete_kra: "tasks:write",
  create_kpi: "tasks:write",
  update_kpi: "tasks:write",
  delete_kpi: "tasks:write",
};

function hasScopeForTool(ctx: ToolContext, toolName: string): { ok: true } | { ok: false; required: string } {
  // PATs grant full user-scoped RLS permissions unless an explicit scope string is attached.
  if (ctx.authMethod !== "oauth" && !ctx.scope) return { ok: true };
  const required = TOOL_REQUIRED_SCOPE[toolName] ?? "tasks:write";
  const granted = new Set((ctx.scope || "").split(/[\s,]+/).filter(Boolean));
  if (granted.has(required)) return { ok: true };
  return { ok: false, required };
}

async function dispatch(msg: JsonRpcMessage, ctx: ToolContext): Promise<object | null> {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  switch (method) {
    case "initialize":
      return rpcResult(id, {
        protocolVersion: (params?.protocolVersion as string) || PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          `${roleInstructionsSummary(ctx.access)} ` +
          "Call whoami first if you need exact role, managed departments, or capability flags. " +
          "Each project has a unique project_id (UUID) and key (e.g. OPS). Use get_project_document to pull project brief/DOCX context, list_project_tasks to inspect accessible tasks inside a project, and create_project_task or create_task with project_id to add tasks. For coding sessions call sync_coding_work with project_name and task_title, then pass task_id and progress_note as work moves in_progress -> in_review -> done.",
      });

    case "notifications/initialized":
    case "notifications/cancelled":
      return null; // notifications get no response

    case "ping":
      return rpcResult(id, {});

    case "tools/list": {
      const visibleTools = allTools.filter(
        (t) => hasScopeForTool(ctx, t.name).ok && canUseToolForRole(ctx.access, t.name).ok,
      );
      return rpcResult(id, {
        tools: visibleTools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });
    }

    case "tools/call": {
      const name = String(params?.name || "");
      const tool = toolsByName[name];
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
      const scopeCheck = hasScopeForTool(ctx, name);
      if (!scopeCheck.ok) {
        return rpcResult(id, {
          content: [
            {
              type: "text",
              text: `Error: Insufficient OAuth scope for ${name}. Required scope: "${scopeCheck.required}".`,
            },
          ],
          isError: true,
        });
      }
      const roleCheck = canUseToolForRole(ctx.access, name);
      if (!roleCheck.ok) {
        return rpcResult(id, {
          content: [{ type: "text", text: `Error: ${roleCheck.message}` }],
          isError: true,
        });
      }
      const args = (params?.arguments as Record<string, unknown>) || {};
      try {
        const output = await tool.handler(ctx, args);
        return rpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
        });
      } catch (err) {
        // Tool execution errors are reported in-band per MCP spec.
        return rpcResult(id, {
          content: [{ type: "text", text: `Error: ${(err as Error).message}` }],
          isError: true,
        });
      }
    }

    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  if (req.method !== "POST" && req.method !== "GET") {
    return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
  }

  // Authenticate either an OAuth 2.1 token (ChatGPT / Claude / Grok / Bots) or a PAT
  // (Cursor / Claude Code / Antigravity / Codex). Check auth BEFORE returning 405 for GET
  // so OAuth MCP clients probing GET or POST without credentials ALWAYS receive RFC 9728
  // 401 + WWW-Authenticate resource_metadata discovery.
  const authHeader = req.headers.get("Authorization") || "";
  const rawToken = authHeader.replace(/^Bearer\s+/i, "").trim();
  const oauthChallenge = `Bearer resource_metadata="${RESOURCE_METADATA_URL}", scope="tasks:read tasks:write projects:read projects:write inbox:read inbox:write workflows:read workflows:write"`;

  if (!rawToken) {
    return jsonResponse(rpcError(null, -32001, "Missing access token"), 401, {
      "WWW-Authenticate": oauthChallenge,
    });
  }

  let ctx: ToolContext;
  try {
    const admin = adminClient();
    const pat = await validatePat(admin, rawToken);
    if (req.method === "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
    }
    const [{ client, accessToken }, access] = await Promise.all([
      getUserScopedSession(pat),
      resolveMcpAccessContext(admin, pat.userId, pat.organizationId),
    ]);
    ctx = {
      client,
      accessToken,
      userId: pat.userId,
      email: pat.email,
      organizationId: access.organizationId ?? pat.organizationId,
      access,
      authMethod: pat.authMethod,
      scope: pat.scope,
    };
  } catch (err) {
    return jsonResponse(rpcError(null, -32001, (err as Error).message), 401, {
      "WWW-Authenticate": oauthChallenge,
    });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(rpcError(null, -32700, "Parse error"), 400);
  }

  // Support both a single message and a JSON-RPC batch.
  if (Array.isArray(body)) {
    const responses = (await Promise.all(body.map((m) => dispatch(m as JsonRpcMessage, ctx))))
      .filter((r): r is object => r !== null);
    return responses.length === 0
      ? new Response(null, { status: 202, headers: corsHeaders })
      : jsonResponse(responses);
  }

  const response = await dispatch(body as JsonRpcMessage, ctx);
  return response === null
    ? new Response(null, { status: 202, headers: corsHeaders })
    : jsonResponse(response);
});

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...extraHeaders },
  });
}

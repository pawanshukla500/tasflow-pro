import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";
import { env } from "@/lib/env";

export interface McpToken {
  id: string;
  name: string;
  token_prefix: string;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export type McpOAuthProviderHint = "chatgpt" | "claude" | "grok" | "custom";

export interface McpOAuthConnection {
  id: string;
  client_id: string;
  client_name: string;
  provider_hint: McpOAuthProviderHint;
  token_prefix: string;
  scope: string;
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export interface McpOAuthEndpoints {
  serverUrl: string;
  issuer: string;
  protectedResourceMetadata: string;
  authServerMetadata: string;
  authorizeUrl: string;
  approveUrl: string;
  tokenUrl: string;
  registrationUrl: string;
  scopes: string[];
}

// `mcp_access_tokens` & `mcp_oauth_tokens` are managed by dedicated SQL migrations.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** Public URL AI clients point at. */
export function mcpServerUrl(): string {
  return `${env.supabaseUrl}/functions/v1/mcp-server`;
}

/** Standards-compliant MCP OAuth 2.1 endpoints (RFC 9728 / RFC 8414 / RFC 7591 / PKCE S256). */
export function mcpOAuthEndpoints(): McpOAuthEndpoints {
  const base = `${env.supabaseUrl}/functions/v1/mcp-oauth`;
  const appOrigin = (
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : env.appUrl || "https://task.youthnic.shop"
  ).replace(/\/$/, "");
  return {
    serverUrl: mcpServerUrl(),
    issuer: appOrigin,
    protectedResourceMetadata: `${base}/.well-known/oauth-protected-resource`,
    authServerMetadata: `${appOrigin}/.well-known/oauth-authorization-server`,
    authorizeUrl: `${appOrigin}/oauth/authorize`,
    approveUrl: `${base}/approve`,
    tokenUrl: `${base}/token`,
    registrationUrl: `${base}/register`,
    scopes: [
      "tasks:read",
      "tasks:write",
      "projects:read",
      "projects:write",
      "inbox:read",
      "inbox:write",
      "workflows:read",
      "workflows:write",
    ],
  };
}

export const MCP_OAUTH_PROVIDERS: {
  id: Exclude<McpOAuthProviderHint, "custom">;
  name: string;
  vendor: string;
  badge: string;
  redirectExample: string;
  steps: string[];
}[] = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    vendor: "OpenAI Connectors (OAuth 2.1 + PKCE)",
    badge: "OAuth 2.1",
    redirectExample: "https://chatgpt.com/connector_platform_oauth_redirect",
    steps: [
      "Open ChatGPT, go to Settings, then Apps & Connectors, and create a custom MCP connector.",
      "Paste the MCP Server URL below and select Authentication: OAuth.",
      "ChatGPT auto-discovers /.well-known/oauth-protected-resource, registers via DCR, and opens TaskFlow Pro's consent screen.",
      "Sign in and approve scopes so ChatGPT accesses your P0 to P3 projects, issues, and inbox under your RLS role.",
    ],
  },
  {
    id: "claude",
    name: "Claude",
    vendor: "Claude.ai & Claude Desktop Connectors (OAuth 2.1)",
    badge: "OAuth 2.1",
    redirectExample: "https://claude.ai/api/mcp/auth_callback",
    steps: [
      "Open Claude, go to Settings, then Connectors, and add a custom connector.",
      "Enter Name: TaskFlow Pro and paste the MCP Server URL.",
      "Click Connect so Claude runs Dynamic Client Registration with PKCE S256 and opens TaskFlow Pro OAuth consent.",
      "Approve access to manage projects, P0 to P3 tasks, and inbox items directly inside Claude.",
    ],
  },
  {
    id: "grok",
    name: "Grok",
    vendor: "xAI Grok Remote MCP Connector (OAuth 2.1)",
    badge: "OAuth 2.1",
    redirectExample: "https://grok.com/oauth/callback",
    steps: [
      "Open Grok, go to Integrations or Remote MCP Tools, and add a server.",
      "Paste the MCP Server URL and choose OAuth 2.1 (Auto-discovery / PKCE S256).",
      "Complete sign-in on TaskFlow Pro's /oauth/authorize consent screen.",
      "Use Grok to inspect P0 project overviews, active work, and create or update tasks.",
    ],
  },
];

export const MCP_CATALOG_TOOLS = [
  { group: "Coding Agents", name: "sync_coding_work", desc: "Find/create project + assigned task and append progress notes" },
  { group: "Projects (P0 to P3)", name: "list_projects", desc: "List active projects with Project ID, key, and optional P0/P1/P2/P3 filter" },
  { group: "Projects (P0 to P3)", name: "get_project_document", desc: "Pull full DOCX/Markdown project brief, workstreams, members & tasks by Project ID" },
  { group: "Projects (P0 to P3)", name: "update_project_document", desc: "Update project charter, priority tier (P0 to P3), lifecycle status, or dates" },
  { group: "Projects (P0 to P3)", name: "get_project_overview", desc: "Fetch project health, Working Now tasks, blockers & P0 to P3 breakdown" },
  { group: "Projects (P0 to P3)", name: "list_project_tasks", desc: "List all tasks under a project by Project ID or project key" },
  { group: "Projects (P0 to P3)", name: "create_project_task", desc: "Create a task directly inside a project using its Project ID" },
  { group: "Projects (P0 to P3)", name: "create_project", desc: "Create a new project space with tier, key, icon & default view" },
  { group: "Projects (P0 to P3)", name: "delete_project", desc: "Permanently delete a project (optionally removing or unlinking its tasks)" },
  { group: "Projects (P0 to P3)", name: "list_project_sections", desc: "List workstream sections / milestones inside a project" },
  { group: "Tasks & Issues", name: "list_tasks", desc: "Query tasks by status, priority (P0 to P3), project ID, or department" },
  { group: "Tasks & Issues", name: "list_my_tasks", desc: "List open issues assigned to the connected user" },
  { group: "Tasks & Issues", name: "create_task", desc: "Create an issue assigned to you or teammates with dependencies" },
  { group: "Tasks & Issues", name: "update_task", desc: "Update status, priority, dates, project, or dependencies" },
  { group: "Tasks & Issues", name: "add_subtask", desc: "Add a checklist sub-issue under a parent task" },
  { group: "Unified Inbox", name: "list_notifications", desc: "Read unread in-app alerts and mentions" },
  { group: "Unified Inbox", name: "list_conversations", desc: "List team chat conversations and send updates" },
  { group: "Workflows", name: "list_workflows", desc: "Inspect cross-team multi-stage workflows" },
  { group: "Workflows", name: "advance_workflow_stage", desc: "Move a workflow to the next approval stage" },
] as const;

/** Copy-paste MCP configs for coding agents (Bearer PAT). Pass a live token only in the browser after minting. */
export function mcpClientSnippets(url: string, token = "YOUR_TOKEN") {
  const bearer = `Bearer ${token}`;
  const cursor = {
    mcpServers: {
      "taskflow-pro": {
        url,
        headers: { Authorization: bearer },
      },
    },
  };
  const claudeCodeJson = {
    mcpServers: {
      "taskflow-pro": {
        type: "http",
        url,
        headers: { Authorization: bearer },
      },
    },
  };
  const antigravity = {
    mcpServers: {
      "taskflow-pro": {
        serverUrl: url,
        headers: { Authorization: bearer },
      },
    },
  };
  const vscode = {
    servers: {
      "taskflow-pro": {
        type: "http",
        url,
        headers: { Authorization: bearer },
      },
    },
  };
  const claudeDesktopUnix = {
    mcpServers: {
      "taskflow-pro": {
        command: "npx",
        args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
        env: { AUTH_HEADER: bearer },
      },
    },
  };
  const claudeDesktopWindows = {
    mcpServers: {
      "taskflow-pro": {
        command: "cmd",
        args: ["/c", "npx", "-y", "mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
        env: { AUTH_HEADER: bearer },
      },
    },
  };
  return {
    cursor: JSON.stringify(cursor, null, 2),
    claudeCodeCli: `claude mcp add --transport http taskflow-pro ${url} --header "Authorization: ${bearer}"`,
    claudeCodeJson: JSON.stringify(claudeCodeJson, null, 2),
    antigravity: JSON.stringify(antigravity, null, 2),
    codexCli: `codex mcp add taskflow-pro --url ${url} --bearer-token-env-var TASKFLOW_MCP_TOKEN`,
    vscode: JSON.stringify(vscode, null, 2),
    claudeDesktopUnix: JSON.stringify(claudeDesktopUnix, null, 2),
    claudeDesktopWindows: JSON.stringify(claudeDesktopWindows, null, 2),
    agentRule: [
      "You are connected to TaskFlow Pro as this user (the MCP token is their account; RLS applies).",
      "At the start of any coding session call sync_coding_work with project_name (repo or product) and a clear task_title. That finds or creates the TaskFlow project and a task assigned to the connected user.",
      "Keep that same task updated: pass task_id from the first response, plus progress_note (what changed, PR link). Use status in_progress, then in_review when a PR is open, done when finished.",
      "Do not create unassigned tasks. create_task assigns the connected user unless assignee_ids is set.",
      "Git commits, documentation files, pull requests, and GitHub Actions stay in this coding tool (git / gh). TaskFlow cannot merge PRs or run CI.",
    ].join("\n"),
  };
}

/** List the current user's active (non-revoked) MCP tokens. Never returns the hash. */
export async function listMcpTokens(): Promise<McpToken[]> {
  const { data, error } = await db
    .from("mcp_access_tokens")
    .select("id, name, token_prefix, last_used_at, expires_at, created_at")
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) {
    if (/does not exist|42P01|PGRST205|schema cache/i.test(error.message)) return [];
    throw new Error(error.message);
  }
  return (data as McpToken[]) || [];
}

/** List active OAuth 2.1 connections (ChatGPT / Claude / Grok). Graceful fallback if unmigrated. */
export async function listMcpOAuthConnections(): Promise<{
  connections: McpOAuthConnection[];
  schemaReady: boolean;
}> {
  const { data, error } = await db
    .from("mcp_oauth_tokens")
    .select("id, client_id, client_name, provider_hint, token_prefix, scope, expires_at, last_used_at, created_at")
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) {
    if (/does not exist|42P01|PGRST205|schema cache/i.test(error.message)) {
      return { connections: [], schemaReady: false };
    }
    throw new Error(error.message);
  }
  return { connections: (data as McpOAuthConnection[]) || [], schemaReady: true };
}

/** Revoke an OAuth 2.1 connection immediately. */
export async function revokeMcpOAuthConnection(id: string): Promise<void> {
  const { error } = await db
    .from("mcp_oauth_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/** Approve an OAuth 2.1 PKCE consent request via the mcp-oauth Edge Function. */
export async function approveMcpOAuthConsent(params: {
  client_id: string;
  client_name?: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
}): Promise<{ code: string; redirect_url: string }> {
  const { data: sessionData } = await supabase.auth.getSession();
  const jwt = sessionData?.session?.access_token;
  if (!jwt) throw new Error("Sign in to approve OAuth access");

  const endpoints = mcpOAuthEndpoints();
  const res = await fetch(endpoints.approveUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${jwt}`,
      apikey: env.supabaseAnonKey,
    },
    body: JSON.stringify(params),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error_description || payload.error || `OAuth approval failed (${res.status})`);
  }
  return payload as { code: string; redirect_url: string };
}

/** Issue a new PAT for coding agents. The raw value is returned ONCE. */
export async function issueMcpToken(
  name: string,
  expiresInDays: number,
): Promise<{ token: string; record: McpToken }> {
  return invokeEdgeFunction("issue-mcp-token", {
    body: { name, expiresInDays },
  });
}

/** Revoke a PAT (soft-delete via revoked_at). */
export async function revokeMcpToken(id: string): Promise<void> {
  const { error } = await db
    .from("mcp_access_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

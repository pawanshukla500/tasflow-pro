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
export type McpBotProviderId = "hermes" | "openbot" | "n8n" | "custom_bot";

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
  directSupabaseUrl: string;
  issuer: string;
  protectedResourceMetadata: string;
  authServerMetadata: string;
  authorizeUrl: string;
  approveUrl: string;
  tokenUrl: string;
  registrationUrl: string;
  revocationUrl: string;
  scopes: string[];
}

// `mcp_access_tokens` & `mcp_oauth_tokens` are managed by dedicated SQL migrations.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const CANONICAL_HTTPS_ORIGIN = "https://task.youthnic.shop";

function readConfiguredAppUrl(): string {
  if (typeof window !== "undefined") {
    const runtime = window.__RUNTIME_ENV__?.VITE_APP_URL?.trim();
    if (runtime) return runtime;
  }
  return (import.meta.env.VITE_APP_URL as string | undefined)?.trim() ?? "";
}

/**
 * Canonical HTTPS app origin used for public MCP & OAuth URLs.
 * Uses only an explicitly configured HTTPS `VITE_APP_URL` (never arbitrary preview/Cloud Run
 * hostnames from `window.location.origin`), falling back to `https://task.youthnic.shop` so
 * copied snippets and instructions always reference the same canonical HTTPS endpoint.
 */
export function mcpCanonicalOrigin(): string {
  const configured = readConfiguredAppUrl().replace(/\/$/, "");
  if (/^https:\/\//i.test(configured)) return configured;
  return CANONICAL_HTTPS_ORIGIN;
}

/** Ensure static step copy always reflects the active canonical HTTPS MCP origin. */
export function resolveMcpCopy(text: string, origin = mcpCanonicalOrigin()): string {
  if (origin === CANONICAL_HTTPS_ORIGIN) return text;
  return text.split(CANONICAL_HTTPS_ORIGIN).join(origin);
}

/** Public branded HTTPS MCP URL (e.g. `https://task.youthnic.shop/mcp`). */
export function mcpServerUrl(): string {
  return `${mcpCanonicalOrigin()}/mcp`;
}

/** Same-origin probe URL used by the UI's "Test MCP endpoint" button on both prod and localhost. */
export function mcpProbeUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin.replace(/\/$/, "")}/mcp`;
  }
  return mcpServerUrl();
}

/** Direct Supabase Edge Function fallback URL (proxied behind `/mcp`). */
export function mcpDirectSupabaseUrl(): string {
  return `${env.supabaseUrl.replace(/\/$/, "")}/functions/v1/mcp-server`;
}

/** Standards-compliant MCP OAuth 2.1 endpoints (RFC 9728 / RFC 8414 / RFC 7591 / PKCE S256). */
export function mcpOAuthEndpoints(): McpOAuthEndpoints {
  const origin = mcpCanonicalOrigin();
  const sameOriginApprove =
    typeof window !== "undefined" && window.location?.origin
      ? `${window.location.origin.replace(/\/$/, "")}/oauth/approve`
      : `${origin}/oauth/approve`;

  return {
    serverUrl: `${origin}/mcp`,
    directSupabaseUrl: mcpDirectSupabaseUrl(),
    issuer: origin,
    protectedResourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp`,
    authServerMetadata: `${origin}/.well-known/oauth-authorization-server`,
    authorizeUrl: `${origin}/oauth/authorize`,
    approveUrl: sameOriginApprove,
    tokenUrl: `${origin}/oauth/token`,
    registrationUrl: `${origin}/oauth/register`,
    revocationUrl: `${origin}/oauth/revoke`,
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
      "Paste https://task.youthnic.shop/mcp and select Authentication: OAuth.",
      "ChatGPT auto-discovers /.well-known/oauth-protected-resource/mcp, registers via DCR, and opens the compact consent card.",
      "Approve once so ChatGPT accesses your P0 to P3 projects, project docs, tasks, and inbox under your RLS role.",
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
      "Enter Name: TaskFlow Pro and paste https://task.youthnic.shop/mcp.",
      "Click Connect so Claude runs Dynamic Client Registration with PKCE S256 and opens TaskFlow Pro consent.",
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
      "Paste https://task.youthnic.shop/mcp and choose OAuth 2.1 (Auto-discovery / PKCE S256).",
      "Complete sign-in on TaskFlow Pro's compact /oauth/authorize consent screen.",
      "Use Grok to inspect P0 project docs, list tasks under a project, and create or update tasks.",
    ],
  },
];

export const MCP_BOT_CONNECTORS: {
  id: McpBotProviderId;
  name: string;
  brand: "hermes" | "openbot" | "n8n" | "bot";
  tagline: string;
  authMode: string;
  defaultTokenName: string;
  redirectExample: string;
  steps: string[];
}[] = [
  {
    id: "hermes",
    name: "Hermes Agent",
    brand: "hermes",
    tagline: "Nous Research autonomous agent via Streamable HTTP MCP",
    authMode: "Bearer PAT or OAuth 2.1",
    defaultTokenName: "Hermes Agent Bot",
    redirectExample: "http://localhost:8765/oauth/callback",
    steps: [
      "Mint a Bearer token below (or let Hermes run OAuth 2.1 auto-discovery against https://task.youthnic.shop/mcp).",
      "Add the taskflow_pro block to ~/.hermes/config.yaml under mcp_servers.",
      "Ask Hermes to call get_project_document, list_project_tasks, or create_project_task using any Project ID.",
    ],
  },
  {
    id: "openbot",
    name: "OpenBot / OpenClaw",
    brand: "openbot",
    tagline: "Autonomous assistant bots (OpenBot, OpenClaw, Telegram/WhatsApp bots)",
    authMode: "Bearer PAT or OAuth 2.1",
    defaultTokenName: "OpenBot Assistant",
    redirectExample: "http://localhost:18789/oauth/callback",
    steps: [
      "Generate a dedicated Bot Bearer Token below so every bot action is auditable under your RLS role.",
      "Paste the JSON block into openclaw.json / openbot mcpServers configuration.",
      "Pass a project_id (from any project header) so your bot can read project docs and create/update tasks.",
    ],
  },
  {
    id: "n8n",
    name: "n8n & Workflow Bots",
    brand: "n8n",
    tagline: "No-code automations, Slack/Discord/WhatsApp bots & scheduled agents",
    authMode: "Streamable HTTP + Header Auth",
    defaultTokenName: "n8n Workflow Bot",
    redirectExample: "https://n8n.example.com/rest/oauth2-credential/callback",
    steps: [
      "Add an MCP Client Tool node in n8n and select Server Transport: HTTP Streamable.",
      "Set Endpoint URL to https://task.youthnic.shop/mcp and Authentication to Header Auth.",
      "Set Header Name to Authorization and Value to Bearer YOUR_TOKEN.",
    ],
  },
  {
    id: "custom_bot",
    name: "Any Custom Bot / SDK",
    brand: "bot",
    tagline: "Python, Node.js, Go, Telegram, Discord, Slack, or any HTTP agent",
    authMode: "JSON-RPC 2.0 HTTPS / OAuth DCR",
    defaultTokenName: "Custom Automation Bot",
    redirectExample: "https://bot.example.com/oauth/callback",
    steps: [
      "Send JSON-RPC 2.0 POST requests directly to https://task.youthnic.shop/mcp with Authorization: Bearer YOUR_TOKEN.",
      "Or connect via standard OAuth 2.1 Dynamic Client Registration (POST https://task.youthnic.shop/oauth/register) + PKCE S256.",
      "Call tools/list to discover all TaskFlow Pro tools and tools/call to read project docs or create tasks.",
    ],
  },
];

export const MCP_CATALOG_TOOLS = [
  { group: "Identity & Roles", name: "whoami", desc: "Inspect your profile, resolved RBAC tier, managed departments, and capabilities", roleAccess: "All roles" },
  { group: "Identity & Roles", name: "list_departments", desc: "List departments visible under your role (Admin: all, Manager: managed, Member: own)", roleAccess: "Role scoped" },
  { group: "Identity & Roles", name: "list_team_members", desc: "List people in scope (Admin: org, Manager: managed department, Member: self only)", roleAccess: "Role scoped" },
  { group: "Identity & Roles", name: "get_department_overview", desc: "Department-wise workload, per-person standing, overdue/blocked counts, and active projects", roleAccess: "Admin / Manager" },
  { group: "Coding Agents", name: "sync_coding_work", desc: "Find/create role-scoped project + assigned task and append progress notes", roleAccess: "Role scoped" },
  { group: "Projects (P0 to P3)", name: "list_projects", desc: "List accessible projects with Project ID, key, and optional P0/P1/P2/P3 filter", roleAccess: "Role scoped" },
  { group: "Projects (P0 to P3)", name: "get_project_document", desc: "Pull DOCX/Markdown project brief, workstreams & role-filtered tasks by Project ID", roleAccess: "Role scoped" },
  { group: "Projects (P0 to P3)", name: "update_project_document", desc: "Update project charter, priority tier (P0 to P3), lifecycle status, or dates", roleAccess: "Admin / Manager / Creator" },
  { group: "Projects (P0 to P3)", name: "get_project_overview", desc: "Fetch project health, Working Now tasks, blockers & P0 to P3 breakdown", roleAccess: "Role scoped" },
  { group: "Projects (P0 to P3)", name: "list_project_tasks", desc: "List accessible tasks under a project (includes assignees and assigned_by)", roleAccess: "Role scoped" },
  { group: "Projects (P0 to P3)", name: "create_project_task", desc: "Create a task directly inside an accessible project using its Project ID", roleAccess: "Role scoped" },
  { group: "Projects (P0 to P3)", name: "create_project", desc: "Create a new project space with tier, key, icon & default view", roleAccess: "Admin / Manager" },
  { group: "Projects (P0 to P3)", name: "delete_project", desc: "Permanently delete a project (creator or Admin/Managing Director only)", roleAccess: "Admin / Creator" },
  { group: "Projects (P0 to P3)", name: "list_project_sections", desc: "List workstream sections / milestones inside an accessible project", roleAccess: "Role scoped" },
  { group: "Tasks & Issues", name: "list_tasks", desc: "Query tasks by status, priority (P0 to P3), project ID, or department with assigned_by", roleAccess: "Role scoped" },
  { group: "Tasks & Issues", name: "list_my_tasks", desc: "List open issues assigned to the connected user", roleAccess: "Personal" },
  { group: "Tasks & Issues", name: "create_task", desc: "Create a task with role-checked department & assignee boundaries", roleAccess: "Role scoped" },
  { group: "Tasks & Issues", name: "update_task", desc: "Update status or metadata (respects creator, manager & review rules)", roleAccess: "Role scoped" },
  { group: "Tasks & Issues", name: "add_subtask", desc: "Add a checklist sub-issue under an accessible parent task", roleAccess: "Role scoped" },
  { group: "Dashboard & Reports", name: "get_dashboard", desc: "Role-scoped home dashboard summary (open, overdue, due today, by status)", roleAccess: "Role scoped" },
  { group: "Dashboard & Reports", name: "get_board", desc: "Role-scoped Kanban board columns (To Do, In Progress, Pending Review, Done, Blocked)", roleAccess: "Role scoped" },
  { group: "Dashboard & Reports", name: "get_report", desc: "Task analytics grouped by status, department, priority, or assignee within your role", roleAccess: "Role scoped" },
  { group: "Dashboard & Reports", name: "export_tasks_csv", desc: "Export visible tasks in your role scope as CSV", roleAccess: "Role scoped" },
  { group: "Goals & Notes", name: "list_goals", desc: "Inspect visible org or department goals (mutations restricted to Admin / Manager)", roleAccess: "Role scoped" },
  { group: "Goals & Notes", name: "list_kras", desc: "List KRAs and KPIs (Admin: org, Manager: department team, Member: own only)", roleAccess: "Role scoped" },
  { group: "Goals & Notes", name: "list_notes", desc: "Manage your personal scratch notes", roleAccess: "Personal" },
  { group: "Unified Inbox", name: "list_notifications", desc: "Read your own unread in-app alerts and mentions", roleAccess: "Personal" },
  { group: "Unified Inbox", name: "list_conversations", desc: "List your team chat conversations and send updates", roleAccess: "Participant" },
  { group: "Workflows", name: "list_workflows", desc: "Inspect workflows visible under your role", roleAccess: "Role scoped" },
  { group: "Workflows", name: "advance_workflow_stage", desc: "Move a workflow to the next approval stage when permitted", roleAccess: "Role scoped" },
] as const;

/** Copy-paste MCP configs for bots & autonomous agents (Hermes, OpenBot/OpenClaw, n8n, any custom bot). */
export function mcpBotSnippets(url: string, token = "YOUR_TOKEN") {
  const bearer = `Bearer ${token}`;

  const hermesYaml = [
    "mcp_servers:",
    "  taskflow_pro:",
    `    url: "${url}"`,
    "    transport: streamable_http",
    "    headers:",
    `      Authorization: "${bearer}"`,
  ].join("\n");

  const openbotJson = JSON.stringify(
    {
      mcpServers: {
        "taskflow-pro": {
          transport: "http",
          url,
          headers: {
            Authorization: bearer,
          },
        },
      },
    },
    null,
    2,
  );

  const n8nConfig = JSON.stringify(
    {
      node: "MCP Client Tool",
      transport: "httpStreamable",
      endpointUrl: url,
      authentication: "headerAuth",
      headers: {
        Authorization: bearer,
      },
    },
    null,
    2,
  );

  const customBotCurl = [
    `curl -X POST "${url}" \\`,
    `  -H "Authorization: ${bearer}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_projects","arguments":{}}}'`,
  ].join("\n");

  const customBotJs = [
    `const res = await fetch("${url}", {`,
    `  method: "POST",`,
    `  headers: {`,
    `    "Authorization": "${bearer}",`,
    `    "Content-Type": "application/json",`,
    `  },`,
    `  body: JSON.stringify({`,
    `    jsonrpc: "2.0",`,
    `    id: 1,`,
    `    method: "tools/call",`,
    `    params: { name: "get_project_document", arguments: { project_id: "PROJECT_UUID" } },`,
    `  }),`,
    `});`,
    `const data = await res.json();`,
  ].join("\n");

  const oauthRegisterCurl = [
    `curl -X POST "${url.replace(/\/mcp$/, "/oauth/register")}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"client_name":"My Custom Bot","redirect_uris":["https://my-bot.example.com/oauth/callback"]}'`,
  ].join("\n");

  return {
    hermesYaml,
    openbotJson,
    n8nConfig,
    customBotCurl,
    customBotJs,
    oauthRegisterCurl,
  };
}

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

/** List active OAuth 2.1 connections (ChatGPT / Claude / Grok / Bots). Graceful fallback if unmigrated. */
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

/** Approve an OAuth 2.1 PKCE consent request via `/oauth/approve` (or Supabase fallback). */
export async function approveMcpOAuthConsent(params: {
  client_id: string;
  client_name?: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}): Promise<{ code: string; redirect_url: string }> {
  const { data: sessionData } = await supabase.auth.getSession();
  const jwt = sessionData?.session?.access_token;
  if (!jwt) throw new Error("Sign in to approve OAuth access");

  const endpoints = mcpOAuthEndpoints();
  const directApprove = `${env.supabaseUrl.replace(/\/$/, "")}/functions/v1/mcp-oauth/approve`;

  const sendApprove = async (targetUrl: string) =>
    fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwt}`,
        apikey: env.supabaseAnonKey,
      },
      body: JSON.stringify(params),
    });

  let res = await sendApprove(endpoints.approveUrl);
  if (res.status === 404 && endpoints.approveUrl !== directApprove) {
    res = await sendApprove(directApprove);
  }
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error_description || payload.error || `OAuth approval failed (${res.status})`);
  }
  return payload as { code: string; redirect_url: string };
}

/** Issue a new PAT for coding agents or bots. The raw value is returned ONCE. */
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

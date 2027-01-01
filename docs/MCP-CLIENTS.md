# Connect AI Assistants, Coding Agents, and Bots via MCP

TaskFlow Pro exposes a branded **Streamable HTTP MCP** endpoint over HTTPS:

`https://task.youthnic.shop/mcp`

Every request runs under your signed-in TaskFlow role (Row Level Security), whether you authenticate via **OAuth 2.1 + PKCE** (ChatGPT, Claude, Grok) or a **Bearer Personal Access Token** (Cursor, Claude Code, Antigravity, Hermes Agent, OpenBot / OpenClaw, n8n, or any custom bot).

## Branded HTTPS Endpoints

| Endpoint | Purpose |
| --- | --- |
| `https://task.youthnic.shop/mcp` | Streamable HTTP JSON-RPC 2.0 MCP server |
| `https://task.youthnic.shop/.well-known/oauth-protected-resource/mcp` | RFC 9728 Protected Resource Metadata |
| `https://task.youthnic.shop/.well-known/oauth-authorization-server` | RFC 8414 OAuth 2.1 Authorization Server Metadata |
| `https://task.youthnic.shop/oauth/authorize` | Compact animated OAuth 2.1 + PKCE Consent Screen |
| `https://task.youthnic.shop/oauth/register` | RFC 7591 Dynamic Client Registration |
| `https://task.youthnic.shop/oauth/token` | OAuth 2.1 Token Exchange (`authorization_code`, `refresh_token`) |
| `https://task.youthnic.shop/oauth/revoke` | OAuth 2.1 Token Revocation |

## 1. AI Assistants (OAuth 2.1 + PKCE)

In **ChatGPT**, **Claude**, or **Grok**, add a Remote MCP Connector pointing to:

`https://task.youthnic.shop/mcp`

The client automatically discovers the metadata endpoints, registers via `/oauth/register`, and opens the compact TaskFlow Pro consent card at `/oauth/authorize`.

## 2. Bots (Hermes Agent, OpenBot / OpenClaw, n8n, Custom Bots)

Mint a scoped Bot Token in **MCP & Integrations → Bots** (never commit tokens to git).

### Hermes Agent (`~/.hermes/config.yaml`)

```yaml
mcp_servers:
  taskflow_pro:
    url: "https://task.youthnic.shop/mcp"
    headers:
      Authorization: "Bearer YOUR_TOKEN"
    timeout: 60
```

### OpenBot / OpenClaw (`~/.openclaw/mcp.json`)

```json
{
  "mcpServers": {
    "taskflow-pro": {
      "transport": "streamable-http",
      "url": "https://task.youthnic.shop/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

### Any Custom Bot (JSON-RPC 2.0 over HTTPS)

```bash
curl -X POST "https://task.youthnic.shop/mcp" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## 3. Coding Agents (Bearer Token)

### Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "taskflow-pro": {
      "url": "https://task.youthnic.shop/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

### Claude Code

```bash
claude mcp add --transport http taskflow-pro \
  https://task.youthnic.shop/mcp \
  --header "Authorization: Bearer YOUR_TOKEN"
```

### Google Antigravity (`~/.gemini/config/mcp_config.json`)

Antigravity expects **`serverUrl`** instead of `url`:

```json
{
  "mcpServers": {
    "taskflow-pro": {
      "serverUrl": "https://task.youthnic.shop/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

## Key MCP Tools

- `sync_coding_work` — find or create a project and keep your active task in sync
- `list_projects`, `get_project_overview`, `get_project_document`, `update_project_document`
- `list_project_tasks`, `create_project_task`, `create_task`, `update_task`, `complete_task`
- `whoami`, `list_my_tasks`, `get_dashboard`, `get_board`, `list_workflows`, `advance_workflow_stage`

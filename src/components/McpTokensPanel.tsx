import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  Copy,
  Check,
  Trash2,
  Plus,
  KeyRound,
  ShieldCheck,
  Terminal,
  Wrench,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  RefreshCw,
  Bot,
  Globe,
} from "lucide-react";
import { AiBrandIcon, resolveAiBrandFromHint } from "@/components/AiBrandIcon";
import {
  type McpBotProviderId,
  type McpOAuthConnection,
  type McpToken,
  issueMcpToken,
  listMcpOAuthConnections,
  listMcpTokens,
  MCP_BOT_CONNECTORS,
  MCP_CATALOG_TOOLS,
  MCP_OAUTH_PROVIDERS,
  mcpBotSnippets,
  mcpClientSnippets,
  mcpOAuthEndpoints,
  mcpProbeUrl,
  mcpServerUrl,
  resolveMcpCopy,
  revokeMcpOAuthConnection,
  revokeMcpToken,
} from "@/lib/mcpTokens";
import { cn } from "@/lib/utils";

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 px-2.5 text-xs shrink-0 cursor-pointer"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("Could not copy to clipboard");
        }
      }}
    >
      {copied ? <Check className="h-3 w-3 mr-1 text-success" /> : <Copy className="h-3 w-3 mr-1" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

function ConfigBlock({ title, value }: { title: string; value: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-foreground">{title}</p>
        <CopyButton value={value} label="Copy" />
      </div>
      <pre className="p-3 rounded-md bg-muted/70 border border-border/70 overflow-x-auto text-[11px] font-mono leading-relaxed whitespace-pre-wrap text-foreground/90">
        {value}
      </pre>
    </div>
  );
}

interface McpTokensPanelProps {
  previewMode?: boolean;
}

const PREVIEW_OAUTH_CONNECTIONS: McpOAuthConnection[] = [
  {
    id: "preview-oauth-claude",
    client_id: "tfp_cli_claude_connector",
    client_name: "Claude (Anthropic Connector)",
    provider_hint: "claude",
    token_prefix: "tfp_oauth_9c4e",
    scope: "tasks:read tasks:write projects:read projects:write inbox:read",
    expires_at: new Date(Date.now() + 20 * 3600_000).toISOString(),
    last_used_at: new Date(Date.now() - 18 * 60_000).toISOString(),
    created_at: new Date(Date.now() - 2 * 86400_000).toISOString(),
  },
  {
    id: "preview-oauth-chatgpt",
    client_id: "tfp_cli_chatgpt_connector",
    client_name: "ChatGPT Workspace Connector",
    provider_hint: "chatgpt",
    token_prefix: "tfp_oauth_3a71",
    scope: "tasks:read tasks:write projects:read projects:write",
    expires_at: new Date(Date.now() + 18 * 3600_000).toISOString(),
    last_used_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
    created_at: new Date(Date.now() - 4 * 86400_000).toISOString(),
  },
];

const PREVIEW_PATS: McpToken[] = [
  {
    id: "preview-pat-cursor",
    name: "Cursor IDE",
    token_prefix: "tfp_pat_a92c",
    last_used_at: new Date(Date.now() - 12 * 60_000).toISOString(),
    expires_at: new Date(Date.now() + 78 * 86400_000).toISOString(),
    created_at: new Date(Date.now() - 12 * 86400_000).toISOString(),
  },
  {
    id: "preview-pat-hermes",
    name: "Hermes Agent Bot",
    token_prefix: "tfp_pat_7b12",
    last_used_at: new Date(Date.now() - 45 * 60_000).toISOString(),
    expires_at: new Date(Date.now() + 85 * 86400_000).toISOString(),
    created_at: new Date(Date.now() - 5 * 86400_000).toISOString(),
  },
];

export function McpTokensPanel({ previewMode = false }: McpTokensPanelProps) {
  const navigate = useNavigate();
  const [section, setSection] = useState<"oauth" | "bots" | "coding" | "tools">("oauth");
  const [tokens, setTokens] = useState<McpToken[]>(previewMode ? PREVIEW_PATS : []);
  const [oauthConnections, setOauthConnections] = useState<McpOAuthConnection[]>(
    previewMode ? PREVIEW_OAUTH_CONNECTIONS : [],
  );
  const [oauthSchemaReady, setOauthSchemaReady] = useState(true);
  const [loading, setLoading] = useState(!previewMode);
  const [name, setName] = useState("Cursor");
  const [botTokenName, setBotTokenName] = useState("Hermes Agent Bot");
  const [expiry, setExpiry] = useState("90");
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [client, setClient] = useState("cursor");
  const [selectedOAuthProvider, setSelectedOAuthProvider] = useState<"chatgpt" | "claude" | "grok">("chatgpt");
  const [selectedBot, setSelectedBot] = useState<McpBotProviderId>("hermes");
  const [pingState, setPingState] = useState<"idle" | "checking" | "ok" | "error">("idle");
  const [pingDetail, setPingDetail] = useState("");

  const url = mcpServerUrl();
  const probeUrl = mcpProbeUrl();
  const endpoints = mcpOAuthEndpoints();
  const snippets = mcpClientSnippets(url, newToken || "YOUR_TOKEN");
  const botSnippets = mcpBotSnippets(url, newToken || "YOUR_TOKEN");

  const refresh = async () => {
    if (previewMode) return;
    setLoading(true);
    try {
      const [patList, oauthRes] = await Promise.all([
        listMcpTokens(),
        listMcpOAuthConnections(),
      ]);
      setTokens(patList);
      setOauthConnections(oauthRes.connections);
      setOauthSchemaReady(oauthRes.schemaReady);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load MCP connections");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewMode]);

  const handleMintToken = async (rawLabel: string) => {
    const label = rawLabel.trim();
    if (!label) {
      toast.error("Give the token a name (e.g. 'Hermes Agent Bot' or 'Cursor')");
      return;
    }
    if (previewMode) {
      const fake = `tfp_pat_preview_${Math.random().toString(16).slice(2, 18)}`;
      setNewToken(fake);
      setTokens((prev) => [
        {
          id: `preview-${Date.now()}`,
          name: label,
          token_prefix: fake.slice(0, 12),
          last_used_at: null,
          expires_at: new Date(Date.now() + Number(expiry) * 86400_000).toISOString(),
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
      toast.success(`Preview token generated for ${label}`);
      return;
    }
    setCreating(true);
    try {
      const days = Number(expiry);
      const { token } = await issueMcpToken(label, days);
      setNewToken(token);
      setExpiry("90");
      await refresh();
      toast.success("Token created. Copy it now because it will not be shown again.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create token");
    } finally {
      setCreating(false);
    }
  };

  const handleRevokePat = async (id: string, label: string) => {
    if (previewMode) {
      setTokens((prev) => prev.filter((t) => t.id !== id));
      toast.success(`Revoked "${label}"`);
      return;
    }
    if (!confirm(`Revoke "${label}"? Any bot or coding agent using it will lose access immediately.`)) return;
    try {
      await revokeMcpToken(id);
      await refresh();
      toast.success("Token revoked");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke token");
    }
  };

  const handleRevokeOAuth = async (id: string, label: string) => {
    if (previewMode) {
      setOauthConnections((prev) => prev.filter((c) => c.id !== id));
      toast.success(`Disconnected ${label}`);
      return;
    }
    if (!confirm(`Disconnect "${label}"? It will need to re-authorize via OAuth.`)) return;
    try {
      await revokeMcpOAuthConnection(id);
      await refresh();
      toast.success("OAuth connection revoked");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke OAuth connection");
    }
  };

  const handlePingServer = async () => {
    setPingState("checking");
    try {
      let res = await fetch(probeUrl, { method: "OPTIONS" });
      if (res.status === 404 && endpoints.directSupabaseUrl) {
        res = await fetch(endpoints.directSupabaseUrl, { method: "OPTIONS" });
      }
      if (res.ok || res.status === 204 || res.status === 200) {
        setPingState("ok");
        setPingDetail(`HTTP ${res.status}, Streamable HTTP ready`);
      } else {
        setPingState("error");
        setPingDetail(`HTTP ${res.status}`);
      }
    } catch (err) {
      setPingState("error");
      setPingDetail(err instanceof Error ? err.message : "Network error");
    }
  };

  const activeOAuthMeta =
    MCP_OAUTH_PROVIDERS.find((p) => p.id === selectedOAuthProvider) || MCP_OAUTH_PROVIDERS[0];
  const activeBotMeta =
    MCP_BOT_CONNECTORS.find((b) => b.id === selectedBot) || MCP_BOT_CONNECTORS[0];

  const openConsentPreview = (clientId: string, clientName: string, redirectExample: string) => {
    const params = new URLSearchParams({
      client_id: clientId,
      client_name: clientName,
      redirect_uri: redirectExample,
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      state: `preview_${clientId}`,
      scope: endpoints.scopes.join(" "),
      preview: "1",
    });
    navigate(`/oauth/authorize?${params.toString()}`);
  };

  return (
    <div className="space-y-5" data-testid="mcp-hub-panel">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="w-10 h-10 rounded-lg bg-primary/12 border border-primary/20 flex items-center justify-center shrink-0 text-primary">
            <AiBrandIcon brand="mcp" size={22} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15px] font-semibold text-foreground">
                MCP Integrations: AI Apps, Bots & Coding Agents
              </h2>
              <Badge variant="outline" className="text-[11px]">
                HTTPS Streamable MCP
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Connect <strong>ChatGPT, Claude, and Grok</strong> via OAuth 2.1, connect{" "}
              <strong>Hermes Agent, OpenBot, OpenClaw, n8n, or any custom bot</strong>, or connect coding agents via Bearer tokens.
            </p>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs shrink-0 self-start whitespace-nowrap cursor-pointer"
          onClick={() => void handlePingServer()}
          disabled={pingState === "checking"}
        >
          <RefreshCw className={cn("h-3 w-3 mr-1.5", pingState === "checking" && "animate-spin")} />
          {pingState === "ok"
            ? "Endpoint Live"
            : pingState === "checking"
              ? "Checking..."
              : "Test MCP endpoint"}
        </Button>
      </div>

      {pingDetail && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs",
            pingState === "ok"
              ? "border-success/30 bg-success/10 text-foreground"
              : "border-destructive/30 bg-destructive/10 text-destructive",
          )}
        >
          {pingState === "ok" ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
          ) : (
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          <code className="font-mono min-w-0 break-all">{url}</code>
          <span className="ml-auto text-muted-foreground">{pingDetail}</span>
        </div>
      )}

      {/* Branded HTTPS MCP Endpoint Strip */}
      <div className="huly-panel p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-primary" />
            <Label htmlFor="mcp-endpoint-url" className="text-xs font-medium text-foreground">
              HTTPS MCP Server URL
            </Label>
          </div>
          <span className="text-[11px] text-muted-foreground">
            Accepts OAuth 2.1 (<code className="font-mono">tfp_oauth_*</code>) & Bearer PAT (<code className="font-mono">tfp_pat_*</code>)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Input
            id="mcp-endpoint-url"
            data-testid="mcp-server-url-input"
            value={url}
            readOnly
            className="font-mono text-xs h-8 bg-background/60"
          />
          <CopyButton value={url} />
        </div>
      </div>

      {/* Mode Switcher: OAuth Apps | Bots & Agents | Coding Agents | Tools */}
      <Tabs
        value={section}
        onValueChange={(v) => setSection(v as "oauth" | "bots" | "coding" | "tools")}
      >
        <TabsList className="h-auto w-full justify-start bg-muted/60 p-1 rounded-lg gap-1 flex-wrap">
          <TabsTrigger value="oauth" className="text-xs gap-1.5 h-8 cursor-pointer" data-testid="mcp-tab-oauth">
            <ShieldCheck className="h-3.5 w-3.5" />
            OAuth apps (ChatGPT, Claude, Grok)
          </TabsTrigger>
          <TabsTrigger value="bots" className="text-xs gap-1.5 h-8 cursor-pointer" data-testid="mcp-tab-bots">
            <Bot className="h-3.5 w-3.5" />
            Bots (Hermes, OpenBot, Any Bot)
          </TabsTrigger>
          <TabsTrigger value="coding" className="text-xs gap-1.5 h-8 cursor-pointer" data-testid="mcp-tab-coding">
            <Terminal className="h-3.5 w-3.5" />
            Coding agents
          </TabsTrigger>
          <TabsTrigger value="tools" className="text-xs gap-1.5 h-8 cursor-pointer" data-testid="mcp-tab-tools">
            <Wrench className="h-3.5 w-3.5" />
            MCP tools ({MCP_CATALOG_TOOLS.length})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: OAUTH 2.1 FOR CHATGPT, CLAUDE, GROK */}
        <TabsContent value="oauth" className="space-y-4 pt-3">
          {!oauthSchemaReady && !previewMode && (
            <div className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/8 px-3 py-2 text-xs text-foreground">
              <Sparkles className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
              <span>
                OAuth 2.1 migration (<code className="font-mono">20261231140000_huly_tracker_and_mcp_oauth.sql</code>) and{" "}
                <code className="font-mono">mcp-oauth</code> Edge Function deploy automatically on merge to main.
              </span>
            </div>
          )}

          {/* 3-Card OAuth Provider Selector */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {MCP_OAUTH_PROVIDERS.map((provider) => {
              const selected = selectedOAuthProvider === provider.id;
              const isConnected = oauthConnections.some((c) => c.provider_hint === provider.id);
              return (
                <button
                  key={provider.id}
                  type="button"
                  aria-pressed={selected}
                  data-testid={`oauth-provider-${provider.id}`}
                  onClick={() => setSelectedOAuthProvider(provider.id)}
                  className={cn(
                    "huly-panel p-3.5 text-left transition-colors cursor-pointer space-y-2",
                    selected
                      ? "border-primary/60 ring-1 ring-primary/25 bg-primary/[0.04]"
                      : "hover:border-border/90",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="h-7 w-7 rounded-md bg-muted/70 border border-border/60 flex items-center justify-center shrink-0 text-foreground">
                        <AiBrandIcon brand={resolveAiBrandFromHint(provider.id)} size={16} />
                      </span>
                      <span className="text-[14px] font-semibold text-foreground truncate">{provider.name}</span>
                    </div>
                    <Badge
                      variant={isConnected ? "default" : "secondary"}
                      className={cn(
                        "text-[11px] font-medium shrink-0",
                        isConnected && "bg-success/15 text-success border border-success/30 hover:bg-success/15",
                      )}
                    >
                      {isConnected ? "Connected" : provider.badge}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">{provider.vendor}</p>
                </button>
              );
            })}
          </div>

          {/* Selected OAuth Provider Setup Guide & Branded Discovery Metadata */}
          <div className="huly-panel p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-8 w-8 rounded-md bg-muted/70 border border-border/60 flex items-center justify-center shrink-0 text-foreground">
                  <AiBrandIcon brand={resolveAiBrandFromHint(activeOAuthMeta.id)} size={18} />
                </span>
                <div>
                  <h3 className="text-[14px] font-semibold text-foreground">
                    Connect {activeOAuthMeta.name} via OAuth 2.1 + PKCE
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Auto-discovered from <code className="font-mono">{url}</code> via RFC 9728 / RFC 8414.
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs cursor-pointer"
                data-testid="preview-oauth-consent-btn"
                onClick={() =>
                  openConsentPreview(
                    `tfp_cli_${activeOAuthMeta.id}_connector`,
                    `${activeOAuthMeta.name} MCP Connector`,
                    activeOAuthMeta.redirectExample,
                  )
                }
              >
                <ExternalLink className="h-3 w-3 mr-1.5" />
                Preview Consent Card
              </Button>
            </div>

            <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-1.5">
              {activeOAuthMeta.steps.map((step, i) => (
                <li key={i}>{resolveMcpCopy(step, endpoints.issuer)}</li>
              ))}
            </ol>

            <div className="border-t border-border/60 divide-y divide-border/50 pt-1">
              {[
                {
                  label: "Protected resource metadata (RFC 9728)",
                  value: endpoints.protectedResourceMetadata,
                },
                {
                  label: "Authorization server metadata (RFC 8414)",
                  value: endpoints.authServerMetadata,
                },
                {
                  label: "Authorization endpoint (compact consent)",
                  value: endpoints.authorizeUrl,
                },
                {
                  label: "Token endpoint (PKCE S256)",
                  value: endpoints.tokenUrl,
                },
                {
                  label: "Dynamic registration (RFC 7591)",
                  value: endpoints.registrationUrl,
                },
              ].map((ep) => (
                <div key={ep.label} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-xs font-medium text-muted-foreground">{ep.label}</span>
                    <code className="block font-mono text-[11px] text-foreground break-all">{ep.value}</code>
                  </div>
                  <div className="shrink-0">
                    <CopyButton value={ep.value} label="Copy" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Authorized OAuth Connections */}
          <div className="space-y-2">
            <Label className="text-xs font-medium">Authorized OAuth Connections ({oauthConnections.length})</Label>
            {loading ? (
              <p className="text-xs text-muted-foreground">Loading OAuth connections…</p>
            ) : oauthConnections.length === 0 ? (
              <div className="huly-panel p-4 text-xs text-muted-foreground">
                No OAuth apps authorized yet. Connect ChatGPT, Claude, Grok, or a bot above to see active sessions here.
              </div>
            ) : (
              <div className="huly-panel divide-y divide-border/60 overflow-hidden">
                {oauthConnections.map((conn) => (
                  <div key={conn.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="h-6 w-6 rounded-md bg-muted/60 border border-border/60 flex items-center justify-center shrink-0 text-foreground">
                          <AiBrandIcon brand={resolveAiBrandFromHint(conn.client_name || conn.provider_hint)} size={14} />
                        </span>
                        <span className="h-2 w-2 rounded-full bg-success shrink-0" />
                        <p className="text-[13px] font-medium text-foreground truncate">{conn.client_name}</p>
                        <Badge variant="outline" className="text-[11px] capitalize">
                          {conn.provider_hint}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground mt-0.5">
                        <code className="font-mono text-foreground/80">{conn.token_prefix}…</code>
                        <span className="truncate">{conn.scope}</span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-destructive hover:text-destructive shrink-0 cursor-pointer"
                      onClick={() => void handleRevokeOAuth(conn.id, conn.client_name)}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1" />
                      Revoke
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        {/* TAB 2: UNIVERSAL BOT CONNECTORS (HERMES, OPENBOT / OPENCLAW, N8N, ANY CUSTOM BOT) */}
        <TabsContent value="bots" className="space-y-4 pt-3" data-testid="mcp-bots-panel">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {MCP_BOT_CONNECTORS.map((bot) => {
              const selected = selectedBot === bot.id;
              return (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={selected}
                  data-testid={`bot-connector-${bot.id}`}
                  onClick={() => {
                    setSelectedBot(bot.id);
                    setBotTokenName(bot.defaultTokenName);
                  }}
                  className={cn(
                    "huly-panel p-3 text-left transition-colors cursor-pointer space-y-1.5",
                    selected
                      ? "border-primary/60 ring-1 ring-primary/25 bg-primary/[0.04]"
                      : "hover:border-border/90",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-7 w-7 rounded-md bg-muted/70 border border-border/60 flex items-center justify-center shrink-0 text-foreground">
                      <AiBrandIcon brand={bot.brand} size={16} />
                    </span>
                    <span className="text-[13px] font-semibold text-foreground truncate">{bot.name}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2">
                    {bot.tagline}
                  </p>
                  <span className="inline-block rounded bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {bot.authMode}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selected Bot Setup & Live Config */}
          <div className="huly-panel p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-8 w-8 rounded-md bg-muted/70 border border-border/60 flex items-center justify-center shrink-0 text-foreground">
                  <AiBrandIcon brand={activeBotMeta.brand} size={18} />
                </span>
                <div>
                  <h3 className="text-[14px] font-semibold text-foreground">
                    Connect {activeBotMeta.name}
                  </h3>
                  <p className="text-xs text-muted-foreground">{activeBotMeta.tagline}</p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs cursor-pointer"
                data-testid="preview-bot-consent-btn"
                onClick={() =>
                  openConsentPreview(
                    `tfp_cli_${activeBotMeta.id}`,
                    activeBotMeta.name,
                    activeBotMeta.redirectExample,
                  )
                }
              >
                <ExternalLink className="h-3 w-3 mr-1.5" />
                Preview {activeBotMeta.name} Consent
              </Button>
            </div>

            <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-1">
              {activeBotMeta.steps.map((step, idx) => (
                <li key={idx}>{resolveMcpCopy(step, endpoints.issuer)}</li>
              ))}
            </ol>

            {selectedBot === "hermes" && (
              <ConfigBlock title="~/.hermes/config.yaml" value={botSnippets.hermesYaml} />
            )}
            {selectedBot === "openbot" && (
              <ConfigBlock title="openclaw.json / openbot mcpServers" value={botSnippets.openbotJson} />
            )}
            {selectedBot === "n8n" && (
              <ConfigBlock title="n8n MCP Client Tool (HTTP Streamable)" value={botSnippets.n8nConfig} />
            )}
            {selectedBot === "custom_bot" && (
              <div className="space-y-3">
                <ConfigBlock title="Direct HTTPS JSON-RPC 2.0 (cURL)" value={botSnippets.customBotCurl} />
                <ConfigBlock title="Node.js / TypeScript Bot (Fetch)" value={botSnippets.customBotJs} />
                <ConfigBlock title="OAuth 2.1 Dynamic Client Registration (for any bot)" value={botSnippets.oauthRegisterCurl} />
              </div>
            )}

            {/* Quick Bot Token Minter */}
            <div className="border-t border-border/60 pt-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2.5 items-end">
                <div className="space-y-1">
                  <Label htmlFor="mcp-bot-token-name" className="text-xs">
                    Bot token name
                  </Label>
                  <Input
                    id="mcp-bot-token-name"
                    value={botTokenName}
                    onChange={(e) => setBotTokenName(e.target.value)}
                    placeholder="e.g. Hermes Agent Bot, OpenBot, Ops Telegram Bot"
                    className="h-8 text-xs"
                    onKeyDown={(e) => e.key === "Enter" && void handleMintToken(botTokenName)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mcp-bot-token-expiry" className="text-xs">
                    Expires
                  </Label>
                  <Select value={expiry} onValueChange={setExpiry}>
                    <SelectTrigger id="mcp-bot-token-expiry" className="w-28 h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="7">7 days</SelectItem>
                      <SelectItem value="30">30 days</SelectItem>
                      <SelectItem value="90">90 days</SelectItem>
                      <SelectItem value="365">1 year</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  size="sm"
                  className="h-8 text-xs cursor-pointer"
                  onClick={() => void handleMintToken(botTokenName)}
                  disabled={creating}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {creating ? "Minting..." : "Mint Bot Token"}
                </Button>
              </div>
            </div>
          </div>

          {newToken && (
            <div className="rounded-lg border border-primary/40 bg-primary/8 p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-primary" />
                <p className="text-[13px] font-semibold text-foreground">Copy your Bot Bearer token now</p>
              </div>
              <p className="text-xs text-muted-foreground">
                Shown once. The bot configuration snippet above already includes this live token.
              </p>
              <div className="flex items-center gap-2">
                <Input value={newToken} readOnly className="font-mono text-xs h-8" />
                <CopyButton value={newToken} />
              </div>
              <Button variant="ghost" size="sm" className="h-7 text-xs cursor-pointer" onClick={() => setNewToken(null)}>
                Dismiss
              </Button>
            </div>
          )}
        </TabsContent>

        {/* TAB 3: BEARER PAT FOR CODING AGENTS */}
        <TabsContent value="coding" className="space-y-4 pt-3">
          <Tabs
            value={client}
            onValueChange={(v) => {
              setClient(v);
              const names: Record<string, string> = {
                cursor: "Cursor",
                claude: "Claude Code",
                antigravity: "Antigravity",
                codex: "OpenAI Codex",
                vscode: "VS Code / Windsurf",
                desktop: "Claude Desktop",
              };
              if (Object.values(names).includes(name)) setName(names[v] || "Cursor");
            }}
          >
            <TabsList className="h-auto flex-wrap bg-muted/50 p-1 gap-1">
              <TabsTrigger value="cursor" className="text-xs gap-1.5 cursor-pointer">
                <AiBrandIcon brand="cursor" size={14} />
                Cursor
              </TabsTrigger>
              <TabsTrigger value="claude" className="text-xs gap-1.5 cursor-pointer">
                <AiBrandIcon brand="claude-code" size={14} />
                Claude Code
              </TabsTrigger>
              <TabsTrigger value="antigravity" className="text-xs gap-1.5 cursor-pointer">
                <AiBrandIcon brand="antigravity" size={14} />
                Antigravity
              </TabsTrigger>
              <TabsTrigger value="codex" className="text-xs gap-1.5 cursor-pointer">
                <AiBrandIcon brand="codex" size={14} />
                Codex CLI
              </TabsTrigger>
              <TabsTrigger value="vscode" className="text-xs gap-1.5 cursor-pointer">
                <AiBrandIcon brand="windsurf" size={14} />
                VS Code / Windsurf
              </TabsTrigger>
              <TabsTrigger value="desktop" className="text-xs gap-1.5 cursor-pointer">
                <AiBrandIcon brand="claude" size={14} />
                Claude Desktop
              </TabsTrigger>
            </TabsList>

            <TabsContent value="cursor" className="huly-panel p-4 space-y-3 mt-2">
              <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-1">
                <li>Generate a Bearer PAT below and copy it (shown once).</li>
                <li>Edit <code className="font-mono">~/.cursor/mcp.json</code> (user-level config, never committed to git).</li>
                <li>Paste the JSON and restart Cursor.</li>
              </ol>
              <ConfigBlock title="~/.cursor/mcp.json" value={snippets.cursor} />
            </TabsContent>

            <TabsContent value="claude" className="huly-panel p-4 space-y-3 mt-2">
              <ConfigBlock title="Terminal (user-scoped)" value={snippets.claudeCodeCli} />
              <ConfigBlock title="JSON config" value={snippets.claudeCodeJson} />
            </TabsContent>

            <TabsContent value="antigravity" className="huly-panel p-4 space-y-3 mt-2">
              <p className="text-xs text-muted-foreground">
                Antigravity uses <code className="font-mono">serverUrl</code> in{" "}
                <code className="font-mono">~/.gemini/config/mcp_config.json</code>.
              </p>
              <ConfigBlock title="~/.gemini/config/mcp_config.json" value={snippets.antigravity} />
            </TabsContent>

            <TabsContent value="codex" className="huly-panel p-4 space-y-3 mt-2">
              <p className="text-xs text-muted-foreground">
                Export <code className="font-mono">TASKFLOW_MCP_TOKEN</code> in your shell profile, then register:
              </p>
              <ConfigBlock title="OpenAI Codex CLI" value={snippets.codexCli} />
            </TabsContent>

            <TabsContent value="vscode" className="huly-panel p-4 space-y-3 mt-2">
              <ConfigBlock title=".vscode/mcp.json (or Windsurf mcp_config.json)" value={snippets.vscode} />
            </TabsContent>

            <TabsContent value="desktop" className="huly-panel p-4 space-y-3 mt-2">
              <p className="text-xs text-muted-foreground">
                Prefer the <strong>OAuth Apps</strong> tab for Claude Desktop Connectors, or use{" "}
                <code className="font-mono">mcp-remote</code> with a Bearer PAT below.
              </p>
              <ConfigBlock title="macOS / Linux" value={snippets.claudeDesktopUnix} />
              <ConfigBlock title="Windows" value={snippets.claudeDesktopWindows} />
            </TabsContent>
          </Tabs>

          <ConfigBlock title="Coding agent instruction rule (AGENTS.md / user rules)" value={snippets.agentRule} />

          {newToken && (
            <div className="rounded-lg border border-primary/40 bg-primary/8 p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-primary" />
                <p className="text-[13px] font-semibold text-foreground">Copy your Bearer token now</p>
              </div>
              <p className="text-xs text-muted-foreground">
                Shown once. The code snippets above already include it until dismissed.
              </p>
              <div className="flex items-center gap-2">
                <Input value={newToken} readOnly className="font-mono text-xs h-8" />
                <CopyButton value={newToken} />
              </div>
              <Button variant="ghost" size="sm" className="h-7 text-xs cursor-pointer" onClick={() => setNewToken(null)}>
                Dismiss
              </Button>
            </div>
          )}

          {/* Mint new Bearer PAT */}
          <div className="huly-panel p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="mcp-token-name" className="text-xs">
                  New coding agent or bot token name
                </Label>
                <Input
                  id="mcp-token-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Cursor, Claude Code, Antigravity"
                  className="h-8 text-xs"
                  onKeyDown={(e) => e.key === "Enter" && void handleMintToken(name)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mcp-token-expiry" className="text-xs">
                  Expires
                </Label>
                <Select value={expiry} onValueChange={setExpiry}>
                  <SelectTrigger id="mcp-token-expiry" className="w-32 h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7">7 days</SelectItem>
                    <SelectItem value="30">30 days</SelectItem>
                    <SelectItem value="90">90 days</SelectItem>
                    <SelectItem value="365">1 year</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Button size="sm" className="h-8 text-xs cursor-pointer" onClick={() => void handleMintToken(name)} disabled={creating}>
              <Plus className="h-3.5 w-3.5 mr-1" />
              {creating ? "Generating…" : "Generate Bearer Token"}
            </Button>
          </div>

          {/* Active Bearer PATs */}
          <div className="space-y-2">
            <Label className="text-xs font-medium">Active Bearer Tokens ({tokens.length})</Label>
            {loading ? (
              <p className="text-xs text-muted-foreground">Loading…</p>
            ) : tokens.length === 0 ? (
              <p className="text-xs text-muted-foreground">No coding agent or bot tokens yet.</p>
            ) : (
              <div className="huly-panel divide-y divide-border/60 overflow-hidden">
                {tokens.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="h-6 w-6 rounded-md bg-muted/60 border border-border/60 flex items-center justify-center shrink-0 text-foreground">
                          <AiBrandIcon brand={resolveAiBrandFromHint(t.name)} size={14} />
                        </span>
                        <p className="text-[13px] font-medium text-foreground truncate">{t.name}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground mt-0.5 pl-8">
                        <code className="font-mono text-foreground/80">{t.token_prefix}…</code>
                        <span>
                          {t.last_used_at
                            ? `Last used ${new Date(t.last_used_at).toLocaleDateString()}`
                            : "Never used"}
                        </span>
                        {t.expires_at && (
                          <span>Expires {new Date(t.expires_at).toLocaleDateString()}</span>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-destructive hover:text-destructive cursor-pointer"
                      onClick={() => void handleRevokePat(t.id, t.name)}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1" />
                      Revoke
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        {/* TAB 4: MCP TOOL CATALOG */}
        <TabsContent value="tools" className="space-y-3 pt-3">
          <div className="huly-panel p-3.5 space-y-1.5 text-xs">
            <div className="flex items-center gap-2 font-medium text-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
              <span>Role-Based MCP Access Control</span>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              Every MCP call enforces the exact same role hierarchy as TaskFlow Pro:{" "}
              <strong className="text-foreground">Admin / Managing Director</strong> (organization-wide),{" "}
              <strong className="text-foreground">Department Manager</strong> (managed department(s) only), and{" "}
              <strong className="text-foreground">Team Member</strong> (own tasks &amp; details only).
            </p>
          </div>
          <div className="huly-panel overflow-hidden divide-y divide-border/60">
            {MCP_CATALOG_TOOLS.map((tool) => (
              <div key={tool.name} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <code className="font-mono text-xs font-semibold text-foreground">{tool.name}</code>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {tool.group}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">{tool.desc}</p>
                </div>
                <Badge variant="outline" className="text-[11px] shrink-0">
                  {tool.roleAccess}
                </Badge>
              </div>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

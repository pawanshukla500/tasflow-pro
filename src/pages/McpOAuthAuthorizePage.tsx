import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/BrandLogo";
import { AiBrandIcon, resolveAiBrandFromHint } from "@/components/AiBrandIcon";
import { useAuth } from "@/contexts/AuthContext";
import { approveMcpOAuthConsent, mcpServerUrl } from "@/lib/mcpTokens";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const SCOPE_LABELS: Record<string, string> = {
  "tasks:read": "Read tasks & P0 to P3 priorities",
  "tasks:write": "Create & update tasks",
  "projects:read": "Read projects & project docs",
  "projects:write": "Create & manage projects",
  "inbox:read": "Read notifications & inbox",
  "inbox:write": "Send replies & mark read",
  "workflows:read": "Inspect workflows",
  "workflows:write": "Advance workflow stages",
};

interface CompactScopeGroup {
  domain: string;
  access: string;
}

function summarizeScopeGroups(scopes: string[]): CompactScopeGroup[] {
  const groups = new Map<string, Set<string>>();
  for (const sc of scopes) {
    const [rawDomain, rawAction] = sc.split(":");
    const domain = rawDomain
      ? rawDomain.charAt(0).toUpperCase() + rawDomain.slice(1)
      : "Workspace";
    const action = rawAction === "write" ? "Write" : "Read";
    const set = groups.get(domain) || new Set<string>();
    set.add(action);
    groups.set(domain, set);
  }
  return [...groups.entries()].map(([domain, actions]) => ({
    domain,
    access: actions.has("Read") && actions.has("Write")
      ? "Read & Write"
      : actions.has("Write")
        ? "Write"
        : "Read only",
  }));
}

function safeCallbackHost(uri: string): string {
  if (!uri) return "";
  try {
    const parsed = new URL(uri);
    return parsed.host;
  } catch {
    return uri;
  }
}

function isAllowedOAuthRedirect(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === "https:") return true;
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

/**
 * Compact, motion-crafted OAuth 2.1 + PKCE Authorization Consent Card
 * for ChatGPT, Claude, Grok, Hermes Agent, OpenBot, and any MCP client.
 * Route: /oauth/authorize
 */
export default function McpOAuthAuthorizePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading, accessScope } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [showRawScopes, setShowRawScopes] = useState(false);
  const [previewApprovedUrl, setPreviewApprovedUrl] = useState<string | null>(null);

  const clientId = searchParams.get("client_id") || "tfp_cli_chatgpt_connector";
  const clientName = searchParams.get("client_name") || "ChatGPT MCP Connector";
  const redirectUri = searchParams.get("redirect_uri") || "";
  const codeChallenge = searchParams.get("code_challenge") || "";
  const codeChallengeMethod = searchParams.get("code_challenge_method") || "S256";
  const state = searchParams.get("state") || "";
  const resource = searchParams.get("resource") || "";
  const isPreview = searchParams.get("preview") === "1";

  const scopes = useMemo(() => {
    const raw =
      searchParams.get("scope") ||
      "tasks:read tasks:write projects:read projects:write inbox:read";
    return raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, [searchParams]);

  const scopeGroups = useMemo(() => summarizeScopeGroups(scopes), [scopes]);
  const brand = resolveAiBrandFromHint(clientName || clientId);
  const callbackHost = safeCallbackHost(redirectUri);
  const mcpUrl = mcpServerUrl().replace(/^https?:\/\//i, "");
  const missingRequired = !redirectUri || !codeChallenge;

  const handleApprove = async () => {
    if (isPreview) {
      const safeBase = isAllowedOAuthRedirect(redirectUri)
        ? redirectUri
        : "https://chatgpt.com/connector_platform_oauth_redirect";
      const target = new URL(safeBase);
      target.searchParams.set("code", "tfp_code_preview_s256_ok");
      if (state) target.searchParams.set("state", state);
      setPreviewApprovedUrl(target.toString());
      return;
    }

    setSubmitting(true);
    try {
      const res = await approveMcpOAuthConsent({
        client_id: clientId,
        client_name: clientName,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
        state,
        scope: scopes.join(" "),
        ...(resource ? { resource } : {}),
      });
      if (!isAllowedOAuthRedirect(res.redirect_url)) {
        throw new Error("Received an unsafe OAuth redirect URL.");
      }
      window.location.assign(res.redirect_url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not approve OAuth access");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeny = () => {
    if (isPreview) {
      navigate(-1);
      return;
    }
    // Never redirect to an unvalidated query-string redirect_uri on deny (RFC 6749 §4.1.2.1).
    toast.info("Authorization request denied.");
    navigate("/", { replace: true });
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="min-h-screen bg-background flex flex-col items-center justify-center p-4"
        data-testid="mcp-oauth-authorize-page"
      >
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 360, damping: 28, mass: 0.85 }}
          data-testid="mcp-oauth-consent-card"
          className="w-full max-w-[388px] huly-panel p-5 space-y-4 shadow-lg"
        >
          {/* Compact Animated Brand Bridge: Client <-> TaskFlow Pro */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <motion.span
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.05, type: "spring", stiffness: 400, damping: 24 }}
                className="h-9 w-9 rounded-lg bg-muted/75 border border-border/70 flex items-center justify-center text-foreground shrink-0"
              >
                <AiBrandIcon brand={brand} size={20} />
              </motion.span>

              <div className="relative flex items-center w-9 h-4" aria-hidden="true">
                <div className="w-full border-t border-dashed border-border" />
                <motion.span
                  className="absolute left-0 h-1.5 w-1.5 rounded-full bg-primary"
                  animate={{ x: [0, 30, 0] }}
                  transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                />
              </div>

              <motion.span
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.1, type: "spring", stiffness: 400, damping: 24 }}
                className="h-9 w-9 rounded-lg bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0"
              >
                <BrandLogo size="sm" tone="auto" />
              </motion.span>
            </div>

            <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/50 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
              <ShieldCheck className="h-3 w-3 text-primary" />
              PKCE {codeChallengeMethod}
            </span>
          </div>

          {/* Concise Heading */}
          <div className="space-y-1">
            <h1 className="text-[15.5px] font-semibold tracking-tight text-foreground leading-snug">
              Connect {clientName}
            </h1>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Grants scoped MCP access to <code className="font-mono text-foreground/90">{mcpUrl}</code> under your RLS permissions.
            </p>
          </div>

          {/* Compact Identity & Callback Strip */}
          <div className="rounded-lg border border-border/70 bg-muted/35 px-3 py-2 space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground shrink-0">Account</span>
              <span className="font-medium text-foreground truncate">
                {user?.email || (isPreview ? "pawan@youthnic.shop (Preview)" : "Not signed in")}
              </span>
            </div>
            {(user || isPreview) && (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-muted-foreground shrink-0">Role scope</span>
                <span className="font-medium text-foreground/90 truncate">
                  {user && accessScope
                    ? `${accessScope.primaryRoleLabel} · ${
                        accessScope.hasFullAccess
                          ? "Organization-wide"
                          : accessScope.isManager
                            ? "Department scope"
                            : accessScope.isHR
                              ? "People ops"
                              : "Personal tasks only"
                      }`
                    : "Role-scoped workspace access"}
                </span>
              </div>
            )}
            {callbackHost && (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-muted-foreground shrink-0">Redirect</span>
                <code className="font-mono text-foreground/80 truncate">{callbackHost}</code>
              </div>
            )}
          </div>

          {/* Compact Grouped Permissions Grid + Animated Raw Scopes Disclosure */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-muted-foreground">
                Access requested
              </span>
              <button
                type="button"
                aria-expanded={showRawScopes}
                onClick={() => setShowRawScopes((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer"
              >
                <span>{showRawScopes ? "Hide details" : `${scopes.length} scopes`}</span>
                <ChevronDown
                  className={cn(
                    "h-3 w-3 transition-transform duration-200",
                    showRawScopes && "rotate-180",
                  )}
                />
              </button>
            </div>

            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-1.5">
              {scopeGroups.map((grp, idx) => (
                <motion.div
                  key={grp.domain}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.08 + idx * 0.04, duration: 0.2 }}
                  className="flex items-center justify-between gap-1.5 rounded-md border border-border/70 bg-background/70 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="font-medium text-foreground truncate">{grp.domain}</span>
                  <span className="text-[10px] text-muted-foreground shrink-0">{grp.access}</span>
                </motion.div>
              ))}
            </div>

            <AnimatePresence initial={false}>
              {showRawScopes && (
                <motion.div
                  key="raw-scopes"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <div className="rounded-md border border-border/60 bg-muted/30 px-2.5 py-2 space-y-1.5 mt-1">
                    {scopes.map((sc) => (
                      <div key={sc} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <Lock className="h-3 w-3 text-primary shrink-0" />
                          <code className="font-mono text-foreground">{sc}</code>
                        </span>
                        <span className="text-muted-foreground truncate text-[10.5px]">
                          {SCOPE_LABELS[sc] || "MCP tool access"}
                        </span>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {missingRequired && !isPreview && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>Missing OAuth PKCE parameters (redirect_uri or code_challenge).</span>
            </div>
          )}

          <AnimatePresence>
            {previewApprovedUrl && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="rounded-md border border-success/30 bg-success/10 px-3 py-2 space-y-1 text-[11px] text-foreground"
              >
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                  <span>Connected (Preview code issued)</span>
                </div>
                <code className="block font-mono text-[10px] break-all text-foreground/85">
                  {previewApprovedUrl}
                </code>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Action Footer */}
          {!user && !isPreview && !loading ? (
            <Button asChild className="w-full h-9 text-xs">
              <Link
                to={`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
              >
                Sign in to authorize
              </Link>
            </Button>
          ) : (
            <div className="flex items-center gap-2 pt-0.5">
              <Button
                variant="outline"
                size="sm"
                className="flex-1 h-9 text-xs cursor-pointer"
                onClick={handleDeny}
              >
                {isPreview ? (
                  <>
                    <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                    Back
                  </>
                ) : (
                  "Deny"
                )}
              </Button>
              <motion.div whileTap={{ scale: 0.985 }} className="flex-1">
                <Button
                  size="sm"
                  className="w-full h-9 text-xs cursor-pointer"
                  data-testid="oauth-approve-button"
                  disabled={submitting || (missingRequired && !isPreview)}
                  onClick={() => void handleApprove()}
                >
                  {submitting ? "Connecting…" : "Approve & Connect"}
                </Button>
              </motion.div>
            </div>
          )}

          <p className="text-center text-[10.5px] text-muted-foreground">
            Revoke anytime in{" "}
            <Link to="/integrations" className="text-foreground hover:text-primary underline">
              MCP & Integrations
            </Link>
          </p>
        </motion.div>
      </div>
    </MotionConfig>
  );
}

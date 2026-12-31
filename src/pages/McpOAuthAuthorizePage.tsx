import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, ShieldCheck, Lock, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BrandLogo } from "@/components/BrandLogo";
import { AiBrandIcon, resolveAiBrandFromHint } from "@/components/AiBrandIcon";
import { useAuth } from "@/contexts/AuthContext";
import { approveMcpOAuthConsent } from "@/lib/mcpTokens";
import { toast } from "sonner";

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  "tasks:read": "Read issues, subtasks, priorities (P0 to P3), and assignments visible to your role",
  "tasks:write": "Create, update, comment on, and complete tasks under your account",
  "projects:read": "View projects segregated by P0 to P3 tier, overviews, and workstreams",
  "projects:write": "Create and update projects and project sections",
  "inbox:read": "Inspect your notifications and team inbox threads",
  "inbox:write": "Mark notifications read and send team inbox messages",
  "workflows:read": "Inspect cross-team workflows and approval stages",
  "workflows:write": "Advance workflow stages assigned to your account",
};

/**
 * OAuth 2.1 + PKCE Authorization Consent Screen for ChatGPT, Claude, and Grok MCP Connectors.
 * Route: /oauth/authorize
 */
export default function McpOAuthAuthorizePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [previewApprovedUrl, setPreviewApprovedUrl] = useState<string | null>(null);

  const clientId = searchParams.get("client_id") || "tfp_cli_chatgpt_connector";
  const clientName = searchParams.get("client_name") || "ChatGPT MCP Connector";
  const redirectUri = searchParams.get("redirect_uri") || "";
  const codeChallenge = searchParams.get("code_challenge") || "";
  const codeChallengeMethod = searchParams.get("code_challenge_method") || "S256";
  const state = searchParams.get("state") || "";
  const isPreview = searchParams.get("preview") === "1";

  const scopes = useMemo(() => {
    const raw = searchParams.get("scope") || "tasks:read tasks:write projects:read projects:write inbox:read";
    return raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, [searchParams]);

  const missingRequired = !redirectUri || !codeChallenge;

  const handleApprove = async () => {
    if (isPreview) {
      const target = new URL(redirectUri || "https://chatgpt.com/connector_platform_oauth_redirect");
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
      });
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
    if (redirectUri) {
      try {
        const target = new URL(redirectUri);
        target.searchParams.set("error", "access_denied");
        if (state) target.searchParams.set("state", state);
        window.location.assign(target.toString());
        return;
      } catch {
        // fallback below
      }
    }
    navigate("/");
  };

  return (
    <div
      className="min-h-screen bg-background flex flex-col items-center justify-center p-4 sm:p-6"
      data-testid="mcp-oauth-authorize-page"
    >
      <div className="w-full max-w-[460px] huly-panel p-6 space-y-5 shadow-lg">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BrandLogo size="sm" tone="auto" />
            <div>
              <p className="text-[13px] font-semibold text-foreground leading-tight">TaskFlow Pro</p>
              <p className="text-[11px] text-muted-foreground">MCP OAuth 2.1 Authorization</p>
            </div>
          </div>
          <Badge variant="outline" className="text-[11px]">
            PKCE {codeChallengeMethod}
          </Badge>
        </div>

        <div className="space-y-1.5 border-t border-border/60 pt-4">
          <div className="flex items-center gap-2.5">
            <span className="h-8 w-8 rounded-lg bg-muted/70 border border-border/60 flex items-center justify-center shrink-0 text-foreground">
              <AiBrandIcon brand={resolveAiBrandFromHint(clientName || clientId)} size={18} />
            </span>
            <div className="min-w-0">
              <h1 className="text-[16px] font-semibold text-foreground leading-tight">
                Authorize {clientName}
              </h1>
              <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                <ShieldCheck className="h-3 w-3 text-primary shrink-0" />
                Model Context Protocol connector
              </p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed pt-1">
            This AI connector requests permission to access your TaskFlow Pro workspace under{" "}
            <strong className="text-foreground">your account permissions (Row-Level Security)</strong>.
          </p>
        </div>

        {/* Account identity */}
        <div className="border-t border-border/60 pt-3.5 text-xs flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Authorizing as</span>
          <span className="font-medium text-foreground truncate">
            {user?.email || (isPreview ? "pawan@youthnic.shop (Preview)" : "Not signed in")}
          </span>
        </div>

        {/* Requested Scopes */}
        <div className="border-t border-border/60 pt-3.5 space-y-2">
          <p className="section-label">Requested Permissions</p>
          <div className="divide-y divide-border/50">
            {scopes.map((sc) => (
              <div key={sc} className="py-2 first:pt-1 last:pb-0 flex items-start gap-2">
                <Lock className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <code className="font-mono text-[11px] font-medium text-foreground">{sc}</code>
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    {SCOPE_DESCRIPTIONS[sc] || "Workspace MCP tool access"}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {redirectUri && (
          <p className="text-[11px] text-muted-foreground truncate">
            Callback: <code className="font-mono text-foreground/80">{redirectUri}</code>
          </p>
        )}

        {missingRequired && !isPreview && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>Missing OAuth PKCE parameters (redirect_uri or code_challenge).</span>
          </div>
        )}

        {previewApprovedUrl && (
          <div className="rounded-md border border-success/30 bg-success/10 p-3 space-y-1 text-xs text-success">
            <div className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Authorization code generated (Preview)
            </div>
            <p className="font-mono text-[10px] break-all text-foreground/80">{previewApprovedUrl}</p>
          </div>
        )}

        {!user && !isPreview && !loading ? (
          <div className="space-y-2 pt-1">
            <p className="text-xs text-muted-foreground">
              Sign in to TaskFlow Pro first to approve this OAuth connector.
            </p>
            <Button asChild className="w-full h-8 text-xs">
              <Link to={`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}>
                Sign in to continue
              </Link>
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 pt-1">
            <Button variant="outline" size="sm" className="flex-1 h-8 text-xs" onClick={handleDeny}>
              {isPreview ? (
                <>
                  <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                  Back
                </>
              ) : (
                "Deny"
              )}
            </Button>
            <Button
              size="sm"
              className="flex-1 h-8 text-xs"
              data-testid="oauth-approve-button"
              disabled={submitting || (missingRequired && !isPreview)}
              onClick={() => void handleApprove()}
            >
              {submitting ? "Authorizing…" : "Approve & Connect"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

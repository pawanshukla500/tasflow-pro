// TaskFlow Pro MCP OAuth 2.1 Authorization Server
// Implements:
//  - RFC 9728 Protected Resource Metadata (/.well-known/oauth-protected-resource)
//  - RFC 8414 Authorization Server Metadata (/.well-known/oauth-authorization-server)
//  - RFC 7591 Dynamic Client Registration (/register)
//  - RFC 7636 PKCE S256 Authorization Code + Refresh Token exchange (/approve, /token, /revoke)
//
// Enables ChatGPT, Claude (Claude.ai / Claude Desktop Connectors), and Grok to
// connect to TaskFlow Pro's MCP server using standard OAuth 2.1 + PKCE, while
// coding agents (Cursor, Claude Code, Antigravity, Codex) use Personal Access Tokens.

import { createClient } from "npm:@supabase/supabase-js@2";
import { hashToken, OAUTH_PREFIX } from "../_shared/mcp-auth.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const APP_URL = (Deno.env.get("APP_URL") || "https://task.youthnic.shop").replace(/\/$/, "");

const DEFAULT_SCOPES = [
  "tasks:read",
  "tasks:write",
  "projects:read",
  "projects:write",
  "inbox:read",
  "inbox:write",
  "workflows:read",
  "workflows:write",
];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function adminClient() {
  return createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function randomSecret(prefix: string, bytesLen = 32): string {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}${hex}`;
}

function detectProviderHint(clientName: string, redirectUris: string[]): "chatgpt" | "claude" | "grok" | "custom" {
  const haystack = `${clientName} ${redirectUris.join(" ")}`.toLowerCase();
  if (haystack.includes("chatgpt") || haystack.includes("openai")) return "chatgpt";
  if (haystack.includes("claude") || haystack.includes("anthropic")) return "claude";
  if (haystack.includes("grok") || haystack.includes("x.ai") || haystack.includes("xai")) return "grok";
  return "custom";
}

function isAllowedRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function pkceS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const bytes = new Uint8Array(digest);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function parseRequestBody(req: Request): Promise<Record<string, unknown>> {
  const ct = (req.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/x-www-form-urlencoded")) {
    const text = await req.text();
    const params = new URLSearchParams(text);
    const out: Record<string, unknown> = {};
    for (const [k, v] of params.entries()) out[k] = v;
    return out;
  }
  return (await req.json().catch(() => ({}))) as Record<string, unknown>;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const url = new URL(req.url);
  // Supabase Edge path looks like /functions/v1/mcp-oauth/<subpath> or /mcp-oauth/<subpath>
  const idx = url.pathname.indexOf("/mcp-oauth");
  const subPath = idx >= 0 ? url.pathname.slice(idx + "/mcp-oauth".length) || "/" : url.pathname;
  const endpointParam = url.searchParams.get("endpoint") || "";

  // RFC 8414 §3.1: host-only issuer (no path component) resolves cleanly to
  // `${APP_URL}/.well-known/oauth-authorization-server` served by the app origin (nginx),
  // while `/mcp` and `/oauth/{register,token,approve,revoke}` proxy cleanly from the branded domain.
  const issuer = APP_URL;
  const mcpResource = `${APP_URL}/mcp`;

  // 1. RFC 9728 Protected Resource Metadata (supports both root and /mcp path-inserted lookup)
  if (
    req.method === "GET" &&
    (subPath === "/.well-known/oauth-protected-resource" ||
      subPath === "/.well-known/oauth-protected-resource/mcp" ||
      endpointParam === "protected-resource")
  ) {
    return json({
      resource: mcpResource,
      authorization_servers: [issuer],
      bearer_methods_supported: ["header"],
      scopes_supported: DEFAULT_SCOPES,
      resource_name: "TaskFlow Pro MCP Server",
      resource_documentation: `${APP_URL}/integrations`,
    });
  }

  // 2. RFC 8414 Authorization Server Metadata (also mirrored at `${APP_URL}/.well-known/oauth-authorization-server`)
  if (
    req.method === "GET" &&
    (subPath === "/.well-known/oauth-authorization-server" ||
      subPath === "/" ||
      endpointParam === "metadata")
  ) {
    return json({
      issuer,
      authorization_endpoint: `${APP_URL}/oauth/authorize`,
      token_endpoint: `${APP_URL}/oauth/token`,
      registration_endpoint: `${APP_URL}/oauth/register`,
      revocation_endpoint: `${APP_URL}/oauth/revoke`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: DEFAULT_SCOPES,
      service_documentation: `${APP_URL}/integrations`,
    });
  }

  // 3. RFC 7591 Dynamic Client Registration (used by ChatGPT, Claude, Grok MCP Connectors)
  if (req.method === "POST" && subPath === "/register") {
    const body = await parseRequestBody(req);
    const clientName = String(body.client_name || "MCP OAuth Client").trim().slice(0, 100);
    const rawUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
    const redirectUris = rawUris.filter(isAllowedRedirectUri);
    if (redirectUris.length === 0) {
      return json({ error: "invalid_redirect_uri", error_description: "At least one valid HTTPS or localhost redirect_uri is required." }, 400);
    }

    const clientId = randomSecret("tfp_cli_", 16);
    const providerHint = detectProviderHint(clientName, redirectUris);
    const rawScope = String(body.scope || "").trim();
    const requestedScopes = rawScope
      ? rawScope
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [...DEFAULT_SCOPES];
    const invalidScopes = requestedScopes.filter((s) => !DEFAULT_SCOPES.includes(s));
    if (requestedScopes.length === 0 || invalidScopes.length > 0) {
      return json(
        {
          error: "invalid_scope",
          error_description:
            invalidScopes.length > 0
              ? `Unsupported OAuth scope(s): ${invalidScopes.join(", ")}`
              : "At least one supported OAuth scope is required.",
        },
        400,
      );
    }
    const scope = Array.from(new Set(requestedScopes)).join(" ");
    const admin = adminClient();

    const { error } = await admin.from("mcp_oauth_clients").insert({
      client_id: clientId,
      client_name: clientName,
      provider_hint: providerHint,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      scope,
    });
    if (error) return json({ error: "server_error", error_description: error.message }, 500);

    return json(
      {
        client_id: clientId,
        client_name: clientName,
        redirect_uris: redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope,
        client_id_issued_at: Math.floor(Date.now() / 1000),
      },
      201,
    );
  }

  // 4. User Consent Approval (/approve) — authenticated by user's Supabase access token
  if (req.method === "POST" && subPath === "/approve") {
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "unauthorized", error_description: "Sign in to approve OAuth access." }, 401);
    }
    const admin = adminClient();
    const { data: userData, error: authErr } = await admin.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
    if (authErr || !userData?.user) {
      return json({ error: "unauthorized", error_description: "Invalid user session." }, 401);
    }

    const body = await parseRequestBody(req);
    const clientId = String(body.client_id || "").trim();
    const redirectUri = String(body.redirect_uri || "").trim();
    const codeChallenge = String(body.code_challenge || "").trim();
    const codeChallengeMethod = String(body.code_challenge_method || "S256").toUpperCase();
    const state = body.state ? String(body.state) : "";
    const scope = String(body.scope || DEFAULT_SCOPES.join(" ")).trim();

    if (!clientId || !redirectUri || !isAllowedRedirectUri(redirectUri)) {
      return json({ error: "invalid_request", error_description: "Valid client_id and redirect_uri are required." }, 400);
    }
    if (!codeChallenge || codeChallengeMethod !== "S256") {
      return json({ error: "invalid_request", error_description: "PKCE code_challenge with S256 is required." }, 400);
    }

    // Require a dynamically registered OAuth client and exact redirect_uri match (RFC 6749 / OAuth 2.1).
    const { data: registered, error: regErr } = await admin
      .from("mcp_oauth_clients")
      .select("client_name, provider_hint, redirect_uris, scope")
      .eq("client_id", clientId)
      .maybeSingle();

    if (regErr || !registered) {
      return json(
        {
          error: "unauthorized_client",
          error_description: "OAuth client is not registered. Complete client registration before authorizing.",
        },
        400,
      );
    }

    if (!Array.isArray(registered.redirect_uris) || !registered.redirect_uris.includes(redirectUri)) {
      return json(
        { error: "invalid_redirect_uri", error_description: "redirect_uri is not registered for this client." },
        400,
      );
    }

    // Validate requested scope against both DEFAULT_SCOPES and the client's registered scopes.
    const registeredScopes = new Set(
      String(registered.scope || DEFAULT_SCOPES.join(" "))
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter((s) => DEFAULT_SCOPES.includes(s)),
    );
    const requestedScopes = scope
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const invalidScopes = requestedScopes.filter((s) => !registeredScopes.has(s));
    if (requestedScopes.length === 0 || invalidScopes.length > 0) {
      return json(
        {
          error: "invalid_scope",
          error_description:
            invalidScopes.length > 0
              ? `Unsupported or unauthorized scope(s): ${invalidScopes.join(", ")}`
              : "At least one valid OAuth scope is required.",
        },
        400,
      );
    }
    const validatedScope = Array.from(new Set(requestedScopes)).join(" ");

    const clientName = registered.client_name || String(body.client_name || clientId).slice(0, 100);
    const providerHint = registered.provider_hint || detectProviderHint(clientName, [redirectUri]);

    const { data: profile } = await admin
      .from("profiles")
      .select("organization_id")
      .eq("id", userData.user.id)
      .maybeSingle();

    const rawCode = randomSecret("tfp_code_", 24);
    const codeHash = await hashToken(rawCode);
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

    const { error: insErr } = await admin.from("mcp_oauth_codes").insert({
      code_hash: codeHash,
      client_id: clientId,
      client_name: clientName,
      provider_hint: providerHint,
      user_id: userData.user.id,
      organization_id: profile?.organization_id ?? null,
      redirect_uri: redirectUri,
      scope: validatedScope,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      expires_at: expiresAt,
    });
    if (insErr) return json({ error: "server_error", error_description: insErr.message }, 500);

    const target = new URL(redirectUri);
    target.searchParams.set("code", rawCode);
    if (state) target.searchParams.set("state", state);

    return json({ code: rawCode, redirect_url: target.toString() });
  }

  // 5. OAuth 2.1 Token Endpoint (/token)
  if (req.method === "POST" && subPath === "/token") {
    const body = await parseRequestBody(req);
    const grantType = String(body.grant_type || "");
    const admin = adminClient();

    if (grantType === "authorization_code") {
      const code = String(body.code || "").trim();
      const clientId = String(body.client_id || "").trim();
      const redirectUri = String(body.redirect_uri || "").trim();
      const codeVerifier = String(body.code_verifier || "").trim();

      if (!code || !codeVerifier || !clientId || !redirectUri) {
        return json(
          {
            error: "invalid_request",
            error_description: "code, code_verifier, client_id, and redirect_uri are required.",
          },
          400,
        );
      }

      const codeHash = await hashToken(code);
      const { data: row, error } = await admin
        .from("mcp_oauth_codes")
        .select("*")
        .eq("code_hash", codeHash)
        .is("consumed_at", null)
        .maybeSingle();

      if (error || !row) {
        return json({ error: "invalid_grant", error_description: "Authorization code is invalid or already used." }, 400);
      }
      if (new Date(row.expires_at).getTime() < Date.now()) {
        return json({ error: "invalid_grant", error_description: "Authorization code expired." }, 400);
      }
      if (row.client_id !== clientId) {
        return json({ error: "invalid_grant", error_description: "client_id mismatch." }, 400);
      }
      if (row.redirect_uri !== redirectUri) {
        return json({ error: "invalid_grant", error_description: "redirect_uri mismatch." }, 400);
      }

      const computedChallenge = await pkceS256(codeVerifier);
      if (computedChallenge !== row.code_challenge) {
        return json({ error: "invalid_grant", error_description: "PKCE code_verifier verification failed." }, 400);
      }

      // Atomically consume authorization code once (guard against concurrent double-exchange).
      const { data: consumedRows, error: consumeErr } = await admin
        .from("mcp_oauth_codes")
        .update({ consumed_at: new Date().toISOString() })
        .eq("id", row.id)
        .is("consumed_at", null)
        .select("id");

      if (consumeErr || !consumedRows || consumedRows.length !== 1) {
        return json(
          { error: "invalid_grant", error_description: "Authorization code is invalid or already used." },
          400,
        );
      }

      const accessToken = randomSecret(OAUTH_PREFIX, 32);
      const refreshToken = randomSecret("tfp_rt_", 32);
      const expiresIn = 86400; // 24 hours
      const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

      const { error: tokErr } = await admin.from("mcp_oauth_tokens").insert({
        user_id: row.user_id,
        organization_id: row.organization_id,
        client_id: row.client_id,
        client_name: row.client_name,
        provider_hint: row.provider_hint,
        access_token_hash: await hashToken(accessToken),
        refresh_token_hash: await hashToken(refreshToken),
        token_prefix: accessToken.slice(0, 14),
        scope: row.scope,
        expires_at: expiresAt,
      });
      if (tokErr) return json({ error: "server_error", error_description: tokErr.message }, 500);

      return json({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: expiresIn,
        refresh_token: refreshToken,
        scope: row.scope,
      });
    }

    if (grantType === "refresh_token") {
      const refresh = String(body.refresh_token || "").trim();
      const clientId = String(body.client_id || "").trim();
      if (!refresh || !clientId) {
        return json(
          { error: "invalid_request", error_description: "refresh_token and client_id are required." },
          400,
        );
      }
      const refreshHash = await hashToken(refresh);
      const { data: existing, error } = await admin
        .from("mcp_oauth_tokens")
        .select("*")
        .eq("refresh_token_hash", refreshHash)
        .eq("client_id", clientId)
        .is("revoked_at", null)
        .maybeSingle();

      if (error || !existing) {
        return json({ error: "invalid_grant", error_description: "Invalid or revoked refresh token." }, 400);
      }

      const newAccessToken = randomSecret(OAUTH_PREFIX, 32);
      const newRefreshToken = randomSecret("tfp_rt_", 32);
      const expiresIn = 86400;
      const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

      const { data: rotatedRows, error: updErr } = await admin
        .from("mcp_oauth_tokens")
        .update({
          access_token_hash: await hashToken(newAccessToken),
          refresh_token_hash: await hashToken(newRefreshToken),
          token_prefix: newAccessToken.slice(0, 14),
          expires_at: expiresAt,
          last_used_at: new Date().toISOString(),
        })
        .eq("id", existing.id)
        .eq("client_id", clientId)
        .eq("refresh_token_hash", refreshHash)
        .is("revoked_at", null)
        .select("id");

      if (updErr) return json({ error: "server_error", error_description: updErr.message }, 500);
      if (!rotatedRows || rotatedRows.length !== 1) {
        return json(
          { error: "invalid_grant", error_description: "Refresh token was already used or revoked." },
          400,
        );
      }

      return json({
        access_token: newAccessToken,
        token_type: "Bearer",
        expires_in: expiresIn,
        refresh_token: newRefreshToken,
        scope: existing.scope,
      });
    }

    return json({ error: "unsupported_grant_type", error_description: `Unsupported grant_type: ${grantType}` }, 400);
  }

  // 6. Token Revocation (/revoke)
  if (req.method === "POST" && subPath === "/revoke") {
    const body = await parseRequestBody(req);
    const raw = String(body.token || "").trim();
    if (!raw) return json({ revoked: false }, 200);
    const hashed = await hashToken(raw);
    const admin = adminClient();
    const now = new Date().toISOString();
    await admin
      .from("mcp_oauth_tokens")
      .update({ revoked_at: now })
      .or(`access_token_hash.eq.${hashed},refresh_token_hash.eq.${hashed}`);
    return json({ revoked: true }, 200);
  }

  return json({ error: "not_found" }, 404);
});

// Dual-mode Auth for the TaskFlow Pro MCP server:
//  1. Personal Access Tokens (PAT, prefix `tfp_pat_`) — for coding agents
//     (Cursor, Claude Code, Google Antigravity, Codex, Windsurf, VS Code).
//  2. OAuth 2.1 Access Tokens (prefix `tfp_oauth_`) — for ChatGPT, Claude, and
//     Grok Connectors authenticated via PKCE in `mcp-oauth`.
//
// Both resolve to exactly one TaskFlow user and mint a real user-scoped
// Supabase session so every tool call runs under Postgres RLS.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

/** Plaintext PATs start with this prefix so they are recognizable / greppable. */
export const PAT_PREFIX = "tfp_pat_";

/** Plaintext MCP OAuth 2.1 access tokens start with this prefix. */
export const OAUTH_PREFIX = "tfp_oauth_";

export interface ValidatedPat {
  userId: string;
  email: string;
  organizationId: string | null;
  tokenId: string;
  authMethod?: "pat" | "oauth";
  scope?: string;
}

/** SHA-256 hex of the raw token (we only ever store / compare the hash). */
export async function hashToken(raw: string): Promise<string> {
  const data = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Generate a new random PAT and its hash. The raw value is shown to the user once. */
export async function generatePat(): Promise<{ raw: string; hash: string; prefix: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const secret = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  const raw = `${PAT_PREFIX}${secret}`;
  return { raw, hash: await hashToken(raw), prefix: raw.slice(0, 12) };
}

/** A service-role client — used ONLY for token lookup and session minting, never tool data. */
export function adminClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Validate either an MCP OAuth 2.1 Bearer token (`tfp_oauth_...`) or a Personal
 * Access Token (`tfp_pat_...`). Returns the owning user or throws (caller maps to 401).
 */
export async function validatePat(admin: SupabaseClient, rawToken: string): Promise<ValidatedPat> {
  if (!rawToken) throw new Error("Invalid access token");

  if (rawToken.startsWith(OAUTH_PREFIX)) {
    const tokenHash = await hashToken(rawToken);
    const { data: row, error } = await admin
      .from("mcp_oauth_tokens")
      .select("id, user_id, organization_id, scope, expires_at, revoked_at")
      .eq("access_token_hash", tokenHash)
      .is("revoked_at", null)
      .maybeSingle();

    if (error || !row) throw new Error("Invalid or revoked OAuth token");
    if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
      throw new Error("OAuth access token expired");
    }

    const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(row.user_id);
    if (userErr || !userRes?.user?.email) throw new Error("Token owner no longer exists");

    admin
      .from("mcp_oauth_tokens")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", row.id)
      .then(() => {}, () => {});

    return {
      userId: row.user_id,
      email: userRes.user.email,
      organizationId: row.organization_id,
      tokenId: row.id,
      authMethod: "oauth",
      scope: row.scope,
    };
  }

  if (!rawToken.startsWith(PAT_PREFIX)) {
    throw new Error("Invalid access token");
  }
  const tokenHash = await hashToken(rawToken);

  const { data: row, error } = await admin
    .from("mcp_access_tokens")
    .select("id, user_id, organization_id, expires_at, revoked_at")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !row) throw new Error("Invalid or revoked access token");
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error("Access token expired");
  }

  const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(row.user_id);
  if (userErr || !userRes?.user?.email) throw new Error("Token owner no longer exists");

  // Best-effort usage timestamp; never fail the request on this.
  admin
    .from("mcp_access_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", row.id)
    .then(() => {}, () => {});

  return {
    userId: row.user_id,
    email: userRes.user.email,
    organizationId: row.organization_id,
    tokenId: row.id,
    authMethod: "pat",
  };
}

interface CachedSession {
  client: SupabaseClient;
  accessToken: string;
  expiresAt: number;
}

const sessionCache = new Map<string, CachedSession>();
const SESSION_TTL_MS = 10 * 60 * 1000;

export async function getUserScopedSession(
  pat: ValidatedPat,
): Promise<{ client: SupabaseClient; accessToken: string }> {
  const cached = sessionCache.get(pat.userId);
  if (cached && cached.expiresAt > Date.now()) {
    return { client: cached.client, accessToken: cached.accessToken };
  }

  const admin = adminClient();
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: pat.email,
  });
  if (linkErr || !linkData?.properties?.hashed_token) {
    throw new Error(linkErr?.message || "Failed to establish user session");
  }

  const anon = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: sessionData, error: otpErr } = await anon.auth.verifyOtp({
    token_hash: linkData.properties.hashed_token,
    type: "magiclink",
  });
  if (otpErr || !sessionData.session) {
    throw new Error(otpErr?.message || "Failed to verify user session");
  }

  const accessToken = sessionData.session.access_token;
  sessionCache.set(pat.userId, {
    client: anon,
    accessToken,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return { client: anon, accessToken };
}

export async function getUserScopedClient(pat: ValidatedPat): Promise<SupabaseClient> {
  const { client } = await getUserScopedSession(pat);
  return client;
}

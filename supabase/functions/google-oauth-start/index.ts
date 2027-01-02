import {
  corsHeaders,
  generatePkcePair,
  googleRedirectUri,
  json,
  requireUser,
  requiredEnv,
  scopesForMode,
} from "../_shared/google-oauth.ts";
import { normalizeAppRedirect } from "../_shared/safe-redirect.ts";

const REQUIRED_SECRETS = [
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
] as const;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { admin, user } = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    const { mode, scopes } = scopesForMode(body?.mode);

    // Readiness check (safe metadata only — never exposes secret values)
    if (body?.action === "status") {
      const missingSecrets = REQUIRED_SECRETS.filter((key) => !Deno.env.get(key)?.trim());
      const expectedRedirectUri = googleRedirectUri();
      const pubsubTopic = Deno.env.get("GOOGLE_GMAIL_PUBSUB_TOPIC")?.trim() || "";
      return json({
        configured: missingSecrets.length === 0,
        missingSecrets,
        redirectUri: expectedRedirectUri,
        scopes,
        pubsubConfigured: Boolean(pubsubTopic),
      });
    }

    const appUrl = Deno.env.get("APP_URL") || Deno.env.get("VITE_APP_URL") || "";
    const extraOrigins = (Deno.env.get("ALLOWED_REDIRECT_ORIGINS") || "").split(",");
    const redirectTo = normalizeAppRedirect(body?.redirectTo, appUrl, "/inbox", extraOrigins);

    const { data: profile } = await admin
      .from("profiles")
      .select("organization_id")
      .eq("id", user.id)
      .maybeSingle();

    const stateBytes = crypto.getRandomValues(new Uint8Array(24));
    const state = btoa(String.fromCharCode(...stateBytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    const { codeVerifier, codeChallenge } = await generatePkcePair();
    let pkceStored = true;

    const { error } = await admin.from("google_oauth_states").insert({
      state,
      user_id: user.id,
      organization_id: profile?.organization_id ?? null,
      redirect_to: redirectTo,
      scope_mode: mode,
      code_verifier: codeVerifier,
    });
    if (error) {
      if (error.message?.includes("code_verifier") || error.message?.includes("scope_mode")) {
        pkceStored = false;
        const { error: fallbackErr } = await admin.from("google_oauth_states").insert({
          state,
          user_id: user.id,
          organization_id: profile?.organization_id ?? null,
          redirect_to: redirectTo,
        });
        if (fallbackErr) throw fallbackErr;
      } else {
        throw error;
      }
    }

    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", requiredEnv("GOOGLE_OAUTH_CLIENT_ID"));
    authUrl.searchParams.set("redirect_uri", googleRedirectUri());
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", scopes.join(" "));
    authUrl.searchParams.set("access_type", "offline");
    // select_account + consent allows ANY user to pick which Gmail/Workspace account to connect
    // and guarantees a fresh offline refresh token for background sync.
    authUrl.searchParams.set("prompt", "select_account consent");
    authUrl.searchParams.set("include_granted_scopes", "true");
    if (pkceStored) {
      authUrl.searchParams.set("code_challenge", codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
    }
    if (typeof body?.loginHint === "string" && body.loginHint.includes("@")) {
      authUrl.searchParams.set("login_hint", body.loginHint.trim());
    }
    authUrl.searchParams.set("state", state);

    return json({ authUrl: authUrl.toString(), mode });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start Google connection";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 500;
    return json({ error: message }, status);
  }
});

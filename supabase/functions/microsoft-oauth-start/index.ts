import { corsHeaders, json, requireUser, requiredEnv } from "../_shared/google-oauth.ts";
import {
  MICROSOFT_MAIL_SCOPES,
  MICROSOFT_REQUIRED_SECRETS,
  microsoftRedirectUri,
  microsoftTenant,
} from "../_shared/microsoft-oauth.ts";
import { normalizeAppRedirect } from "../_shared/safe-redirect.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { admin, user } = await requireUser(req);
    const body = await req.json().catch(() => ({}));

    if (body?.action === "status") {
      const missingSecrets = MICROSOFT_REQUIRED_SECRETS.filter((key) => !Deno.env.get(key)?.trim());
      return json({
        configured: missingSecrets.length === 0,
        missingSecrets,
        redirectUri: microsoftRedirectUri(),
        scopes: MICROSOFT_MAIL_SCOPES,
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

    const { error } = await admin.from("microsoft_oauth_states").insert({
      state,
      user_id: user.id,
      organization_id: profile?.organization_id ?? null,
      redirect_to: redirectTo,
    });
    if (error) throw error;

    const tenant = microsoftTenant();
    const authUrl = new URL(
      `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`,
    );
    authUrl.searchParams.set("client_id", requiredEnv("MICROSOFT_OAUTH_CLIENT_ID"));
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("redirect_uri", microsoftRedirectUri());
    authUrl.searchParams.set("response_mode", "query");
    authUrl.searchParams.set("scope", MICROSOFT_MAIL_SCOPES.join(" "));
    authUrl.searchParams.set("prompt", "select_account");
    if (typeof body?.loginHint === "string" && body.loginHint.includes("@")) {
      authUrl.searchParams.set("login_hint", body.loginHint.trim());
    }
    authUrl.searchParams.set("state", state);

    return json({ authUrl: authUrl.toString() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start Microsoft connection";
    const status = message.includes("auth") || message.includes("authenticated") ? 401 : 500;
    return json({ error: message }, status);
  }
});

import { adminClient, corsHeaders, encryptToken } from "../_shared/google-oauth.ts";
import {
  exchangeMicrosoftCodeForTokens,
  fetchMicrosoftProfile,
} from "../_shared/microsoft-oauth.ts";
import { normalizeAppRedirect } from "../_shared/safe-redirect.ts";

function redirect(path: string) {
  return new Response(null, { status: 302, headers: { Location: path, ...corsHeaders } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const appUrl = Deno.env.get("APP_URL") || Deno.env.get("VITE_APP_URL") || "";
  const extraOrigins = (Deno.env.get("ALLOWED_REDIRECT_ORIGINS") || "").split(",");
  const fallback = `${appUrl.replace(/\/$/, "")}/integrations?section=email`;

  try {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const oauthError = url.searchParams.get("error");
    const oauthErrorDesc = url.searchParams.get("error_description");
    if (oauthError) {
      return redirect(
        `${fallback}&outlook=error&reason=${encodeURIComponent(oauthErrorDesc || oauthError)}`,
      );
    }
    if (!code || !state) {
      return redirect(`${fallback}&outlook=error&reason=missing_code_or_state`);
    }

    const admin = adminClient();
    const { data: stateRow, error: stateErr } = await admin
      .from("microsoft_oauth_states")
      .select("state, user_id, organization_id, redirect_to, expires_at")
      .eq("state", state)
      .maybeSingle();

    if (stateErr || !stateRow) return redirect(`${fallback}&outlook=error&reason=invalid_state`);
    await admin.from("microsoft_oauth_states").delete().eq("state", state);
    if (new Date(stateRow.expires_at).getTime() < Date.now()) {
      return redirect(`${fallback}&outlook=error&reason=expired_state`);
    }

    const tokens = await exchangeMicrosoftCodeForTokens(code);
    const profile = await fetchMicrosoftProfile(tokens.access_token);
    const accessCiphertext = await encryptToken(tokens.access_token);

    const { data: existing } = await admin
      .from("user_email_accounts")
      .select("refresh_token_ciphertext")
      .eq("user_id", stateRow.user_id)
      .eq("provider", "outlook_oauth")
      .eq("email_address", profile.email)
      .maybeSingle();

    const refreshCiphertext = tokens.refresh_token
      ? await encryptToken(tokens.refresh_token)
      : existing?.refresh_token_ciphertext ?? null;

    const expiresAt = tokens.expires_in
      ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
      : null;

    const { error: upsertErr } = await admin.from("user_email_accounts").upsert(
      {
        user_id: stateRow.user_id,
        organization_id: stateRow.organization_id,
        provider: "outlook_oauth",
        auth_mode: "oauth",
        email_address: profile.email,
        display_name: profile.displayName,
        status: "connected",
        scope: tokens.scope || "",
        access_token_ciphertext: accessCiphertext,
        refresh_token_ciphertext: refreshCiphertext,
        expires_at: expiresAt,
        sync_enabled: true,
        last_error: null,
      },
      { onConflict: "user_id,provider,email_address" },
    );
    if (upsertErr) throw upsertErr;

    const target = normalizeAppRedirect(
      stateRow.redirect_to,
      appUrl,
      "/integrations?section=email",
      extraOrigins,
    );
    const sep = target.includes("?") ? "&" : "?";
    return redirect(`${target}${sep}outlook=connected`);
  } catch (err) {
    const reason = encodeURIComponent(err instanceof Error ? err.message : "outlook_connection_failed");
    return redirect(`${fallback}&outlook=error&reason=${reason}`);
  }
});

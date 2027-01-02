import {
  corsHeaders,
  encryptToken,
  exchangeCodeForTokens,
  fetchGoogleUserInfo,
  hasGmailScope,
  startGmailPubSubWatch,
  adminClient,
} from "../_shared/google-oauth.ts";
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
    if (oauthError) return redirect(`${fallback}&google=error&reason=${encodeURIComponent(oauthError)}`);
    if (!code || !state) return redirect(`${fallback}&google=error&reason=missing_code_or_state`);

    const admin = adminClient();
    // Atomic single-use state consumption (DELETE ... RETURNING) eliminates TOCTOU replay races.
    let stateRow: {
      state: string;
      user_id: string;
      organization_id: string | null;
      redirect_to: string | null;
      expires_at: string;
      code_verifier?: string | null;
    } | null = null;

    let delRes = await admin
      .from("google_oauth_states")
      .delete()
      .eq("state", state)
      .select("state, user_id, organization_id, redirect_to, expires_at, code_verifier")
      .maybeSingle();

    if (delRes.error && /code_verifier|42703|schema cache/i.test(delRes.error.message)) {
      delRes = await admin
        .from("google_oauth_states")
        .delete()
        .eq("state", state)
        .select("state, user_id, organization_id, redirect_to, expires_at")
        .maybeSingle();
    }
    stateRow = delRes.data ?? null;

    if (delRes.error || !stateRow) return redirect(`${fallback}&google=error&reason=invalid_state`);
    if (new Date(stateRow.expires_at).getTime() < Date.now()) {
      return redirect(`${fallback}&google=error&reason=expired_state`);
    }

    const tokens = await exchangeCodeForTokens(code, stateRow.code_verifier ?? null);
    const googleUser = await fetchGoogleUserInfo(tokens.access_token);
    if (!googleUser.email) throw new Error("Google account did not return an email address");

    const normalizedEmail = googleUser.email.trim().toLowerCase();
    const grantedScope = tokens.scope ?? "";
    const gmailGranted = hasGmailScope(grantedScope);
    const accessCiphertext = await encryptToken(tokens.access_token);

    // Look up existing refresh tokens scoped to THIS exact email address so connecting a
    // second Gmail account never reuses another mailbox's refresh token.
    const { data: existingEmailAcc } = await admin
      .from("user_email_accounts")
      .select("refresh_token_ciphertext")
      .eq("user_id", stateRow.user_id)
      .eq("provider", "gmail_oauth")
      .eq("email_address", normalizedEmail)
      .maybeSingle();

    const { data: existingGoogleConn } = await admin
      .from("user_google_connections")
      .select("google_email, refresh_token_ciphertext")
      .eq("user_id", stateRow.user_id)
      .maybeSingle();

    const matchingConnRefresh =
      existingGoogleConn?.google_email?.toLowerCase() === normalizedEmail
        ? existingGoogleConn.refresh_token_ciphertext
        : null;

    const refreshCiphertext = tokens.refresh_token
      ? await encryptToken(tokens.refresh_token)
      : existingEmailAcc?.refresh_token_ciphertext ?? matchingConnRefresh ?? null;

    const expiresAt = tokens.expires_in
      ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
      : null;

    // Synchronize the user_email_accounts state FIRST so user_google_connections.gmail_tasks_enabled
    // is never persisted as true if inbox account registration fails.
    let gmailAccountConnected = false;
    if (gmailGranted) {
      // Optionally register Gmail Cloud Pub/Sub watch for real-time push sync when configured.
      const watch = await startGmailPubSubWatch(tokens.access_token).catch(() => null);
      const baseAccountPayload = {
        user_id: stateRow.user_id,
        organization_id: stateRow.organization_id,
        provider: "gmail_oauth",
        auth_mode: "oauth",
        email_address: normalizedEmail,
        display_name: googleUser.name?.trim() || normalizedEmail,
        status: "connected",
        scope: grantedScope,
        access_token_ciphertext: accessCiphertext,
        refresh_token_ciphertext: refreshCiphertext,
        expires_at: expiresAt,
        sync_enabled: true,
        last_error: null,
      };
      let { error: emailAccountErr } = await admin.from("user_email_accounts").upsert(
        watch
          ? {
              ...baseAccountPayload,
              watch_expiration: watch.expiration,
              watch_history_id: watch.historyId,
            }
          : baseAccountPayload,
        { onConflict: "user_id,provider,email_address" },
      );
      if (emailAccountErr && /watch_expiration|watch_history_id|42703|schema cache/i.test(emailAccountErr.message)) {
        const retry = await admin
          .from("user_email_accounts")
          .upsert(baseAccountPayload, { onConflict: "user_id,provider,email_address" });
        emailAccountErr = retry.error;
      }
      if (emailAccountErr) {
        console.error("Failed to upsert Gmail inbox account:", emailAccountErr);
        throw new Error(`Gmail inbox account setup failed: ${emailAccountErr.message}`);
      }
      gmailAccountConnected = true;
    } else {
      // Calendar-only reconnect: only disable the matching email's Gmail row if it lacked Gmail scope,
      // preserving any other Gmail mailboxes the user has connected.
      const { error: disableErr } = await admin
        .from("user_email_accounts")
        .update({
          status: "disconnected",
          sync_enabled: false,
          scope: grantedScope,
          last_error: "Gmail scope not granted on latest Google reconnect",
        })
        .eq("user_id", stateRow.user_id)
        .eq("provider", "gmail_oauth")
        .eq("email_address", normalizedEmail);
      if (disableErr) {
        console.error("Failed to disable stale Gmail inbox account:", disableErr);
        throw new Error(`Failed to clear stale Gmail inbox account: ${disableErr.message}`);
      }
    }

    const { count: connectedGmailCount } = await admin
      .from("user_email_accounts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", stateRow.user_id)
      .eq("provider", "gmail_oauth")
      .eq("status", "connected");

    const { error: upsertErr } = await admin.from("user_google_connections").upsert({
      user_id: stateRow.user_id,
      organization_id: stateRow.organization_id,
      google_email: normalizedEmail,
      google_sub: googleUser.sub ?? null,
      scope: grantedScope,
      access_token_ciphertext: accessCiphertext,
      refresh_token_ciphertext: refreshCiphertext,
      expires_at: expiresAt,
      calendar_sync_enabled: true,
      // Reflects freshly verified Gmail inbox setup (or other active Gmail accounts).
      gmail_tasks_enabled: gmailAccountConnected || (connectedGmailCount ?? 0) > 0,
    }, { onConflict: "user_id" });
    if (upsertErr) {
      if (gmailAccountConnected) {
        // Compensating rollback so a failed user_google_connections write never leaves an active inbox sync row.
        const { error: rollbackErr } = await admin
          .from("user_email_accounts")
          .update({
            status: "disconnected",
            sync_enabled: false,
            last_error: "Google connection save failed; please reconnect",
          })
          .eq("user_id", stateRow.user_id)
          .eq("provider", "gmail_oauth")
          .eq("email_address", normalizedEmail);
        if (rollbackErr) {
          console.error("Failed compensating rollback on user_email_accounts:", rollbackErr);
        }
      }
      throw upsertErr;
    }

    const target = normalizeAppRedirect(
      stateRow.redirect_to,
      appUrl,
      "/integrations?section=email",
      extraOrigins,
    );
    const separator = target.includes("?") ? "&" : "?";
    const statusParam = gmailAccountConnected ? "gmail=connected&google=connected" : "google=connected";
    return redirect(`${target}${separator}${statusParam}`);
  } catch (err) {
    const reason = encodeURIComponent(err instanceof Error ? err.message : "google_connection_failed");
    return redirect(`${fallback}&google=error&reason=${reason}`);
  }
});

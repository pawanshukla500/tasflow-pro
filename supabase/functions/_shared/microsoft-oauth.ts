// Microsoft Identity Platform v2.0 OAuth + Microsoft Graph Mail helpers.
// Supports both personal Outlook.com / Hotmail / Live accounts AND Microsoft 365 work accounts.

import { requiredEnv } from "./google-oauth.ts";

export const MICROSOFT_MAIL_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "User.Read",
  "Mail.Read",
  "Mail.Send",
];

export const MICROSOFT_REQUIRED_SECRETS = [
  "MICROSOFT_OAUTH_CLIENT_ID",
  "MICROSOFT_OAUTH_CLIENT_SECRET",
] as const;

export function microsoftTenant(): string {
  return (Deno.env.get("MICROSOFT_OAUTH_TENANT") || "common").trim() || "common";
}

export function microsoftRedirectUri(): string {
  const configured = Deno.env.get("MICROSOFT_OAUTH_REDIRECT_URI")?.trim();
  if (configured) return configured;
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  if (!supabaseUrl) throw new Error("MICROSOFT_OAUTH_REDIRECT_URI is not configured");
  return `${supabaseUrl}/functions/v1/microsoft-oauth-callback`;
}

export async function exchangeMicrosoftCodeForTokens(code: string) {
  const tenant = microsoftTenant();
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: requiredEnv("MICROSOFT_OAUTH_CLIENT_ID"),
      client_secret: requiredEnv("MICROSOFT_OAUTH_CLIENT_SECRET"),
      code,
      redirect_uri: microsoftRedirectUri(),
      grant_type: "authorization_code",
      scope: MICROSOFT_MAIL_SCOPES.join(" "),
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error_description || body?.error || "Microsoft token exchange failed");
  }
  return body as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
}

export async function refreshMicrosoftAccessToken(refreshToken: string) {
  const tenant = microsoftTenant();
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: requiredEnv("MICROSOFT_OAUTH_CLIENT_ID"),
      client_secret: requiredEnv("MICROSOFT_OAUTH_CLIENT_SECRET"),
      refresh_token: refreshToken,
      grant_type: "refresh_token",
      scope: MICROSOFT_MAIL_SCOPES.join(" "),
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error_description || body?.error || "Microsoft token refresh failed");
  }
  return body as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
}

export async function fetchMicrosoftProfile(accessToken: string): Promise<{
  email: string;
  displayName: string;
}> {
  const res = await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || "Failed to read Microsoft profile");
  }
  const email = String(body.mail || body.userPrincipalName || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new Error("Microsoft account did not return an email address");
  }
  return {
    email,
    displayName: String(body.displayName || email).trim(),
  };
}

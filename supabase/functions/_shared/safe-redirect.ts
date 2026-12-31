/**
 * Normalize an OAuth post-login redirect to an allowlisted origin.
 * Allows the configured APP_URL plus local development origins (localhost:8080 / 127.0.0.1:8080)
 * and any comma-separated origins in ALLOWED_REDIRECT_ORIGINS, while rejecting open redirects.
 */
export function normalizeAppRedirect(
  value: unknown,
  appUrl: string,
  fallbackPath = "/integrations?section=email",
  extraAllowedOrigins: string[] = [],
): string {
  const base = (appUrl || "").replace(/\/$/, "");
  const fallback = `${base}${fallbackPath.startsWith("/") ? fallbackPath : `/${fallbackPath}`}`;

  if (typeof value !== "string" || !value.trim()) return fallback;

  const raw = value.trim();

  // Relative app path only (not protocol-relative //evil.com)
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    return `${base}${raw}`;
  }

  const allowedOrigins = new Set<string>([
    "http://localhost:8080",
    "http://127.0.0.1:8080",
  ]);
  for (const rawOrigin of extraAllowedOrigins) {
    const trimmed = rawOrigin.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        allowedOrigins.add(parsed.origin);
      }
    } catch {
      /* ignore malformed origin entry */
    }
  }
  try {
    if (base) allowedOrigins.add(new URL(base).origin);
  } catch {
    /* ignore malformed APP_URL */
  }

  try {
    const target = new URL(raw);
    if (target.protocol !== "https:" && target.protocol !== "http:") return fallback;
    if (!allowedOrigins.has(target.origin)) return fallback;
    return target.toString();
  } catch {
    return fallback;
  }
}

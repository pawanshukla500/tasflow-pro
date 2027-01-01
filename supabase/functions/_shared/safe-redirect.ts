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

  const allowedOrigins = new Set<string>();
  let isLocalAppUrl = !base;
  try {
    if (base) {
      const parsedBase = new URL(base);
      allowedOrigins.add(parsedBase.origin);
      isLocalAppUrl =
        parsedBase.hostname === "localhost" || parsedBase.hostname === "127.0.0.1";
    }
  } catch {
    /* ignore malformed APP_URL */
  }
  // Only permit loopback origins implicitly when running against a local APP_URL;
  // production deployments must opt in via ALLOWED_REDIRECT_ORIGINS.
  if (isLocalAppUrl) {
    allowedOrigins.add("http://localhost:8080");
    allowedOrigins.add("http://127.0.0.1:8080");
  }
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
    const target = new URL(raw);
    if (target.protocol !== "https:" && target.protocol !== "http:") return fallback;
    if (!allowedOrigins.has(target.origin)) return fallback;
    return target.toString();
  } catch {
    return fallback;
  }
}

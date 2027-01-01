/**
 * Shared SSRF-safe host validation, timeout-bounded TLS/read helpers, and safe IMAP
 * credential encoding for Edge Functions (`email-account-connect`, `email-sync`).
 */

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

export function isPrivateOrBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;

  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    return isPrivateIpv4(ip);
  }

  // IPv4-mapped IPv6 (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
  const mappedV4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mappedV4) {
    return isPrivateIpv4(mappedV4[1]);
  }
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }

  if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") {
    return true;
  }
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(ip)) return true; // Unique-local fc00::/7
  if (/^fe[89ab][0-9a-f]:/i.test(ip)) return true; // Link-local fe80::/10
  if (/^ff[0-9a-f]{2}:/i.test(ip)) return true; // Multicast
  return false;
}

export function isBlockedHostname(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.+$/, "");
  if (!h || /[\s\r\n\0/\\@]/.test(h)) return true;
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".arpa")
  ) {
    return true;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":")) {
    return isPrivateOrBlockedIp(h);
  }
  return false;
}

/**
 * Validates that a host is not a local/internal name and resolves via DNS strictly
 * to public IP addresses (preventing DNS-rebinding/SSRF to loopback, RFC1918, or metadata IPs).
 * Returns both the normalized hostname (for TLS SNI & certificate verification) and a validated
 * public IP address (to pin the TCP socket without a second DNS lookup).
 */
export async function resolveSafePublicHost(
  rawHost: string,
): Promise<{ hostname: string; ip: string }> {
  const host = rawHost.trim().toLowerCase().replace(/\.+$/, "");
  if (isBlockedHostname(host)) {
    throw new Error("Enter a valid public mail server host");
  }

  // If the host is an IP literal, we already verified it is public above.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) {
    return { hostname: host, ip: host.replace(/^\[|\]$/g, "") };
  }

  const [v4, v6] = await Promise.all([
    Deno.resolveDns(host, "A").catch(() => [] as string[]),
    Deno.resolveDns(host, "AAAA").catch(() => [] as string[]),
  ]);
  const ips = [...v4, ...v6];
  if (ips.length === 0) {
    throw new Error(`Could not resolve mail server host: ${host}`);
  }
  for (const ip of ips) {
    if (isPrivateOrBlockedIp(ip)) {
      throw new Error("Mail server host resolves to a restricted private or loopback network");
    }
  }
  return { hostname: host, ip: ips[0] };
}

export async function assertSafePublicHost(rawHost: string): Promise<string> {
  const resolved = await resolveSafePublicHost(rawHost);
  return resolved.hostname;
}

/**
 * Connects over TCP directly to the DNS-validated public IP (preventing DNS rebinding)
 * and upgrades the connection to TLS using the original hostname for SNI and certificate checks.
 */
export async function connectSafeImapTls(
  rawHost: string,
  port: number,
  timeoutMs: number,
): Promise<{ conn: Deno.TlsConn; hostname: string }> {
  const { hostname, ip } = await resolveSafePublicHost(rawHost);
  const tcpConn = await withTimeout(
    Deno.connect({ hostname: ip, port }),
    timeoutMs,
    `Timed out connecting to IMAP server ${hostname}:${port}`,
  );
  try {
    const tlsConn = await withTimeout(
      Deno.startTls(tcpConn, { hostname }),
      timeoutMs,
      `Timed out during TLS handshake with IMAP server ${hostname}:${port}`,
    );
    return { conn: tlsConn, hostname };
  } catch (err) {
    try {
      tcpConn.close();
    } catch {
      /* ignore close errors */
    }
    throw err;
  }
}

/**
 * Rejects CR/LF/NUL control characters before IMAP quoted-string escaping so credentials
 * can never break out of LOGIN and inject additional IMAP command lines.
 */
export function quoteImapString(value: string, label: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`${label} contains unsupported control characters`);
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Races a promise against a bounded timeout, always clearing the timer on completion. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

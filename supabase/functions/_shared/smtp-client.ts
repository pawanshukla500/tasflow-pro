/**
 * SSRF-safe TLS/STARTTLS SMTP client for sending replies and composed emails
 * through any user-connected IMAP/SMTP mailbox (Zoho, Gmail App Password, Yahoo,
 * iCloud, Fastmail, Hostinger, GoDaddy, cPanel, custom domains).
 */

import { resolveSafePublicHost, withTimeout } from "./imap-net.ts";

const SMTP_TIMEOUT_MS = 10_000;
const SAFE_EMAIL_RE = /^[^\s\r\n\0<>@]+@[^\s\r\n\0<>@]+\.[^\s\r\n\0<>@]+$/;

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function sanitizeEnvelopeEmail(email: string, label: string): string {
  const cleaned = email.replace(/[\r\n\0<>]/g, "").trim();
  if (!SAFE_EMAIL_RE.test(cleaned)) {
    throw new Error(`Invalid ${label} email address`);
  }
  return cleaned;
}

function encodeMimeSubject(raw: string): string {
  const singleLine = raw.replace(/[\r\n\0]+/g, " ").trim().slice(0, 900);
  if (/[^\x20-\x7E]/.test(singleLine)) {
    return `=?UTF-8?B?${toBase64Utf8(singleLine)}?=`;
  }
  return singleLine;
}

function dotStuffBody(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
}

interface SmtpConnLike {
  read(p: Uint8Array): Promise<number | null>;
  write(p: Uint8Array): Promise<number>;
  close(): void;
}

async function readSmtpResponse(conn: SmtpConnLike, decoder: TextDecoder): Promise<{ code: number; text: string }> {
  const buf = new Uint8Array(4096);
  let full = "";
  const deadline = Date.now() + SMTP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const remaining = Math.max(100, deadline - Date.now());
    const n = await withTimeout(conn.read(buf), remaining, "Timed out waiting for SMTP server response");
    if (n === null) break;
    full += decoder.decode(buf.subarray(0, n));
    const lines = full.split("\r\n").filter(Boolean);
    const last = lines[lines.length - 1] || "";
    // Final SMTP multiline response line has a space or end-of-line after the 3-digit code (RFC 5321)
    if (/^\d{3}(?: |$)/.test(last)) {
      return { code: Number(last.slice(0, 3)), text: full };
    }
  }
  const code = Number(full.slice(0, 3)) || 0;
  return { code, text: full };
}

async function writeLine(conn: SmtpConnLike, encoder: TextEncoder, line: string): Promise<void> {
  await withTimeout(conn.write(encoder.encode(`${line}\r\n`)), SMTP_TIMEOUT_MS, "Timed out writing to SMTP server");
}

export interface SendSmtpMailOptions {
  host: string;
  port: number;
  username: string;
  password: string;
  fromEmail: string;
  fromName?: string | null;
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  inReplyTo?: string | null;
}

export async function sendSmtpMail(opts: SendSmtpMailOptions): Promise<{ messageId: string }> {
  const { hostname, ip } = await resolveSafePublicHost(opts.host);
  const port = Number(opts.port) || 465;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid SMTP port");
  }
  if (/[\r\n\0]/.test(opts.username) || /[\r\n\0]/.test(opts.password)) {
    throw new Error("SMTP credentials contain unsupported control characters");
  }

  const fromEmail = sanitizeEnvelopeEmail(opts.fromEmail, "sender");
  const toList = opts.to.map((e) => sanitizeEnvelopeEmail(e, "recipient"));
  const ccList = (opts.cc || []).map((e) => sanitizeEnvelopeEmail(e, "cc"));
  if (toList.length === 0) throw new Error("At least one recipient is required");

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const tcp = await withTimeout(
    Deno.connect({ hostname: ip, port }),
    SMTP_TIMEOUT_MS,
    `Timed out connecting to SMTP server ${hostname}:${port}`,
  );

  let conn: SmtpConnLike = tcp;
  let closed = false;
  const closeSafe = () => {
    if (closed) return;
    closed = true;
    try {
      conn.close();
    } catch {
      /* ignore close errors */
    }
  };

  try {
    // Port 465 uses implicit TLS; ports like 587/2525 upgrade via STARTTLS.
    if (port === 465) {
      conn = await withTimeout(
        Deno.startTls(tcp, { hostname }),
        SMTP_TIMEOUT_MS,
        `Timed out during SMTP TLS handshake with ${hostname}:${port}`,
      );
      const greet = await readSmtpResponse(conn, decoder);
      if (greet.code < 200 || greet.code >= 300) {
        throw new Error(`SMTP greeting failed (${greet.code})`);
      }
      await writeLine(conn, encoder, "EHLO taskflow.local");
      const ehlo = await readSmtpResponse(conn, decoder);
      if (ehlo.code < 200 || ehlo.code >= 300) {
        throw new Error(`SMTP EHLO failed (${ehlo.code})`);
      }
    } else {
      const greet = await readSmtpResponse(conn, decoder);
      if (greet.code < 200 || greet.code >= 300) {
        throw new Error(`SMTP greeting failed (${greet.code})`);
      }
      await writeLine(conn, encoder, "EHLO taskflow.local");
      const ehlo = await readSmtpResponse(conn, decoder);
      if (ehlo.code < 200 || ehlo.code >= 300) {
        throw new Error(`SMTP EHLO failed (${ehlo.code})`);
      }
      if (!/STARTTLS/i.test(ehlo.text)) {
        throw new Error("SMTP server does not support STARTTLS encryption");
      }
      await writeLine(conn, encoder, "STARTTLS");
      const startTls = await readSmtpResponse(conn, decoder);
      if (startTls.code !== 220) {
        throw new Error(`SMTP STARTTLS rejected (${startTls.code})`);
      }
      conn = await withTimeout(
        Deno.startTls(tcp, { hostname }),
        SMTP_TIMEOUT_MS,
        `Timed out upgrading SMTP connection to TLS (${hostname}:${port})`,
      );
      await writeLine(conn, encoder, "EHLO taskflow.local");
      const ehlo2 = await readSmtpResponse(conn, decoder);
      if (ehlo2.code < 200 || ehlo2.code >= 300) {
        throw new Error(`SMTP post-TLS EHLO failed (${ehlo2.code})`);
      }
    }

    // Authenticate with AUTH PLAIN, falling back to AUTH LOGIN if rejected
    const plainPayload = toBase64Utf8(`\0${opts.username}\0${opts.password}`);
    await writeLine(conn, encoder, `AUTH PLAIN ${plainPayload}`);
    const authRes = await readSmtpResponse(conn, decoder);
    if (authRes.code !== 235) {
      await writeLine(conn, encoder, "AUTH LOGIN");
      const uPrompt = await readSmtpResponse(conn, decoder);
      if (uPrompt.code !== 334) {
        throw new Error("SMTP authentication failed — check your email and app password");
      }
      await writeLine(conn, encoder, toBase64Utf8(opts.username));
      const pPrompt = await readSmtpResponse(conn, decoder);
      if (pPrompt.code !== 334) {
        throw new Error("SMTP username rejected");
      }
      await writeLine(conn, encoder, toBase64Utf8(opts.password));
      const loginRes = await readSmtpResponse(conn, decoder);
      if (loginRes.code !== 235) {
        throw new Error("SMTP password rejected — check your app password");
      }
    }

    await writeLine(conn, encoder, `MAIL FROM:<${fromEmail}>`);
    const mailFrom = await readSmtpResponse(conn, decoder);
    if (mailFrom.code < 200 || mailFrom.code >= 300) {
      throw new Error(`SMTP MAIL FROM rejected (${mailFrom.code})`);
    }

    for (const rcpt of [...toList, ...ccList]) {
      await writeLine(conn, encoder, `RCPT TO:<${rcpt}>`);
      const rcptRes = await readSmtpResponse(conn, decoder);
      if (rcptRes.code < 200 || rcptRes.code >= 300) {
        throw new Error(`SMTP recipient ${rcpt} rejected (${rcptRes.code})`);
      }
    }

    await writeLine(conn, encoder, "DATA");
    const dataPrompt = await readSmtpResponse(conn, decoder);
    if (dataPrompt.code !== 354) {
      throw new Error(`SMTP DATA command rejected (${dataPrompt.code})`);
    }

    const messageId = `<tfp-${crypto.randomUUID()}@taskflow.local>`;
    const safeDisplayName = opts.fromName
      ? opts.fromName.replace(/[\r\n\0"<>]/g, "").trim().slice(0, 80)
      : "";
    const fromHeader = safeDisplayName ? `"${safeDisplayName}" <${fromEmail}>` : fromEmail;
    const headers = [
      `Message-ID: ${messageId}`,
      `Date: ${new Date().toUTCString()}`,
      `From: ${fromHeader}`,
      `To: ${toList.join(", ")}`,
      ...(ccList.length > 0 ? [`Cc: ${ccList.join(", ")}`] : []),
      `Subject: ${encodeMimeSubject(opts.subject)}`,
      ...(opts.inReplyTo && /^<[^>\r\n\0]+>$/.test(opts.inReplyTo.trim())
        ? [`In-Reply-To: ${opts.inReplyTo.trim()}`, `References: ${opts.inReplyTo.trim()}`]
        : []),
      'Content-Type: text/plain; charset="UTF-8"',
      "MIME-Version: 1.0",
    ];

    const mimeMessage = `${headers.join("\r\n")}\r\n\r\n${dotStuffBody(opts.body)}\r\n.`;
    await writeLine(conn, encoder, mimeMessage);
    const sendRes = await readSmtpResponse(conn, decoder);
    if (sendRes.code < 200 || sendRes.code >= 300) {
      throw new Error(`SMTP delivery failed (${sendRes.code})`);
    }

    await writeLine(conn, encoder, "QUIT").catch(() => {});
    return { messageId };
  } finally {
    closeSafe();
  }
}

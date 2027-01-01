import { type McpTool, objectSchema, permissionError } from "./types.ts";
import { assertCanViewTask, canDeleteTask, fetchTaskForRbac } from "./rbac.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const MAX_REDIRECTS = 3;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // Matches firebase-upload 10 MB cap

const TRUSTED_ATTACHMENT_HOSTS = new Set([
  "task.youthnic.shop",
  "firebasestorage.googleapis.com",
  "storage.googleapis.com",
  "github.com",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com",
  "user-images.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

/** Expand an IPv6 literal (including :: compression and embedded IPv4) into 8 16-bit groups. */
function parseIpv6Groups(raw: string): number[] | null {
  let ip = raw.toLowerCase().replace(/^\[|\]$/g, "");
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1) into two hex groups.
  const v4Match = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Match) {
    const octets = v4Match[1].split(".").map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = `${ip.slice(0, ip.length - v4Match[1].length)}${hi}:${lo}`;
  }

  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const all = [...left, ...Array(missing).fill("0"), ...right];
  if (all.length !== 8) return null;

  const groups: number[] = [];
  for (const part of all) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function isPrivateIpv6(rawIp: string): boolean {
  const g = parseIpv6Groups(rawIp);
  if (!g) return true; // Fail closed on unparseable addresses
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  const isAllZeroPrefix5 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;

  // :: (unspecified) and ::1 (loopback)
  if (isAllZeroPrefix5 && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) return true;
  // IPv4-mapped ::ffff:0:0/96 (both dotted and hex forms like ::ffff:7f00:1)
  if (isAllZeroPrefix5 && g5 === 0xffff) {
    const v4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isPrivateIpv4(v4);
  }
  // IPv4-compatible ::/96 and NAT64 64:ff9b::/96
  if (
    (isAllZeroPrefix5 && g5 === 0) ||
    (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
  ) {
    const v4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return isPrivateIpv4(v4);
  }
  // Link-local fe80::/10 (fe80..febf)
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // Unique local fc00::/7 (fc00..fdff)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // Multicast ff00::/8
  if ((g0 & 0xff00) === 0xff00) return true;
  // Documentation 2001:db8::/32
  if (g0 === 0x2001 && g1 === 0x0db8) return true;
  return false;
}

function isTrustedAttachmentHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (TRUSTED_ATTACHMENT_HOSTS.has(host)) return true;
  if (host.endsWith(".supabase.co") && host.split(".").length === 3) return true;
  return false;
}

async function assertSafeAttachmentUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("source_url must be a valid HTTPS URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("source_url must use https://");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("source_url must use standard HTTPS port 443");
  }
  if (parsed.username || parsed.password) {
    throw new Error("source_url cannot include embedded credentials");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!isTrustedAttachmentHost(host)) {
    throw new Error(
      "source_url host is not in the trusted attachment allowlist (GitHub, Firebase/GCS, Supabase Storage, task.youthnic.shop). Pass content_base64 for other files.",
    );
  }

  // Defense-in-depth: also verify resolved DNS records are strictly public IPs.
  let resolvedAny = false;
  for (const recordType of ["A", "AAAA"] as const) {
    try {
      const addrs = await Deno.resolveDns(host, recordType);
      for (const addr of addrs) {
        resolvedAny = true;
        if (recordType === "A" ? isPrivateIpv4(addr) : isPrivateIpv6(addr)) {
          throw new Error("source_url resolves to a restricted private or internal address");
        }
      }
    } catch (err) {
      const msg = (err as Error)?.message || "";
      if (/restricted private/i.test(msg)) throw err;
    }
  }
  if (!resolvedAny) {
    throw new Error("Could not resolve source_url hostname");
  }
  return parsed;
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel();
    throw new Error(`Remote attachment exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
  }
  if (!res.body) {
    return new Uint8Array(0);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Remote attachment exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function fetchSafeExternalFile(initialUrl: string): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafeAttachmentUrl(currentUrl);
    const res = await fetch(safeUrl.toString(), { redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw new Error(`Redirect response missing Location header (HTTP ${res.status})`);
      if (hop === MAX_REDIRECTS) throw new Error("Too many redirects while fetching source_url");
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Could not fetch source_url (HTTP ${res.status})`);
    }
    return res;
  }
  throw new Error("Could not fetch source_url");
}

export const attachmentTools: McpTool[] = [
  {
    name: "list_task_attachments",
    description: "List files attached to an accessible task (name + download URL).",
    inputSchema: objectSchema({ task_id: { type: "string" } }, ["task_id"]),
    handler: async ({ client, access }, args) => {
      const taskId = String(args.task_id);
      const task = await fetchTaskForRbac(client, taskId);
      assertCanViewTask(access, task);

      const { data, error } = await client
        .from("task_attachments")
        .select("id, file_name, file_url, mime_type, size_bytes, uploaded_by, created_at")
        .eq("task_id", taskId)
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data || [];
    },
  },
  {
    name: "add_task_attachment",
    description:
      "Attach a file to an accessible task. Provide either a trusted https:// source_url (GitHub, Firebase/GCS, Supabase Storage) or content_base64 (max 10 MB).",
    inputSchema: objectSchema(
      {
        task_id: { type: "string" },
        file_name: { type: "string", description: "Name to store, e.g. 'invoice.pdf'." },
        source_url: { type: "string", description: "Trusted HTTPS URL to fetch the file from." },
        content_base64: { type: "string", description: "Base64-encoded file bytes (alternative to source_url)." },
        mime_type: { type: "string", description: "Optional MIME type (e.g. text/csv, application/pdf)." },
      },
      ["task_id", "file_name"],
    ),
    handler: async ({ client, accessToken, userId, access }, args) => {
      const taskId = String(args.task_id);
      const task = await fetchTaskForRbac(client, taskId);
      assertCanViewTask(access, task);

      if (!accessToken) {
        throw new Error("User session token unavailable for file upload");
      }

      const fileName = String(args.file_name);
      const mime = args.mime_type ? String(args.mime_type) : "application/octet-stream";

      let blob: Blob;
      if (args.source_url) {
        const res = await fetchSafeExternalFile(String(args.source_url));
        const bytes = await readResponseWithLimit(res, MAX_ATTACHMENT_BYTES);
        blob = new Blob([bytes], {
          type: args.mime_type ? mime : (res.headers.get("content-type") || mime),
        });
      } else if (args.content_base64) {
        const bytes = decodeBase64(String(args.content_base64));
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          throw new Error("Attachment exceeds maximum allowed size (10 MB)");
        }
        blob = new Blob([bytes], { type: mime });
      } else {
        throw new Error("Provide either source_url or content_base64");
      }

      const form = new FormData();
      form.append("file", blob, fileName);
      form.append("filename", fileName);
      form.append("folder", "attachments");
      const upRes = await fetch(`${SUPABASE_URL}/functions/v1/firebase-upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      });
      const up = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !up?.url) throw new Error(up?.error || `Upload failed (HTTP ${upRes.status})`);

      const { data, error } = await client
        .from("task_attachments")
        .insert({
          task_id: taskId,
          file_name: fileName,
          file_url: up.url,
          file_path: up.path ?? null,
          mime_type: blob.type || mime,
          size_bytes: blob.size,
          uploaded_by: userId,
        })
        .select("id, file_name, file_url, mime_type, size_bytes, created_at")
        .single();
      if (error) throw permissionError(error, "attach files to this task");
      return data;
    },
  },
  {
    name: "delete_task_attachment",
    description:
      "Remove an attachment from a task (requires uploader, task creator, or Admin/Managing Director).",
    inputSchema: objectSchema({ attachment_id: { type: "string" } }, ["attachment_id"]),
    handler: async ({ client, userId, access }, args) => {
      const attachmentId = String(args.attachment_id);
      const { data: att, error: fetchErr } = await client
        .from("task_attachments")
        .select("id, task_id, uploaded_by")
        .eq("id", attachmentId)
        .maybeSingle();
      if (fetchErr) throw new Error(fetchErr.message);
      if (!att) throw new Error("Attachment not found");

      const task = await fetchTaskForRbac(client, att.task_id);
      assertCanViewTask(access, task);
      const permitted =
        access.hasFullAccess ||
        att.uploaded_by === userId ||
        (task != null && canDeleteTask(access, task));
      if (!permitted) {
        throw new Error(
          "Access denied: only the uploader, task creator, or Admin/Managing Director can delete this attachment.",
        );
      }

      const { error } = await client.from("task_attachments").delete().eq("id", attachmentId);
      if (error) throw permissionError(error, "delete this attachment");
      return { deleted: true, attachment_id: attachmentId };
    },
  },
];

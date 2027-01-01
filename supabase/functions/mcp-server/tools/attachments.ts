import { type McpTool, objectSchema, permissionError } from "./types.ts";
import { assertCanViewTask, canDeleteTask, fetchTaskForRbac } from "./rbac.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const MAX_REDIRECTS = 3;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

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
  if (a === 169 && b === 254) return true; // link-local & cloud metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("ff")) {
    return true;
  }
  const mappedV4 = ip.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedV4) return isPrivateIpv4(mappedV4[1]);
  return false;
}

function isIpLiteral(host: string): boolean {
  const stripped = host.replace(/^\[|\]$/g, "");
  return /^\d+\.\d+\.\d+\.\d+$/.test(stripped) || stripped.includes(":");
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
  if (parsed.username || parsed.password) {
    throw new Error("source_url cannot include embedded credentials");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("source_url cannot target private or local network hosts");
  }

  if (isIpLiteral(host)) {
    const bare = host.replace(/^\[|\]$/g, "");
    const blocked = bare.includes(":") ? isPrivateIpv6(bare) : isPrivateIpv4(bare);
    if (blocked) throw new Error("source_url cannot target private or local network IPs");
    return parsed;
  }

  // Resolve DNS A/AAAA records to prevent hostnames pointing to internal/metadata IPs.
  let resolvedAny = false;
  for (const recordType of ["A", "AAAA"] as const) {
    try {
      const addrs = await Deno.resolveDns(host, recordType);
      for (const addr of addrs) {
        resolvedAny = true;
        if (recordType === "A" ? isPrivateIpv4(addr) : isPrivateIpv6(addr)) {
          throw new Error("source_url resolves to a restricted private or internal network address");
        }
      }
    } catch (err) {
      const msg = (err as Error)?.message || "";
      if (/restricted private/i.test(msg)) throw err;
    }
  }
  if (!resolvedAny) {
    throw new Error("Could not safely resolve source_url hostname");
  }
  return parsed;
}

async function fetchSafeExternalFile(initialUrl: string): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafeAttachmentUrl(currentUrl);
    const res = await fetch(safeUrl.toString(), { redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new Error(`Redirect response missing Location header (HTTP ${res.status})`);
      if (hop === MAX_REDIRECTS) throw new Error("Too many redirects while fetching source_url");
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }
    if (!res.ok) throw new Error(`Could not fetch source_url (HTTP ${res.status})`);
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
      "Attach a file to an accessible task. Provide either a public https:// source_url or content_base64.",
    inputSchema: objectSchema(
      {
        task_id: { type: "string" },
        file_name: { type: "string", description: "Name to store, e.g. 'invoice.pdf'." },
        source_url: { type: "string", description: "Public HTTPS URL to fetch the file from." },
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
        const contentLen = Number(res.headers.get("content-length") || "0");
        if (contentLen > MAX_ATTACHMENT_BYTES) {
          throw new Error("Remote attachment exceeds maximum allowed size (25 MB)");
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          throw new Error("Remote attachment exceeds maximum allowed size (25 MB)");
        }
        blob = new Blob([bytes], {
          type: args.mime_type ? mime : (res.headers.get("content-type") || mime),
        });
      } else if (args.content_base64) {
        const bytes = decodeBase64(String(args.content_base64));
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          throw new Error("Attachment exceeds maximum allowed size (25 MB)");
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

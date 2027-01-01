import { type McpTool, objectSchema, permissionError } from "./types.ts";
import { assertCanViewTask, canDeleteTask, fetchTaskForRbac } from "./rbac.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function assertSafeAttachmentUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("source_url must be a valid HTTPS URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("source_url must use https://");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.)/.test(host)
  ) {
    throw new Error("source_url cannot target private or local network hosts");
  }
  return parsed;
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
        const safeUrl = assertSafeAttachmentUrl(String(args.source_url));
        const res = await fetch(safeUrl.toString());
        if (!res.ok) throw new Error(`Could not fetch source_url (HTTP ${res.status})`);
        blob = new Blob([new Uint8Array(await res.arrayBuffer())], {
          type: args.mime_type ? mime : (res.headers.get("content-type") || mime),
        });
      } else if (args.content_base64) {
        blob = new Blob([decodeBase64(String(args.content_base64))], { type: mime });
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

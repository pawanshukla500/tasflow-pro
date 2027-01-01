import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { McpAccessContext } from "./rbac.ts";

/** Identity + RLS-scoped client + resolved RBAC access context passed to every tool handler. */
export interface ToolContext {
  client: SupabaseClient;
  userId: string;
  email: string;
  organizationId: string | null;
  access: McpAccessContext;
  /** User's Supabase session JWT (used by tools that call user-scoped edge functions like attachments). */
  accessToken: string;
  authMethod?: "pat" | "oauth";
  /** Space-delimited OAuth scopes granted to this token (enforced on OAuth tokens). */
  scope?: string;
}

export interface McpTool {
  name: string;
  description: string;
  /** JSON Schema for the tool arguments. */
  inputSchema: Record<string, unknown>;
  /** Returns any JSON-serializable value; the server wraps it as text content. */
  handler: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;
}

/** Small helper for an object JSON Schema. */
export function objectSchema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return { type: "object", properties, required, additionalProperties: false };
}

/** Map Postgres RLS / privilege errors to a clean, actionable MCP tool error. */
export function permissionError(
  error: { code?: string; message?: string } | null | undefined,
  action: string,
): Error {
  const msg = String(error?.message || "");
  if (error?.code === "42501" || /row-level security|permission denied|violates.*policy/i.test(msg)) {
    return new Error(`Not permitted to ${action}. Check your workspace role or ownership.`);
  }
  return new Error(msg || `Could not ${action}.`);
}

/** Meta Model API — Muse Spark contributor tier. Prompts may train future Meta models. */

import { readMuseMessage } from "./museMessage.ts";

export const MUSE_MODEL = "muse-spark-1.3-contributor";
const MUSE_URL = "https://api.meta.ai/v1/chat/completions";

export function getMetaModelApiKey(): string | null {
  const key = Deno.env.get("META_MODEL_API_KEY")?.trim();
  return key || null;
}

/**
 * Muse Spark reasons before it writes. That reasoning is private and is not returned
 * to external callers, but it still spends the completion budget. A small budget
 * finishes during reasoning and `message.content` comes back empty.
 */
export function completionBudget(answerTokens?: number): number {
  const answer = answerTokens ?? 800;
  return Math.min(8192, Math.max(2048, answer + 1800));
}

interface Completion {
  text: string;
  refusal: string;
  finishReason: string;
  model: string;
}

async function complete(options: {
  apiKey: string;
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  maxCompletionTokens: number;
  reasoningEffort: "low" | "minimal";
}): Promise<Completion> {
  const response = await fetch(MUSE_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MUSE_MODEL,
      reasoning_effort: options.reasoningEffort,
      max_completion_tokens: options.maxCompletionTokens,
      max_tokens: options.maxCompletionTokens,
      messages: [
        { role: "system", content: options.system },
        { role: "user", content: options.user },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: options.schemaName,
          strict: true,
          schema: options.schema,
        },
      },
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Muse Spark failed (${response.status}): ${body.slice(0, 180)}`);
  }

  const data = await response.json();
  const message = readMuseMessage(data);
  const model = typeof data?.model === "string" && data.model ? data.model : MUSE_MODEL;
  if (!message.text) {
    const usage = data?.usage?.completion_tokens_details;
    const reasoningTokens = typeof usage?.reasoning_tokens === "number" ? usage.reasoning_tokens : "unknown";
    console.error(`Muse Spark empty content finish=${message.finishReason || "none"} reasoning_tokens=${reasoningTokens}`);
  }
  return { ...message, model };
}

export async function museJson(options: {
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  maxCompletionTokens?: number;
}): Promise<{ text: string; model: string }> {
  const apiKey = getMetaModelApiKey();
  if (!apiKey) {
    throw new Error("META_MODEL_API_KEY is not configured on the server");
  }

  const shared = {
    apiKey,
    system: options.system,
    user: options.user,
    schemaName: options.schemaName,
    schema: options.schema,
  };

  const first = await complete({
    ...shared,
    reasoningEffort: "minimal",
    maxCompletionTokens: completionBudget(options.maxCompletionTokens),
  });
  if (first.text) return { text: first.text, model: first.model };
  if (first.refusal) throw new Error(first.refusal);

  const second = await complete({
    ...shared,
    reasoningEffort: "low",
    maxCompletionTokens: Math.max(completionBudget(options.maxCompletionTokens), 4096),
  });
  if (second.text) return { text: second.text, model: second.model };
  if (second.refusal) throw new Error(second.refusal);

  const reason = second.finishReason || first.finishReason || "no finish reason";
  throw new Error(`Muse Spark returned an empty response (${reason})`);
}

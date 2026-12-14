/** Pure readers for a Muse Spark chat-completion payload. No network. */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

export function textOf(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content.map((part) => {
    if (typeof part === "string") return part;
    const record = asRecord(part);
    if (!record || record.type === "refusal") return "";
    return typeof record.text === "string" ? record.text : "";
  }).join("").trim();
}

/** Last JSON object in a reasoning trace, when the visible answer was left empty. */
export function jsonObjectIn(value: string): string {
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return "";
  const slice = value.slice(start, end + 1).trim();
  try {
    const parsed = JSON.parse(slice);
    return parsed && typeof parsed === "object" ? slice : "";
  } catch {
    return "";
  }
}

export function readMuseMessage(payload: unknown): { text: string; refusal: string; finishReason: string } {
  const choice = asRecord(Array.isArray(asRecord(payload)?.choices) ? (asRecord(payload)?.choices as unknown[])[0] : null);
  const message = asRecord(choice?.message);
  const refusal = typeof message?.refusal === "string" ? message.refusal.trim() : "";
  const direct = textOf(message?.content);
  if (direct) {
    return { text: direct, refusal, finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : "" };
  }
  const reasoning = textOf(message?.reasoning_content) || textOf(message?.reasoning);
  return {
    text: jsonObjectIn(reasoning),
    refusal,
    finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : "",
  };
}

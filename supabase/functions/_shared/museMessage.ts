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

/** Last complete JSON object in a reasoning trace, when the visible answer was left empty. */
export function jsonObjectIn(value: string): string {
  let last = "";
  let depth = 0;
  let start = -1;
  let inString = false;
  let escape = false;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (inString) {
      if (escape) escape = false;
      else if (char === "\\") escape = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") {
      inString = true;
      continue;
    }
    if (char === "{") {
      if (depth === 0) start = i;
      depth++;
      continue;
    }
    if (char !== "}" || depth === 0) continue;
    depth--;
    if (depth !== 0 || start < 0) continue;
    const slice = value.slice(start, i + 1);
    try {
      const parsed = JSON.parse(slice);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) last = slice;
    } catch {
      /* An earlier fragment can fail to parse. Keep scanning for a later object. */
    }
    start = -1;
  }

  return last;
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

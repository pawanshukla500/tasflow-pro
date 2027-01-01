import { describe, expect, it } from "vitest";
import { completionBudget } from "../../supabase/functions/_shared/muse.ts";
import { jsonObjectIn, readMuseMessage, textOf } from "../../supabase/functions/_shared/museMessage.ts";

describe("Muse Spark message reading", () => {
  it("reads a string answer", () => {
    expect(readMuseMessage({
      choices: [{ finish_reason: "stop", message: { content: ' {"description":"Clearer"} ' } }],
    }).text).toBe('{"description":"Clearer"}');
  });

  it("reads text parts when content is an array", () => {
    expect(textOf([
      { type: "text", text: '{"message":' },
      { type: "text", text: '"Done"}' },
      { type: "refusal", refusal: "no" },
    ])).toBe('{"message":"Done"}');
  });

  it("recovers JSON left only in the reasoning trace", () => {
    const payload = {
      choices: [{
        finish_reason: "length",
        message: {
          content: null,
          reasoning_content: 'Thinking...\n{"description":"Keep the facts."}',
        },
      }],
    };
    expect(readMuseMessage(payload).text).toBe('{"description":"Keep the facts."}');
    expect(jsonObjectIn("no object here")).toBe("");
    expect(jsonObjectIn('draft {"description":"old"} then {"description":"Keep the facts."}'))
      .toBe('{"description":"Keep the facts."}');
  });

  it("leaves room for reasoning in the completion budget", () => {
    expect(completionBudget(300)).toBeGreaterThanOrEqual(2048);
    expect(completionBudget(7000)).toBe(8192);
  });
});

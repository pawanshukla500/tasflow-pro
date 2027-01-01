import { describe, expect, it } from "vitest";
import { uniqueRealtimeChannelName } from "@/lib/realtimeChannel";

describe("uniqueRealtimeChannelName", () => {
  it("produces distinct channel names for concurrent subscriptions to the same topic", () => {
    const base = "in-app-notifications-9631e904-ebc6-4ea2-8481-7778e2c3c743";
    const a = uniqueRealtimeChannelName(base);
    const b = uniqueRealtimeChannelName(base);
    expect(a).not.toBe(b);
    expect(a.startsWith(`${base}-`)).toBe(true);
    expect(b.startsWith(`${base}-`)).toBe(true);
  });
});

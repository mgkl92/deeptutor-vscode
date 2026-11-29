import { describe, expect, it } from "vitest";

import {
  MAX_QUOTE_LENGTH,
  quoteAttachment,
  quoteText,
} from "../../vendor/upstream/lib/quote-attachments";
import { parseTurnEvent } from "../../vendor/upstream/contracts/parse/turn-event";
import {
  reconnectDelay,
  shouldReconnect,
} from "../../vendor/upstream/chat/transport/reconnect-policy";

// These tests exist to prove the vendored upstream modules are importable and
// behave under the extension's compiler settings (task 2.3), and to pin the two
// behaviours the extension relies on most: quote truncation and reconnect policy.

function decodeBase64Utf8(value: string): string {
  return Buffer.from(value, "base64").toString("utf8");
}

describe("vendored quote attachments", () => {
  it("builds a quote attachment whose base64 round-trips to the text", () => {
    const attachment = quoteAttachment("  const x = 1;\n  ");
    expect(attachment).not.toBeNull();
    expect(attachment?.type).toBe("quote");
    expect(attachment?.mimeType).toBe("text/markdown");
    expect(attachment?.base64).toBeTruthy();
    expect(decodeBase64Utf8(String(attachment?.base64))).toBe("const x = 1;");
  });

  it("returns null for blank input", () => {
    expect(quoteAttachment("   \n\t ")).toBeNull();
  });

  it("clips a selection to the upstream limit instead of refusing it", () => {
    const long = "x".repeat(MAX_QUOTE_LENGTH + 250);
    const attachment = quoteAttachment(long);
    expect(attachment).not.toBeNull();
    const decoded = decodeBase64Utf8(String(attachment?.base64));
    expect(decoded.length).toBe(MAX_QUOTE_LENGTH);
  });

  it("reads back text from either the quoted or the stored shape", () => {
    expect(quoteText({ text: "inline" })).toBe("inline");
    expect(quoteText({ base64: Buffer.from("stored", "utf8").toString("base64") })).toBe("stored");
  });
});

describe("vendored reconnect policy", () => {
  it("grows the delay but never exceeds its ceiling", () => {
    const delays = [0, 1, 2, 5, 10].map((attempt) =>
      reconnectDelay(attempt, () => 0.5),
    );
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(Math.max(...delays)).toBeLessThanOrEqual(8_000);
  });

  it("keeps retrying only while a turn is active or attempts remain", () => {
    expect(shouldReconnect({ attempt: 0, activeTurnId: "turn-1", pageVisible: false })).toBe(true);
    expect(shouldReconnect({ attempt: 0, activeTurnId: null, pageVisible: true })).toBe(true);
    expect(shouldReconnect({ attempt: 99, activeTurnId: null, pageVisible: true })).toBe(false);
    expect(shouldReconnect({ attempt: 0, activeTurnId: null, pageVisible: false })).toBe(false);
  });
});

describe("vendored event parser", () => {
  it("accepts a real turn event captured from the spike run", () => {
    const event = {
      type: "content",
      source: "chat",
      stage: "responding",
      content: "spike-ok",
      metadata: { call_id: "chat-responding-1", trace_role: "explore" },
      session_id: "unified_1_ab",
      turn_id: "turn_2_cd",
      seq: 4,
      timestamp: 1_700_000_000.5,
      protocol_version: "2.0",
    };
    const result = parseTurnEvent(event);
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "content") {
      expect(result.value.seq).toBe(4);
      expect(result.value.session_id).toBe("unified_1_ab");
    } else {
      throw new Error("expected a parsed content event");
    }
  });

  it("reports heartbeats as a distinct, non-fatal outcome", () => {
    const result = parseTurnEvent({ type: "heartbeat" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("heartbeat");
  });

  it("rejects frames that are not events", () => {
    const result = parseTurnEvent("not an event");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid");
  });
});

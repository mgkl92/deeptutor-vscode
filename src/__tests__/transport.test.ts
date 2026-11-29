import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { TurnTransport, terminalStatus } from "../transport/transport";
import type { RuntimeScheduler } from "../../vendor/upstream/chat/transport/TurnRuntimeClient";
import type { SocketMessageEvent, TurnSocket } from "../../vendor/upstream/chat/transport/socket";
import type { ServerEvent, StreamEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";

/**
 * Transport tests driven by fixtures captured from a real backend
 * (provenance: src/__tests__/fixtures/README.md).
 *
 * The upstream state machine is exercised as-is; the fake socket and fake
 * scheduler make ordering, gaps and reconnects deterministic.
 */

const FIXTURES = join(__dirname, "fixtures");

function loadFixture(name: string): unknown[] {
  return readFileSync(join(FIXTURES, name), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as unknown);
}

class FakeSocket implements TurnSocket {
  readyState = 0;
  readonly sent: Record<string, unknown>[] = [];
  private listeners = new Map<string, ((event: SocketMessageEvent) => void)[]>();

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.readyState = 3;
    this.emit("close", { data: undefined });
  }

  addEventListener(type: "open" | "message" | "close" | "error", listener: (event: SocketMessageEvent) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  open(): void {
    this.readyState = 1;
    this.emit("open", { data: undefined });
  }

  deliver(frame: unknown): void {
    this.emit("message", { data: JSON.stringify(frame) });
  }

  private emit(type: string, event: SocketMessageEvent): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function fakeScheduler() {
  let handle = 0;
  const timers = new Map<number, () => void>();
  const scheduler: RuntimeScheduler = {
    setTimeout(callback: () => void) {
      handle += 1;
      timers.set(handle, callback);
      return handle;
    },
    clearTimeout(h: unknown) {
      timers.delete(Number(h));
    },
  };
  return {
    scheduler,
    pending: () => timers.size,
    flush: () => {
      const due = [...timers.entries()];
      timers.clear();
      for (const [, callback] of due) callback();
    },
    flushAll: () => {
      for (let i = 0; i < 20 && timers.size > 0; i += 1) {
        const due = [...timers.entries()];
        timers.clear();
        for (const [, callback] of due) callback();
      }
    },
  };
}

function setup(port = 8001) {
  const socket = new FakeSocket();
  const time = fakeScheduler();
  const events: ServerEvent[] = [];
  const states: string[] = [];
  const diagnostics: string[] = [];
  const incompatible: { expected: string; received: string }[] = [];

  const transport = new TurnTransport({
    url: `ws://127.0.0.1:${port}/ws`,
    socketFactory: () => socket,
    scheduler: time.scheduler,
    onEvent: (event) => events.push(event),
    onState: (state) => states.push(state),
    onDiagnostic: (line) => diagnostics.push(line),
    onIncompatible: (detail) => incompatible.push(detail),
  });

  return { transport, socket, time, events, states, diagnostics, incompatible };
}

// ---------------------------------------------------------------------------
// 4.1 start_turn
// ---------------------------------------------------------------------------

describe("TurnTransport start", () => {
  it("sends a v2 start_turn with the capability, and connects to the resolved port", () => {
    const ctx = setup(8123);
    ctx.transport.connect();
    ctx.socket.open();

    ctx.transport.startTurn({ capability: "chat", content: "hello", sessionId: "unified_1", language: "en" });

    expect(ctx.socket.sent).toHaveLength(1);
    expect(ctx.socket.sent[0]).toMatchObject({
      type: "start_turn",
      protocol_version: "2.0",
      capability: "chat",
      content: "hello",
      session_id: "unified_1",
      language: "en",
    });
  });

  it("omits session_id on a new conversation", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    ctx.transport.startTurn({ capability: "chat", content: "hi" });
    expect(ctx.socket.sent[0]).not.toHaveProperty("session_id");
  });
});

// ---------------------------------------------------------------------------
// 4.2 ordered delivery over the captured happy-path turn
// ---------------------------------------------------------------------------

describe("TurnTransport ordering", () => {
  it("delivers a real turn in sequence order and tracks ids", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    for (const frame of loadFixture("turn-happy.ndjson")) ctx.socket.deliver(frame);

    expect(ctx.events).toHaveLength(8);
    const seqs = ctx.events.map((event) => (event as StreamEvent).seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ctx.transport.ids.sessionId).toBe("unified_1795941019356_65b99a42");
    expect(ctx.transport.ids.turnId).toBe("turn_1795941019425_ad95c25945");
    expect(terminalStatus(ctx.events[ctx.events.length - 1] as ServerEvent)).toBe("completed");
  });

  it("reorders a shuffled stream without losing or duplicating events", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    const frames = loadFixture("turn-happy.ndjson");
    const order = [0, 3, 4, 5, 6, 7, 1, 2];
    for (const index of order) ctx.socket.deliver(frames[index]);

    expect(ctx.events.map((event) => (event as StreamEvent).seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("drops a duplicate sequence number", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    const frames = loadFixture("turn-happy.ndjson");
    for (const frame of frames) ctx.socket.deliver(frame);
    ctx.socket.deliver(frames[3]);

    expect(ctx.events).toHaveLength(8);
  });

  it("asks for the missing suffix instead of rendering a gap", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    const frames = loadFixture("turn-happy.ndjson");
    ctx.socket.deliver(frames[0]);
    ctx.socket.deliver(frames[4]); // seq 5 with 2..4 missing

    expect(ctx.events).toHaveLength(1);
    ctx.time.flushAll();

    // The vendored client resumes with `resume_from` (seq), not `subscribe_turn`.
    const replay = ctx.socket.sent.find((command) => command.type === "resume_from");
    expect(replay).toMatchObject({ type: "resume_from", seq: 1 });
  });
});

// ---------------------------------------------------------------------------
// 4.4 cancel: terminal status decides, the ack arrives afterwards
// ---------------------------------------------------------------------------

describe("TurnTransport cancel", () => {
  it("reports the terminal status even though command_ack arrives after it", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();

    const frames = loadFixture("turn-cancel.ndjson");
    const ack = frames.at(-1);
    for (const frame of frames.slice(0, -1)) ctx.socket.deliver(frame);

    const statuses = ctx.events
      .filter((event) => event.type === "done" || event.type === "error")
      .map((event) => (event as StreamEvent).metadata?.status);
    // Both the terminal error and the done frame carry the cancelled status.
    expect(statuses).toEqual(["cancelled", "cancelled"]);
    expect(ctx.transport.ids.turnId).toBe("turn_1795941034572_918ec26876");

    ctx.socket.deliver(ack);
    expect(ctx.events.at(-1)).toMatchObject({ type: "command_ack", accepted: true });
  });

  it("sends cancel_turn for the current turn", async () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    for (const frame of loadFixture("turn-happy.ndjson").slice(0, 4)) ctx.socket.deliver(frame);

    const pending = ctx.transport.cancel();
    const cancelCommand = ctx.socket.sent.find((command) => command.type === "cancel_turn");
    expect(cancelCommand).toMatchObject({ turn_id: "turn_1795941019425_ad95c25945", protocol_version: "2.0" });

    ctx.socket.deliver({
      type: "command_ack",
      command_id: cancelCommand?.command_id,
      command_type: "cancel_turn",
      accepted: true,
      turn_id: "turn_1795941019425_ad95c25945",
      error_code: "",
      message: "",
      protocol_version: "2.0",
    });
    await expect(pending).resolves.toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4.5 ask_user round trip over the captured questionnaire
// ---------------------------------------------------------------------------

describe("TurnTransport wait_for_input", () => {
  it("surfaces the questionnaire, sends the reply, and finishes the turn", async () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();

    const frames = loadFixture("turn-ask-user.ndjson");
    const waitIndex = frames.findIndex((frame) => (frame as { type?: string }).type === "wait_for_input");
    expect(waitIndex).toBeGreaterThan(0);

    for (const frame of frames.slice(0, waitIndex + 1)) ctx.socket.deliver(frame);

    const wait = ctx.events.at(-1) as StreamEvent;
    expect(wait.type).toBe("wait_for_input");
    const ask = (wait.metadata as { ask_user?: { questions?: { id: string }[] } }).ask_user;
    expect(ask?.questions?.length).toBeGreaterThan(0);

    const pending = ctx.transport.reply({ text: "Linear algebra, beginner" });
    const replyCommand = ctx.socket.sent.find((command) => command.type === "submit_user_reply");
    expect(replyCommand).toMatchObject({
      type: "submit_user_reply",
      turn_id: ctx.transport.ids.turnId,
      text: "Linear algebra, beginner",
    });

    ctx.socket.deliver({
      type: "command_ack",
      command_id: replyCommand?.command_id,
      command_type: "submit_user_reply",
      accepted: true,
      turn_id: ctx.transport.ids.turnId,
      error_code: "",
      message: "",
      protocol_version: "2.0",
    });
    await expect(pending).resolves.toBe(true);

    for (const frame of frames.slice(waitIndex + 1)) ctx.socket.deliver(frame);
    const done = ctx.events.findLast((event) => event.type === "done");
    expect(terminalStatus(done as ServerEvent)).toBe("completed");
  });

  it("keeps the session title that arrives after done", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    for (const frame of loadFixture("turn-ask-user.ndjson")) ctx.socket.deliver(frame);

    const meta = ctx.events.filter((event) => event.type === "session_meta");
    expect(meta).toHaveLength(1);
    expect((meta[0] as StreamEvent).metadata?.title).toBe("Learning Linear Algebra From Zero");
  });
});

// ---------------------------------------------------------------------------
// 4.6 unknown frames and protocol mismatch
// ---------------------------------------------------------------------------

describe("TurnTransport robustness", () => {
  it("keeps an unknown frame's payload and continues", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    const frames = loadFixture("turn-happy.ndjson");
    ctx.socket.deliver(frames[0]);
    ctx.socket.deliver({ type: "brand_new_thing", protocol_version: "2.0", payload: { a: 1 } });
    ctx.socket.deliver(frames[1]);

    expect(ctx.transport.unmodelledFrames).toHaveLength(1);
    expect(ctx.transport.unmodelledFrames[0]).toMatchObject({ type: "brand_new_thing" });
    expect(ctx.diagnostics.join("\n")).toContain("brand_new_thing");
    // The stream keeps going.
    expect(ctx.events.map((event) => (event as StreamEvent).seq)).toEqual([1, 2]);
  });

  it("fails loudly on a protocol version it cannot speak", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    ctx.socket.deliver({ type: "session", protocol_version: "3.0", seq: 1, metadata: {} });

    expect(ctx.incompatible).toHaveLength(1);
    expect(ctx.incompatible[0]).toEqual({ expected: "2.0", received: "3.0" });
  });

  it("ignores heartbeats without noise", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    ctx.socket.deliver({ type: "heartbeat" });
    expect(ctx.events).toHaveLength(0);
    expect(ctx.diagnostics.filter((line) => line.includes("heartbeat"))).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 4.3 reconnect
// ---------------------------------------------------------------------------

describe("TurnTransport reconnect", () => {
  it("reconnects after a close during an active turn and resumes from the cursor", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    for (const frame of loadFixture("turn-happy.ndjson").slice(0, 3)) ctx.socket.deliver(frame);
    const { turnId, afterSeq } = ctx.transport.cursor;
    expect(turnId).not.toBeNull();

    ctx.socket.close();
    expect(ctx.transport.state).toBe("recovering");

    ctx.time.flushAll();
    // A second socket is created by the factory; the resume cursor is preserved.
    expect(ctx.transport.cursor).toEqual({ turnId, afterSeq });
  });

  it("subscribes to a turn this client did not start (opening a session)", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();

    ctx.transport.subscribeTurn("turn-e2e-1", 0);

    const subscribe = ctx.socket.sent.find((command) => command.type === "subscribe_turn");
    expect(subscribe).toMatchObject({
      type: "subscribe_turn",
      turn_id: "turn-e2e-1",
      after_seq: 0,
      protocol_version: "2.0",
    });
    expect(ctx.transport.ids.turnId).toBe("turn-e2e-1");
  });

  it("stops for good once told to stop", () => {
    const ctx = setup();
    ctx.transport.connect();
    ctx.socket.open();
    ctx.transport.stop();
    expect(ctx.transport.state).toBe("stopped");
  });
});

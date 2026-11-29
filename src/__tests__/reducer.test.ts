import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  beginTurn,
  classifyError,
  clearConversation,
  initialState,
  markBackendFailure,
  reduce,
  type ChatState,
} from "../ui/reducer";
import type { ServerEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";

/**
 * Reducer tests: the panel's behaviour, driven by the frames a real backend
 * sent (see src/__tests__/fixtures/README.md).
 */

const FIXTURES = join(__dirname, "fixtures");

function load(name: string): ServerEvent[] {
  return readFileSync(join(FIXTURES, name), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as ServerEvent);
}

function fold(events: ServerEvent[], start: ChatState = initialState): ChatState {
  return events.reduce(reduce, start);
}

// ---------------------------------------------------------------------------
// 5.3 narration vs answer
// ---------------------------------------------------------------------------

describe("narration and answer", () => {
  it("settles streamed text into the answer when the round says it was the finish", () => {
    const state = fold(load("turn-happy.ndjson"));
    expect(state.status).toBe("completed");
    expect(state.answer).toContain("spike-ok");
    // The same text must not be duplicated into narration.
    expect(state.narration).not.toContain("spike-ok");
    expect(state.sessionId).toBe("unified_1795941019356_65b99a42");
    expect(state.usage?.totalTokens).toBeGreaterThan(0);
  });

  it("keeps a turn with tool calls readable and ends with an answer", () => {
    const state = fold(load("turn-ask-user.ndjson"));
    expect(state.status).toBe("completed");
    expect(state.tools.length).toBeGreaterThan(0);
    expect(state.answer.length).toBeGreaterThan(0);
    expect(state.title).toBe("Learning Linear Algebra From Zero");
  });

  it("sends pre-tool narration to the collapsible side, not the answer", () => {
    const state = fold([
      contentEvent(2, "round-a", "Let me look that up. "),
      progressEvent(3, "round-a", "narration"),
      contentEvent(4, "round-b", "Here is the answer."),
      progressEvent(5, "round-b", "finish"),
      doneEvent(6, "completed"),
    ] as ServerEvent[]);

    expect(state.narration).toContain("Let me look that up.");
    expect(state.answer).toBe("Here is the answer.");
  });

  it("does not lose buffered text if the turn ends without a role marker", () => {
    const state = fold([
      contentEvent(2, "round-a", "unmarked text"),
      doneEvent(3, "completed"),
    ] as ServerEvent[]);
    expect(state.answer).toContain("unmarked text");
  });
});

// ---------------------------------------------------------------------------
// 5.4 tool timeline
// ---------------------------------------------------------------------------

describe("tool timeline", () => {
  it("shows a successful call with its result", () => {
    const state = fold([
      toolCallEvent(2, "call-1", "web_search", { query: "fourier" }),
      toolResultEvent(3, "call-1", "web_search", "3 results"),
    ] as ServerEvent[]);

    expect(state.tools).toHaveLength(1);
    expect(state.tools[0]).toMatchObject({ id: "call-1", name: "web_search", status: "ok" });
    expect(state.tools[0].argsPreview).toContain("fourier");
    expect(state.tools[0].resultPreview).toContain("3 results");
  });

  it("marks a failing call and keeps the error text", () => {
    const state = fold([
      toolCallEvent(2, "call-1", "exec", { code: "print(1)" }),
      toolResultEvent(3, "call-1", "exec", "Error: command failed with exit code 1"),
    ] as ServerEvent[]);

    expect(state.tools[0].status).toBe("error");
    expect(state.tools[0].resultPreview).toContain("exit code 1");
  });

  it("keeps multiple tool calls in order", () => {
    const state = fold([
      toolCallEvent(2, "call-1", "rag", {}),
      toolCallEvent(3, "call-2", "web_fetch", {}),
      toolResultEvent(4, "call-1", "rag", "ok"),
      toolResultEvent(5, "call-2", "web_fetch", "ok"),
    ] as ServerEvent[]);

    expect(state.tools.map((tool) => tool.name)).toEqual(["rag", "web_fetch"]);
    expect(state.tools.every((tool) => tool.status === "ok")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5.6 state machine
// ---------------------------------------------------------------------------

describe("panel state machine", () => {
  it("walks idle -> running -> waiting_input -> running -> completed", () => {
    const events = load("turn-ask-user.ndjson");
    const waitIndex = events.findIndex((event) => event.type === "wait_for_input");

    let state = beginTurn(initialState, { capability: "ask_questions" });
    expect(state.status).toBe("running");

    for (const event of events.slice(0, waitIndex + 1)) state = reduce(state, event);
    expect(state.status).toBe("waiting_input");
    expect(state.questions.length).toBeGreaterThan(0);
    expect(state.questions[0].options.length).toBeGreaterThan(0);

    // The reply itself is a host action; the next frames put the turn back to work.
    for (const event of events.slice(waitIndex + 1)) state = reduce(state, event);
    expect(state.status).toBe("completed");
    expect(state.questions).toHaveLength(0);
  });

  it("marks a cancelled turn as finished, not failed", () => {
    const state = fold(load("turn-cancel.ndjson"));
    expect(state.status).toBe("completed");
    expect(state.error).toBeUndefined();
  });

  it("reports a failed turn with its message", () => {
    const state = fold([
      errorEvent(2, "No active LLM model is configured.", "internal_error", true),
      doneEvent(3, "failed"),
    ] as ServerEvent[]);
    expect(state.status).toBe("failed");
    expect(state.error?.message).toContain("No active LLM model");
  });

  it("treats a non-terminal error as an inline notice, not a dead turn", () => {
    const state = fold([
      errorEvent(2, "tool hiccup", "internal_error", true, false),
    ] as ServerEvent[]);
    expect(state.status).not.toBe("failed");
    expect(state.error?.message).toContain("tool hiccup");
  });

  it("marks a backend failure distinctly from a model failure", () => {
    const state = markBackendFailure(initialState, "DeepTutor was not found on this machine.", [
      'pip install "deeptutor[server]"',
    ]);
    expect(state.status).toBe("failed");
    expect(state.error?.category).toBe("backend");
    expect(state.error?.remedies?.[0]).toContain("deeptutor[server]");
  });

  it("keeps loaded history when the next turn starts", () => {
    // Spec: chat-surface 历史轮次与实时轮次可区分 — a new turn is shown next to
    // the loaded history, so the loader must not be wiped by beginTurn.
    const history = [
      {
        id: "saved-0",
        question: "Earlier question",
        questionAttachments: [],
        answer: "Earlier answer",
        tools: [],
      },
    ];
    const loaded = { ...initialState, history };
    const next = beginTurn(loaded, { capability: "chat" });
    expect(next.history).toHaveLength(1);
    expect(next.history[0].answer).toBe("Earlier answer");
    expect(next.answer).toBe("");
  });

  it("clears the conversation without losing the sequence cursor", () => {
    const state = fold(load("turn-happy.ndjson"));
    const cleared = clearConversation(state);
    expect(cleared.answer).toBe("");
    expect(cleared.tools).toHaveLength(0);
    expect(cleared.seq).toBe(state.seq);
  });
});

// ---------------------------------------------------------------------------
// 5.7 error classification
// ---------------------------------------------------------------------------

describe("error classification", () => {
  it("does not call a missing model a connection problem", () => {
    expect(classifyError("internal_error", {}, "chat")).toBe("provider");
    const state = fold([
      errorEvent(2, "No active LLM model is configured. Please set it in Settings > Language models.", "internal_error", true),
      doneEvent(3, "failed"),
    ] as ServerEvent[]);
    expect(state.error?.category).toBe("provider");
    expect(state.error?.message).toContain("Settings");
  });

  it("classifies provider, tool and infrastructure codes", () => {
    expect(classifyError("provider_error", {}, "chat")).toBe("provider");
    expect(classifyError("internal_error", { tool_name: "exec" }, "chat")).toBe("tool");
    expect(classifyError("worker_lost", {}, "chat")).toBe("backend");
    expect(classifyError("lease_lost", {}, "chat")).toBe("backend");
  });

  it("maps protocol_error to the protocol bucket", () => {
    const state = reduce(initialState, {
      type: "protocol_error",
      error_code: "protocol_version",
      message: "Unsupported protocol version",
      retryable: false,
      protocol_version: "2.0",
    } as unknown as ServerEvent);
    expect(state.status).toBe("failed");
    expect(state.error?.category).toBe("protocol");
    expect(state.error?.message).toContain("protocol_version");
  });
});

// ---------------------------------------------------------------------------
// event builders for the synthetic cases
// ---------------------------------------------------------------------------

function base(seq: number, type: string) {
  return {
    type,
    source: "chat",
    stage: "responding",
    content: "",
    metadata: {},
    session_id: "unified_x",
    turn_id: "turn_x",
    seq,
    timestamp: 1_700_000_000 + seq,
    protocol_version: "2.0",
  };
}

function contentEvent(seq: number, callId: string, text: string) {
  return { ...base(seq, "content"), content: text, metadata: { call_id: callId, trace_role: "explore" } };
}

function progressEvent(seq: number, callId: string, callRole: string) {
  return { ...base(seq, "progress"), metadata: { call_id: callId, call_role: callRole, call_state: "complete" } };
}

function toolCallEvent(seq: number, callId: string, name: string, args: unknown) {
  return { ...base(seq, "tool_call"), content: name, metadata: { call_id: callId, args } };
}

function toolResultEvent(seq: number, callId: string, name: string, text: string) {
  return { ...base(seq, "tool_result"), content: text, metadata: { call_id: callId, tool_name: name } };
}

function errorEvent(
  seq: number,
  message: string,
  code: string,
  retryable: boolean,
  terminal = true,
) {
  return {
    ...base(seq, "error"),
    content: message,
    metadata: { error_code: code, retryable, turn_terminal: terminal },
  };
}

function doneEvent(seq: number, status: string) {
  return { ...base(seq, "done"), metadata: { status } };
}

import type { ServerEvent, StreamEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";
import type { AttachmentChip } from "../shared/messages";

/**
 * Pure "events -> panel state" reducer (spec: chat-surface).
 *
 * Living outside the webview and outside vscode makes the tricky parts
 * testable against the real captured frames in `src/__tests__/fixtures/`:
 * narration vs answer, the tool timeline, the six states, and error classes.
 */

export type ChatStatus = "idle" | "connecting" | "running" | "waiting_input" | "completed" | "failed";

export type ErrorCategory = "backend" | "protocol" | "provider" | "tool";

export interface ToolEntry {
  id: string;
  name: string;
  argsPreview: string;
  status: "running" | "ok" | "error";
  resultPreview?: string;
}

export interface Citation {
  title: string;
  url?: string;
  path?: string;
  line?: number;
}

export interface AskQuestion {
  id: string;
  header?: string;
  prompt: string;
  multiSelect: boolean;
  options: { label: string; description?: string }[];
}

export interface ChatError {
  category: ErrorCategory;
  message: string;
  retryable: boolean;
  remedies?: string[];
}

import type { HistoryTurn } from "../sessions/history";

export type { HistoryTurn };

export interface ChatState {
  status: ChatStatus;
  sessionId?: string;
  turnId?: string;
  title?: string;
  /** Model narration and reasoning: shown dim and collapsible. */
  narration: string;
  /** The user-facing answer. */
  answer: string;
  tools: ToolEntry[];
  citations: Citation[];
  questions: AskQuestion[];
  intro?: string;
  error?: ChatError;
  usage?: { totalTokens?: number; costUsd?: number };
  /** Highest sequence number seen, for resume. */
  seq: number;
  /**
   * What this turn was sent with. Kept on the state so a sent message stays
   * traceable: the chips remain clickable after the turn finishes.
   */
  /** Completed turns loaded from a saved session, oldest first. */
  history: HistoryTurn[];
  sent: AttachmentChip[];
  /**
   * Text streamed but not yet classified. DeepTutor streams every round's text
   * as `content` and only says whether that text was narration or the final
   * answer when the round's `progress` marker arrives (call_role). Buffering per
   * call id is what upstream's own renderer does.
   */
  pending: Record<string, string>;
}

export const initialState: ChatState = {
  status: "idle",
  narration: "",
  answer: "",
  tools: [],
  citations: [],
  questions: [],
  seq: 0,
  sent: [],
  pending: {},
  history: [],
};

export function reduce(state: ChatState, event: ServerEvent): ChatState {
  switch (event.type) {
    case "session":
      return applySession(state, event as StreamEvent);
    case "session_meta":
      return applySessionMeta(state, event as StreamEvent);
    case "thinking":
      return appendNarration(state, text(event));
    case "content":
      return appendContent(state, event as StreamEvent);
    case "progress":
      return applyProgress(state, event as StreamEvent);
    case "tool_call":
      return applyToolCall(state, event as StreamEvent);
    case "tool_result":
      return applyToolResult(state, event as StreamEvent);
    case "wait_for_input":
      return applyWaitForInput(state, event as StreamEvent);
    case "sources":
      return { ...state, citations: [...state.citations, ...citationsOf(event as StreamEvent)] };
    case "result":
      return applyResult(state, event as StreamEvent);
    case "error":
      return applyError(state, event as StreamEvent);
    case "protocol_error": {
      // Not a stream event: it carries no seq and no timestamp.
      const frame = event as { error_code?: unknown; message?: unknown; retryable?: unknown };
      const code = typeof frame.error_code === "string" && frame.error_code ? frame.error_code : "protocol";
      const message = typeof frame.message === "string" && frame.message
        ? frame.message
        : "The backend rejected the request.";
      return {
        ...state,
        status: "failed",
        error: { category: "protocol", message: `${message} (${code})`, retryable: frame.retryable === true },
      };
    }
    case "done":
      return finish(state, event as StreamEvent);
    default:
      return state;
  }
}

/** Start of a new turn: keep the conversation, reset the turn-scoped view. */
export function beginTurn(
  state: ChatState,
  options: { capability: string; attachments?: AttachmentChip[] },
): ChatState {
  return {
    ...state,
    status: "running",
    sent: options.attachments ?? [],
    turnId: undefined,
    narration: "",
    answer: "",
    tools: [],
    citations: [],
    questions: [],
    intro: undefined,
    error: undefined,
    usage: undefined,
    pending: {},
  };
}

export function markConnecting(state: ChatState): ChatState {
  return state.status === "idle" ? { ...state, status: "connecting" } : state;
}

export function markBackendFailure(state: ChatState, message: string, remedies?: string[]): ChatState {
  return {
    ...state,
    status: "failed",
    error: { category: "backend", message, retryable: true, remedies },
  };
}

export function markStopped(state: ChatState): ChatState {
  if (state.status === "completed" || state.status === "failed") return state;
  return state.status === "idle" ? state : { ...state, status: "completed" };
}

export function clearConversation(state: ChatState): ChatState {
  return { ...initialState, status: "idle", seq: state.seq };
}

/** Replace the transcript with a loaded session's turns. */
export function loadHistory(state: ChatState, turns: HistoryTurn[]): ChatState {
  return {
    ...initialState,
    history: turns,
    status: "idle",
    seq: state.seq,
  };
}

// ---------------------------------------------------------------------------
// Field helpers
// ---------------------------------------------------------------------------

function text(event: StreamEvent): string {
  return typeof event.content === "string" ? event.content : "";
}

function metadata(event: StreamEvent): Record<string, unknown> {
  return (event.metadata ?? {}) as Record<string, unknown>;
}

function errorCodeOf(event: StreamEvent): string | undefined {
  const code = metadata(event).error_code;
  return typeof code === "string" && code ? code : undefined;
}

function messageOf(event: StreamEvent): string {
  return text(event) || "The backend reported an error.";
}

function applySession(state: ChatState, event: StreamEvent): ChatState {
  const meta = metadata(event);
  return {
    ...state,
    sessionId: stringOrUndefined(meta.session_id) ?? state.sessionId ?? stringOrUndefined(event.session_id),
    turnId: stringOrUndefined(meta.turn_id) ?? state.turnId,
    seq: Math.max(state.seq, event.seq ?? 0),
    status: "running",
  };
}

function applySessionMeta(state: ChatState, event: StreamEvent): ChatState {
  const meta = metadata(event);
  const title = stringOrUndefined(meta.title) ?? text(event) ?? undefined;
  return {
    ...state,
    title: title ?? state.title,
    seq: Math.max(state.seq, event.seq ?? 0),
  };
}

function appendNarration(state: ChatState, chunk: string): ChatState {
  if (!chunk) return state;
  const narration = state.narration + chunk;
  return { ...state, narration: narration.length > MAX_NARRATION ? narration.slice(-MAX_NARRATION) : narration };
}

function appendContent(state: ChatState, event: StreamEvent): ChatState {
  const chunk = text(event);
  const seq = Math.max(state.seq, event.seq ?? 0);
  if (!chunk) return { ...state, seq };
  const callId = stringOrUndefined(metadata(event).call_id) ?? "_";
  return {
    ...state,
    seq,
    pending: { ...state.pending, [callId]: (state.pending[callId] ?? "") + chunk },
  };
}

/** Settle buffered text once the round says what it was. */
function flushPending(state: ChatState, role: "answer" | "narration", callId?: string): ChatState {
  const ids = callId ? [callId] : Object.keys(state.pending);
  if (ids.length === 0) return state;
  let answer = state.answer;
  let narration = state.narration;
  const pending = { ...state.pending };
  for (const id of ids) {
    const buffered = pending[id];
    if (!buffered) continue;
    delete pending[id];
    if (role === "answer") answer += buffered;
    else narration += buffered;
  }
  if (narration.length > MAX_NARRATION) narration = narration.slice(-MAX_NARRATION);
  return { ...state, answer, narration, pending };
}

function applyProgress(state: ChatState, event: StreamEvent): ChatState {
  const meta = metadata(event);
  const seq = Math.max(state.seq, event.seq ?? 0);
  let next: ChatState = { ...state, seq };
  const usage = usageOf(meta);
  if (usage) next.usage = usage;
  if (meta.call_state === "running" && state.status !== "waiting_input") {
    next.status = "running";
  }
  const callRole = stringOrUndefined(meta.call_role);
  if (callRole) {
    next = flushPending(
      next,
      callRole === "finish" ? "answer" : "narration",
      stringOrUndefined(meta.call_id),
    );
  }
  return next;
}

function applyToolCall(state: ChatState, event: StreamEvent): ChatState {
  const meta = metadata(event);
  const id = stringOrUndefined(meta.call_id) ?? stringOrUndefined(meta.trace_id) ?? `tool-${event.seq ?? state.tools.length}`;
  const name = text(event) || stringOrUndefined(meta.tool_name) || "tool";
  const entry: ToolEntry = {
    id,
    name,
    argsPreview: preview(meta.args),
    status: "running",
  };
  return {
    ...state,
    seq: Math.max(state.seq, event.seq ?? 0),
    tools: [...state.tools.filter((tool) => tool.id !== id), entry],
  };
}

function applyToolResult(state: ChatState, event: StreamEvent): ChatState {
  const meta = metadata(event);
  const id =
    stringOrUndefined(meta.call_id) ??
    stringOrUndefined(meta.trace_id) ??
    stringOrUndefined(meta.tool_call_id) ??
    "";
  const failed = /\b(error|failed|exception|traceback)\b/i.test(text(event)) && text(event).length > 0;
  const tools = state.tools.map((tool) =>
    tool.id === id
      ? { ...tool, status: failed ? ("error" as const) : ("ok" as const), resultPreview: preview(text(event)) }
      : tool,
  );
  // A tool result with no matching call still belongs in the timeline.
  const exists = state.tools.some((tool) => tool.id === id);
  if (!exists && id) {
    tools.push({
      id,
      name: stringOrUndefined(meta.tool_name) ?? "tool",
      argsPreview: "",
      status: failed ? "error" : "ok",
      resultPreview: preview(text(event)),
    });
  }
  return { ...state, seq: Math.max(state.seq, event.seq ?? 0), tools };
}

function applyWaitForInput(state: ChatState, event: StreamEvent): ChatState {
  const ask = (metadata(event).ask_user ?? {}) as {
    intro?: unknown;
    questions?: unknown;
  };
  const questions = Array.isArray(ask.questions) ? ask.questions.map(toQuestion).filter(Boolean) as AskQuestion[] : [];
  return {
    ...flushPending(state, "narration"),
    seq: Math.max(state.seq, event.seq ?? 0),
    status: "waiting_input",
    questions,
    intro: typeof ask.intro === "string" ? ask.intro : state.intro,
  };
}

function toQuestion(raw: unknown): AskQuestion | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const prompt = typeof record.prompt === "string" ? record.prompt : undefined;
  if (!prompt) return undefined;
  const options = Array.isArray(record.options)
    ? record.options
        .filter((option): option is Record<string, unknown> => typeof option === "object" && option !== null)
        .map((option) => ({
          label: String(option.label ?? ""),
          description: typeof option.description === "string" ? option.description : undefined,
        }))
    : [];
  return {
    id: typeof record.id === "string" ? record.id : prompt,
    header: typeof record.header === "string" ? record.header : undefined,
    prompt,
    multiSelect: record.multi_select === true,
    options,
  };
}

function citationsOf(event: StreamEvent): Citation[] {
  const sources = metadata(event).sources;
  if (!Array.isArray(sources)) return [];
  return sources
    .filter((source): source is Record<string, unknown> => typeof source === "object" && source !== null)
    .map((source) => ({
      title: String(source.title ?? source.name ?? source.path ?? source.url ?? "source"),
      url: typeof source.url === "string" ? source.url : undefined,
      path: typeof source.path === "string" ? source.path : undefined,
      line: typeof source.line === "number" ? source.line : undefined,
    }));
}

function applyResult(state: ChatState, event: StreamEvent): ChatState {
  const meta = metadata(event);
  const response = typeof meta.response === "string" ? meta.response : undefined;
  const next: ChatState = { ...state, seq: Math.max(state.seq, event.seq ?? 0) };
  // The result frame carries the full answer; prefer it over the streamed chunks
  // when chunking lost text, but never duplicate what is already shown.
  if (response && response.length > state.answer.length && !state.answer.includes(response)) {
    next.answer = response;
  }
  const usage = usageOf(meta);
  if (usage) next.usage = usage;
  return next;
}

function applyError(state: ChatState, event: StreamEvent): ChatState {
  const meta = metadata(event);
  const code = errorCodeOf(event);
  // A user-initiated cancel is reported as an `error` frame with
  // status=cancelled (verified against a real backend); it is not a failure.
  if (meta.status === "cancelled") {
    return { ...state, seq: Math.max(state.seq, event.seq ?? 0) };
  }
  const terminal = meta.turn_terminal === true;
  return {
    ...state,
    seq: Math.max(state.seq, event.seq ?? 0),
    status: terminal ? "failed" : state.status,
    error: {
      category: classifyError(code, meta, event.source),
      message: messageOf(event),
      retryable: meta.retryable !== false,
    },
  };
}

function finish(state: ChatState, event: StreamEvent): ChatState {
  const settled = flushPending(state, state.answer ? "narration" : "answer");
  const meta = metadata(event);
  const status = stringOrUndefined(meta.status) ?? "completed";
  const usage = usageOf(meta);
  return {
    ...settled,
    seq: Math.max(settled.seq, event.seq ?? 0),
    status: status === "completed" ? "completed" : status === "cancelled" ? "completed" : "failed",
    questions: [],
    ...(usage ? { usage } : {}),
    ...(status === "cancelled" && !state.error
      ? { error: undefined }
      : {}),
  };
}

export function classifyError(
  code: string | undefined,
  meta: Record<string, unknown>,
  source: string | undefined,
): ErrorCategory {
  if (code === "provider_error") return "provider";
  if (typeof meta.tool_name === "string" || source === "tool") return "tool";
  if (code === "internal_error" || code === "rejected" || code === undefined) {
    // DeepTutor reports a missing or broken model config as `internal_error`, e.g.
    // "No active LLM model is configured." — that is a provider-side problem.
    return "provider";
  }
  if (code === "worker_lost" || code === "lease_lost" || code === "coordination_unavailable" || code === "server_shutdown") {
    return "backend";
  }
  return "provider";
}

function usageOf(meta: Record<string, unknown>): ChatState["usage"] | undefined {
  const usage = meta.usage_summary as { total_tokens?: unknown } | undefined;
  const cost = meta.cost_summary as { total_cost_usd?: unknown } | undefined;
  const totalTokens = typeof usage?.total_tokens === "number" ? usage.total_tokens : undefined;
  const costUsd = typeof cost?.total_cost_usd === "number" ? cost.total_cost_usd : undefined;
  if (totalTokens === undefined && costUsd === undefined) return undefined;
  return { totalTokens, costUsd };
}

function preview(value: unknown): string {
  let text: string;
  if (typeof value === "string") text = value;
  else if (value === undefined) text = "";
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_LIMIT ? `${flat.slice(0, PREVIEW_LIMIT)}…` : flat;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export const PREVIEW_LIMIT = 160;
export const MAX_NARRATION = 200_000;

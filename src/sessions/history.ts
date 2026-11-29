import type { ServerEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";
import type { AttachmentChip } from "../shared/messages";
import { initialState, reduce, type ChatState, type ToolEntry } from "../ui/reducer";
import type { SessionAttachment, SessionDetail } from "./client";

/**
 * Rebuilding a conversation from a persisted session (spec: session-browser 7.3).
 *
 * The backend stores one row per message, and assistant rows carry the same
 * `events` the stream produced. Folding those through the reducer keeps history
 * rendering identical to live rendering — the tool timeline and citations come
 * from the same code path.
 */

export interface HistoryTurn {
  id: string;
  question: string;
  questionAttachments: AttachmentChip[];
  answer: string;
  tools: ToolEntry[];
}

export interface HistoryOptions {
  /** Backend base URL, used to make attachment URLs absolute and clickable. */
  baseUrl?: string;
}

export function turnsFromDetail(detail: SessionDetail, options: HistoryOptions = {}): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  let current: { question: string; attachments: AttachmentChip[]; state: ChatState } | undefined;

  const flush = (): void => {
    if (!current) return;
    turns.push({
      id: `${detail.id}-${turns.length}`,
      question: current.question,
      questionAttachments: current.attachments,
      answer: current.state.answer.trim(),
      tools: current.state.tools,
    });
    current = undefined;
  };

  for (const message of detail.messages) {
    if (message.role === "user") {
      flush();
      current = {
        question: message.content,
        attachments: chipsFrom(message.attachments, options.baseUrl),
        state: initialState,
      };
      continue;
    }
    if (message.role !== "assistant") continue;
    if (!current) current = { question: "", attachments: [], state: initialState };

    let state = current.state;
    for (const event of message.events) {
      if (!isServerEvent(event)) continue;
      state = reduce(state, event);
    }
    // The persisted content is authoritative for the answer: the event stream of
    // an old message may no longer carry every chunk.
    const answer = message.content.trim() || state.answer;
    current.state = { ...state, answer };
  }
  flush();

  // A trailing user message with no answer yet is still a turn worth showing.
  return turns;
}

export function chipsFrom(attachments: SessionAttachment[], baseUrl?: string): AttachmentChip[] {
  return attachments.map((attachment, index) => ({
    id: attachment.id ?? `${index}`,
    label: attachment.filename ?? attachment.type ?? "attachment",
    path: absolutize(attachment.url, baseUrl),
    chars: 0,
    truncated: false,
    kind: "file",
  }));
}

function absolutize(url: string | undefined, baseUrl: string | undefined): string {
  if (!url) return "";
  if (/^[a-z]+:\/\//i.test(url)) return url;
  if (!baseUrl) return url;
  return `${baseUrl.replace(/\/+$/, "")}${url.startsWith("/") ? "" : "/"}${url}`;
}

function isServerEvent(value: unknown): value is ServerEvent {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

import type { AttachmentChip } from "../shared/messages";
import type { HistoryTurn } from "../sessions/history";
import type { Citation, ToolEntry } from "../ui/reducer";

/**
 * Markdown for what a conversation produced (spec: artifact-capture).
 *
 * Pure: given the panel's state, produce the document. Kept away from vscode so
 * the exact text is testable — including the "sources" section, which is the
 * part a reader actually needs to trust the answer.
 */

export interface AnswerInput {
  question: string;
  answer: string;
  sent?: AttachmentChip[];
  tools?: ToolEntry[];
  citations?: Citation[];
  title?: string;
  /** ISO timestamp; injected so tests are deterministic. */
  at?: string;
}

export function answerMarkdown(input: AnswerInput): string {
  const question = firstMeaningfulLine(input.question) ?? "Conversation";
  const lines: string[] = [];

  lines.push(`# ${stripHeading(question)}`, "");
  if (input.at) lines.push(`> Saved ${input.at}`, "");

  lines.push("## Question", "", block(input.question), "");
  if (input.sent && input.sent.length > 0) {
    lines.push("## Attached context", "");
    for (const attachment of input.sent) {
      const suffix = attachment.truncated ? " (clipped)" : "";
      lines.push(`- \`${attachment.label}\`${suffix}`);
    }
    lines.push("");
  }

  lines.push("## Answer", "", block(input.answer), "");

  if (input.tools && input.tools.length > 0) {
    lines.push("## Tool calls", "");
    for (const tool of input.tools) {
      const mark = tool.status === "error" ? "✗" : tool.status === "running" ? "…" : "✓";
      lines.push(`- ${mark} \`${tool.name}\`${tool.argsPreview ? ` — ${inline(tool.argsPreview)}` : ""}`);
    }
    lines.push("");
  }

  if (input.citations && input.citations.length > 0) {
    lines.push("## Sources", "");
    input.citations.forEach((citation, index) => {
      const where = citation.path ?? citation.url ?? "";
      const label = citation.line ? `${citation.title}:${citation.line}` : citation.title;
      lines.push(`${index + 1}. ${label}${where ? ` — \`${where}\`` : ""}`);
    });
    lines.push("");
  }

  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n")}`.replace(/\s+$/, "") + "\n";
}

export interface SessionInput {
  title: string;
  turns: HistoryTurn[];
  citations?: Citation[];
  at?: string;
}

export function sessionMarkdown(input: SessionInput): string {
  const lines: string[] = [`# ${stripHeading(input.title || "Conversation")}`, ""];
  if (input.at) lines.push(`> Saved ${input.at}`, "");

  input.turns.forEach((turn, index) => {
    lines.push(`## ${index + 1}. ${stripHeading(firstMeaningfulLine(turn.question) ?? "(no question)")}`, "");
    if (turn.question) lines.push(block(turn.question), "");
    if (turn.questionAttachments.length > 0) {
      for (const attachment of turn.questionAttachments) lines.push(`- \`${attachment.label}\``);
      lines.push("");
    }
    if (turn.tools.length > 0) {
      for (const tool of turn.tools) {
        const mark = tool.status === "error" ? "✗" : "✓";
        lines.push(`- ${mark} \`${tool.name}\``);
      }
      lines.push("");
    }
    if (turn.answer) lines.push(block(turn.answer), "");
  });

  if (input.citations && input.citations.length > 0) {
    lines.push("## Sources", "");
    input.citations.forEach((citation, index) => {
      const where = citation.path ?? citation.url ?? "";
      const label = citation.line ? `${citation.title}:${citation.line}` : citation.title;
      lines.push(`${index + 1}. ${label}${where ? ` — \`${where}\`` : ""}`);
    });
    lines.push("");
  }

  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n")}`.replace(/\s+$/, "") + "\n";
}

/** Suggested file name for an answer: first line of the question, slugged. */
export function suggestFileName(input: { question: string; extension?: string }): string {
  const line = firstMeaningfulLine(input.question) ?? "answer";
  const slug = line
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const base = slug || "answer";
  return `${base}.${input.extension ?? "md"}`;
}

function firstMeaningfulLine(text: string): string | undefined {
  const line = (text ?? "").split("\n").map((part) => part.trim()).find((part) => part.length > 0);
  return line ? line.slice(0, 120) : undefined;
}

/** A heading must stay one line. */
function stripHeading(text: string): string {
  return text.replace(/[\r\n]+/g, " ").trim();
}

/** Collapse inline previews so a bullet stays a bullet. */
function inline(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function block(text: string): string {
  return (text ?? "").replace(/\r\n/g, "\n").trim();
}

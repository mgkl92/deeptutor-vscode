import type { ChatState } from "../ui/reducer";
import type { AttachmentChip } from "../shared/messages";

/**
 * Pure renderers for the panel. Strings in, HTML strings out; no DOM access, so
 * the shapes stay inspectable and every value is escaped here.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function statusText(state: ChatState, backend: string | undefined): string {
  const turn = turnLabel(state);
  return backend ? `${turn} · ${backend}` : turn;
}

function turnLabel(state: ChatState): string {
  switch (state.status) {
    case "idle":
      return "Ready";
    case "connecting":
      return "Connecting…";
    case "running":
      return "Working…";
    case "waiting_input":
      return "Waiting for your answer";
    case "completed":
      return state.error ? "Finished with an error" : "Done";
    case "failed":
      return "Failed";
  }
}

export function renderNarration(state: ChatState): string {
  if (!state.narration.trim()) return "";
  return `<details><summary>Working notes (${state.narration.length} chars)</summary><pre>${escapeHtml(state.narration)}</pre></details>`;
}

export function renderTools(state: ChatState): string {
  if (state.tools.length === 0) return "";
  const rows = state.tools
    .map((tool) => {
      const marker = tool.status === "running" ? "⟳" : tool.status === "error" ? "✗" : "✓";
      const args = tool.argsPreview ? `<div class="args">${escapeHtml(tool.argsPreview)}</div>` : "";
      const result = tool.resultPreview ? `<div class="result">${escapeHtml(tool.resultPreview)}</div>` : "";
      return `<li class="tool ${tool.status}"><span class="marker">${marker}</span><span class="name">${escapeHtml(tool.name)}</span>${args}${result}</li>`;
    })
    .join("");
  return `<ul class="tools">${rows}</ul>`;
}

export function renderAnswer(state: ChatState): string {
  if (!state.answer.trim()) return "";
  return `<div class="answer">${escapeHtml(state.answer)}</div>`;
}

export function renderCitations(state: ChatState): string {
  if (state.citations.length === 0) return "";
  const rows = state.citations
    .map((citation, index) => {
      const target = citation.path ?? citation.url ?? "";
      const label = citation.line ? `${citation.title}:${citation.line}` : citation.title;
      return `<li><button class="citation" data-index="${index}" title="${escapeHtml(target)}">[${index + 1}] ${escapeHtml(label)}</button></li>`;
    })
    .join("");
  return `<ol class="citations">${rows}</ol>`;
}

export function renderQuestions(state: ChatState): string {
  if (state.status !== "waiting_input" || state.questions.length === 0) return "";
  const intro = state.intro ? `<p class="muted">${escapeHtml(state.intro)}</p>` : "";
  const fields = state.questions
    .map((question, index) => {
      const options = question.options
        .map((option) => `<option value="${escapeHtml(option.label)}">${escapeHtml(option.label)}</option>`)
        .join("");
      const select =
        question.options.length > 0
          ? `<select data-question="${index}"><option value="">— pick one —</option>${options}</select>`
          : "";
      return `<div class="question">
        <label>${escapeHtml(question.header ?? question.prompt)}</label>
        <p class="muted">${escapeHtml(question.prompt)}</p>
        ${select}
        <input data-question-text="${index}" type="text" placeholder="or type an answer" />
      </div>`;
    })
    .join("");
  return `${intro}${fields}<div class="row"><button id="submitAnswers">Send answers</button></div>`;
}

export function renderError(state: ChatState): string {
  if (!state.error) return "";
  const hints: Record<string, string> = {
    backend: "The DeepTutor backend is not reachable.",
    protocol: "The extension and the backend disagree about the protocol.",
    provider: "The model provider refused or is not configured.",
    tool: "A tool call failed.",
  };
  const remedies = (state.error.remedies ?? [])
    .map((remedy) => `<li><code>${escapeHtml(remedy)}</code></li>`)
    .join("");
  return `<p class="hint">${escapeHtml(hints[state.error.category] ?? "")}</p>
    <p>${escapeHtml(state.error.message)}</p>
    ${remedies ? `<ul class="remedies">${remedies}</ul>` : ""}`;
}

/** Pending context, each with a remove affordance. */
export function renderPending(items: AttachmentChip[]): string {
  if (items.length === 0) return "";
  const chips = items
    .map(
      (item) =>
        `<span class="chip" title="${escapeHtml(`${item.path} · ${item.chars} chars${item.truncated ? " (clipped)" : ""}`)}">${escapeHtml(item.label)}${item.truncated ? " ✂" : ""} <button class="chipRemove" data-id="${escapeHtml(item.id)}" title="Remove">×</button></span>`,
    )
    .join("");
  return `<div class="chips">${chips}</div>`;
}

/** What the turn was sent with: clickable so the source stays reachable. */
export function renderSent(state: ChatState): string {
  if (state.sent.length === 0) return "";
  const chips = state.sent
    .map(
      (item, index) =>
        `<button class="citation sent" data-sent="${index}" title="${escapeHtml(item.path)}">${escapeHtml(item.label)}${item.truncated ? " ✂" : ""}</button>`,
    )
    .join("");
  return `<div class="chips sent">${chips}</div>`;
}

export function renderUsage(state: ChatState): string {
  if (!state.usage) return "";
  const parts: string[] = [];
  if (state.usage.totalTokens !== undefined) parts.push(`${state.usage.totalTokens} tokens`);
  if (state.usage.costUsd !== undefined) parts.push(`$${state.usage.costUsd.toFixed(4)}`);
  return parts.length > 0 ? `<div class="usage muted">${escapeHtml(parts.join(" · "))}</div>` : "";
}

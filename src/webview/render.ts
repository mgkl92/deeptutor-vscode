import type { ChatState } from "../ui/reducer";
import type { AttachmentChip, SessionListItem } from "../shared/messages";
import { escapeHtml, renderMarkdown } from "./markdown";
import type { ToolEntry } from "../ui/reducer";

/**
 * Pure renderers for the panel. Strings in, HTML strings out; no DOM access, so
 * the shapes stay inspectable and every value is escaped here (answers go
 * through the safe Markdown renderer, everything else through escapeHtml).
 */

export { escapeHtml };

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

/**
 * Everything the turn did around the answer — narration and tool steps — in one
 * collapsible block (spec: chat-surface 工具调用与结果时间线). It opens while the
 * turn is busy or after a tool failed, and folds away once it is quiet.
 */
export function renderActivity(state: ChatState): string {
  const narration = state.narration.trim();
  const tools = state.tools;
  if (!narration && tools.length === 0) return "";

  const failed = tools.filter((tool) => tool.status === "error").length;
  const running = tools.some((tool) => tool.status === "running");
  const busy =
    running ||
    state.status === "running" ||
    state.status === "connecting" ||
    state.status === "waiting_input";
  const open = busy || failed > 0;

  const meta: string[] = [];
  if (tools.length > 0) meta.push(`${tools.length} step${tools.length === 1 ? "" : "s"}`);
  if (failed > 0) meta.push(`${failed} failed`);
  if (narration) meta.push(`${state.narration.length} chars`);

  const marker = running ? "⟳ " : failed > 0 ? "⚠ " : "";
  const narrationHtml = narration ? `<pre class="narration">${escapeHtml(state.narration)}</pre>` : "";
  const toolsHtml = tools.length > 0 ? renderToolRows(tools) : "";

  return `<details class="activity"${open ? " open" : ""}>
    <summary><span class="activityMarker">${marker}</span>Activity <span class="activityMeta muted">${escapeHtml(meta.join(" · "))}</span></summary>
    <div class="activityBody">${narrationHtml}${toolsHtml}</div>
  </details>`;
}

function renderToolRows(tools: ToolEntry[]): string {
  const rows = tools
    .map((tool) => {
      const marker = tool.status === "running" ? "⟳" : tool.status === "error" ? "✗" : "✓";
      const args = tool.argsPreview ? `<div class="args">${escapeHtml(tool.argsPreview)}</div>` : "";
      const result = tool.resultPreview ? `<div class="result">${escapeHtml(tool.resultPreview)}</div>` : "";
      return `<li class="tool ${tool.status}"><span class="marker">${marker}</span><span class="name">${escapeHtml(tool.name)}</span>${args}${result}</li>`;
    })
    .join("");
  return `<ul class="tools">${rows}</ul>`;
}

export function renderLiveTurn(state: ChatState): string {
  const answer = state.answer.trim();
  const sent = renderSent(state);
  const usage = renderUsage(state);
  if (!answer && !sent && !usage) return "";
  const body = answer ? `<div class="answer markdown">${renderMarkdown(answer)}</div>` : "";
  return `<article class="turn live"><span class="turnTag">Current</span>${sent}${body}${usage}</article>`;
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

/** Past turns of the opened conversation, oldest first (spec: chat-surface 历史/实时区分). */
export function renderHistory(state: ChatState): string {
  if (state.history.length === 0) return "";
  const turns = state.history
    .map((turn) => {
      const chips = turn.questionAttachments.length
        ? `<div class="chips sent">${turn.questionAttachments
            .map((chip, index) => `<button class="citation sent" data-history="${index}" data-turn="${escapeHtml(turn.id)}" title="${escapeHtml(chip.path)}">${escapeHtml(chip.label)}</button>`)
            .join("")}</div>`
        : "";
      const tools = turn.tools.length
        ? `<ul class="tools">${turn.tools
            .map((tool) => `<li class="tool ${tool.status}"><span class="marker">${tool.status === "error" ? "✗" : "✓"}</span><span class="name">${escapeHtml(tool.name)}</span></li>`)
            .join("")}</ul>`
        : "";
      const answer = turn.answer ? `<div class="answer markdown">${renderMarkdown(turn.answer)}</div>` : "";
      return `<article class="turn history" data-turn="${escapeHtml(turn.id)}">
        <span class="turnTag">Earlier</span>
        <div class="question"><strong>You</strong></div>
        <div class="questionText">${escapeHtml(turn.question)}</div>
        ${chips}
        ${tools}
        ${answer}
      </article>`;
    })
    .join("");
  return `<div class="historyHeader muted">Earlier in this conversation</div>${turns}`;
}

/** Saved conversations, newest first, with the current one highlighted. */
export function renderSessions(items: SessionListItem[], currentId: string | undefined): string {
  if (items.length === 0) {
    return `<p class="muted">No conversations yet.</p>`;
  }
  return items
    .map((item) => {
      const active = item.id === currentId ? " active" : "";
      const when = item.updatedAt ? new Date(item.updatedAt * 1000).toLocaleDateString() : "";
      return `<div class="sessionRow${active}" data-id="${escapeHtml(item.id)}">
        <button class="sessionOpen" data-id="${escapeHtml(item.id)}" title="${escapeHtml(item.id)}">${escapeHtml(item.title)}</button>
        <span class="muted when">${escapeHtml(when)}</span>
        <button class="sessionRename" data-id="${escapeHtml(item.id)}" title="Rename">✎</button>
        <button class="sessionDelete" data-id="${escapeHtml(item.id)}" title="Delete">×</button>
      </div>`;
    })
    .join("");
}

export function renderUsage(state: ChatState): string {
  if (!state.usage) return "";
  const parts: string[] = [];
  if (state.usage.totalTokens !== undefined) parts.push(`${state.usage.totalTokens} tokens`);
  if (state.usage.costUsd !== undefined) parts.push(`$${state.usage.costUsd.toFixed(4)}`);
  return parts.length > 0 ? `<div class="usage muted">${escapeHtml(parts.join(" · "))}</div>` : "";
}

import {
  beginTurn,
  clearConversation,
  initialState,
  markBackendFailure,
  loadHistory,
  markConnecting,
  reduce,
  type ChatState,
} from "../ui/reducer";
import type { AttachmentChip, CapabilityItem, HostToWebview, SessionListItem, WebviewToHost } from "../shared/messages";
import type { ServerEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";
import {
  renderCitations,
  renderError,
  renderHistory,
  renderLiveTurn,
  renderNarration,
  renderPending,
  renderSessions,
  renderQuestions,
  renderTools,
  statusText,
} from "./render";

/**
 * Webview entry: holds the reducer state, paints it, and posts intents to the
 * host. All networking happens in the extension host (design D1).
 */

interface VsCodeApi {
  postMessage(message: WebviewToHost): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();

let state: ChatState = initialState;
let capabilities: CapabilityItem[] = [];
let backendText: string | undefined;
let selectedCapability = "chat";
let pending: AttachmentChip[] = [];
let sessions: SessionListItem[] = [];
let currentSessionId: string | undefined;

const el = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

function post(message: WebviewToHost): void {
  vscode.postMessage(message);
}

function paint(): void {
  setText("status", statusText(state, backendText));

  const history = el("history");
  if (history) {
    const html = renderHistory(state);
    history.innerHTML = html;
    history.hidden = html === "";
  }

  const list = el("sessionList");
  if (list) {
    list.innerHTML = renderSessions(sessions, currentSessionId);
    for (const button of Array.from(list.querySelectorAll<HTMLButtonElement>("button.sessionOpen"))) {
      button.addEventListener("click", () => post({ type: "openSession", id: button.dataset.id ?? "" }));
    }
    for (const button of Array.from(list.querySelectorAll<HTMLButtonElement>("button.sessionRename"))) {
      button.addEventListener("click", () => startRename(button.dataset.id ?? ""));
    }
    for (const button of Array.from(list.querySelectorAll<HTMLButtonElement>("button.sessionDelete"))) {
      button.addEventListener("click", () => confirmDelete(button));
    }
  }

  const narration = el("narration");
  if (narration) {
    const html = renderNarration(state);
    narration.innerHTML = html;
    narration.hidden = html === "";
  }

  const tools = el("tools");
  if (tools) {
    const html = renderTools(state);
    tools.innerHTML = html;
    tools.hidden = html === "";
  }

  const answer = el("answer");
  if (answer) {
    const html = renderLiveTurn(state);
    answer.innerHTML = html;
    answer.hidden = html === "";
  }

  const citations = el("citations");
  if (citations) {
    const html = renderCitations(state);
    citations.innerHTML = html;
    citations.hidden = html === "";
  }

  const attachments = el("attachments");
  if (attachments) {
    const html = renderPending(pending);
    attachments.innerHTML = html;
    attachments.hidden = html === "";
    for (const button of Array.from(attachments.querySelectorAll<HTMLButtonElement>("button.chipRemove"))) {
      button.addEventListener("click", () => post({ type: "removeAttachment", id: button.dataset.id ?? "" }));
    }
  }

  const questions = el("questions");
  if (questions) {
    const html = renderQuestions(state);
    questions.innerHTML = html;
    questions.hidden = html === "";
    questions.querySelector<HTMLButtonElement>("#submitAnswers")?.addEventListener("click", submitAnswers);
  }

  const error = el("error");
  if (error) {
    const html = renderError(state);
    error.innerHTML = html === "" ? "" : `${html}<div class="row"><button id="retry">Retry</button></div>`;
    error.hidden = html === "";
    error.querySelector<HTMLButtonElement>("#retry")?.addEventListener("click", () => post({ type: "retry" }));
  }

  const stop = el("stop") as HTMLButtonElement | null;
  const send = el("send") as HTMLButtonElement | null;
  const busy = state.status === "running" || state.status === "connecting";
  if (stop) {
    stop.hidden = !busy;
    stop.disabled = state.status !== "running";
  }
  if (send) send.disabled = state.status === "waiting_input" || busy;

  const save = el("saveAnswer") as HTMLButtonElement | null;
  if (save) {
    save.hidden = state.answer.trim() === "";
    save.onclick = () => post({ type: "saveAnswer" });
  }

  const copy = el("copyAnswer") as HTMLButtonElement | null;
  if (copy) {
    copy.hidden = state.answer.trim() === "";
    copy.onclick = () => post({ type: "copy", text: state.answer });
  }

  const submit = el("sendAnswer") as HTMLButtonElement | null;
  if (submit) submit.hidden = state.status !== "waiting_input";

  paintCapabilities();
}

function setText(id: string, text: string): void {
  const node = el(id);
  if (node) node.textContent = text;
}

function paintCapabilities(): void {
  const select = el<HTMLSelectElement>("capability");
  if (!select || capabilities.length === 0) return;
  const current = select.value || selectedCapability;
  const options = capabilities
    .map((item) => `<option value="${item.id}" title="${item.description}">${item.label}</option>`)
    .join("");
  if (select.dataset.signature !== options) {
    select.innerHTML = options;
    select.dataset.signature = options;
  }
  select.value = capabilities.some((item) => item.id === current) ? current : capabilities[0].id;
  selectedCapability = select.value;
}

/** Collect answers from the question form into one reply. */
function submitAnswers(): void {
  const parts: string[] = [];
  state.questions.forEach((question, index) => {
    const select = document.querySelector<HTMLSelectElement>(`select[data-question="${index}"]`);
    const input = document.querySelector<HTMLInputElement>(`input[data-question-text="${index}"]`);
    const value = (input?.value || select?.value || "").trim();
    if (value) parts.push(`${question.header ?? question.id}: ${value}`);
  });
  if (parts.length === 0) return;
  post({ type: "reply", text: parts.join("\n") });
  const attachments = el("attachments");
  if (attachments) {
    const html = renderPending(pending);
    attachments.innerHTML = html;
    attachments.hidden = html === "";
    for (const button of Array.from(attachments.querySelectorAll<HTMLButtonElement>("button.chipRemove"))) {
      button.addEventListener("click", () => post({ type: "removeAttachment", id: button.dataset.id ?? "" }));
    }
  }

  const questions = el("questions");
  if (questions) questions.hidden = true;
}

function sendMessage(): void {
  const input = el<HTMLTextAreaElement>("input");
  if (!input) return;
  const content = input.value.trim();
  if (!content) return;
  input.value = "";
  const select = el<HTMLSelectElement>("capability");
  const capability = select?.value || selectedCapability || "chat";
  selectedCapability = capability;
  const attachments = pending;
  pending = [];
  // Keep the loaded history: a new turn in an open conversation is shown next
  // to it, not instead of it (spec: chat-surface 历史/实时区分).
  state = beginTurn(state, { capability, attachments });
  paint();
  post({ type: "send", content, capability });
}

function wire(): void {
  el("send")?.addEventListener("click", sendMessage);
  el("stop")?.addEventListener("click", () => post({ type: "cancel" }));
  el("newChat")?.addEventListener("click", () => {
    state = clearConversation(state);
    paint();
    post({ type: "newChat" });
  });
  el("historyToggle")?.addEventListener("click", () => {
    const panel = el("sessionsPanel");
    if (!panel) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) post({ type: "listSessions" });
  });
  el("sessionSearch")?.addEventListener("keydown", (event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key !== "Enter") return;
    const query = (event.target as HTMLInputElement).value;
    post({ type: "listSessions", query });
  });
  el("capability")?.addEventListener("change", (event) => {
    selectedCapability = (event.target as HTMLSelectElement).value;
  });
  el("input")?.addEventListener("keydown", (event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key === "Enter" && !keyboard.shiftKey) {
      keyboard.preventDefault();
      sendMessage();
    }
  });
  el("citations")?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button.citation");
    if (!button) return;
    const index = Number(button.dataset.index ?? -1);
    const citation = state.citations[index];
    if (!citation) return;
    post({ type: "openSource", target: { path: citation.path, url: citation.url, line: citation.line, title: citation.title } });
  });

  // Markdown answers: links are handled here (no href, so the webview never
  // navigates), and code blocks are copied through the host's clipboard.
  const scroll = el("scroll");
  scroll?.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const link = target.closest<HTMLAnchorElement>("a.md-link");
    if (link) {
      event.preventDefault();
      openMarkdownLink(link);
      return;
    }
    const copy = target.closest<HTMLButtonElement>("button.copyCode");
    if (!copy) return;
    const code = copy.closest(".codeBlock")?.querySelector("code")?.textContent ?? "";
    if (code) post({ type: "copy", text: code });
  });
  scroll?.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key !== "Enter") return;
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a.md-link");
    if (!link) return;
    event.preventDefault();
    openMarkdownLink(link);
  });
}

window.addEventListener("message", (event: MessageEvent<HostToWebview>) => {
  const message = event.data;
  switch (message.type) {
    case "backendState": {
      const backend = message.state as { kind?: string; port?: number; reused?: boolean; detail?: string };
      backendText = describeBackend(backend);
      paint();
      break;
    }
    case "capabilities":
      capabilities = message.items;
      paint();
      break;
    case "attachments":
      pending = message.items;
      paint();
      break;
    case "sessions":
      sessions = message.items;
      currentSessionId = message.currentId;
      paint();
      break;
    case "history":
      currentSessionId = message.sessionId;
      state = loadHistory(state, message.turns);
      paint();
      break;
    case "event":
      state = reduce(state, message.event as ServerEvent);
      paint();
      break;
    case "transportState":
      if (message.state === "recovering") {
        state = { ...state, status: "connecting" };
        paint();
      }
      break;
    case "hostError":
      state = markBackendFailure(state, message.message, message.remedies);
      paint();
      break;
    case "newChat":
      state = clearConversation(state);
      paint();
      break;
    case "attachSelection":
      appendSelection(message);
      break;
    case "stopTurn":
      post({ type: "cancel" });
      break;
  }
});

function appendSelection(message: { text: string; fileName: string; startLine: number; endLine: number }): void {
  const input = el<HTMLTextAreaElement>("input");
  if (!input) return;
  const header = `From ${message.fileName}:${message.startLine}-${message.endLine}:\n`;
  input.value = `${header}${message.text}\n\n${input.value}`;
  input.focus();
}

/** A Markdown link is a target, not a navigation: the host decides what to open. */
function openMarkdownLink(link: HTMLAnchorElement): void {
  const url = link.dataset.url;
  if (url) {
    post({ type: "openSource", target: { url } });
    return;
  }
  const path = link.dataset.path;
  if (!path) return;
  const line = Number(link.dataset.line ?? "1");
  post({ type: "openSource", target: { path, line: Number.isFinite(line) && line > 0 ? line : 1 } });
}

function startRename(id: string): void {
  const row = document.querySelector<HTMLElement>(`.sessionRow[data-id="${CSS.escape(id)}"]`);
  const button = row?.querySelector<HTMLButtonElement>("button.sessionOpen");
  if (!row || !button) return;
  const input = document.createElement("input");
  input.type = "text";
  input.value = button.textContent ?? "";
  input.className = "sessionRenameInput";
  row.replaceChild(input, button);
  input.focus();
  input.select();
  const commit = (save: boolean): void => {
    const title = input.value.trim();
    if (save && title) post({ type: "renameSession", id, title });
    else post({ type: "listSessions" });
  };
  input.addEventListener("keydown", (event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key === "Enter") commit(true);
    if (keyboard.key === "Escape") commit(false);
  });
  input.addEventListener("blur", () => commit(false));
}

/** Two clicks: the first asks, the second deletes (spec 7.5: confirm before deleting). */
function confirmDelete(button: HTMLButtonElement): void {
  const id = button.dataset.id ?? "";
  if (button.dataset.confirm !== "1") {
    button.dataset.confirm = "1";
    button.textContent = "sure?";
    button.title = "Click again to delete this conversation";
    setTimeout(() => {
      if (button.dataset.confirm === "1") {
        button.dataset.confirm = "";
        button.textContent = "×";
        button.title = "Delete";
      }
    }, 4000);
    return;
  }
  post({ type: "deleteSession", id });
}

function describeBackend(backend: { kind?: string; port?: number; reused?: boolean; detail?: string }): string {
  switch (backend.kind) {
    case "ready":
      return backend.reused ? `backend reused :${backend.port}` : `backend ready :${backend.port}`;
    case "starting":
      return `backend starting :${backend.port}`;
    case "locating":
      return "locating backend…";
    case "failed":
      return `backend failed: ${backend.detail ?? ""}`;
    default:
      return "backend idle";
  }
}

wire();
state = markConnecting(state);
paint();
post({ type: "ready" });

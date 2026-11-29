import * as vscode from "vscode";

import type { BackendController } from "../backend/vscode-glue";
import type { AttachmentChip, CapabilityItem, HostToWebview, SourceTarget, WebviewToHost } from "../shared/messages";
import { toWireAttachments, type ContextAttachment } from "../context/attachments";
import { planSourceOpen } from "../ui/sources";
import { SessionApi } from "../sessions/client";
import { turnsFromDetail } from "../sessions/history";
import { TurnTransport } from "../transport/transport";
import type { RuntimeConnectionState } from "../../vendor/upstream/chat/transport/TurnRuntimeClient";
import type { ServerEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";

/**
 * Routes between the panel, the backend supervisor and the turn transport
 * (spec: chat-surface). The host owns every socket and HTTP call (design D1);
 * the webview only renders and posts intents.
 */
export class ChatController {
  private transport: TurnTransport | undefined;
  private port: number | undefined;
  private capabilitiesCache: CapabilityItem[] | undefined;
  private pending: ContextAttachment[] = [];
  private lastSend: { content: string; capability: string } | undefined;
  private post: (message: HostToWebview) => void = () => {};

  private readonly sessions: SessionApi;
  private currentSessionId: string | undefined;

  constructor(
    private readonly backend: BackendController,
    private readonly state: vscode.Memento,
  ) {
    this.sessions = new SessionApi(() =>
      this.backend.port === undefined ? undefined : `http://127.0.0.1:${this.backend.port}`,
    );
    // Per-window, not per-user: two windows may sit in different conversations.
    this.currentSessionId = state.get<string>("deeptutor.currentSession") ?? undefined;
  }

  /** Wire the webview sink once the view exists. */
  attach(post: (message: HostToWebview) => void): void {
    this.post = post;
  }

  /** Called when the panel (re)connects: bring it up to date. */
  async onReady(): Promise<void> {
    this.post({ type: "backendState", state: this.backend.state });
    const items = await this.capabilities();
    if (items.length > 0) this.post({ type: "capabilities", items });
    this.publishAttachments();
    if (this.currentSessionId) {
      this.post({ type: "sessions", items: await this.listSessions(), currentId: this.currentSessionId });
    }
  }

  async handle(message: WebviewToHost): Promise<void> {
    switch (message.type) {
      case "ready":
        await this.onReady();
        break;
      case "send":
        await this.send(message.content, message.capability);
        break;
      case "cancel":
        await this.cancel();
        break;
      case "reply":
        await this.reply(message.text);
        break;
      case "retry":
        if (this.lastSend) await this.send(this.lastSend.content, this.lastSend.capability);
        break;
      case "newChat":
        this.post({ type: "newChat" });
        break;
      case "removeAttachment":
        this.pending = this.pending.filter((attachment) => attachment.id !== message.id);
        this.publishAttachments();
    if (this.currentSessionId) {
      this.post({ type: "sessions", items: await this.listSessions(), currentId: this.currentSessionId });
    }
        break;
      case "listSessions":
        this.post({
          type: "sessions",
          items: message.query ? await this.sessions.search(message.query) : await this.listSessions(),
          currentId: this.currentSessionId,
        });
        break;
      case "openSession":
        await this.openSession(message.id);
        break;
      case "renameSession":
        if (await this.sessions.rename(message.id, message.title)) {
          this.post({ type: "sessions", items: await this.listSessions(), currentId: this.currentSessionId });
        }
        break;
      case "deleteSession": {
        const removed = await this.sessions.remove(message.id);
        if (!removed) {
          this.post({ type: "hostError", category: "backend", message: "Could not delete that conversation." });
          break;
        }
        if (this.currentSessionId === message.id) {
          this.currentSessionId = undefined;
          await this.state.update("deeptutor.currentSession", undefined);
          this.post({ type: "newChat" });
        }
        this.post({ type: "sessions", items: await this.listSessions(), currentId: this.currentSessionId });
        break;
      }
      case "copy":
        await vscode.env.clipboard.writeText(message.text);
        void vscode.window.setStatusBarMessage("DeepTutor: copied to clipboard", 2000);
        break;
      case "openSource":
        await this.openSource(message.target);
        break;
    }
  }

  /** Attach editor context; the panel shows a chip and the host keeps the payload. */
  addAttachment(attachment: ContextAttachment): void {
    this.pending = [...this.pending, attachment];
    this.publishAttachments();
  }

  publishAttachments(): void {
    this.post({ type: "attachments", items: this.pending.map(toChip) });
  }

  private async send(content: string, capability: string): Promise<void> {
    if (!content.trim()) return;
    const port = await this.backend.ensureRunning();
    if (port === undefined) {
      const state = this.backend.state;
      if (state.kind === "failed") {
        this.post({
          type: "hostError",
          category: "backend",
          message: state.detail,
          remedies: state.remedies,
        });
      }
      return;
    }

    try {
      const transport = await this.ensureTransport(port);
      this.lastSend = { content, capability };
      this.post({ type: "event", event: { type: "session", metadata: {} } as unknown as ServerEvent });
      const attachments = toWireAttachments(this.pending);
      transport.startTurn({
        capability,
        content,
        sessionId: transport.ids.sessionId ?? undefined,
        ...(attachments.length > 0 ? { attachments } : {}),
      });
      this.pending = [];
      this.publishAttachments();
      // Remember the conversation as soon as the backend assigns one.
      const sessionId = transport.ids.sessionId;
      if (sessionId) {
        this.currentSessionId = sessionId;
        await this.state.update("deeptutor.currentSession", sessionId);
      }
    if (this.currentSessionId) {
      this.post({ type: "sessions", items: await this.listSessions(), currentId: this.currentSessionId });
    }
    } catch (error) {
      this.post({
        type: "hostError",
        category: "backend",
        message: `Could not start the turn: ${(error as Error)?.message ?? String(error)}`,
      });
    }
  }

  private async ensureTransport(port: number): Promise<TurnTransport> {
    if (this.transport && this.port === port) return this.transport;
    this.transport?.stop();

    const transport = new TurnTransport({
      url: `ws://127.0.0.1:${port}/ws`,
      onEvent: (event) => this.post({ type: "event", event }),
      onState: (state) => this.post({ type: "transportState", state: state as RuntimeConnectionState }),
      onDiagnostic: (line) => console.log(`[transport] ${line}`),
      onIncompatible: ({ expected, received }) =>
        this.post({
          type: "hostError",
          category: "protocol",
          message: `This backend speaks turn protocol ${received}; the extension supports ${expected}. Update DeepTutor or the extension.`,
        }),
    });
    transport.connect();
    this.transport = transport;
    this.port = port;
    return transport;
  }

  private async listSessions() {
    return (await this.sessions.list()).map((session) => ({
      id: session.id,
      title: session.title,
      updatedAt: session.updatedAt,
      capability: session.capability,
      activeTurnId: session.activeTurnId,
    }));
  }

  /**
   * Load a saved conversation. If the backend still has a turn running for it,
   * subscribe to that turn instead of pretending the session is idle.
   */
  private async openSession(id: string): Promise<void> {
    const port = await this.backend.ensureRunning();
    if (port === undefined) {
      this.post({ type: "hostError", category: "backend", message: "The DeepTutor backend is not available." });
      return;
    }
    const detail = await this.sessions.detail(id);
    if (!detail) {
      this.post({ type: "hostError", category: "backend", message: `Could not open conversation ${id}.` });
      return;
    }

    this.currentSessionId = id;
    await this.state.update("deeptutor.currentSession", id);
    const turns = turnsFromDetail(detail, { baseUrl: `http://127.0.0.1:${port}` });
    this.post({ type: "history", turns, sessionId: id, activeTurnId: detail.activeTurnId });

    if (detail.activeTurnId) {
      const transport = await this.ensureTransport(port);
      transport.subscribeTurn(detail.activeTurnId, 0);
    }
  }

  private async cancel(): Promise<void> {
    if (!this.transport) return;
    await this.transport.cancel();
  }

  private async reply(text: string): Promise<void> {
    if (!this.transport) return;
    await this.transport.reply({ text });
  }

  /** Capability list from the backend; falls back to the built-in chat capability. */
  async capabilities(): Promise<CapabilityItem[]> {
    if (this.capabilitiesCache) return this.capabilitiesCache;
    const port = this.backend.port;
    if (port === undefined) return [];

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/capabilities/registered`);
      if (!response.ok) return [];
      const payload = (await response.json()) as {
        capabilities?: {
          id?: unknown;
          available?: unknown;
          manifest?: { description?: unknown; description_i18n?: Record<string, unknown> };
        }[];
      };
      const items = (payload.capabilities ?? [])
        .filter((entry) => entry.id && entry.available !== false)
        .map((entry) => ({
          id: String(entry.id),
          label: String(entry.id),
          description:
            (typeof entry.manifest?.description_i18n?.["en"] === "string"
              ? entry.manifest.description_i18n["en"]
              : typeof entry.manifest?.description === "string"
                ? entry.manifest.description
                : "") ?? "",
        }))
        .sort((a, b) => (a.id === "chat" ? -1 : b.id === "chat" ? 1 : a.id.localeCompare(b.id)));

      this.capabilitiesCache = items;
      return items;
    } catch {
      return [];
    }
  }

  /** Citations: open a local file at a line, or an external URL. */
  private async openSource(target: SourceTarget): Promise<void> {
    const plan = planSourceOpen(target);
    if (plan.kind === "none") {
      if (plan.reason !== "no target") {
        void vscode.window.showWarningMessage(`DeepTutor citation cannot be opened: ${plan.reason}`);
      }
      return;
    }
    if (plan.kind === "external") {
      await vscode.env.openExternal(vscode.Uri.parse(plan.url));
      return;
    }

    const resolved = await this.resolvePath(plan.path);
    if (!resolved) {
      void vscode.window.showWarningMessage(`DeepTutor cited a file that is not in this workspace: ${plan.path}`);
      return;
    }
    const document = await vscode.workspace.openTextDocument(resolved);
    const line = Math.max(0, plan.line - 1);
    const position = new vscode.Position(line, 0);
    await vscode.window.showTextDocument(document, {
      selection: new vscode.Range(position, position),
      preserveFocus: false,
    });
  }

  private async resolvePath(path: string): Promise<vscode.Uri | undefined> {
    const trimmed = path.trim();
    if (!trimmed) return undefined;
    if (/^[a-zA-Z]+:\/\//.test(trimmed)) {
      try {
        const uri = vscode.Uri.parse(trimmed);
        if (uri.scheme === "file") return uri;
      } catch {
        return undefined;
      }
    }
    const absolute = vscode.Uri.file(trimmed);
    if (await exists(absolute)) return absolute;

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const candidate = vscode.Uri.joinPath(folder.uri, trimmed);
      if (await exists(candidate)) return candidate;
    }
    return undefined;
  }

  dispose(): void {
    this.transport?.stop();
    this.transport = undefined;
  }
}

function toChip(attachment: ContextAttachment): AttachmentChip {
  return {
    id: attachment.id,
    label: attachment.label,
    path: attachment.path,
    startLine: attachment.startLine,
    endLine: attachment.endLine,
    chars: attachment.chars,
    truncated: attachment.truncated,
    kind: attachment.kind,
  };
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

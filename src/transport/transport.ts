import {
  TurnRuntimeClient,
  type RuntimeConnectionState,
  type RuntimeScheduler,
} from "../../vendor/upstream/chat/transport/TurnRuntimeClient";
import {
  browserSocketFactory,
  type TurnSocket,
  type TurnSocketFactory,
} from "../../vendor/upstream/chat/transport/socket";
import type {
  ClientCommand,
  ServerEvent,
  StreamEvent,
} from "../../vendor/upstream/contracts/generated/turn-protocol";
import { tapSocketFactory } from "./socket-tap";

/**
 * Turn transport for the extension host (spec: turn-transport).
 *
 * The state machine — ordering by `seq`, gap replay, reconnect, ack handling,
 * terminal buffering around a cancel — is the vendored upstream client, which is
 * framework-free and takes its socket, scheduler and clock by injection. This
 * module adds only what the extension needs and upstream does not do for itself:
 *
 *  - a URL derived from the resolved backend port (design D3);
 *  - a protocol-version guard that fails loudly instead of spinning;
 *  - raw-frame capture so unknown events keep their payload (task 4.6);
 *  - a small, typed API for the panel (start / cancel / reply / steer).
 */

export const SUPPORTED_PROTOCOL_VERSION = "2.0";

export interface TurnTransportOptions {
  /** ws://127.0.0.1:<port>/ws */
  url: string;
  socketFactory?: TurnSocketFactory;
  scheduler?: RuntimeScheduler;
  random?: () => number;
  onEvent?: (event: ServerEvent) => void;
  onState?: (state: RuntimeConnectionState) => void;
  onDiagnostic?: (line: string) => void;
  /** Called for the first frame whose protocol version is not supported. */
  onIncompatible?: (detail: { expected: string; received: string }) => void;
}

export interface StartTurnInput {
  capability: string;
  content: string;
  sessionId?: string;
  language?: string;
  tools?: string[];
  knowledgeBases?: string[];
  /** Quote attachments and the like, already encoded per the wire contract. */
  attachments?: unknown[];
}

export class TurnTransport {
  private readonly client: TurnRuntimeClient;
  private readonly rawFrames: unknown[] = [];
  private turnId: string | null = null;
  private sessionId: string | null = null;
  private versionChecked = false;
  private stopped = false;

  constructor(private readonly options: TurnTransportOptions) {
    const baseFactory = options.socketFactory ?? (browserSocketFactory as TurnSocketFactory);
    this.client = new TurnRuntimeClient({
      url: options.url,
      socketFactory: tapSocketFactory(baseFactory, {
        onRawFrame: (frame) => this.inspectFrame(frame),
      }),
      ...(options.scheduler ? { scheduler: options.scheduler } : {}),
      ...(options.random ? { random: options.random } : {}),
      onEvent: (event) => this.handleEvent(event),
      onStateChange: (state) => options.onState?.(state),
      onDiagnostic: (line) => this.diagnostic(line),
    });
  }

  get state(): RuntimeConnectionState {
    return this.client.state;
  }

  get cursor(): { turnId: string | null; afterSeq: number } {
    return this.client.cursor;
  }

  get ids(): { turnId: string | null; sessionId: string | null } {
    return { turnId: this.turnId, sessionId: this.sessionId };
  }

  /** Frames the client could not model, kept for diagnostics and future rendering. */
  get unmodelledFrames(): readonly unknown[] {
    return this.rawFrames;
  }

  connect(): void {
    if (this.stopped) return;
    this.client.connect();
  }

  /** Send a turn. Returns the command id so the caller can correlate logging. */
  startTurn(input: StartTurnInput): string {
    const commandId = `start-${Date.now().toString(36)}`;
    const command: ClientCommand = {
      type: "start_turn",
      protocol_version: SUPPORTED_PROTOCOL_VERSION,
      capability: input.capability,
      content: input.content,
      ...(input.sessionId ? { session_id: input.sessionId } : {}),
      ...(input.language ? { language: input.language } : {}),
      ...(input.tools?.length ? { tools: input.tools } : {}),
      ...(input.knowledgeBases?.length ? { knowledge_bases: input.knowledgeBases } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    } as ClientCommand;
    this.client.send(command);
    return commandId;
  }

  /** Stop the current turn; resolves with the server's verdict when it arrives. */
  async cancel(): Promise<boolean> {
    return await this.client.cancelCurrentTurn();
  }

  /** Answer a `wait_for_input` question. */
  async reply(input: { text?: string; answers?: { questionId: string; text: string }[] }): Promise<boolean> {
    if (!this.turnId) return false;
    const command: ClientCommand = {
      type: "submit_user_reply",
      protocol_version: SUPPORTED_PROTOCOL_VERSION,
      turn_id: this.turnId,
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.answers ? { answers: input.answers } : {}),
    } as ClientCommand;
    return await this.client.sendAwaitingAck(command);
  }

  /** Steer a running turn, optionally withdrawing an earlier unread instruction. */
  sendUserInput(text: string, withdraw?: string): void {
    if (!this.turnId) return;
    this.client.send({
      type: "user_input",
      protocol_version: SUPPORTED_PROTOCOL_VERSION,
      turn_id: this.turnId,
      content: text,
      ...(withdraw ? { withdraw } : {}),
    } as ClientCommand);
  }

  /**
   * Subscribe to a turn this client did not start (opening a session with an
   * active turn). `after_seq` is exclusive: 0 replays from the first event.
   */
  subscribeTurn(turnId: string, afterSeq = 0): void {
    this.turnId = turnId;
    this.client.setResumeCursor(turnId, afterSeq);
    this.client.send({
      type: "subscribe_turn",
      protocol_version: SUPPORTED_PROTOCOL_VERSION,
      turn_id: turnId,
      after_seq: afterSeq,
    } as ClientCommand);
  }

  setResumeCursor(turnId: string | null, afterSeq: number): void {
    this.turnId = turnId;
    this.client.setResumeCursor(turnId, afterSeq);
  }

  /** The window is hidden: allow reconnects to back off. */
  setPageVisible(visible: boolean): void {
    this.client.setPageVisible(visible);
  }

  stop(): void {
    this.stopped = true;
    this.client.stop();
  }

  private inspectFrame(frame: unknown): void {
    if (typeof frame !== "object" || frame === null) return;
    const type = (frame as { type?: unknown }).type;
    // Keep frames the contract does not model: task 4.6 asks for the payload to
    // survive parsing, and the vendored parser only reports a string diagnostic.
    // Heartbeats are known non-events and stay silent.
    if (typeof type === "string" && !KNOWN_EVENT_TYPES.has(type) && !HEARTBEATS.has(type)) {
      this.rawFrames.push(frame);
      this.diagnostic(`unmodelled server frame; type=${type}`);
    }

    const version = (frame as { protocol_version?: unknown }).protocol_version;
    if (version === undefined) return;
    if (!this.versionChecked) {
      this.versionChecked = true;
      if (version !== SUPPORTED_PROTOCOL_VERSION) {
        const received = String(version);
        this.options.onIncompatible?.({ expected: SUPPORTED_PROTOCOL_VERSION, received });
        // A client that cannot speak the server's version must not pretend to
        // stream: stop here and let the UI show the mismatch.
        this.stop();
      }
      return;
    }
    if (version !== SUPPORTED_PROTOCOL_VERSION) {
      this.options.onIncompatible?.({ expected: SUPPORTED_PROTOCOL_VERSION, received: String(version) });
    }
  }

  private handleEvent(event: ServerEvent): void {
    if (event.type === "session") {
      const metadata = (event as StreamEvent).metadata ?? {};
      if (typeof metadata.session_id === "string") this.sessionId = metadata.session_id;
      if (typeof metadata.turn_id === "string") this.turnId = metadata.turn_id;
    } else if ("turn_id" in event && typeof event.turn_id === "string" && event.turn_id) {
      this.turnId = event.turn_id;
    }
    if ("session_id" in event && typeof event.session_id === "string" && event.session_id) {
      this.sessionId = event.session_id;
    }
    if (isUnmodelled(event)) this.rawFrames.push(event);
    this.options.onEvent?.(event);
  }
  private diagnostic(line: string): void {
    this.options.onDiagnostic?.(line);
  }
}

/** Events the generated contract models but the panel does not yet render. */
function isUnmodelled(event: ServerEvent): boolean {
  return !KNOWN_EVENT_TYPES.has(String((event as { type?: unknown }).type));
}

const HEARTBEATS = new Set(["heartbeat", "ping"]);

const KNOWN_EVENT_TYPES = new Set([
  "session",
  "session_meta",
  "stage_start",
  "stage_end",
  "thinking",
  "observation",
  "content",
  "tool_call",
  "tool_result",
  "progress",
  "sources",
  "result",
  "error",
  "wait_for_input",
  "done",
  "command_ack",
  "protocol_error",
  "active_turn_info",
  "pong",
]);

/** Terminal status of a `done` event, or undefined when not terminal. */
export function terminalStatus(event: ServerEvent): string | undefined {
  if (event.type !== "done") return undefined;
  const status = (event as StreamEvent).metadata?.status;
  return typeof status === "string" ? status : undefined;
}

export { browserSocketFactory, type TurnSocket };

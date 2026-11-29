import type { ServerEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";

/** Messages the webview sends to the extension host. */
export type WebviewToHost =
  | { type: "ready" }
  | { type: "send"; content: string; capability: string }
  | { type: "cancel" }
  | { type: "reply"; text: string }
  | { type: "retry" }
  | { type: "newChat" }
  | { type: "copy"; text: string }
  | { type: "openSource"; target: SourceTarget };

/** Messages the extension host sends to the webview. */
export type HostToWebview =
  | { type: "backendState"; state: unknown }
  | { type: "capabilities"; items: CapabilityItem[] }
  | { type: "event"; event: ServerEvent }
  | { type: "transportState"; state: string }
  | { type: "hostError"; category: string; message: string; remedies?: string[] }
  | { type: "attachSelection"; text: string; fileName: string; startLine: number; endLine: number }
  | { type: "newChat" }
  | { type: "stopTurn" };

export interface CapabilityItem {
  id: string;
  label: string;
  description: string;
}

/** A citation target the webview asks the host to open. */
export interface SourceTarget {
  /** Absolute or workspace-relative file path, when the citation is local. */
  path?: string;
  /** Line number to reveal, 1-based. */
  line?: number;
  /** External URL, when the citation is not local. */
  url?: string;
  title?: string;
}

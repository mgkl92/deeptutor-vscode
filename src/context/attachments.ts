import { MAX_QUOTE_LENGTH, quoteAttachment } from "../../vendor/upstream/lib/quote-attachments";

/**
 * Editor content as turn context (spec: editor-context).
 *
 * Everything travels as an upstream "quote" attachment: `type: "quote"`, UTF-8
 * Markdown in base64, opaque to the backend (it puts the text in front of the
 * question instead of filing it as a document). Keeping the builder pure means
 * the limits, the labels and the sensitive-path rule are testable without an
 * editor.
 */

/** Upstream clips a quote at this many characters; we mirror it so the UI can warn first. */
export const MAX_QUOTE_CHARS = MAX_QUOTE_LENGTH;

export interface WireAttachment {
  type: "quote";
  filename: string;
  base64: string;
  mime_type: string;
}

export interface ContextAttachment {
  id: string;
  kind: "selection" | "file";
  /** Human label: `path:start-end` or `path`. */
  label: string;
  /** Workspace-relative or absolute path, used for "jump back". */
  path: string;
  startLine?: number;
  endLine?: number;
  chars: number;
  /** True when the text was clipped to MAX_QUOTE_CHARS. */
  truncated: boolean;
  /** True for paths under VCS metadata or credential stores. */
  sensitive: boolean;
  wire: WireAttachment;
}

export type AttachmentResult =
  | { ok: true; attachment: ContextAttachment }
  | { ok: false; reason: "empty" | "too-large" | "sensitive-unconfirmed"; detail: string };

export interface SelectionInput {
  text: string;
  /** Workspace-relative path shown to the user. */
  fileName: string;
  /** Absolute path used for jump-back; defaults to fileName. */
  absolutePath?: string;
  startLine: number;
  endLine: number;
  /** Set by the caller after asking the user about a sensitive path. */
  sensitiveConfirmed?: boolean;
}

/** A selection of editor text, clipped to the upstream quote limit. */
export function selectionAttachment(input: SelectionInput): AttachmentResult {
  const dirty = input.text;
  if (!dirty.trim()) {
    return { ok: false, reason: "empty", detail: "The selection is empty." };
  }
  const path = input.absolutePath ?? input.fileName;
  const sensitive = isSensitivePath(input.fileName) || isSensitivePath(path);
  if (sensitive && !input.sensitiveConfirmed) {
    return {
      ok: false,
      reason: "sensitive-unconfirmed",
      detail: `${input.fileName} looks like credential or VCS metadata.`,
    };
  }

  const clipped = dirty.length > MAX_QUOTE_CHARS ? dirty.slice(0, MAX_QUOTE_CHARS) : dirty;
  const wire = quoteAttachment(clipped);
  if (!wire) {
    return { ok: false, reason: "empty", detail: "The selection is empty." };
  }

  const lines = input.startLine === input.endLine ? `${input.startLine}` : `${input.startLine}-${input.endLine}`;
  return {
    ok: true,
    attachment: {
      id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: "selection",
      label: `${input.fileName}:${lines}`,
      path,
      startLine: input.startLine,
      endLine: input.endLine,
      chars: clipped.length,
      truncated: clipped.length < dirty.length,
      sensitive,
      wire: {
        type: "quote",
        filename: wire.filename,
        base64: wire.base64,
        mime_type: wire.mimeType,
      },
    },
  };
}

export interface FileInput {
  text: string;
  /** Workspace-relative path shown to the user. */
  fileName: string;
  absolutePath?: string;
  sensitiveConfirmed?: boolean;
}

/**
 * A whole file as context. Unlike a selection, an oversized file is refused
 * rather than clipped: silently attaching half a file invites wrong answers.
 */
export function fileAttachment(input: FileInput): AttachmentResult {
  if (!input.text.trim()) {
    return { ok: false, reason: "empty", detail: `${input.fileName} is empty.` };
  }
  if (input.text.length > MAX_QUOTE_CHARS) {
    return {
      ok: false,
      reason: "too-large",
      detail: `${input.fileName} is ${input.text.length} characters; the quote limit is ${MAX_QUOTE_CHARS}. Attach a selection, or index the folder as a knowledge base.`,
    };
  }
  const path = input.absolutePath ?? input.fileName;
  const sensitive = isSensitivePath(input.fileName) || isSensitivePath(path);
  if (sensitive && !input.sensitiveConfirmed) {
    return {
      ok: false,
      reason: "sensitive-unconfirmed",
      detail: `${input.fileName} looks like credential or VCS metadata.`,
    };
  }

  const wire = quoteAttachment(input.text);
  if (!wire) {
    return { ok: false, reason: "empty", detail: `${input.fileName} is empty.` };
  }
  return {
    ok: true,
    attachment: {
      id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: "file",
      label: input.fileName,
      path,
      chars: input.text.length,
      truncated: false,
      sensitive,
      wire: { type: "quote", filename: wire.filename, base64: wire.base64, mime_type: wire.mimeType },
    },
  };
}

/** Attachments as the transport wants them. Nothing else is added to the payload. */
export function toWireAttachments(attachments: ContextAttachment[]): WireAttachment[] {
  return attachments.map((attachment) => attachment.wire);
}

const SENSITIVE_SEGMENTS = new Set([
  ".git",
  ".hg",
  ".svn",
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  "node_modules",
]);

const SENSITIVE_NAMES = new Set([
  ".env",
  ".env.local",
  ".env.production",
  "id_rsa",
  "id_ed25519",
  "credentials",
  "credentials.json",
  "secrets.json",
  ".npmrc",
  ".pypirc",
  ".netrc",
]);

/** True for VCS metadata and credential stores (spec: editor-context 敏感目录). */
export function isSensitivePath(path: string): boolean {
  const segments = path.split(/[\\/]+/).filter(Boolean);
  if (segments.some((segment) => SENSITIVE_SEGMENTS.has(segment.toLowerCase()))) return true;
  const name = segments[segments.length - 1]?.toLowerCase() ?? "";
  if (SENSITIVE_NAMES.has(name)) return true;
  return name.endsWith(".pem") || name.endsWith(".key") || name.includes("secret");
}

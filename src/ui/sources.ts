import type { SourceTarget } from "../shared/messages";

/**
 * Decide what "open this citation" means (spec: chat-surface 引用可追溯).
 *
 * Kept pure so the branch — external URL vs local file vs nothing — is testable
 * without a running editor.
 */

export type SourceOpenPlan =
  | { kind: "external"; url: string }
  | { kind: "file"; path: string; line: number }
  | { kind: "none"; reason: string };

export function planSourceOpen(target: SourceTarget | undefined): SourceOpenPlan {
  if (!target) return { kind: "none", reason: "no target" };

  const path = (target.path ?? "").trim();
  const url = (target.url ?? "").trim();

  if (path) {
    if (/^https?:\/\//i.test(path)) return { kind: "external", url: path };
    return { kind: "file", path, line: normalizeLine(target.line) };
  }
  if (url) {
    if (!/^https?:\/\//i.test(url)) {
      return { kind: "none", reason: `unsupported scheme: ${url}` };
    }
    return { kind: "external", url };
  }
  return { kind: "none", reason: "citation has neither a path nor a URL" };
}

/** Citations may come 0-based, 1-based or missing; the editor is 1-based. */
function normalizeLine(line: number | undefined): number {
  if (typeof line !== "number" || !Number.isFinite(line)) return 1;
  return Math.max(1, Math.floor(line));
}

import { isSensitivePath } from "./attachments";

/**
 * Resolving a citation's local path (spec: editor-context 引用回跳, task 6.4).
 *
 * Pure: the caller supplies the filesystem probe, so absolute, workspace-relative
 * and deleted paths are all testable without an editor.
 */

export type PathResolution =
  | { kind: "absolute"; path: string }
  | { kind: "relative"; path: string }
  | { kind: "missing"; tried: string[] };

export interface ResolveInput {
  /** Path as the backend reported it. */
  path: string;
  /** Workspace folders, in priority order. */
  roots: string[];
  /** Absolute-path test, injected so Windows and POSIX agree in tests. */
  isAbsolute: (path: string) => boolean;
  /** Existence probe. */
  exists: (path: string) => boolean;
  /** Path join, injected for the same reason. */
  join?: (root: string, path: string) => string;
}

export function resolveReferencedPath(input: ResolveInput): PathResolution {
  const raw = input.path.trim();
  const join = input.join ?? defaultJoin;
  const trimmed = stripFileScheme(raw);

  if (!trimmed) return { kind: "missing", tried: [] };

  if (input.isAbsolute(trimmed)) {
    return input.exists(trimmed) ? { kind: "absolute", path: trimmed } : { kind: "missing", tried: [trimmed] };
  }

  const tried: string[] = [];
  for (const root of input.roots) {
    const candidate = join(root, trimmed);
    tried.push(candidate);
    if (input.exists(candidate)) return { kind: "relative", path: candidate };
  }
  return { kind: "missing", tried };
}

/** `file:///c:/x` -> `c:/x`; anything else is left alone. */
export function stripFileScheme(path: string): string {
  if (!/^file:\/\//i.test(path)) return path;
  const withoutScheme = path.replace(/^file:\/\//i, "");
  const decoded = safeDecode(withoutScheme);
  return decoded.replace(/^\/([a-zA-Z]:)/, "$1");
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function defaultJoin(root: string, path: string): string {
  const separator = root.includes("\\") ? "\\" : "/";
  const relative = path.replace(/^[\\/]+/, "").split(/[\\/]+/).join(separator);
  return `${root.replace(/[\\/]+$/, "")}${separator}${relative}`;
}

export { isSensitivePath };

import { isSensitivePath } from "../context/attachments";

/**
 * Where an artifact may be written, and how (spec: artifact-capture 8.2–8.5).
 *
 * The policy is pure: roots in, decision out. The actual write goes through an
 * injected filesystem so "append keeps the original bytes" is a real assertion
 * rather than a claim.
 */

export type TargetProblem = "outside-workspace" | "sensitive" | "no-workspace" | "invalid";

export type TargetDecision =
  | { ok: true; path: string }
  | { ok: false; reason: TargetProblem; detail: string };

export interface TargetInput {
  /** Path the user asked for; absolute, or relative to a workspace root. */
  path: string;
  roots: string[];
  isAbsolute: (path: string) => boolean;
  join?: (root: string, path: string) => string;
}

/** Resolve and validate a write target. Nothing here touches the disk. */
export function decideTarget(input: TargetInput): TargetDecision {
  const raw = input.path.trim();
  if (!raw) return { ok: false, reason: "invalid", detail: "Enter a file name." };
  if (input.roots.length === 0) {
    return { ok: false, reason: "no-workspace", detail: "Open a folder before saving files." };
  }

  const join = input.join ?? defaultJoin;
  const base = input.roots[0];
  const absolute = input.isAbsolute(raw) ? raw : join(base, raw);

  if (!isInside(absolute, input.roots)) {
    return {
      ok: false,
      reason: "outside-workspace",
      detail: `Refusing to write outside the workspace: ${absolute}`,
    };
  }
  if (isSensitivePath(absolute)) {
    return {
      ok: false,
      reason: "sensitive",
      detail: `Refusing to write into VCS metadata or a credential path: ${absolute}`,
    };
  }
  return { ok: true, path: absolute };
}

/** `notes.md` -> `notes (2).md`; `a.tar.gz` -> `a.tar (2).gz`. */
export function renamedPath(path: string, attempt = 2): string {
  const match = /^(.*?)(?:\.([^./\\]+))?$/u.exec(path);
  const stem = match?.[1] ?? path;
  const extension = match?.[2];
  return extension ? `${stem} (${attempt}).${extension}` : `${stem} (${attempt})`;
}

export type ConflictChoice = "append" | "overwrite" | "rename" | "cancel";

/**
 * Apply the user's conflict choice to a path that already exists.
 * `cancel` yields no path at all, so nothing is written.
 */
export function applyConflictChoice(
  path: string,
  choice: ConflictChoice,
  exists: (candidate: string) => boolean = () => false,
): { path: string; mode: "create" | "overwrite" | "append" } | undefined {
  switch (choice) {
    case "cancel":
      return undefined;
    case "overwrite":
      return { path, mode: "overwrite" };
    case "append":
      return { path, mode: "append" };
    case "rename": {
      let attempt = 2;
      let candidate = renamedPath(path, attempt);
      while (exists(candidate) && attempt < 100) {
        attempt += 1;
        candidate = renamedPath(path, attempt);
      }
      return { path: candidate, mode: "create" };
    }
  }
}

export interface ArtifactFs {
  read(path: string): string | undefined;
  write(path: string, content: string): void;
}

export type WriteOutcome =
  | { ok: true; path: string; mode: "create" | "overwrite" | "append"; written: number }
  | { ok: false; reason: "read-failed" | "write-failed"; detail: string };

/**
 * Write with the chosen mode. Append never rewrites what was already there:
 * the original content is the prefix of the result, byte for byte.
 */
export function writeArtifact(
  target: { path: string; mode: "create" | "overwrite" | "append" },
  content: string,
  fs: ArtifactFs,
): WriteOutcome {
  const body = ensureTrailingNewline(content);
  if (target.mode !== "append") {
    return tryWrite(target, body, fs);
  }

  const original = fs.read(target.path);
  if (original === undefined) {
    // Nothing to append to (file vanished): create it rather than fail.
    return tryWrite({ path: target.path, mode: "create" }, body, fs);
  }
  const separator = original.length === 0 ? "" : original.endsWith("\n\n") ? "" : original.endsWith("\n") ? "\n" : "\n\n";
  const combined = `${original}${separator}${body}`;
  if (!combined.startsWith(original)) {
    return { ok: false, reason: "write-failed", detail: "Append would have modified existing content." };
  }
  return tryWrite({ path: target.path, mode: "append" }, combined, fs);
}

function tryWrite(
  target: { path: string; mode: "create" | "overwrite" | "append" },
  content: string,
  fs: ArtifactFs,
): WriteOutcome {
  try {
    fs.write(target.path, content);
    return { ok: true, path: target.path, mode: target.mode, written: content.length };
  } catch (error) {
    return { ok: false, reason: "write-failed", detail: (error as Error)?.message ?? String(error) };
  }
}

/** Appending must not glue two documents together. */
function ensureTrailingNewline(content: string): string {
  const normalized = content.replace(/\r\n/g, "\n");
  return normalized.endsWith("\n") ? normalized : `${normalized}\n`;
}

function isInside(path: string, roots: string[]): boolean {
  const normalized = compareKey(normalizePath(path));
  return roots.some((root) => {
    const normalizedRoot = compareKey(normalizePath(root));
    if (normalized === normalizedRoot) return true;
    return normalized.startsWith(`${normalizedRoot}/`);
  });
}

/**
 * Collapse `.` and `..` lexically. Without this, `repo/../../etc/passwd` passes a
 * naive prefix test while pointing outside the workspace.
 */
export function normalizePath(path: string): string {
  const unified = path.replace(/\\/g, "/");
  const drive = /^([a-zA-Z]:)(?:\/|$)/.exec(unified);
  const prefix = drive ? `${drive[1]}/` : unified.startsWith("/") ? "/" : "";
  const rest = drive ? unified.slice(drive[0].length) : unified.replace(/^\//, "");
  const stack: string[] = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }
  return `${prefix}${stack.join("/")}`;
}

/** Windows paths are case-insensitive; POSIX ones are not. */
function compareKey(path: string): string {
  return /^[a-zA-Z]:\//.test(path) ? path.toLowerCase() : path;
}

function defaultJoin(root: string, path: string): string {
  const separator = root.includes("\\") ? "\\" : "/";
  const relative = path.replace(/^[\\/]+/, "").split(/[\\/]+/).join(separator);
  return `${root.replace(/[\\/]+$/, "")}${separator}${relative}`;
}

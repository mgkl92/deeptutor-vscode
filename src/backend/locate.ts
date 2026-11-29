import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { LaunchSpec, LocateResult } from "./types";

/**
 * Locate a usable DeepTutor launcher (spec: backend-lifecycle).
 *
 * Order, per design D2/D3 and the measurements in docs/spike.md:
 *   1. explicit setting (absolute path)
 *   2. `deeptutor` on PATH (the pip install)
 *   3. the Open DeepTutor desktop runtime (bundled python + core package)
 *
 * The desktop branch matters on Windows because the desktop app is the only
 * install most users have; its runtime id comes from `active.json`, so an app
 * upgrade does not invalidate this code.
 */

export interface LocateInput {
  /** `deeptutor.backend.executable` setting; empty means auto-detect. */
  settingPath?: string;
  /** `deeptutor.backend.home` setting; empty means auto-detect. */
  settingHome?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Resolve a command name on PATH; injected for tests. */
  which?: (command: string) => string | undefined;
  /** Existence check; injected for tests. */
  exists?: (path: string) => boolean;
  readFile?: (path: string) => string | undefined;
}

const DEFAULT_PORT_HINT = "8001";

export function locateDeepTutor(input: LocateInput = {}): LocateResult {
  const platform = input.platform ?? process.platform;
  const env = input.env ?? process.env;
  const which = input.which ?? defaultWhich(env, platform);
  const exists = input.exists ?? existsSync;
  const readFile = input.readFile ?? readTextFile;

  const searched: string[] = [];
  const settingPath = (input.settingPath ?? "").trim();

  // 1. Explicit path wins outright: if the user set it, a wrong path is an
  //    error rather than a reason to silently fall through to another install.
  if (settingPath) {
    searched.push(`setting deeptutor.backend.executable = ${settingPath}`);
    if (!exists(settingPath)) {
      return {
        ok: false,
        reason: "not-executable",
        detail: `The configured DeepTutor executable does not exist: ${settingPath}`,
        searched,
        remedies: [
          "Point deeptutor.backend.executable at an existing file, or clear it to auto-detect.",
        ],
      };
    }
    return {
      ok: true,
      spec: cliSpec(settingPath, input.settingHome, "setting"),
    };
  }

  // 2. PATH.
  const pathHit = which(platform === "win32" ? "deeptutor.exe" : "deeptutor") ?? which("deeptutor");
  searched.push("PATH: deeptutor");
  if (pathHit) {
    return { ok: true, spec: cliSpec(pathHit, input.settingHome, "path") };
  }

  // 3. Desktop runtime.
  const desktop = locateDesktopRuntime({ platform, env, exists, readFile, settingHome: input.settingHome });
  searched.push(desktop.searched);
  if (desktop.spec) return { ok: true, spec: desktop.spec };
  if (desktop.incomplete) {
    return {
      ok: false,
      reason: "desktop-runtime-incomplete",
      detail: desktop.incomplete,
      searched,
      remedies: [
        "Open the Open DeepTutor desktop app once so it can finish installing its runtime.",
        "Or install the CLI: pip install \"deeptutor[server]\"",
      ],
    };
  }

  return {
    ok: false,
    reason: "not-found",
    detail: "DeepTutor was not found on this machine.",
    searched,
    remedies: [
      "Install the desktop app (Open DeepTutor), or:",
      '  pip install "deeptutor[server]"',
      "then set deeptutor.backend.executable if it is not on PATH.",
    ],
  };
}

function cliSpec(command: string, home: string | undefined, source: "setting" | "path"): LaunchSpec {
  const trimmedHome = (home ?? "").trim();
  return {
    kind: "cli",
    command,
    baseArgs: [],
    env: trimmedHome ? { DEEPTUTOR_HOME: trimmedHome } : {},
    home: trimmedHome || undefined,
    source,
  };
}

interface DesktopLookup {
  spec?: LaunchSpec;
  searched: string;
  incomplete?: string;
}

function locateDesktopRuntime(input: {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  exists: (path: string) => boolean;
  readFile: (path: string) => string | undefined;
  settingHome?: string;
}): DesktopLookup {
  const { platform, env, exists, readFile } = input;

  const root = desktopRoot(platform, env);
  if (!root) {
    return { searched: "desktop runtime: not applicable on this platform" };
  }
  const activePath = join(root, "active.json");
  const searched = `desktop runtime: ${activePath}`;

  if (!exists(activePath)) {
    return { searched };
  }

  const runtimeId = readRuntimeId(readFile(activePath));
  if (!runtimeId) {
    return { searched, incomplete: `Cannot read the runtime id from ${activePath}.` };
  }

  const runtimeDir = join(root, "runtimes", runtimeId);
  const python = join(runtimeDir, "python", platform === "win32" ? "python.exe" : "bin/python3");
  const core = join(runtimeDir, "core");
  const workspaceHome = join(root, "workspace");

  if (!exists(python)) {
    return { searched, incomplete: `The desktop runtime is missing its python: ${python}` };
  }
  if (!exists(join(core, "deeptutor"))) {
    return { searched, incomplete: `The desktop runtime is missing its core package: ${core}` };
  }

  const home = (input.settingHome ?? "").trim() || (exists(workspaceHome) ? workspaceHome : "");
  return {
    searched,
    spec: {
      kind: "desktop",
      command: python,
      baseArgs: ["-m", "deeptutor"],
      env: {
        // DeepTutor imports against PYTHONPATH in the desktop bundle, and keeps
        // settings/sessions in the app's own workspace.
        PYTHONPATH: core,
        ...(home ? { DEEPTUTOR_HOME: home } : {}),
      },
      home: home || undefined,
      source: "desktop",
    },
  };
}

/** `%LOCALAPPDATA%\Open DeepTutor` on Windows; undefined elsewhere. */
export function desktopRoot(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string | undefined {
  if (platform !== "win32") return undefined;
  const localAppData = env.LOCALAPPDATA;
  if (!localAppData) return undefined;
  return join(localAppData, "Open DeepTutor");
}

function readRuntimeId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { runtimeId?: unknown };
    return typeof parsed.runtimeId === "string" && parsed.runtimeId ? parsed.runtimeId : undefined;
  } catch {
    return undefined;
  }
}

function readTextFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function defaultWhich(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  const pathValue = env.PATH ?? env.Path ?? "";
  const separator = platform === "win32" ? ";" : ":";
  const suffixes = platform === "win32" ? ["", ".exe", ".cmd", ".bat"] : [""];
  const dirs = pathValue.split(separator).filter(Boolean);
  return (command: string): string | undefined => {
    for (const dir of dirs) {
      for (const suffix of suffixes) {
        const candidate = join(dir, command + (command.endsWith(suffix) ? "" : suffix));
        try {
          if (existsSync(candidate)) return candidate;
        } catch {
          // unreadable PATH entry: keep looking
        }
      }
      if (platform === "win32" && command.endsWith(".exe")) {
        const bare = join(dir, command.slice(0, -4));
        if (bare !== command && existsSync(bare) && !bare.endsWith(".")) {
          // e.g. a shim without extension; ignore, PATH search above covers .exe
        }
      }
    }
    return undefined;
  };
}

/** Default runtime home for a pip install: DeepTutor writes under the cwd or DEEPTUTOR_HOME. */
export function defaultHome(env: NodeJS.ProcessEnv): string | undefined {
  const explicit = (env.DEEPTUTOR_HOME ?? "").trim();
  return explicit || join(homedir(), ".deeptutor");
}

export const DEFAULT_BACKEND_PORT = Number(DEFAULT_PORT_HINT);

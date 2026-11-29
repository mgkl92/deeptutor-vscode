import { spawn as nodeSpawn } from "node:child_process";
import { execFile } from "node:child_process";

import { classifyDoctor, runDoctor } from "./doctor";
import { locateDeepTutor, type LocateInput } from "./locate";
import { resolvePort } from "./port";
import { probeBackend } from "./probe";
import type { BackendState, DoctorReport, LaunchSpec, LocateResult, PortResolution } from "./types";

/**
 * Backend supervisor (spec: backend-lifecycle, design D2/D3/D8).
 *
 * Rules this class exists to enforce:
 *  - readiness is decided by the health endpoint, never by "the process exists";
 *  - an already-running backend is reused, and never killed by us;
 *  - only a backend this instance spawned is ever terminated, as a whole tree;
 *  - a failure carries diagnostics the user can act on, not just "connection failed".
 */

export interface SpawnedProcess {
  pid?: number;
  /** Resolves once the process exits. */
  onExit(callback: (code: number | null) => void): void;
  kill(): void;
}

export interface SupervisorDeps {
  locate: (input: LocateInput) => LocateResult;
  resolvePort: (input: { setting?: number; home?: string }) => PortResolution;
  probe: (port: number) => Promise<import("./types").ProbeResult>;
  spawn: (spec: LaunchSpec, port: number) => SpawnedProcess;
  killTree: (pid: number) => Promise<void>;
  doctor: (spec: LaunchSpec) => Promise<DoctorReport | undefined>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (line: string) => void;
}

export interface SupervisorConfig {
  executable: string;
  port: number;
  home: string;
}

export interface EnsureOptions {
  /** Total time allowed for the backend to become ready. */
  timeoutMs?: number;
  /** Delay between readiness probes. */
  pollMs?: number;
}

export type EnsureResult =
  | { ok: true; port: number; reused: boolean }
  | { ok: false; state: Extract<BackendState, { kind: "failed" }> };

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_POLL_MS = 1_000;

export class BackendSupervisor {
  private state: BackendState = { kind: "idle" };
  private ownedPid: number | undefined;
  private ownedSpec: LaunchSpec | undefined;
  private lastGood: { spec: LaunchSpec; port: number } | undefined;

  constructor(
    private readonly config: () => SupervisorConfig,
    private readonly deps: SupervisorDeps,
    private readonly onStateChange?: (state: BackendState) => void,
  ) {}

  get current(): BackendState {
    return this.state;
  }

  /** Reuse a running backend, or start and wait for one. Idempotent. */
  async ensureRunning(options: EnsureOptions = {}): Promise<EnsureResult> {
    if (this.state.kind === "ready") {
      return { ok: true, port: this.state.port, reused: this.state.reused };
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const pollMs = options.pollMs ?? DEFAULT_POLL_MS;

    this.setState({ kind: "locating" });

    const located = this.deps.locate({
      settingPath: this.config().executable,
      settingHome: this.config().home,
    });
    if (!located.ok) {
      return this.fail(
        located.searched.join("\n"),
        [],
        [...located.remedies],
        `DeepTutor is not usable: ${located.detail}`,
      );
    }

    const spec = located.spec;
    const resolved = this.deps.resolvePort({ setting: this.config().port, home: spec.home });
    const port = resolved.port;
    this.deps.log(
      `resolved port ${port} from ${resolved.source}${resolved.note ? ` (${resolved.note})` : ""}`,
    );

    const initial = await this.deps.probe(port);
    this.deps.log(`initial probe on ${port}: ${initial.status}`);

    if (initial.status === "ready") {
      this.setState({ kind: "ready", port, reused: true });
      this.lastGood = { spec, port };
      return { ok: true, port, reused: true };
    }

    if (initial.status === "foreign") {
      return this.fail(
        initial.detail,
        [],
        [
          "Stop the program using this port, or point deeptutor.backend.port at a free one.",
        ],
        `Port ${port} is taken by something that is not DeepTutor.`,
      );
    }

    if (initial.status === "not-ready") {
      // DeepTutor is there but unhealthy (503 while starting, or coordination
      // down). Give it the same window a fresh start would get, but never own it.
      const ready = await this.waitForReady(port, timeoutMs, pollMs, undefined);
      if (ready) {
        this.setState({ kind: "ready", port, reused: true });
        this.lastGood = { spec, port };
        return { ok: true, port, reused: true };
      }
      return await this.failWithDoctor(spec, port, `Backend on port ${port} never became ready.`);
    }

    // Nothing listening: start our own.
    this.setState({ kind: "starting", port });
    let exited: number | null | undefined;
    let child: SpawnedProcess;
    try {
      child = this.deps.spawn(spec, port);
    } catch (error) {
      return await this.failWithDoctor(
        spec,
        port,
        `Could not start DeepTutor: ${(error as Error)?.message ?? String(error)}`,
      );
    }

    child.onExit((code) => {
      exited = code;
    });
    this.ownedPid = child.pid;
    this.ownedSpec = spec;

    const ready = await this.waitForReady(port, timeoutMs, pollMs, () => exited);
    if (ready) {
      this.setState({ kind: "ready", port, reused: false });
      this.lastGood = { spec, port };
      return { ok: true, port, reused: false };
    }

    if (child.pid !== undefined) {
      await this.deps.killTree(child.pid);
    }
    this.ownedPid = undefined;
    const detail =
      exited !== undefined
        ? `DeepTutor exited during startup (code ${exited}).`
        : `DeepTutor did not become ready within ${Math.round(timeoutMs / 1000)}s.`;
    return await this.failWithDoctor(spec, port, detail);
  }

  /** Stop only a backend this instance started. */
  async stop(): Promise<void> {
    if (this.ownedPid !== undefined) {
      const pid = this.ownedPid;
      this.ownedPid = undefined;
      this.ownedSpec = undefined;
      this.deps.log(`stopping owned backend pid=${pid}`);
      await this.deps.killTree(pid);
    }
    this.setState({ kind: "idle" });
  }

  /** For the status bar: the launcher that last worked, if any. */
  get launcher(): { spec: LaunchSpec; port: number } | undefined {
    return this.lastGood;
  }

  private async waitForReady(
    port: number,
    timeoutMs: number,
    pollMs: number,
    hasExited?: () => number | null | undefined,
  ): Promise<boolean> {
    const deadline = this.deps.now() + timeoutMs;
    while (this.deps.now() < deadline) {
      if (hasExited?.() !== undefined) return false;
      const probe = await this.deps.probe(port);
      if (probe.status === "ready") return true;
      if (probe.status === "foreign") return false;
      await this.deps.sleep(pollMs);
    }
    return false;
  }

  private async failWithDoctor(spec: LaunchSpec, port: number, detail: string): Promise<EnsureResult> {
    const report = await this.deps.doctor(spec);
    if (!report) {
      return this.fail("", [], ["Run: deeptutor doctor --format json"], detail, port);
    }
    const diagnoses = classifyDoctor(report);
    const remedies = unique(diagnoses.flatMap((diagnosis) => diagnosis.remedies));
    return this.fail("", diagnoses, remedies, detail, port);
  }

  private fail(
    detail: string,
    diagnoses: Extract<BackendState, { kind: "failed" }>["diagnoses"],
    remedies: string[],
    message: string,
    port?: number,
  ): EnsureResult {
    const failure = { kind: "failed" as const, port, detail: message, diagnoses, remedies };
    this.setState(failure);
    this.deps.log(`backend failed: ${message}${detail ? ` | ${detail}` : ""}`);
    return { ok: false, state: failure };
  }

  private setState(next: BackendState): void {
    this.state = next;
    this.onStateChange?.(next);
  }
}

/** Human-facing one-liner for the status bar (spec: chat-surface 状态可见). */
export function describeState(state: BackendState): { text: string; tooltip: string } {
  switch (state.kind) {
    case "idle":
      return { text: "$(circle-outline) DeepTutor", tooltip: "DeepTutor backend is not started" };
    case "locating":
      return { text: "$(sync~spin) DeepTutor", tooltip: "Looking for a DeepTutor install" };
    case "starting":
      return { text: "$(sync~spin) DeepTutor :$(plug)", tooltip: `Starting the backend on port ${state.port}` };
    case "ready":
      return {
        text: `$(check) DeepTutor :${state.port}`,
        tooltip: state.reused
          ? `Reusing the DeepTutor backend already running on port ${state.port}`
          : `DeepTutor backend started by this window on port ${state.port}`,
      };
    case "failed":
      return {
        text: "$(error) DeepTutor",
        tooltip: state.detail,
      };
  }
}

/** Default dependencies wired to the real machine. */
export function createSupervisorDeps(log: (line: string) => void): SupervisorDeps {
  return {
    locate: locateDeepTutor,
    resolvePort: (input) => resolvePort(input),
    probe: (port) => probeBackend(port),
    spawn: (spec, port) => {
      const child = nodeSpawn(spec.command, [...spec.baseArgs, "serve", "--port", String(port)], {
        env: { ...process.env, ...spec.env },
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });
      const lines: string[] = [];
      const keep = (chunk: unknown): void => {
        const text = String(chunk);
        lines.push(text);
        if (lines.length > 40) lines.shift();
        for (const line of text.split("\n")) {
          if (line.trim()) log(`[backend] ${line.trim()}`);
        }
      };
      child.stdout?.on("data", keep);
      child.stderr?.on("data", keep);
      return {
        pid: child.pid,
        onExit: (callback) => {
          child.once("exit", (code) => callback(code));
          child.once("error", () => callback(-1));
        },
        kill: () => {
          child.kill();
        },
      };
    },
    killTree: async (pid) => {
      await new Promise<void>((resolve) => {
        if (process.platform === "win32") {
          execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
          return;
        }
        try {
          process.kill(-pid, "SIGTERM");
        } catch {
          try {
            process.kill(pid, "SIGTERM");
          } catch {
            // already gone
          }
        }
        resolve();
      });
    },
    doctor: (spec) => runDoctor(spec),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    log,
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

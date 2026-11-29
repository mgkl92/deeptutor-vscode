/**
 * Types for backend lifecycle management (spec: backend-lifecycle).
 *
 * Everything here is vscode-free so it can be unit tested; the extension's
 * glue lives in `vscode-glue.ts`.
 */

/** How to start DeepTutor on this machine. */
export interface LaunchSpec {
  /** `cli` = a `deeptutor` executable on PATH or in settings. `desktop` = the bundled runtime. */
  kind: "cli" | "desktop";
  /** Absolute path of the executable to run. */
  command: string;
  /** Arguments that precede `serve` (e.g. `-m deeptutor` for the bundled python). */
  baseArgs: string[];
  /** Extra environment for the child process. */
  env: Record<string, string>;
  /** Resolved DeepTutor runtime home, when known. */
  home: string | undefined;
  source: "setting" | "path" | "desktop";
}

export type LocateFailureReason =
  | "not-executable"
  | "not-found"
  | "desktop-runtime-incomplete";

export type LocateResult =
  | { ok: true; spec: LaunchSpec }
  | {
      ok: false;
      reason: LocateFailureReason;
      /** One sentence for the user, including the path that failed. */
      detail: string;
      /** Everything that was consulted, in order, for the status tooltip. */
      searched: string[];
      /** Commands the user can run to fix it. */
      remedies: string[];
    };

export type PortSource = "setting" | "system-json" | "default";

export interface PortResolution {
  port: number;
  source: PortSource;
  /** Set when a value was present but unusable. */
  note?: string;
}

export type ProbeResult =
  | { status: "ready" }
  | { status: "not-ready"; httpStatus: number; detail: string }
  /** Nothing is listening. */
  | { status: "closed"; detail: string }
  /** Something answers, but it is not a DeepTutor backend. */
  | { status: "foreign"; httpStatus: number; detail: string };

export type DiagnosisCode =
  | "uninitialized"
  | "no-model"
  | "missing-credentials"
  | "storage-unwritable"
  | "missing-module"
  | "unknown";

export interface Diagnosis {
  code: DiagnosisCode;
  /** Whether this alone prevents a turn from running. */
  blocking: boolean;
  detail: string;
  remedies: string[];
}

export interface DoctorCheck {
  key: string;
  status: "pass" | "fail" | "skip" | "warn" | string;
  detail?: string;
  required?: boolean;
}

export interface DoctorReport {
  checks: DoctorCheck[];
  /** Raw payload, kept for logging only. */
  raw: unknown;
}

export type BackendState =
  | { kind: "idle" }
  | { kind: "locating" }
  | { kind: "starting"; port: number }
  | { kind: "ready"; port: number; reused: boolean }
  | {
      kind: "failed";
      port?: number;
      detail: string;
      diagnoses: Diagnosis[];
      remedies: string[];
    };

import type { Diagnosis, DoctorCheck, DoctorReport, LaunchSpec } from "./types";

/**
 * Backend diagnostics (spec: backend-lifecycle, task 3.5).
 *
 * `deeptutor doctor --format json` is the only machine-readable source of truth
 * for "why can't this install run a turn". Its shape was captured from a real
 * run (docs/spike.md §5):
 *
 *   { ok, online, checks: [{ key, label, status, detail, required }] }
 *
 * `status` is one of pass/fail/skip/warn, and `skip` must never be shown as a
 * failure — a server-only install legitimately reports `rag: skip`
 * ("Knowledge module is unavailable").
 */

export type ExecFn = (
  command: string,
  args: string[],
  env: Record<string, string>,
) => Promise<{ code: number | null; stdout: string; stderr: string }>;

export interface RunDoctorOptions {
  timeoutMs?: number;
  exec?: ExecFn;
}

/** Run the doctor command through the same launcher that would serve turns. */
export async function runDoctor(
  spec: LaunchSpec,
  options: RunDoctorOptions = {},
): Promise<DoctorReport | undefined> {
  const exec = options.exec ?? defaultExec;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const args = [...spec.baseArgs, "doctor", "--format", "json"];

  let result: Awaited<ReturnType<ExecFn>>;
  try {
    result = await withTimeout(exec(spec.command, args, spec.env), timeoutMs);
  } catch {
    return undefined;
  }

  const parsed = parseDoctorJson(result.stdout);
  if (!parsed) return undefined;
  return { checks: parsed, raw: safeParse(result.stdout) };
}

export function classifyDoctor(report: DoctorReport): Diagnosis[] {
  const diagnoses: Diagnosis[] = [];
  const byKey = new Map(report.checks.map((check) => [check.key, check]));

  const llm = byKey.get("llm_config");
  if (isBad(llm)) {
    diagnoses.push({
      code: "no-model",
      blocking: true,
      detail: llm?.detail ?? "No active language model is configured.",
      remedies: [
        "Open DeepTutor → Settings → Language models and activate a model.",
        "Or apply a profile: deeptutor config apply setup.json",
      ],
    });
  }

  const credentials = byKey.get("llm_credentials");
  if (isBad(credentials)) {
    diagnoses.push({
      code: "missing-credentials",
      blocking: true,
      detail: credentials?.detail ?? "The model provider has no credentials.",
      remedies: [
        "Add the provider key in DeepTutor → Settings → Providers.",
        "Or export the env var named by api_key_env in your setup profile.",
      ],
    });
  }

  const storage = byKey.get("storage");
  if (isBad(storage)) {
    diagnoses.push({
      code: "storage-unwritable",
      blocking: true,
      detail: storage?.detail ?? "The DeepTutor runtime directory is not writable.",
      remedies: ["Fix permissions on the DeepTutor runtime home, or set deeptutor.backend.home."],
    });
  }

  // A missing feature module is normal for a `[server]` install: report it, but
  // never block on it.
  for (const check of report.checks) {
    if (check.status !== "skip") continue;
    if (!/module is unavailable|module not installed/i.test(check.detail ?? "")) continue;
    diagnoses.push({
      code: "missing-module",
      blocking: false,
      detail: check.detail ?? `${check.key} module is unavailable.`,
      remedies: [`Install the feature module: deeptutor module install <name>`,
        "Feature modules are separate pip extras, e.g. deeptutor[knowledge]."],
    });
  }

  if (report.checks.length === 0) {
    diagnoses.push({
      code: "uninitialized",
      blocking: true,
      detail: "DeepTutor reported no checks, which means the runtime is not initialized.",
      remedies: ["Run: deeptutor init"],
    });
    return diagnoses;
  }

  const init = byKey.get("settings") ?? byKey.get("runtime_home") ?? byKey.get("config");
  if (isBad(init)) {
    diagnoses.push({
      code: "uninitialized",
      blocking: true,
      detail: init?.detail ?? "The DeepTutor runtime settings are missing or unreadable.",
      remedies: ["Run: deeptutor init"],
    });
  }

  // Anything else required-and-failing: surface it verbatim rather than pretend
  // it is one of the known classes.
  for (const check of report.checks) {
    if (check.status !== "fail") continue;
    if (check.required === false) continue;
    if (knownKeys.has(check.key)) continue;
    diagnoses.push({
      code: "unknown",
      blocking: true,
      detail: `${check.key}: ${check.detail ?? "failed"}`,
      remedies: ["Run: deeptutor doctor --format json and inspect this check."],
    });
  }

  return diagnoses;
}

const knownKeys = new Set(["llm_config", "llm_credentials", "llm_endpoint", "storage", "rag", "online", "settings", "runtime_home", "config"]);

function isBad(check: DoctorCheck | undefined): boolean {
  return check?.status === "fail" || check?.status === "warn";
}

function parseDoctorJson(stdout: string): DoctorCheck[] | undefined {
  const payload = extractJson(stdout);
  if (!payload) return undefined;
  const checks = (payload as { checks?: unknown }).checks;
  if (!Array.isArray(checks)) return undefined;
  return checks.filter(isCheck).map((check) => ({
    key: check.key,
    status: check.status,
    detail: typeof check.detail === "string" ? check.detail : undefined,
    required: typeof check.required === "boolean" ? check.required : undefined,
  }));
}

function isCheck(value: unknown): value is DoctorCheck & { key: string; status: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { key?: unknown }).key === "string" &&
    typeof (value as { status?: unknown }).status === "string"
  );
}

/** Doctor prints a JSON document; tolerate leading log lines. */
function extractJson(stdout: string): unknown | undefined {
  const start = stdout.indexOf("{");
  if (start < 0) return undefined;
  const candidate = stdout.slice(start);
  try {
    return JSON.parse(candidate);
  } catch {
    const last = candidate.lastIndexOf("}");
    if (last > 0) {
      try {
        return JSON.parse(candidate.slice(0, last + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function safeParse(text: string): unknown {
  try {
    return extractJson(text);
  } catch {
    return undefined;
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`doctor timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const defaultExec: ExecFn = async (command, args, env) => {
  const { execFile } = await import("node:child_process");
  return await new Promise((resolve) => {
    execFile(
      command,
      args,
      { env: { ...process.env, ...env }, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        resolve({
          code: error && typeof (error as { code?: unknown }).code === "number" ? Number((error as { code: number }).code) : error ? 1 : 0,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
        });
      },
    );
  });
};

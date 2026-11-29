import type { ProbeResult } from "./types";

/**
 * Readiness probe (spec: backend-lifecycle, design D3).
 *
 * Process existence is not readiness: with no model configured DeepTutor starts,
 * serves `/health/ready` with 200, and still fails every turn (docs/spike.md).
 * What the panel needs is "can I send a turn to this port", plus the ability to
 * tell "nothing there" from "something else owns this port".
 */

export interface ProbeOptions {
  /** Milliseconds before a probe is abandoned; default 1500. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export async function probeBackend(port: number, options: ProbeOptions = {}): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? 1500;
  const doFetch = options.fetchImpl ?? fetch;
  const url = `http://127.0.0.1:${port}/health/ready`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await doFetch(url, { signal: controller.signal });
    const body = await safeText(response);
    if (response.ok) {
      return { status: "ready" };
    }
    // DeepTutor answers 503 while starting up, or when coordination is down:
    // that is "not ready", not "somebody else's server".
    if (response.status === 503 || isDeepTutorBody(body)) {
      return { status: "not-ready", httpStatus: response.status, detail: body || `HTTP ${response.status}` };
    }
    return {
      status: "foreign",
      httpStatus: response.status,
      detail: `Port ${port} answers HTTP ${response.status} but does not look like DeepTutor`,
    };
  } catch (error) {
    const code = errorCode(error);
    if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "ENOTFOUND") {
      return { status: "closed", detail: `Nothing is listening on port ${port}` };
    }
    if (code === "ABORT_ERR" || (error as Error)?.name === "AbortError") {
      return { status: "not-ready", httpStatus: 0, detail: `No response from port ${port} within ${timeoutMs}ms` };
    }
    return { status: "closed", detail: `Port ${port} is unreachable: ${(error as Error)?.message ?? String(error)}` };
  } finally {
    clearTimeout(timer);
  }
}

function isDeepTutorBody(body: string | undefined): boolean {
  if (!body) return false;
  try {
    const parsed = JSON.parse(body) as { status?: unknown; reason?: unknown };
    return typeof parsed.status === "string";
  } catch {
    return false;
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 400);
  } catch {
    return "";
  }
}

function errorCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string } })?.cause;
  if (cause?.code) return cause.code;
  const code = (error as { code?: string })?.code;
  return typeof code === "string" ? code : undefined;
}

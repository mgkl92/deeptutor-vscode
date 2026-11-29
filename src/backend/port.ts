import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { PortResolution } from "./types";

/** Fallback used only when neither the user nor the runtime settings say otherwise. */
export const DEFAULT_PORT = 8001;

/**
 * Resolve the backend port (spec: backend-lifecycle, design D3).
 *
 * Order: explicit setting (non-zero) -> `backend_port` in the DeepTutor runtime
 * settings -> 8001. Hard-coding a port breaks as soon as the user changes it in
 * DeepTutor's own Settings page, so the runtime file is the source of truth.
 */
export function resolvePort(input: {
  /** `deeptutor.backend.port`; 0 or undefined means "not set". */
  setting?: number;
  /** Resolved DeepTutor runtime home, if known. */
  home?: string;
  readFile?: (path: string) => string | undefined;
  exists?: (path: string) => boolean;
}): PortResolution {
  const setting = input.setting;
  if (typeof setting === "number" && Number.isInteger(setting) && isValidPort(setting)) {
    return { port: setting, source: "setting" };
  }

  const home = (input.home ?? "").trim();
  if (home) {
    const readFile = input.readFile ?? readTextFile;
    const exists = input.exists ?? existsSync;
    const file = join(home, "data", "user", "settings", "system.json");
    if (exists(file)) {
      const parsed = parseSystemJson(readFile(file));
      if (parsed === undefined) {
        return { port: DEFAULT_PORT, source: "default", note: `Unreadable backend_port in ${file}` };
      }
      if (parsed === null) {
        return { port: DEFAULT_PORT, source: "default", note: `No usable backend_port in ${file}` };
      }
      return { port: parsed, source: "system-json" };
    }
  }

  return {
    port: DEFAULT_PORT,
    source: "default",
    note: setting != null && setting !== 0 ? `Ignored out-of-range port setting: ${setting}` : undefined,
  };
}

/** `undefined` = unreadable file, `null` = readable but no valid port. */
function parseSystemJson(raw: string | undefined): number | null | undefined {
  if (raw === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const value = (parsed as { backend_port?: unknown }).backend_port;
  if (typeof value === "number" && Number.isInteger(value) && isValidPort(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const asNumber = Number(value.trim());
    if (isValidPort(asNumber)) return asNumber;
  }
  return null;
}

export function isValidPort(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= 65535;
}

function readTextFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { locateDeepTutor } from "../backend/locate";
import { DEFAULT_PORT, resolvePort } from "../backend/port";
import { probeBackend } from "../backend/probe";
import { classifyDoctor } from "../backend/doctor";
import type { DoctorReport } from "../backend/types";

// ---------------------------------------------------------------------------
// locate (task 3.1): settings -> PATH -> desktop runtime, plus the all-miss case
// ---------------------------------------------------------------------------

const LOCAL = "C:\\Users\\x\\AppData\\Local";
const RUNTIME_ID = "1.7.4-341af371b-x64";
const PYTHON = join(LOCAL, "Open DeepTutor", "runtimes", RUNTIME_ID, "python", "python.exe");
const CORE = join(LOCAL, "Open DeepTutor", "runtimes", RUNTIME_ID, "core");
const DESKTOP_HOME = join(LOCAL, "Open DeepTutor", "workspace");
const ACTIVE_JSON = join(LOCAL, "Open DeepTutor", "active.json");

function fakeFs(existing: string[], files: Record<string, string> = {}) {
  const set = new Set(existing);
  return {
    exists: (path: string) => set.has(path),
    readFile: (path: string) => files[path],
  };
}

describe("locateDeepTutor", () => {
  it("uses an explicit setting and refuses to fall through when it is wrong", () => {
    const hit = locateDeepTutor({
      settingPath: "D:\\tools\\deeptutor.exe",
      platform: "win32",
      env: { LOCALAPPDATA: LOCAL },
      ...fakeFs(["D:\\tools\\deeptutor.exe"]),
      which: () => "C:\\other\\deeptutor.exe",
    });
    expect(hit.ok).toBe(true);
    if (hit.ok) {
      expect(hit.spec.source).toBe("setting");
      expect(hit.spec.kind).toBe("cli");
    }

    const miss = locateDeepTutor({
      settingPath: "D:\\tools\\missing.exe",
      platform: "win32",
      env: { LOCALAPPDATA: LOCAL },
      ...fakeFs(["C:\\Windows\\deeptutor.exe"]),
      which: () => "C:\\Windows\\deeptutor.exe",
    });
    expect(miss.ok).toBe(false);
    if (!miss.ok) {
      expect(miss.reason).toBe("not-executable");
      expect(miss.detail).toContain("missing.exe");
      // The setting is authoritative: no silent fallback to PATH.
      expect(miss.remedies.length).toBeGreaterThan(0);
    }
  });

  it("falls back to PATH when no setting is given", () => {
    const result = locateDeepTutor({
      platform: "win32",
      env: { LOCALAPPDATA: LOCAL },
      ...fakeFs(["C:\\python\\Scripts\\deeptutor.exe"]),
      which: (command) => (command.startsWith("deeptutor") ? "C:\\python\\Scripts\\deeptutor.exe" : undefined),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.source).toBe("path");
      expect(result.spec.baseArgs).toEqual([]);
    }
  });

  it("falls back to the desktop runtime, using active.json for the runtime id", () => {
    const result = locateDeepTutor({
      platform: "win32",
      env: { LOCALAPPDATA: LOCAL },
      ...fakeFs([ACTIVE_JSON, PYTHON, join(CORE, "deeptutor"), DESKTOP_HOME], {
        [ACTIVE_JSON]: JSON.stringify({ runtimeId: RUNTIME_ID }),
      }),
      which: () => undefined,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.kind).toBe("desktop");
      expect(result.spec.command).toBe(PYTHON);
      expect(result.spec.baseArgs).toEqual(["-m", "deeptutor"]);
      expect(result.spec.env.PYTHONPATH).toBe(CORE);
      expect(result.spec.env.DEEPTUTOR_HOME).toBe(DESKTOP_HOME);
    }
  });

  it("honours an explicit home over the desktop workspace", () => {
    const result = locateDeepTutor({
      platform: "win32",
      env: { LOCALAPPDATA: LOCAL },
      settingHome: "D:\\dt-home",
      ...fakeFs([ACTIVE_JSON, PYTHON, join(CORE, "deeptutor")], {
        [ACTIVE_JSON]: JSON.stringify({ runtimeId: RUNTIME_ID }),
      }),
      which: () => undefined,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.spec.env.DEEPTUTOR_HOME).toBe("D:\\dt-home");
  });

  it("reports an incomplete desktop runtime instead of pretending nothing exists", () => {
    const result = locateDeepTutor({
      platform: "win32",
      env: { LOCALAPPDATA: LOCAL },
      ...fakeFs([ACTIVE_JSON], { [ACTIVE_JSON]: JSON.stringify({ runtimeId: RUNTIME_ID }) }),
      which: () => undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("desktop-runtime-incomplete");
      expect(result.detail).toContain(PYTHON);
    }
  });

  it("explains every location it searched when nothing is found", () => {
    const result = locateDeepTutor({
      platform: "win32",
      env: { LOCALAPPDATA: LOCAL },
      ...fakeFs([]),
      which: () => undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("not-found");
      expect(result.searched.join("\n")).toContain(ACTIVE_JSON);
      expect(result.remedies.join("\n")).toContain("deeptutor[server]");
    }
  });

  it("skips the desktop branch on platforms without one", () => {
    const result = locateDeepTutor({
      platform: "linux",
      env: {},
      ...fakeFs([]),
      which: () => undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.searched.join("\n")).toContain("not applicable");
  });
});

// ---------------------------------------------------------------------------
// port (task 3.2): setting -> runtime system.json -> default
// ---------------------------------------------------------------------------

describe("resolvePort", () => {
  const home = "D:\\dt-home";
  const settingsFile = join(home, "data", "user", "settings", "system.json");

  it("prefers the explicit setting", () => {
    const resolved = resolvePort({
      setting: 9001,
      home,
      exists: () => true,
      readFile: () => JSON.stringify({ backend_port: 8001 }),
    });
    expect(resolved).toEqual({ port: 9001, source: "setting" });
  });

  it("reads backend_port from the runtime settings", () => {
    const resolved = resolvePort({
      home,
      exists: (path) => path === settingsFile,
      readFile: () => JSON.stringify({ backend_port: 8123 }),
    });
    expect(resolved).toEqual({ port: 8123, source: "system-json" });
  });

  it("accepts a numeric string, because settings are hand-edited", () => {
    const resolved = resolvePort({
      home,
      exists: () => true,
      readFile: () => JSON.stringify({ backend_port: "8321" }),
    });
    expect(resolved.port).toBe(8321);
  });

  it("falls back to the default and says why when the file is unusable", () => {
    const bad = resolvePort({ home, exists: () => true, readFile: () => "{not json" });
    expect(bad.port).toBe(DEFAULT_PORT);
    expect(bad.source).toBe("default");
    expect(bad.note).toMatch(/Unreadable/);

    const outOfRange = resolvePort({
      home,
      exists: () => true,
      readFile: () => JSON.stringify({ backend_port: 70000 }),
    });
    expect(outOfRange.port).toBe(DEFAULT_PORT);
    expect(outOfRange.note).toMatch(/No usable/);
  });

  it("ignores an out-of-range setting instead of using it", () => {
    const resolved = resolvePort({ setting: 0, home, exists: () => false });
    expect(resolved.port).toBe(DEFAULT_PORT);
    expect(resolved.source).toBe("default");
  });

  it("uses the default when there is no home at all", () => {
    expect(resolvePort({})).toEqual({ port: DEFAULT_PORT, source: "default", note: undefined });
  });
});

// ---------------------------------------------------------------------------
// probe: ready / not-ready / closed / foreign
// ---------------------------------------------------------------------------

function fakeFetch(handler: (url: string) => Promise<Response> | Response): typeof fetch {
  return ((input: unknown) => handler(String(input))) as unknown as typeof fetch;
}

describe("probeBackend", () => {
  it("treats a 200 from /health/ready as ready", async () => {
    const result = await probeBackend(8001, {
      fetchImpl: fakeFetch(async () => new Response('{"status":"ok"}', { status: 200 })),
    });
    expect(result.status).toBe("ready");
  });

  it("treats 503 as not-ready, not as a foreign server", async () => {
    const result = await probeBackend(8001, {
      fetchImpl: fakeFetch(async () => new Response('{"status":"not_ready"}', { status: 503 })),
    });
    expect(result.status).toBe("not-ready");
  });

  it("distinguishes a port owned by something else", async () => {
    const result = await probeBackend(8001, {
      fetchImpl: fakeFetch(async () => new Response("<html>hello</html>", { status: 404 })),
    });
    expect(result.status).toBe("foreign");
  });

  it("treats a refused connection as closed", async () => {
    const result = await probeBackend(8001, {
      fetchImpl: fakeFetch(async () => {
        const error = new TypeError("fetch failed") as TypeError & { cause?: { code: string } };
        error.cause = { code: "ECONNREFUSED" };
        throw error;
      }),
    });
    expect(result.status).toBe("closed");
  });
});

// ---------------------------------------------------------------------------
// doctor classification (task 3.5)
// ---------------------------------------------------------------------------

function report(checks: DoctorReport["checks"]): DoctorReport {
  return { checks, raw: undefined };
}

describe("classifyDoctor", () => {
  it("maps a missing model and missing credentials to actionable remedies", () => {
    const diagnoses = classifyDoctor(
      report([
        { key: "llm_config", status: "fail", detail: "No active LLM model is configured.", required: true },
        { key: "llm_credentials", status: "fail", detail: "No credentials are configured for openai.", required: true },
        { key: "storage", status: "pass", detail: "Writable" },
      ]),
    );
    const codes = diagnoses.map((diagnosis) => diagnosis.code);
    expect(codes).toContain("no-model");
    expect(codes).toContain("missing-credentials");
    expect(diagnoses.filter((d) => d.blocking)).toHaveLength(2);
    expect(diagnoses.flatMap((d) => d.remedies).join("\n")).toContain("Language models");
  });

  it("never treats a skipped feature module as blocking", () => {
    const diagnoses = classifyDoctor(
      report([
        { key: "llm_config", status: "pass" },
        { key: "rag", status: "skip", detail: "Knowledge module is unavailable.", required: false },
      ]),
    );
    expect(diagnoses).toHaveLength(1);
    expect(diagnoses[0].code).toBe("missing-module");
    expect(diagnoses[0].blocking).toBe(false);
    expect(diagnoses[0].remedies.join("\n")).toContain("module install");
  });

  it("reports uninitialized when doctor produced no checks", () => {
    const diagnoses = classifyDoctor(report([]));
    expect(diagnoses.map((d) => d.code)).toEqual(["uninitialized"]);
  });

  it("surfaces an unknown required failure verbatim", () => {
    const diagnoses = classifyDoctor(
      report([{ key: "ports", status: "fail", detail: "port 8001 is in use", required: true }]),
    );
    expect(diagnoses[0].code).toBe("unknown");
    expect(diagnoses[0].detail).toContain("8001");
  });
});

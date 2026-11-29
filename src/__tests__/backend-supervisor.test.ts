import { describe, expect, it } from "vitest";

import { BackendSupervisor, describeState, type SupervisorDeps, type SupervisorConfig } from "../backend/supervisor";
import type { BackendState, DoctorReport, LaunchSpec, ProbeResult } from "../backend/types";

// Supervisor behaviour (task 3.3, 3.4, 3.6): readiness polling, reuse vs spawn,
// port conflicts, ownership of the child process, and diagnostics on failure.

const SPEC: LaunchSpec = {
  kind: "cli",
  command: "/usr/bin/deeptutor",
  baseArgs: [],
  env: {},
  home: "/home/u/.deeptutor",
  source: "path",
};

interface Harness {
  supervisor: BackendSupervisor;
  states: BackendState[];
  probes: number[];
  spawned: number;
  killed: number[];
  doctorCalls: number;
  stopChild: () => void;
}

function harness(options: {
  probeResults: ProbeResult[];
  config?: Partial<SupervisorConfig>;
  locateFails?: boolean;
  doctor?: DoctorReport | undefined;
  childExitsImmediately?: boolean;
}): Harness {
  const states: BackendState[] = [];
  const probes: number[] = [];
  const killed: number[] = [];
  const queue = [...options.probeResults];
  let spawned = 0;
  let doctorCalls = 0;
  let exitCallback: ((code: number | null) => void) | undefined;

  const deps: SupervisorDeps = {
    locate: () =>
      options.locateFails
        ? {
            ok: false,
            reason: "not-found",
            detail: "DeepTutor was not found on this machine.",
            searched: ["PATH: deeptutor"],
            remedies: ['pip install "deeptutor[server]"'],
          }
        : { ok: true, spec: SPEC },
    resolvePort: () => ({ port: 8001, source: "default" }),
    probe: async () => {
      const next = queue.length > 1 ? queue.shift()! : queue[0]!;
      probes.push(1);
      return next;
    },
    spawn: () => {
      spawned += 1;
      if (options.childExitsImmediately) {
        setTimeout(() => exitCallback?.(3), 0);
      }
      return {
        pid: 4242,
        onExit: (callback) => {
          exitCallback = callback;
        },
        kill: () => {
          killed.push(4242);
        },
      };
    },
    killTree: async (pid) => {
      killed.push(pid);
    },
    doctor: async () => {
      doctorCalls += 1;
      return "doctor" in options
        ? options.doctor
        : { checks: [{ key: "llm_config", status: "fail", detail: "No active LLM model is configured." }], raw: undefined };
    },
    sleep: async () => {
      // Yield to the event loop so the child's exit callback can fire, like a
      // real poll interval would; "time" itself is virtualised via now().
      await new Promise((resolve) => setImmediate(resolve));
    },
    now: (() => {
      let time = 0;
      return () => (time += 500);
    })(),
    log: () => {},
  };

  const supervisor = new BackendSupervisor(
    () => ({ executable: "", port: 0, home: "", ...options.config }),
    deps,
    (state) => states.push(state),
  );

  return {
    supervisor,
    states,
    probes,
    get spawned() {
      return spawned;
    },
    killed,
    get doctorCalls() {
      return doctorCalls;
    },
    stopChild: () => exitCallback?.(0),
  } as Harness;
}

describe("BackendSupervisor.ensureRunning", () => {
  it("reuses a backend that is already ready and never spawns one", async () => {
    const h = harness({ probeResults: [{ status: "ready" }] });
    const result = await h.supervisor.ensureRunning();

    expect(result).toEqual({ ok: true, port: 8001, reused: true });
    expect(h.spawned).toBe(0);
    expect(h.supervisor.current).toEqual({ kind: "ready", port: 8001, reused: true });
  });

  it("waits for readiness after spawning, and reports the port it owns", async () => {
    const h = harness({
      probeResults: [
        { status: "closed", detail: "nothing" },
        { status: "closed", detail: "nothing" },
        { status: "ready" },
      ],
    });
    const result = await h.supervisor.ensureRunning();

    expect(result).toEqual({ ok: true, port: 8001, reused: false });
    expect(h.spawned).toBe(1);
    expect(h.probes.length).toBeGreaterThanOrEqual(3);
    expect(h.supervisor.current).toMatchObject({ kind: "ready", reused: false });
  });

  it("refuses to fight over a port owned by another program", async () => {
    const h = harness({
      probeResults: [{ status: "foreign", httpStatus: 404, detail: "not DeepTutor" }],
    });
    const result = await h.supervisor.ensureRunning();

    expect(result.ok).toBe(false);
    expect(h.spawned).toBe(0);
    expect(h.killed).toEqual([]);
    if (!result.ok) {
      expect(result.state.remedies.join("\n")).toContain("deeptutor.backend.port");
    }
  });

  it("gives an unhealthy DeepTutor the readiness window instead of spawning a second one", async () => {
    const h = harness({
      probeResults: [{ status: "not-ready", httpStatus: 503, detail: "starting" }, { status: "ready" }],
    });
    const result = await h.supervisor.ensureRunning();

    expect(result).toEqual({ ok: true, port: 8001, reused: true });
    expect(h.spawned).toBe(0);
  });

  it("kills its own child and attaches doctor diagnostics when startup fails", async () => {
    const h = harness({
      probeResults: [{ status: "closed", detail: "nothing" }],
      config: { },
    });
    const result = await h.supervisor.ensureRunning({ timeoutMs: 2000 });

    expect(result.ok).toBe(false);
    expect(h.killed).toContain(4242);
    expect(h.doctorCalls).toBe(1);
    if (!result.ok) {
      expect(result.state.diagnoses.map((d) => d.code)).toContain("no-model");
      expect(result.state.remedies.join("\n")).toContain("Language models");
    }
  });

  it("reports a child that exits during startup without waiting for the timeout", async () => {
    const h = harness({
      probeResults: [{ status: "closed", detail: "nothing" }],
      childExitsImmediately: true,
    });
    const result = await h.supervisor.ensureRunning({ timeoutMs: 60_000 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.detail).toContain("exited during startup");
  });

  it("explains a missing install with the locations it searched", async () => {
    const h = harness({ probeResults: [{ status: "closed", detail: "nothing" }], locateFails: true });
    const result = await h.supervisor.ensureRunning();

    expect(result.ok).toBe(false);
    expect(h.spawned).toBe(0);
    if (!result.ok) {
      expect(result.state.remedies.join("\n")).toContain("deeptutor[server]");
    }
  });

  it("is idempotent once ready", async () => {
    const h = harness({ probeResults: [{ status: "ready" }] });
    await h.supervisor.ensureRunning();
    const probesAfterFirst = h.probes.length;
    const second = await h.supervisor.ensureRunning();

    expect(second.ok).toBe(true);
    expect(h.probes.length).toBe(probesAfterFirst);
  });
});

describe("BackendSupervisor.stop", () => {
  it("stops a backend it started", async () => {
    const h = harness({
      probeResults: [{ status: "closed", detail: "nothing" }, { status: "ready" }],
    });
    await h.supervisor.ensureRunning();
    await h.supervisor.stop();

    expect(h.killed).toEqual([4242]);
    expect(h.supervisor.current).toEqual({ kind: "idle" });
  });

  it("leaves a reused backend running", async () => {
    const h = harness({ probeResults: [{ status: "ready" }] });
    await h.supervisor.ensureRunning();
    await h.supervisor.stop();

    expect(h.killed).toEqual([]);
    expect(h.supervisor.current).toEqual({ kind: "idle" });
  });
});

describe("describeState", () => {
  it("distinguishes reused from spawned backends", () => {
    expect(describeState({ kind: "ready", port: 8001, reused: true }).tooltip).toContain("Reusing");
    expect(describeState({ kind: "ready", port: 8001, reused: false }).tooltip).toContain("started by this window");
  });

  it("never shows a failure as ready", () => {
    const described = describeState({
      kind: "failed",
      port: 8001,
      detail: "Port 8001 is taken by something that is not DeepTutor.",
      diagnoses: [],
      remedies: [],
    });
    expect(described.text).toContain("error");
    expect(described.tooltip).toContain("not DeepTutor");
  });
});

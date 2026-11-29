import { describe, expect, it } from "vitest";

import { locateDeepTutor } from "../backend/locate";
import { probeBackend } from "../backend/probe";
import { resolvePort } from "../backend/port";
import { BackendSupervisor, createSupervisorDeps } from "../backend/supervisor";

/**
 * Real-backend lifecycle test (tasks 3.3, 3.4, 3.6).
 *
 * Starts an actual DeepTutor `serve` on a spare port through the supervisor,
 * then checks the three promises the specs make:
 *   - readiness is required before the backend is usable, and it is reported;
 *   - a second window reuses the running backend instead of starting another;
 *   - stopping releases the port only when this instance owns the process.
 *
 * Skipped by default so `npm test` stays fast and CI (which has no DeepTutor)
 * stays green. Run it with: npm run test:backend
 */

const PORT = Number(process.env.DEEPTUTOR_TEST_PORT ?? 8099);
const enabled = process.env.DEEPTUTOR_INTEGRATION === "1";

const located = locateDeepTutor();
const canRun = enabled && located.ok;

const config = { executable: "", port: PORT, home: "" };

describe.skipIf(!canRun)("backend lifecycle against a real DeepTutor", () => {
  it("starts on demand, is reused by a second client, and only the owner releases the port", async () => {
    expect(located.ok).toBe(true);
    if (!located.ok) return;

    const resolved = resolvePort({ setting: PORT, home: located.spec.home });
    expect(resolved).toMatchObject({ port: PORT, source: "setting" });

    const deps = createSupervisorDeps((line) => {
      if (process.env.DEEPTUTOR_TEST_VERBOSE === "1") console.log(line);
    });
    const owner = new BackendSupervisor(() => config, deps);
    const second = new BackendSupervisor(() => config, deps);

    const before = await probeBackend(PORT);
    expect(before.status).toBe("closed");

    const started = await owner.ensureRunning({ timeoutMs: 180_000, pollMs: 1_000 });
    expect(started).toMatchObject({ ok: true, port: PORT, reused: false });

    const ready = await probeBackend(PORT);
    expect(ready.status).toBe("ready");

    const reused = await second.ensureRunning({ timeoutMs: 5_000, pollMs: 500 });
    expect(reused).toMatchObject({ ok: true, port: PORT, reused: true });

    // The non-owner must not kill a backend it merely borrowed.
    await second.stop();
    expect((await probeBackend(PORT)).status).toBe("ready");

    await owner.stop();
    const after = await probeBackend(PORT);
    expect(after.status).toBe("closed");
  }, 240_000);

  it("reports a port conflict without touching the program that owns the port", async () => {
    expect(located.ok).toBe(true);
    if (!located.ok) return;

    const deps = createSupervisorDeps(() => {});
    const owner = new BackendSupervisor(() => ({ ...config, port: PORT }), deps);
    await owner.ensureRunning({ timeoutMs: 180_000, pollMs: 1_000 });

    // Something that is not DeepTutor: a plain HTTP server answering 404.
    const { createServer } = await import("node:http");
    const otherPort = PORT + 1;
    const server = createServer((_request, response) => {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not deeptutor");
    });
    await new Promise<void>((resolve) => server.listen(otherPort, "127.0.0.1", resolve));

    try {
      const conflicted = new BackendSupervisor(() => ({ ...config, port: otherPort }), deps);
      const result = await conflicted.ensureRunning({ timeoutMs: 5_000, pollMs: 500 });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.state.detail).toContain("not DeepTutor");
        expect(result.state.remedies.join("\n")).toContain("deeptutor.backend.port");
      }
      // The other program is still serving: we did not kill it.
      const stillThere = await probeBackend(otherPort);
      expect(stillThere.status).toBe("foreign");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await owner.stop();
    }
  }, 240_000);
});

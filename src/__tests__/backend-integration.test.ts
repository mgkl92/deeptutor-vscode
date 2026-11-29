import { describe, expect, it } from "vitest";

import { locateDeepTutor } from "../backend/locate";
import { probeBackend } from "../backend/probe";
import { resolvePort } from "../backend/port";
import { BackendSupervisor, createSupervisorDeps } from "../backend/supervisor";
import { TurnTransport } from "../transport/transport";
import { beginTurn, initialState, reduce, type ChatState } from "../ui/reducer";
import { fileAttachment, toWireAttachments } from "../context/attachments";
import { CapabilityList } from "../panel/capabilities";
import { SessionApi } from "../sessions/client";
import { turnsFromDetail } from "../sessions/history";
import type { ServerEvent, StreamEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";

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

  it("answers a real turn end to end through the panel's reducer", async () => {
    expect(located.ok).toBe(true);
    if (!located.ok) return;

    const deps = createSupervisorDeps(() => {});
    const owner = new BackendSupervisor(() => ({ ...config, port: PORT }), deps);
    const started = await owner.ensureRunning({ timeoutMs: 180_000, pollMs: 1_000 });
    expect(started.ok).toBe(true);

    let state: ChatState = beginTurn(initialState, { capability: "chat" });
    const done = new Promise<ChatState>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("turn did not finish in 120s")), 120_000);
      const transport = new TurnTransport({
        url: `ws://127.0.0.1:${PORT}/ws`,
        onEvent: (event: ServerEvent) => {
          state = reduce(state, event);
          if (event.type === "done") {
            clearTimeout(timer);
            transport.stop();
            resolve(state);
          }
        },
        onIncompatible: (detail) => reject(new Error(`protocol mismatch: ${JSON.stringify(detail)}`)),
      });
      transport.connect();
      // The socket opens asynchronously; retry until the command was accepted.
      const start = () => {
        transport.startTurn({ capability: "chat", content: "Reply with exactly: e2e-ok" });
      };
      setTimeout(start, 250);
    });

    const final = await done;
    expect(final.status).toBe("completed");
    expect(final.answer.toLowerCase()).toContain("e2e-ok");
    expect((final.seq ?? 0) as number).toBeGreaterThan(0);

    // Leave the user's DeepTutor data as we found it.
    if (final.sessionId) {
      await fetch(`http://127.0.0.1:${PORT}/api/sessions/${final.sessionId}`, { method: "DELETE" }).catch(() => {});
    }
    await owner.stop();
  }, 240_000);

  it("sends a quote attachment the backend actually reads", async () => {
    expect(located.ok).toBe(true);
    if (!located.ok) return;

    const deps = createSupervisorDeps(() => {});
    const owner = new BackendSupervisor(() => ({ ...config, port: PORT }), deps);
    await owner.ensureRunning({ timeoutMs: 180_000, pollMs: 1_000 });

    const built = fileAttachment({ text: "The secret word is pangolin.", fileName: "note.txt" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    let state: ChatState = beginTurn(initialState, { capability: "chat" });
    const done = new Promise<ChatState>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("turn did not finish in 120s")), 120_000);
      const transport = new TurnTransport({
        url: `ws://127.0.0.1:${PORT}/ws`,
        onEvent: (event: ServerEvent) => {
          state = reduce(state, event);
          if (event.type === "done") {
            clearTimeout(timer);
            transport.stop();
            resolve(state);
          }
        },
      });
      transport.connect();
      setTimeout(
        () =>
          transport.startTurn({
            capability: "chat",
            content: "What is the secret word in the attached note? Reply with just that word.",
            attachments: toWireAttachments([built.attachment]),
          }),
        250,
      );
    });

    const final = await done;
    expect(final.status).toBe("completed");
    // The model can only know this word from the attachment.
    expect(final.answer.toLowerCase()).toContain("pangolin");

    if (final.sessionId) {
      await fetch(`http://127.0.0.1:${PORT}/api/sessions/${final.sessionId}`, { method: "DELETE" }).catch(() => {});
    }
    await owner.stop();
  }, 240_000);

  it("lists, searches, reopens, renames and deletes a conversation", async () => {
    expect(located.ok).toBe(true);
    if (!located.ok) return;

    const deps = createSupervisorDeps(() => {});
    const owner = new BackendSupervisor(() => ({ ...config, port: PORT }), deps);
    await owner.ensureRunning({ timeoutMs: 180_000, pollMs: 1_000 });
    const base = `http://127.0.0.1:${PORT}`;
    const api = new SessionApi(() => base);

    // 1. produce a conversation with a unique marker in the question
    const marker = `zebra${Date.now().toString(36)}`;
    let final: ChatState = initialState;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("turn did not finish in 120s")), 120_000);
      let state: ChatState = beginTurn(initialState, { capability: "chat" });
      const transport = new TurnTransport({
        url: `ws://127.0.0.1:${PORT}/ws`,
        onEvent: (event: ServerEvent) => {
          state = reduce(state, event);
          if (event.type === "done") {
            clearTimeout(timer);
            final = state;
            transport.stop();
            resolve();
          }
        },
      });
      transport.connect();
      setTimeout(() => transport.startTurn({ capability: "chat", content: `Reply with exactly: ${marker}` }), 250);
    });
    const sessionId = final.sessionId;
    expect(sessionId).toBeTruthy();
    if (!sessionId) return;

    // 2. it is listed, newest first
    const listed = await api.list();
    expect(listed.some((session) => session.id === sessionId)).toBe(true);

    // 3. it is findable by a word from its messages
    const hits = await api.search(marker);
    expect(hits.map((session) => session.id)).toContain(sessionId);

    // 4. reopening rebuilds the transcript
    const detail = await api.detail(sessionId);
    expect(detail?.messages.length).toBeGreaterThanOrEqual(2);
    const turns = turnsFromDetail(detail!, { baseUrl: base });
    expect(turns[0].question).toContain(marker);

    // 5. renaming sticks
    expect(await api.rename(sessionId, "renamed by test")).toBe(true);
    expect((await api.detail(sessionId))?.title).toBe("renamed by test");

    // 6. deleting removes it
    expect(await api.remove(sessionId)).toBe(true);
    expect((await api.list()).some((session) => session.id === sessionId)).toBe(false);

    await owner.stop();
  }, 240_000);

  it("lists the registered capabilities the dropdown is filled from", async () => {
    expect(located.ok).toBe(true);
    if (!located.ok) return;

    const deps = createSupervisorDeps(() => {});
    const owner = new BackendSupervisor(() => ({ ...config, port: PORT }), deps);
    await owner.ensureRunning({ timeoutMs: 180_000, pollMs: 1_000 });

    try {
      // What the panel does once the backend reports ready (the defect this
      // guards: the dropdown used to stay empty when the panel opened first).
      const published: unknown[] = [];
      const list = new CapabilityList({
        port: () => PORT,
        publish: (items) => published.push(items),
      });
      const items = await list.refresh();

      expect(published).toHaveLength(1);
      expect(items.length).toBeGreaterThan(0);
      expect(items[0].id).toBe("chat");
      expect(items.every((item) => item.id.length > 0)).toBe(true);
    } finally {
      await owner.stop();
    }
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

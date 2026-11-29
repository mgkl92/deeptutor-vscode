import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { SessionApi, type FetchLike, type SessionDetail } from "../sessions/client";
import { turnsFromDetail } from "../sessions/history";
import { loadHistory, initialState, reduce } from "../ui/reducer";
import type { ServerEvent } from "../../vendor/upstream/contracts/generated/turn-protocol";

/**
 * session-browser: the REST client and the history rebuild, against the real
 * payload shape captured from a live session (fixtures/session-detail.json).
 */

const FIXTURES = join(__dirname, "fixtures");
const detail = JSON.parse(readFileSync(join(FIXTURES, "session-detail.json"), "utf8")) as SessionDetail;

function fakeFetch(handler: (url: string, init?: { method?: string; body?: string }) => { status?: number; body?: unknown }) {
  const calls: { url: string; method: string; body?: string }[] = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body });
    const result = handler(url, init);
    const status = result.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => result.body ?? {},
    };
  };
  return { impl, calls };
}

const BASE = "http://127.0.0.1:8001";

describe("SessionApi.list", () => {
  it("maps the backend rows and keeps newest-first order", async () => {
    const { impl, calls } = fakeFetch(() => ({
      body: {
        sessions: [
          { id: "unified_2", title: "Second", updated_at: 200, capability: "chat" },
          { id: "unified_1", title: "First", updated_at: 100, active_turn_id: "turn_9" },
          { id: "", title: "broken row" },
        ],
      },
    }));
    const api = new SessionApi(() => BASE, impl);
    const sessions = await api.list();

    expect(calls[0].url).toBe(`${BASE}/api/sessions?limit=30`);
    expect(sessions.map((session) => session.id)).toEqual(["unified_2", "unified_1"]);
    expect(sessions[1].activeTurnId).toBe("turn_9");
  });

  it("falls back to a readable title instead of showing nothing", async () => {
    const { impl } = fakeFetch(() => ({ body: { sessions: [{ id: "a", title: "   " }] } }));
    const sessions = await new SessionApi(() => BASE, impl).list();
    expect(sessions[0].title).toBe("Untitled conversation");
  });

  it("returns an empty list when there is no backend", async () => {
    const sessions = await new SessionApi(() => undefined, (() => {
      throw new Error("should not be called");
    }) as unknown as FetchLike).list();
    expect(sessions).toEqual([]);
  });

  it("swallows a failing request instead of throwing into the panel", async () => {
    const { impl } = fakeFetch(() => ({ status: 500 }));
    expect(await new SessionApi(() => BASE, impl).list()).toEqual([]);
  });
});

describe("SessionApi.search", () => {
  it("encodes the query and skips blank searches", async () => {
    const { impl, calls } = fakeFetch(() => ({ body: { sessions: [{ id: "s1", title: "hit" }] } }));
    const api = new SessionApi(() => BASE, impl);

    expect(await api.search("   ")).toEqual([]);
    expect(calls).toHaveLength(0);

    const hits = await api.search("linear algebra");
    expect(calls[0].url).toContain(`q=${encodeURIComponent("linear algebra")}`);
    expect(hits).toHaveLength(1);
  });

  it("reports no hits as an empty list, not an error", async () => {
    const { impl } = fakeFetch(() => ({ body: { sessions: [], total: 0 } }));
    expect(await new SessionApi(() => BASE, impl).search("nothing matches")).toEqual([]);
  });
});

describe("SessionApi.rename and remove", () => {
  it("PATCHes a trimmed title and refuses an empty one", async () => {
    const { impl, calls } = fakeFetch(() => ({ body: { session: { id: "s1", title: "Renamed" } } }));
    const api = new SessionApi(() => BASE, impl);

    expect(await api.rename("s1", "   ")).toBe(false);
    expect(calls).toHaveLength(0);

    expect(await api.rename("s1", "  Renamed  ")).toBe(true);
    expect(calls[0].method).toBe("PATCH");
    expect(JSON.parse(String(calls[0].body))).toEqual({ title: "Renamed" });
  });

  it("reports a failed delete", async () => {
    const { impl } = fakeFetch(() => ({ status: 404 }));
    expect(await new SessionApi(() => BASE, impl).remove("missing")).toBe(false);
  });
});

describe("SessionApi.detail", () => {
  it("normalises messages, attachments and events", async () => {
    const { impl } = fakeFetch(() => ({ body: detail }));
    const parsed = await new SessionApi(() => BASE, impl).detail(detail.id);

    expect(parsed?.messages).toHaveLength(detail.messages.length);
    expect(parsed?.messages[0].role).toBe("user");
    const withAttachment = parsed?.messages.find((message) => message.attachments.length > 0);
    expect(withAttachment?.attachments[0]).toMatchObject({ filename: "image.png", mimeType: "image/png" });
  });
});

describe("turnsFromDetail", () => {
  it("rebuilds a transcript whose answers and tool rows match the session", () => {
    const turns = turnsFromDetail(detail, { baseUrl: BASE });

    expect(turns.length).toBeGreaterThan(0);
    expect(turns[0].question).toContain("design the outline");
    expect(turns.some((turn) => turn.answer.length > 0)).toBe(true);

    const withTools = turns.filter((turn) => turn.tools.length > 0);
    expect(withTools.length).toBeGreaterThan(0);
    // Folded through the same reducer as live turns, so the timeline is identical.
    expect(withTools[0].tools.every((tool) => tool.status !== "running")).toBe(true);
  });

  it("makes stored attachment URLs absolute so they can be opened", () => {
    const turns = turnsFromDetail(detail, { baseUrl: BASE });
    const chips = turns.flatMap((turn) => turn.questionAttachments);
    expect(chips.length).toBeGreaterThan(0);
    expect(chips[0].path.startsWith(`${BASE}/files/attachments/`)).toBe(true);
    expect(chips[0].label).toBe("image.png");
  });

  it("keeps a trailing question that has no answer yet", () => {
    const turns = turnsFromDetail(
      {
        id: "s1",
        title: "t",
        messages: [
          { role: "user", content: "first", attachments: [], events: [] },
          { role: "assistant", content: "answer", attachments: [], events: [] },
          { role: "user", content: "second, unanswered", attachments: [], events: [] },
        ],
      },
      {},
    );
    expect(turns.map((turn) => turn.question)).toEqual(["first", "second, unanswered"]);
    expect(turns[1].answer).toBe("");
  });

  it("does not treat arbitrary stored rows as events", () => {
    const turns = turnsFromDetail(
      {
        id: "s1",
        title: "t",
        messages: [
          { role: "user", content: "q", attachments: [], events: [] },
          { role: "assistant", content: "a", attachments: [], events: ["junk", { noType: true }] },
        ],
      },
      {},
    );
    expect(turns[0].answer).toBe("a");
    expect(turns[0].tools).toEqual([]);
  });
});

describe("loadHistory", () => {
  it("replaces the transcript and keeps the resume cursor", () => {
    const loaded = loadHistory({ ...initialState, seq: 42 }, turnsFromDetail(detail, { baseUrl: BASE }));
    expect(loaded.history.length).toBeGreaterThan(0);
    expect(loaded.seq).toBe(42);
    expect(loaded.status).toBe("idle");
    expect(loaded.answer).toBe("");
  });

  it("starts a live turn on top of the loaded transcript", () => {
    let state = loadHistory(initialState, turnsFromDetail(detail, { baseUrl: BASE }));
    state = reduce(state, { type: "content", content: "new text", seq: 1, metadata: { call_id: "c" } } as unknown as ServerEvent);
    expect(state.history.length).toBeGreaterThan(0);
    expect(Object.values(state.pending).join("")).toBe("new text");
  });
});

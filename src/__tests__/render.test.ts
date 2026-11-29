import { describe, expect, it } from "vitest";

import { initialState, type ChatState } from "../ui/reducer";
import { renderActivity, renderHistory, renderLiveTurn, renderSent } from "../webview/render";
import type { HistoryTurn } from "../sessions/history";
import type { AttachmentChip } from "../shared/messages";

function stateWith(overrides: Partial<ChatState>): ChatState {
  return { ...initialState, ...overrides };
}

const chip: AttachmentChip = {
  id: "a1",
  label: "main.ts",
  path: "src/main.ts",
  startLine: 1,
  endLine: 3,
  chars: 40,
  truncated: false,
  kind: "selection",
};

function turn(overrides: Partial<HistoryTurn> = {}): HistoryTurn {
  return {
    id: "session-0",
    question: "What is a span?",
    questionAttachments: [],
    answer: "The **span** of a set is every linear combination.",
    tools: [],
    ...overrides,
  };
}

describe("live turn", () => {
  it("is labelled and rendered as Markdown inside the live container", () => {
    const html = renderLiveTurn(stateWith({ answer: "## Answer\n\nUse `x` here." }));
    expect(html).toContain('<article class="turn live">');
    expect(html).toContain('<span class="turnTag">Current</span>');
    expect(html).toContain('<div class="answer markdown">');
    expect(html).toContain("<h2>Answer</h2>");
    expect(html).toContain("<code>x</code>");
  });

  it("shows the attachments this turn was sent with", () => {
    const html = renderLiveTurn(stateWith({ answer: "ok", sent: [chip] }));
    expect(html).toContain('<button class="citation sent"');
    expect(html).toContain("main.ts");
  });

  it("renders nothing before there is anything to show", () => {
    expect(renderLiveTurn(initialState)).toBe("");
  });

  it("renders raw-looking answer text as text, never as elements", () => {
    const html = renderLiveTurn(stateWith({ answer: '<img src=x onerror="alert(1)">' }));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("history turns", () => {
  it("is labelled, grouped under a heading and marked as history", () => {
    const html = renderHistory(stateWith({ history: [turn()] }));
    expect(html).toContain('<div class="historyHeader muted">Earlier in this conversation</div>');
    expect(html).toContain('<article class="turn history" data-turn="session-0">');
    expect(html).toContain('<span class="turnTag">Earlier</span>');
  });

  it("renders the historical answer as Markdown", () => {
    const html = renderHistory(stateWith({ history: [turn()] }));
    expect(html).toContain('<div class="answer markdown">');
    expect(html).toContain("<strong>span</strong>");
    expect(html).not.toContain("**span**");
  });

  it("keeps the question and its attachments readable", () => {
    const html = renderHistory(stateWith({ history: [turn({ questionAttachments: [chip], tools: [] })] }));
    expect(html).toContain('<div class="questionText">What is a span?</div>');
    expect(html).toContain('<button class="citation sent"');
  });

  it("renders nothing when no conversation is loaded", () => {
    expect(renderHistory(initialState)).toBe("");
  });
});

describe("renderSent", () => {
  it("keeps sent chips clickable", () => {
    const html = renderSent(stateWith({ sent: [chip] }));
    expect(html).toContain('class="chips sent"');
    expect(html).toContain('data-sent="0"');
  });
});

describe("activity fold", () => {
  const tool = (overrides: Partial<ChatState["tools"][number]> = {}) => ({
    id: "t1",
    name: "web_search",
    argsPreview: '{"query":"fourier"}',
    status: "ok" as const,
    ...overrides,
  });

  it("renders nothing when there is no activity", () => {
    expect(renderActivity(initialState)).toBe("");
  });

  it("folds narration and tool steps into one closed block when the turn is done", () => {
    const html = renderActivity(
      stateWith({
        status: "completed",
        narration: "Looking this up.",
        tools: [tool(), tool({ id: "t2", name: "exec", status: "ok" })],
      }),
    );
    expect(html).toContain('<details class="activity">');
    expect(html).toContain("<summary>");
    expect(html).toContain("Activity");
    expect(html).toContain("2 steps");
    expect(html).toContain("16 chars");
    expect(html).toContain('<pre class="narration">Looking this up.</pre>');
    expect(html).toContain('<li class="tool ok">');
    expect(html).not.toContain(" open>");
  });

  it("opens while the turn is running", () => {
    const html = renderActivity(stateWith({ status: "running", tools: [tool({ status: "running" })] }));
    expect(html).toContain('<details class="activity" open>');
    expect(html).toContain("1 step");
    expect(html).toContain("⟳");
  });

  it("opens and counts failures", () => {
    const html = renderActivity(
      stateWith({ status: "completed", tools: [tool(), tool({ id: "t2", status: "error", resultPreview: "exit 1" })] }),
    );
    expect(html).toContain('<details class="activity" open>');
    expect(html).toContain("1 failed");
    expect(html).toContain("⚠");
    expect(html).toContain('<li class="tool error">');
  });

  it("escapes narration and tool text", () => {
    const html = renderActivity(
      stateWith({ status: "running", narration: "<b>hi</b>", tools: [tool({ argsPreview: "<img onerror=x>" })] }),
    );
    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(html).toContain("&lt;img onerror=x&gt;");
    expect(html).not.toContain("<b>");
  });
});

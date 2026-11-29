import { describe, expect, it } from "vitest";

import { initialState, type ChatState } from "../ui/reducer";
import { renderHistory, renderLiveTurn, renderSent } from "../webview/render";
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

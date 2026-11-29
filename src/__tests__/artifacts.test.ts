import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { answerMarkdown, sessionMarkdown, suggestFileName } from "../artifacts/markdown";
import {
  applyConflictChoice,
  decideTarget,
  renamedPath,
  writeArtifact,
  type ArtifactFs,
} from "../artifacts/write";
import type { HistoryTurn } from "../sessions/history";

// artifact-capture: the generated document and the write policy + write modes.

const AT = "2026-11-29T17:00:00Z";
const ROOT = "D:\\repo";

const isAbsolute = (path: string) => /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("/");

describe("answerMarkdown", () => {
  it("contains the question, the answer and the sources", () => {
    const doc = answerMarkdown({
      question: "What is the Fourier transform?",
      answer: "It maps a signal to its frequencies.",
      sent: [{ id: "a", label: "textbook.pdf:120", path: "textbook.pdf", chars: 400, truncated: false, kind: "file" }],
      tools: [{ id: "t", name: "rag", argsPreview: '{"query":"fourier"}', status: "ok", resultPreview: "3 hits" }],
      citations: [
        { title: "textbook.pdf", path: "docs/textbook.pdf", line: 120 },
        { title: "Wikipedia", url: "https://en.wikipedia.org/wiki/Fourier_transform" },
      ],
      at: AT,
    });

    expect(doc).toContain("# What is the Fourier transform?");
    expect(doc).toContain("## Question");
    expect(doc).toContain("## Answer");
    expect(doc).toContain("It maps a signal to its frequencies.");
    expect(doc).toContain("## Attached context");
    expect(doc).toContain("`textbook.pdf:120`");
    expect(doc).toContain("## Tool calls");
    expect(doc).toContain("✓ `rag`");
    expect(doc).toContain("## Sources");
    expect(doc).toContain("1. textbook.pdf:120 — `docs/textbook.pdf`");
    expect(doc).toContain("2. Wikipedia — `https://en.wikipedia.org/wiki/Fourier_transform`");
    expect(doc.endsWith("\n")).toBe(true);
  });

  it("marks a clipped attachment so the reader knows the answer saw part of it", () => {
    const doc = answerMarkdown({
      question: "q",
      answer: "a",
      sent: [{ id: "a", label: "big.ts:1-9000", path: "big.ts", chars: 12000, truncated: true, kind: "selection" }],
    });
    expect(doc).toContain("(clipped)");
  });

  it("survives a multi-line question without breaking the heading", () => {
    const doc = answerMarkdown({ question: "Line one\nline two", answer: "x" });
    expect(doc.split("\n")[0]).toBe("# Line one");
    expect(doc).toContain("Line one\nline two");
  });

  it("renders a failed tool as a failure", () => {
    const doc = answerMarkdown({
      question: "q",
      answer: "a",
      tools: [{ id: "t", name: "exec", argsPreview: "", status: "error" }],
    });
    expect(doc).toContain("✗ `exec`");
  });
});

describe("sessionMarkdown", () => {
  const turns: HistoryTurn[] = [
    {
      id: "t1",
      question: "first question",
      questionAttachments: [{ id: "a", label: "a.ts:1-2", path: "a.ts", chars: 10, truncated: false, kind: "selection" }],
      answer: "first answer",
      tools: [{ id: "x", name: "web_search", argsPreview: "", status: "ok" }],
    },
    { id: "t2", question: "second question", questionAttachments: [], answer: "second answer", tools: [] },
  ];

  it("numbers every turn in order and keeps attachments per turn", () => {
    const doc = sessionMarkdown({ title: "Linear algebra", turns, at: AT });
    expect(doc.startsWith("# Linear algebra")).toBe(true);
    expect(doc).toContain("## 1. first question");
    expect(doc).toContain("## 2. second question");
    expect(doc).toContain("first answer");
    expect(doc).toContain("second answer");
    expect(doc).toContain("`a.ts:1-2`");
    expect(doc).toContain("✓ `web_search`");
  });

  it("handles an empty transcript without producing a broken document", () => {
    const doc = sessionMarkdown({ title: "", turns: [], at: AT });
    expect(doc.startsWith("# Conversation")).toBe(true);
  });
});

describe("suggestFileName", () => {
  it("slugifies the first line", () => {
    expect(suggestFileName({ question: "Explain the Fourier transform!" })).toBe(
      "explain-the-fourier-transform.md",
    );
  });

  it("keeps CJK characters instead of dropping the name", () => {
    expect(suggestFileName({ question: "社招算法大纲设计" })).toBe("社招算法大纲设计.md");
  });

  it("falls back when there is nothing to name it after", () => {
    expect(suggestFileName({ question: "   " })).toBe("answer.md");
  });
});

describe("decideTarget", () => {
  it("resolves a relative path inside the workspace", () => {
    const decision = decideTarget({ path: "notes/fourier.md", roots: [ROOT], isAbsolute });
    expect(decision).toEqual({ ok: true, path: `${ROOT}\\notes\\fourier.md` });
  });

  it("refuses a path outside the workspace", () => {
    const decision = decideTarget({ path: "..\\..\\etc\\passwd", roots: [ROOT], isAbsolute });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("outside-workspace");
  });

  it("refuses an absolute path outside the workspace", () => {
    const decision = decideTarget({ path: "C:\\Windows\\System32\\x.md", roots: [ROOT], isAbsolute });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.detail).toContain("outside the workspace");
  });

  it("refuses VCS metadata inside the workspace", () => {
    const decision = decideTarget({ path: ".git/hooks/pre-commit.md", roots: [ROOT], isAbsolute });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("sensitive");
  });

  it("says so when no folder is open", () => {
    const decision = decideTarget({ path: "notes.md", roots: [], isAbsolute });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toBe("no-workspace");
  });

  it("rejects an empty name", () => {
    const decision = decideTarget({ path: "   ", roots: [ROOT], isAbsolute });
    expect(decision.ok).toBe(false);
  });
});

describe("renamedPath", () => {
  it("inserts a counter before the extension", () => {
    expect(renamedPath("D:\\repo\\notes.md")).toBe("D:\\repo\\notes (2).md");
    expect(renamedPath("D:\\repo\\a.tar.gz")).toBe("D:\\repo\\a.tar (2).gz");
    expect(renamedPath("D:\\repo\\README")).toBe("D:\\repo\\README (2)");
  });
});

describe("applyConflictChoice", () => {
  it("writes nothing on cancel", () => {
    expect(applyConflictChoice("p.md", "cancel")).toBeUndefined();
  });

  it("maps overwrite and append to their modes", () => {
    expect(applyConflictChoice("p.md", "overwrite")).toEqual({ path: "p.md", mode: "overwrite" });
    expect(applyConflictChoice("p.md", "append")).toEqual({ path: "p.md", mode: "append" });
  });

  it("keeps counting until the new name is free", () => {
    const taken = new Set(["p (2).md", "p (3).md"]);
    const result = applyConflictChoice("p.md", "rename", (candidate) => taken.has(candidate));
    expect(result).toEqual({ path: "p (4).md", mode: "create" });
  });
});

describe("writeArtifact", () => {
  const dir = mkdtempSync(join(tmpdir(), "deeptutor-artifacts-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const fsAdapter: ArtifactFs = {
    read: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    write: (path, content) => writeFileSync(path, content, "utf8"),
  };

  it("creates a file and reports how much it wrote", () => {
    const path = join(dir, "create.md");
    const outcome = writeArtifact({ path, mode: "create" }, "# hello\n", fsAdapter);
    expect(outcome).toMatchObject({ ok: true, mode: "create", path });
    expect(readFileSync(path, "utf8")).toBe("# hello\n");
  });

  it("appends without touching a single existing byte", () => {
    const path = join(dir, "append.md");
    const original = "# Notes\n\nfirst paragraph\n";
    writeFileSync(path, original, "utf8");

    const outcome = writeArtifact({ path, mode: "append" }, "## Second\n\nmore\n", fsAdapter);
    expect(outcome.ok).toBe(true);

    const after = readFileSync(path, "utf8");
    expect(after.startsWith(original)).toBe(true);
    expect(after.length).toBeGreaterThan(original.length);
    expect(after.endsWith("## Second\n\nmore\n")).toBe(true);
    // Exactly one blank line was added between the documents, nothing else.
    expect(after).toBe(`${original}\n## Second\n\nmore\n`);
  });

  it("adds a newline before appending to a file that lacks a trailing one", () => {
    const path = join(dir, "no-newline.md");
    writeFileSync(path, "no newline at end", "utf8");
    writeArtifact({ path, mode: "append" }, "next\n", fsAdapter);
    expect(readFileSync(path, "utf8")).toBe("no newline at end\n\nnext\n");
  });

  it("overwrites when asked", () => {
    const path = join(dir, "overwrite.md");
    writeFileSync(path, "old\n", "utf8");
    writeArtifact({ path, mode: "overwrite" }, "new\n", fsAdapter);
    expect(readFileSync(path, "utf8")).toBe("new\n");
  });

  it("creates the file when appending to something that vanished", () => {
    const path = join(dir, "vanished.md");
    const outcome = writeArtifact({ path, mode: "append" }, "content\n", fsAdapter);
    expect(outcome).toMatchObject({ ok: true, mode: "create" });
    expect(readFileSync(path, "utf8")).toBe("content\n");
  });

  it("reports a write failure instead of throwing, so the panel can offer a fallback", () => {
    const failing: ArtifactFs = {
      read: () => undefined,
      write: () => {
        throw new Error("EACCES: permission denied");
      },
    };
    const outcome = writeArtifact({ path: join(dir, "denied.md"), mode: "create" }, "x\n", failing);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("write-failed");
      expect(outcome.detail).toContain("permission denied");
    }
  });
});

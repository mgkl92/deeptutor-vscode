import { describe, expect, it } from "vitest";

import { planSourceOpen } from "../ui/sources";

// 5.5: the citation branch. The click itself needs an editor; this pins the
// decision it makes.

describe("planSourceOpen", () => {
  it("opens an external URL in the browser", () => {
    expect(planSourceOpen({ title: "paper", url: "https://arxiv.org/abs/2604.26962" })).toEqual({
      kind: "external",
      url: "https://arxiv.org/abs/2604.26962",
    });
  });

  it("opens a local file at the cited line", () => {
    expect(planSourceOpen({ title: "notes.md", path: "docs/notes.md", line: 42 })).toEqual({
      kind: "file",
      path: "docs/notes.md",
      line: 42,
    });
  });

  it("prefers the file when a citation carries both", () => {
    expect(planSourceOpen({ path: "a/b.ts", url: "https://example.com" })).toMatchObject({ kind: "file" });
  });

  it("treats an http path as a URL", () => {
    expect(planSourceOpen({ path: "https://example.com/x" })).toEqual({
      kind: "external",
      url: "https://example.com/x",
    });
  });

  it("clamps a missing or zero line to the first line", () => {
    expect(planSourceOpen({ path: "a.ts" })).toEqual({ kind: "file", path: "a.ts", line: 1 });
    expect(planSourceOpen({ path: "a.ts", line: 0 })).toEqual({ kind: "file", path: "a.ts", line: 1 });
  });

  it("refuses a non-http scheme instead of opening something unexpected", () => {
    const plan = planSourceOpen({ url: "javascript:alert(1)" });
    expect(plan.kind).toBe("none");
    if (plan.kind === "none") expect(plan.reason).toContain("unsupported scheme");
  });

  it("reports a citation with no target at all", () => {
    expect(planSourceOpen({ title: "orphan" }).kind).toBe("none");
    expect(planSourceOpen(undefined).kind).toBe("none");
  });
});

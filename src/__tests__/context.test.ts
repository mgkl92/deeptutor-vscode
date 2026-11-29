import { describe, expect, it } from "vitest";

import {
  MAX_QUOTE_CHARS,
  fileAttachment,
  isSensitivePath,
  selectionAttachment,
  toWireAttachments,
} from "../context/attachments";
import { resolveReferencedPath, stripFileScheme } from "../context/paths";

// 6.1 / 6.2 / 6.5 — editor content as context.
// 6.4 — resolving a cited path.

function decode(base64: string): string {
  return Buffer.from(base64, "base64").toString("utf8");
}

describe("selectionAttachment", () => {
  it("builds an upstream quote attachment labelled by file and line range", () => {
    const result = selectionAttachment({
      text: "const answer = 42;\n",
      fileName: "src/answer.ts",
      startLine: 10,
      endLine: 12,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.attachment.label).toBe("src/answer.ts:10-12");
    expect(result.attachment.kind).toBe("selection");
    expect(result.attachment.wire.type).toBe("quote");
    expect(result.attachment.wire.mime_type).toBe("text/markdown");
    expect(decode(result.attachment.wire.base64)).toContain("const answer = 42;");
    expect(result.attachment.truncated).toBe(false);
  });

  it("uses a single line number when the selection is one line", () => {
    const result = selectionAttachment({ text: "x", fileName: "a.ts", startLine: 7, endLine: 7 });
    if (!result.ok) throw new Error("expected ok");
    expect(result.attachment.label).toBe("a.ts:7");
  });

  it("accepts exactly the limit and clips one character past it", () => {
    const atLimit = selectionAttachment({
      text: "a".repeat(MAX_QUOTE_CHARS),
      fileName: "big.txt",
      startLine: 1,
      endLine: 1,
    });
    expect(atLimit.ok).toBe(true);
    if (atLimit.ok) {
      expect(atLimit.attachment.truncated).toBe(false);
      expect(atLimit.attachment.chars).toBe(MAX_QUOTE_CHARS);
    }

    const overLimit = selectionAttachment({
      text: "a".repeat(MAX_QUOTE_CHARS + 500),
      fileName: "big.txt",
      startLine: 1,
      endLine: 1,
    });
    expect(overLimit.ok).toBe(true);
    if (overLimit.ok) {
      expect(overLimit.attachment.truncated).toBe(true);
      expect(overLimit.attachment.chars).toBe(MAX_QUOTE_CHARS);
      expect(decode(overLimit.attachment.wire.base64)).toHaveLength(MAX_QUOTE_CHARS);
    }
  });

  it("refuses an empty or whitespace-only selection", () => {
    const result = selectionAttachment({ text: "  \n\t ", fileName: "a.ts", startLine: 1, endLine: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("empty");
  });

  it("requires confirmation before attaching a sensitive path", () => {
    const blocked = selectionAttachment({
      text: "SECRET=1",
      fileName: ".env",
      startLine: 1,
      endLine: 1,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe("sensitive-unconfirmed");

    const confirmed = selectionAttachment({
      text: "SECRET=1",
      fileName: ".env",
      startLine: 1,
      endLine: 1,
      sensitiveConfirmed: true,
    });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) expect(confirmed.attachment.sensitive).toBe(true);
  });
});

describe("fileAttachment", () => {
  it("attaches a small file whole", () => {
    const result = fileAttachment({ text: "export const x = 1;\n", fileName: "src/x.ts" });
    if (!result.ok) throw new Error("expected ok");
    expect(result.attachment.kind).toBe("file");
    expect(result.attachment.label).toBe("src/x.ts");
    expect(result.attachment.truncated).toBe(false);
  });

  it("refuses an oversized file instead of clipping it", () => {
    const result = fileAttachment({ text: "a".repeat(MAX_QUOTE_CHARS + 1), fileName: "big.log" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("too-large");
      expect(result.detail).toContain("knowledge base");
    }
  });

  it("refuses VCS metadata", () => {
    const result = fileAttachment({ text: "ref: refs/heads/main", fileName: ".git/HEAD" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("sensitive-unconfirmed");
  });
});

describe("payload contents", () => {
  it("carries only the attached quotes, never sibling files", () => {
    const one = fileAttachment({ text: "only this", fileName: "src/a.ts" });
    const two = selectionAttachment({ text: "only that", fileName: "src/b.ts", startLine: 3, endLine: 4 });
    if (!one.ok || !two.ok) throw new Error("expected ok");

    const wire = toWireAttachments([one.attachment, two.attachment]);
    expect(wire).toHaveLength(2);
    const decoded = wire.map((attachment) => decode(attachment.base64));
    expect(decoded).toEqual(["only this", "only that"]);
    for (const attachment of wire) {
      expect(Object.keys(attachment).sort()).toEqual(["base64", "filename", "mime_type", "type"]);
    }
  });
});

describe("isSensitivePath", () => {
  it("flags VCS metadata, credential stores and keys", () => {
    for (const path of [
      ".git/config",
      "repo/.git/HEAD",
      "C:\\Users\\me\\.ssh\\id_ed25519",
      "home/.aws/credentials",
      ".env",
      "config/secrets.json",
      "certs/server.pem",
      "server.key",
      "node_modules/pkg/index.js",
    ]) {
      expect(isSensitivePath(path), path).toBe(true);
    }
  });

  it("allows ordinary source paths", () => {
    for (const path of ["src/index.ts", "docs/ui.md", "a/b/env.example", "environment.ts"]) {
      expect(isSensitivePath(path), path).toBe(false);
    }
  });
});

describe("resolveReferencedPath", () => {
  const roots = ["C:\\repo", "C:\\repo\\packages"];
  const isAbsolute = (path: string) => /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("/");

  it("prefers an absolute path that exists", () => {
    const resolved = resolveReferencedPath({
      path: "C:\\repo\\src\\a.ts",
      roots,
      isAbsolute,
      exists: (path) => path === "C:\\repo\\src\\a.ts",
    });
    expect(resolved).toEqual({ kind: "absolute", path: "C:\\repo\\src\\a.ts" });
  });

  it("resolves a relative path against the workspace folders, in order", () => {
    const resolved = resolveReferencedPath({
      path: "src/a.ts",
      roots,
      isAbsolute,
      exists: (path) => path === "C:\\repo\\packages\\src\\a.ts",
    });
    expect(resolved).toEqual({ kind: "relative", path: "C:\\repo\\packages\\src\\a.ts" });
  });

  it("reports every location it tried when the file is gone", () => {
    const resolved = resolveReferencedPath({
      path: "src/gone.ts",
      roots,
      isAbsolute,
      exists: () => false,
    });
    expect(resolved.kind).toBe("missing");
    if (resolved.kind === "missing") expect(resolved.tried).toHaveLength(2);
  });

  it("understands a file:// citation, including a Windows drive letter", () => {
    expect(stripFileScheme("file:///C:/repo/src/a.ts")).toBe("C:/repo/src/a.ts");
    expect(stripFileScheme("file:///home/me/a%20b.ts")).toBe("/home/me/a b.ts");
    expect(stripFileScheme("src/a.ts")).toBe("src/a.ts");
  });
});

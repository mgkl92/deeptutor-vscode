import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { renderMarkdown, splitLineSuffix } from "../webview/markdown";

const FIXTURES = join(__dirname, "fixtures");

function fixtureAnswer(): string {
  const lines = readFileSync(join(FIXTURES, "turn-ask-user.ndjson"), "utf8")
    .split("\n")
    .filter((line) => line.trim());
  for (const line of lines) {
    const event = JSON.parse(line) as { type?: string; metadata?: { response?: unknown } };
    if (event.type === "result" && typeof event.metadata?.response === "string") {
      return event.metadata.response;
    }
  }
  throw new Error("fixture has no result.response");
}

describe("block structures", () => {
  it("renders headings, lists, quotes and rules", () => {
    const html = renderMarkdown("# Title\n\n## Sub\n\n- one\n- two\n\n> quoted\n\n---");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<h2>Sub</h2>");
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>");
    expect(html).toContain("<blockquote><p>quoted</p></blockquote>");
    expect(html).toContain("<hr />");
  });

  it("renders ordered lists separately from unordered ones", () => {
    const html = renderMarkdown("1. first\n2. second\n\n- bullet");
    expect(html).toContain("<ol><li>first</li><li>second</li></ol>");
    expect(html).toContain("<ul><li>bullet</li></ul>");
  });

  it("renders nested lists inside the parent item", () => {
    const html = renderMarkdown("- outer\n  - inner");
    expect(html).toContain("<ul><li>outer<ul><li>inner</li></ul></li></ul>");
  });

  it("renders a GFM table with alignment classes", () => {
    const html = renderMarkdown("| a | b |\n|:--|--:|\n| 1 | 2 |\n| 3 | 4 |");
    expect(html).toContain("<table>");
    expect(html).toContain('<th class="align-left">a</th>');
    expect(html).toContain('<th class="align-right">b</th>');
    expect(html).toContain('<td class="align-left">1</td>');
    expect(html).toContain('<td class="align-right">4</td>');
  });
});

describe("code", () => {
  it("renders a fenced block with its language and a copy button", () => {
    const html = renderMarkdown("```ts\nconst a = 1 < 2;\n```");
    expect(html).toContain('<span class="codeLang">ts</span>');
    expect(html).toContain('<button class="copyCode"');
    expect(html).toContain('<code class="language-ts">const a = 1 &lt; 2;</code>');
    expect(html).not.toContain("<script");
  });

  it("renders an unclosed fence as code instead of throwing", () => {
    const html = renderMarkdown("```\nstill typing");
    expect(html).toContain("<pre><code>still typing</code></pre>");
  });

  it("renders inline code and does not parse Markdown inside it", () => {
    const html = renderMarkdown("Use `**not bold**` here");
    expect(html).toContain("<code>**not bold**</code>");
    expect(html).not.toContain("<strong>");
  });

  it("keeps code fence content out of math and links", () => {
    const html = renderMarkdown("```\n$x$ [a](https://example.com)\n```");
    expect(html).toContain("$x$ [a](https://example.com)");
    expect(html).not.toContain('class="math"');
    expect(html).not.toContain("md-link");
  });
});

describe("safety", () => {
  it("escapes raw HTML instead of creating elements", () => {
    const html = renderMarkdown('<img src=x onerror="alert(1)"> <script>alert(1)</script>');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;img");
    expect(html).toContain("&lt;script&gt;");
  });

  it("never emits inline handlers or style attributes", () => {
    const html = renderMarkdown(
      '<b onclick="x()">b</b>\n\n| a |\n|---|\n| <i style="color:red">x</i> |\n\n[link](https://example.com)',
    );
    expect(html).not.toMatch(/<[a-z][^>]*\son\w+=/i);
    expect(html).not.toMatch(/<[a-z][^>]*\sstyle=/i);
  });

  it("emits no href, so the webview cannot navigate away", () => {
    const html = renderMarkdown("[docs](https://example.com/a?b=1&c=2) and <https://example.com>");
    expect(html).not.toContain("href=");
    expect(html).toContain('data-url="https://example.com/a?b=1&amp;c=2"');
    expect(html).toContain('data-url="https://example.com"');
  });

  it("refuses dangerous link schemes and keeps their text", () => {
    const html = renderMarkdown("[click](javascript:alert(1)) [data](data:text/html,x)");
    expect(html).not.toContain("data-url");
    expect(html).not.toContain("data-path");
    expect(html).toContain("javascript:alert(1)");
  });

  it("renders local links as paths the host can resolve", () => {
    const html = renderMarkdown("[notes](docs/notes.md#L12)");
    expect(html).toContain('data-path="docs/notes.md"');
    expect(html).toContain('data-line="12"');
    expect(html).not.toContain("data-url");
  });
});

describe("inline formatting", () => {
  it("renders bold, italic and strikethrough", () => {
    const html = renderMarkdown("**bold** _italic_ ~~gone~~");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<del>gone</del>");
  });

  it("escapes ampersands and quotes in text and attributes", () => {
    const html = renderMarkdown('a & b "quoted"');
    expect(html).toContain("a &amp; b &quot;quoted&quot;");
  });
});

describe("math", () => {
  it("renders inline and block math with a dedicated class", () => {
    const html = renderMarkdown("Inline $A\\mathbf{x}=\\mathbf{b}$ done.\n\n$$\nc_1 v_1 + c_2 v_2\n$$");
    expect(html).toContain('<span class="math">A\\mathbf{x}=\\mathbf{b}</span>');
    expect(html).toContain('<div class="math block">c_1 v_1 + c_2 v_2</div>');
  });

  it("does not mistake prices for formulas", () => {
    const html = renderMarkdown("It costs $5 and the other $10.");
    expect(html).not.toContain('class="math"');
    expect(html).toContain("$5");
  });

  it("leaves an unclosed dollar as text", () => {
    const html = renderMarkdown("half a formula $x + y");
    expect(html).not.toContain('class="math"');
    expect(html).toContain("$x + y");
  });

  it("can be turned off", () => {
    const html = renderMarkdown("$x$", { math: false });
    expect(html).not.toContain('class="math"');
    expect(html).toContain("$x$");
  });
});

describe("line suffixes", () => {
  it("parses #L12 and :12, but not a URL", () => {
    expect(splitLineSuffix("docs/notes.md#L12")).toEqual({ path: "docs/notes.md", line: 12 });
    expect(splitLineSuffix("docs/notes.md:7")).toEqual({ path: "docs/notes.md", line: 7 });
    expect(splitLineSuffix("https://example.com:8443/x")).toEqual({ path: "https://example.com:8443/x" });
    expect(splitLineSuffix("docs/notes.md")).toEqual({ path: "docs/notes.md" });
  });
});

describe("real answer fixture", () => {
  const answer = fixtureAnswer();

  it("renders the structures a real DeepTutor answer contains", () => {
    const html = renderMarkdown(answer);
    expect(html).toContain("<h1>");
    expect(html).toContain("<h2>");
    expect(html).toContain("<table>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<ul>");
    expect(html).toContain('class="math"');
    expect(html).toContain('<div class="math block">');
    expect(html).toContain("<strong>");
    expect(html).toContain("<em>");
  });

  it("leaks no raw HTML from the real answer", () => {
    const html = renderMarkdown(answer);
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/<img\s/i);
    expect(html).not.toMatch(/<[a-z][^>]*\son\w+=/i);
    expect(html).not.toMatch(/<[a-z][^>]*\sstyle=/i);
  });

  it("keeps every answer character reachable as text", () => {
    // The renderer may add tags, but it must not swallow the words.
    const html = renderMarkdown(answer);
    for (const phrase of ["linear combination", "span", "eigenvectors", "least squares"]) {
      expect(html.toLowerCase()).toContain(phrase);
    }
  });
});

describe("alternative math delimiters", () => {
  it("renders display math with square-bracket delimiters", () => {
    const single = renderMarkdown(String.raw`\[c_1 v_1 + c_2 v_2\]`);
    expect(single).toContain('<div class="math block">c_1 v_1 + c_2 v_2</div>');

    const multi = renderMarkdown(String.raw`\[
A\mathbf{x} = \mathbf{b}
\]`);
    expect(multi).toContain(String.raw`<div class="math block">A\mathbf{x} = \mathbf{b}</div>`);
  });

  it("renders inline math with parenthesis delimiters", () => {
    const html = renderMarkdown(String.raw`The map \(f: V \to W\) is linear.`);
    expect(html).toContain(String.raw`<span class="math">f: V \to W</span>`);
  });

  it("renders $$...$$ written mid-line as math", () => {
    const html = renderMarkdown("so $$c_1 v_1$$ holds");
    expect(html).toContain('<span class="math">c_1 v_1</span>');
  });

  it("keeps delimiters inside code as written", () => {
    const inline = renderMarkdown("use `\(x\)` or");
    expect(inline).toContain("<code>\(x\)</code>");
    expect(inline).not.toContain('<span class="math">x</span>');

    const fenced = renderMarkdown("```tex\n\[y\]\n```");
    expect(fenced).toContain("\[y\]");
    expect(fenced).not.toContain('<div class="math block">y</div>');
  });

  it("keeps an unclosed bracket delimiter as math to the end", () => {
    const html = renderMarkdown(String.raw`\[x + y`);
    expect(html).toContain('<div class="math block">x + y</div>');
  });
});

describe("compact headings", () => {
  it("renders a heading whose hashes have no space", () => {
    expect(renderMarkdown("##Answer\n\ntext")).toContain("<h2>Answer</h2>");
    expect(renderMarkdown("#Heading")).toContain("<h1>Heading</h1>");
  });

  it("keeps the spaced form working", () => {
    expect(renderMarkdown("### Spaced")).toContain("<h3>Spaced</h3>");
  });

  it("does not touch hashes inside a code fence", () => {
    const html = renderMarkdown("```bash\n#include <stdio.h>\n## comment\n```");
    expect(html).toContain("#include &lt;stdio.h&gt;");
    expect(html).toContain("## comment");
    expect(html).not.toContain("<h1>");
  });
});

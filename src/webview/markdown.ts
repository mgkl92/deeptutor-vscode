/**
 * Minimal, safe Markdown renderer for panel answers (spec: chat-surface
 * 回答以安全 Markdown 呈现).
 *
 * Safety model: every piece of text is escaped *before* any tag is added, and
 * tags are only ever produced here. Raw HTML in the answer therefore arrives as
 * text, never as an element — no `<script>`, no `on*=` handlers, no `style=`
 * attributes. Links are emitted without `href` (the webview must not navigate);
 * clicks are turned into `openSource` messages by `main.ts`.
 *
 * This is not CommonMark. It covers the structures DeepTutor answers actually
 * contain; anything it does not recognise degrades to escaped paragraph text.
 */

export interface MarkdownOptions {
  /** Render `$…$` and `$$…$$` as math-styled text. Defaults to true. */
  math?: boolean;
}

interface InlineContext {
  math: boolean;
  depth: number;
}

const MAX_INLINE_DEPTH = 3;

export function renderMarkdown(source: string, options: MarkdownOptions = {}): string {
  const text = source.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
  const lines = text.split("\n");
  const ctx: InlineContext = { math: options.math ?? true, depth: 0 };
  return renderBlocks(lines, ctx);
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

function renderBlocks(lines: string[], ctx: InlineContext): string {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = /^ {0,3}(`{3,}|~{3,})\s*([^`\n]*)$/.exec(line);
    if (fence) {
      const consumed = consumeFence(lines, i, fence[1], fence[2]);
      out.push(consumed.html);
      i = consumed.next;
      continue;
    }

    if (ctx.math && /^ {0,3}\$\$/.test(line)) {
      const consumed = consumeMathBlock(lines, i, "$$");
      out.push(consumed.html);
      i = consumed.next;
      continue;
    }

    if (ctx.math && /^ {0,3}\\\[/.test(line)) {
      // `\[ … \]` is the other display-math spelling models emit.
      const consumed = consumeMathBlock(lines, i, "\\[");
      out.push(consumed.html);
      i = consumed.next;
      continue;
    }

    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2], ctx)}</h${level}>`);
      i += 1;
      continue;
    }

    // Models often forget the space after the hashes (`##Answer`). Upstream
    // normalises column-zero ATX headings for the same reason; code fences were
    // consumed above, so samples inside them are untouched.
    const compactHeading = /^ {0,3}(#{1,6})(?!#)([^\s#].*)$/.exec(line);
    if (compactHeading) {
      const level = compactHeading[1].length;
      out.push(`<h${level}>${renderInline(compactHeading[2].trim(), ctx)}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      out.push("<hr />");
      i += 1;
      continue;
    }

    if (/^ {0,3}>/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
        quoted.push(lines[i].replace(/^ {0,3}>\s?/, ""));
        i += 1;
      }
      out.push(`<blockquote>${renderBlocks(quoted, ctx)}</blockquote>`);
      continue;
    }

    if (isTableStart(lines, i)) {
      const consumed = consumeTable(lines, i, ctx);
      out.push(consumed.html);
      i = consumed.next;
      continue;
    }

    const marker = listMarker(line);
    if (marker) {
      const consumed = consumeList(lines, i, ctx);
      out.push(consumed.html);
      i = consumed.next;
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i, ctx)) {
      paragraph.push(lines[i]);
      i += 1;
    }
    if (paragraph.length === 0) {
      // Defensive: an unrecognised block start must not spin forever.
      paragraph.push(line);
      i += 1;
    }
    out.push(`<p>${renderInline(paragraph.join("\n"), ctx)}</p>`);
  }
  return out.join("");
}

function startsBlock(lines: string[], index: number, ctx: InlineContext): boolean {
  const line = lines[index];
  if (/^ {0,3}(`{3,}|~{3,})\s*/.test(line)) return true;
  if (ctx.math && /^ {0,3}(\$\$|\\\[)/.test(line)) return true;
  if (/^ {0,3}#{1,6}\s+/.test(line)) return true;
  if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return true;
  if (/^ {0,3}>/.test(line)) return true;
  if (listMarker(line)) return true;
  return isTableStart(lines, index);
}

interface Consumed {
  html: string;
  next: number;
}

function consumeFence(lines: string[], start: number, marker: string, language: string): Consumed {
  const closer = new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`);
  const body: string[] = [];
  let i = start + 1;
  while (i < lines.length && !closer.test(lines[i])) {
    body.push(lines[i]);
    i += 1;
  }
  const next = i < lines.length ? i + 1 : i; // an unclosed fence runs to the end

  const lang = language.trim().split(/\s+/)[0].replace(/[^\w+#.-]/g, "");
  const label = lang ? `<span class="codeLang">${escapeHtml(lang)}</span>` : "";
  const languageClass = lang ? ` class="language-${escapeHtml(lang)}"` : "";
  return {
    next,
    html:
      `<div class="codeBlock"><div class="codeHeader">${label}` +
      `<button class="copyCode" type="button" title="Copy code">Copy</button></div>` +
      `<pre><code${languageClass}>${escapeHtml(body.join("\n"))}</code></pre></div>`,
  };
}

function consumeMathBlock(lines: string[], start: number, open: "$$" | "\\["): Consumed {
  const close = open === "$$" ? "$$" : "\\]";
  const first = lines[start].replace(/^ {0,3}/, "").slice(open.length);
  const body: string[] = [];
  let i = start + 1;

  const firstEnd = first.indexOf(close);
  if (firstEnd >= 0) {
    body.push(first.slice(0, firstEnd));
  } else {
    if (first.trim()) body.push(first);
    while (i < lines.length) {
      const line = lines[i];
      const end = line.indexOf(close);
      i += 1;
      if (end >= 0) {
        body.push(line.slice(0, end));
        break;
      }
      body.push(line);
    }
  }

  return { next: i, html: `<div class="math block">${escapeHtml(body.join("\n").trim())}</div>` };
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const header = lines[index];
  const delimiter = lines[index + 1];
  if (!header.includes("|") || !delimiter.includes("-")) return false;
  if (!/^ {0,3}\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(delimiter)) return false;
  return splitRow(header).length === splitRow(delimiter).length;
}

function consumeTable(lines: string[], start: number, ctx: InlineContext): Consumed {
  const header = splitRow(lines[start]);
  const alignments = splitRow(lines[start + 1]).map(alignmentOf);
  const rows: string[][] = [];
  let i = start + 2;
  while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
    rows.push(splitRow(lines[i]));
    i += 1;
  }

  const head = header
    .map((cell, column) => `<th${alignAttribute(alignments[column])}>${renderInline(cell, ctx)}</th>`)
    .join("");
  const body = rows
    .map(
      (row) =>
        `<tr>${header
          .map((_cell, column) => `<td${alignAttribute(alignments[column])}>${renderInline(row[column] ?? "", ctx)}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return {
    next: i,
    html: `<div class="tableWrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`,
  };
}

function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  return text.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function alignmentOf(cell: string): "left" | "center" | "right" | undefined {
  const text = cell.trim();
  const left = text.startsWith(":");
  const right = text.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return undefined;
}

function alignAttribute(alignment: "left" | "center" | "right" | undefined): string {
  return alignment ? ` class="align-${alignment}"` : "";
}

interface ListMarker {
  indent: number;
  ordered: boolean;
  content: string;
}

function listMarker(line: string): ListMarker | undefined {
  const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
  if (!match) return undefined;
  return {
    indent: match[1].replace(/\t/g, "  ").length,
    ordered: /\d/.test(match[2]),
    content: match[3],
  };
}

function consumeList(lines: string[], start: number, ctx: InlineContext): Consumed {
  const first = listMarker(lines[start]);
  if (!first) return { next: start + 1, html: "" };

  const baseIndent = first.indent;
  const ordered = first.ordered;
  const items: string[] = [];
  let i = start;

  while (i < lines.length) {
    const marker = listMarker(lines[i]);
    if (!marker || marker.indent < baseIndent) break;

    if (marker.indent > baseIndent) {
      // A deeper list belongs to the item above it.
      if (items.length === 0) break;
      const nested = consumeList(lines, i, ctx);
      items[items.length - 1] += nested.html;
      i = nested.next;
      continue;
    }

    if (marker.ordered !== ordered) break; // a different list starts here
    items.push(renderInline(marker.content, ctx));
    i += 1;
  }

  const tag = ordered ? "ol" : "ul";
  const rendered = items.map((inner) => `<li>${inner}</li>`).join("");
  return { next: i, html: `<${tag}>${rendered}</${tag}>` };
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

function renderInline(source: string, ctx: InlineContext): string {
  if (ctx.depth >= MAX_INLINE_DEPTH) return escapeHtml(source);
  const raw = source.replace(/\u0000/g, "");
  const stash: string[] = [];
  const keep = (html: string): string => `\u0000${stash.push(html) - 1}\u0000`;
  let text = raw;

  // Code spans and math are opaque: their content is escaped, never parsed.
  text = text.replace(/`([^`\n]+)`/g, (_match, code: string) => keep(`<code>${escapeHtml(code)}</code>`));

  if (ctx.math) {
    // Display math written inline, then inline math, then `$…$`. Code spans were
    // stashed above, so a LaTeX sample in backticks keeps its delimiters.
    text = text.replace(/(?<!\\)\$\$([^$\n]+?)\$\$/g, (_match, body: string) =>
      keep(`<span class="math">${escapeHtml(body)}</span>`),
    );
    text = text.replace(/(?<!\\)\\\(([^()\n]+?)\\\)/g, (_match, body: string) =>
      keep(`<span class="math">${escapeHtml(body)}</span>`),
    );
    text = text.replace(
      /(?<![\\$])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?![\d$])/g,
      (_match, body: string) => keep(`<span class="math">${escapeHtml(body)}</span>`),
    );
  }

  // Links: label is rendered recursively; the target decides url vs local path.
  text = text.replace(
    /\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/g,
    (_match, label: string, target: string) => {
      const anchor = anchorHtml(target, renderInline(label, { ...ctx, depth: ctx.depth + 1 }));
      return anchor === undefined
        ? keep(escapeHtml(`[${label}](${target})`))
        : keep(anchor);
    },
  );

  // Autolinks `<https://…>` and bare URLs.
  text = text.replace(/<(https?:\/\/[^\s>]+)>/g, (_match, url: string) => keep(anchorHtml(url, escapeHtml(url)) ?? escapeHtml(url)));
  text = text.replace(/\b(https?:\/\/[^\s<>()]+)/g, (_match, url: string) => {
    const trimmed = url.replace(/[.,;:!?]+$/, "");
    const suffix = url.slice(trimmed.length);
    return `${keep(anchorHtml(trimmed, escapeHtml(trimmed)) ?? escapeHtml(trimmed))}${suffix}`;
  });

  text = escapeHtml(text);

  text = text
    .replace(/\*\*([^*\n]+)\*\*/g, (_match, inner: string) => `<strong>${inner}</strong>`)
    .replace(/__([^_\n]+)__/g, (_match, inner: string) => `<strong>${inner}</strong>`)
    .replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, (_match, inner: string) => `<em>${inner}</em>`)
    .replace(/(?<![\w_])_([^_\n]+)_(?![\w_])/g, (_match, inner: string) => `<em>${inner}</em>`)
    .replace(/~~([^~\n]+)~~/g, (_match, inner: string) => `<del>${inner}</del>`);

  return text.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => stash[Number(index)] ?? "");
}

/**
 * An anchor with no `href`: the webview must not navigate, and the host decides
 * what the target means. Unsupported schemes return `undefined` (caller shows text).
 */
function anchorHtml(target: string, labelHtml: string): string | undefined {
  const url = target.trim();
  if (/^(https?:|mailto:)/i.test(url)) {
    return `<a class="md-link" role="link" tabindex="0" data-url="${escapeHtml(url)}" title="${escapeHtml(url)}">${labelHtml}</a>`;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return undefined; // javascript:, data:, vscode:, …
  if (!url || url.startsWith("#")) return undefined;

  const { path, line } = splitLineSuffix(url);
  const lineAttribute = line === undefined ? "" : ` data-line="${line}"`;
  return `<a class="md-link" role="link" tabindex="0" data-path="${escapeHtml(path)}"${lineAttribute} title="${escapeHtml(path)}">${labelHtml}</a>`;
}

/** `notes.md#L12` and `notes.md:12` both mean line 12 in `notes.md`. */
export function splitLineSuffix(target: string): { path: string; line?: number } {
  const hash = /^(.*?)#L(\d+)$/i.exec(target);
  if (hash) return { path: hash[1], line: Number(hash[2]) };
  const colon = /^(.*):(\d+)$/.exec(target);
  if (colon && !/^[a-z]+:\/\//i.test(target)) return { path: colon[1], line: Number(colon[2]) };
  return { path: target };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

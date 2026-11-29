# Panel UI

The sidebar panel, what each region means, and the keys that drive it. Spec:
`specs/chat-surface/spec.md`. Protocol behind it: `docs/protocol.md`.

## Layout

```
┌ DeepTutor   [ capability ▾ ]  [ New ] ┐   toolbar
│ Working… · backend reused :8001       │   status line
├───────────────────────────────────────┤
│ ▸ Activity  3 steps · 1 failed        │   narration + tool timeline, folded
│                                       │
│ The Fourier transform maps …          │   answer (copyable)
│ 12 345 tokens · $0.0015               │   usage
│ [1] textbook.pdf:120  [2] arxiv.org   │   citations (clickable)
└───────────────────────────────────────┘
│ [ Ask DeepTutor…                ]     │   composer
│ [ Send ] [ Stop ] [ Copy answer ]     │
```

| Region | Source event | Behaviour |
|:--|:--|:--|
| Status line | transport + backend state | six states below |
| Activity | `thinking` + `content` the round marked as narration, `tool_call` / `tool_result` | one fold per turn: narration and tool rows; summary shows steps, failures and narration size; open while running or after a failure, folded when done; narration capped at 200 000 chars |
| Answer | `content` the round marked `finish`, or `result.metadata.response` | Markdown (see below); `Copy answer` writes the original Markdown to the clipboard |
| Usage | `progress` / `done` `usage_summary`, `cost_summary` | tokens and dollars when the backend reports them |
| Citations | `sources` | local paths open in the editor at the line; URLs open in the browser |
| Questions | `wait_for_input` | one select + free-text field per question; answers are sent as one reply |
| Error banner | `error`, `protocol_error`, host failures | hint by category + remedies + Retry |

## States

| Status | Shown as | Input | Stop |
|:--|:--|:--|:--|
| `idle` | Ready | enabled | hidden |
| `connecting` | Connecting… | disabled | disabled |
| `running` | Working… | disabled (steering arrives in a later change) | enabled |
| `waiting_input` | Waiting for your answer | answers form | disabled |
| `completed` | Done / Finished with an error | enabled | hidden |
| `failed` | Failed | enabled (Retry offered) | hidden |

A cancelled turn ends as `completed`, not `failed` — a cancel is an intent, not an
error (the backend marks both its `error` and `done` frames `cancelled`).

## Error categories

The banner's first line names the class, so "the model is not configured" never
reads as "connection failed".

| Category | Hint | Typical cause |
|:--|:--|:--|
| `backend` | "The DeepTutor backend is not reachable." | not installed, port taken, startup failed |
| `protocol` | "The extension and the backend disagree about the protocol." | backend speaks a version other than 2.0 |
| `provider` | "The model provider refused or is not configured." | no active model, missing credentials, provider error |
| `tool` | "A tool call failed." | a tool raised; the turn usually continues |

## Keys

| Action | Windows / Linux | macOS | Scope |
|:--|:--|:--|:--|
| Open the panel | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> | <kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>D</kbd> | global |
| Send selection | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd> | <kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>S</kbd> | `editorHasSelection` |
| Stop the current turn | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>X</kbd> | <kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>X</kbd> | global |
| New conversation | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd> | <kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>N</kbd> | global |

All four commands are also in the command palette under `DeepTutor:`. The manifest
test asserts each keybinding points at a contributed **and** registered command,
that the four actions are bound, and that no key is bound twice.

In the composer: <kbd>Enter</kbd> sends, <kbd>Shift</kbd>+<kbd>Enter</kbd> adds a line.

## Capability selection

The dropdown is filled from `GET /api/capabilities/registered` (`available: false`
entries are hidden, `chat` sorts first). The list is re-published whenever the
backend turns ready — the panel usually opens first — and the built-in `chat`
entry is shown if the backend is up but the endpoint cannot be read, so the
dropdown is never silently empty. The choice travels on the next `start_turn`
only — it never mutates the session's stored default, which is why switching
capabilities and sending leaves the previous default intact.

## Answer rendering

Answers are rendered as Markdown by a renderer that lives in the webview bundle
(`src/webview/markdown.ts`). It is deliberately small and safe:

| Markdown | Rendered as |
|:--|:--|
| `#` … `######`, and `##Heading` without the space | headings, sizes capped at 1.25× |
| `-`, `*`, `1.` (indented = nested) | lists |
| `| a | b |` + delimiter row | table with left/center/right alignment |
| `>` | blockquote |
| `---` | horizontal rule |
| `` `code` `` | inline code |
| fenced ```` ```lang ```` | code block with a language label and **Copy** |
| `**bold**`, `_italic_`, `~~gone~~` | emphasis |
| `[label](target)`, `<https://…>`, bare URLs | clickable link |
| `$…$`, `$$…$$`, `\(…\)`, `\[…\]` | math-styled monospace text; delimiters inside code stay literal |

The **Activity** fold keeps a long turn readable: narration and every tool step live in
one collapsed block once the turn is quiet, and open by themselves while it is running or
when a tool failed. History turns keep their own one-line tool rows.

Links never carry an `href`: clicking one (or pressing <kbd>Enter</kbd> on it)
posts the target to the extension host, which opens `http:`/`https:`/`mailto:`
in the browser and anything else as a workspace path. A path may name a line as
`notes.md#L12` or `notes.md:12`. Other schemes (`javascript:`, `data:`, …) stay
plain text.

Unsupported syntax and unterminated fences degrade to escaped text, so nothing
is dropped while an answer is still streaming. Raw HTML in an answer is shown as
text and never becomes an element: the panel's CSP is unchanged
(`default-src 'none'`, one nonce-tagged script, no remote resources).

## History versus the current turn

Turns loaded from a saved conversation sit under **Earlier in this
conversation**, are tagged `Earlier`, and use the quiet panel-border style. The
turn in front of the user is tagged `Current` and gets the focus border and the
editor-widget background. Both use the same Markdown renderer, so an answer does
not change shape when a conversation is reopened. Sending a message in an open
conversation keeps the loaded history above the new turn; **New** clears it.

## What is not here yet

- Steering a running turn (`user_input`) is implemented in the transport but has
  no composer affordance.
- Saved conversations, history and search belong to `session-browser`.
- Saving an answer to a file belongs to `artifact-capture`.

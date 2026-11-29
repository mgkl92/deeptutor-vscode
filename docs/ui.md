# Panel UI

The sidebar panel, what each region means, and the keys that drive it. Spec:
`specs/chat-surface/spec.md`. Protocol behind it: `docs/protocol.md`.

## Layout

```
┌ DeepTutor   [ capability ▾ ]  [ New ] ┐   toolbar
│ Working… · backend reused :8001       │   status line
├───────────────────────────────────────┤
│ ▸ Working notes (1 240 chars)         │   narration: dim, collapsible
│ ✓ web_search  {"query":"fourier"}     │   tool timeline
│ ✗ exec  Error: exit code 1            │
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
| Working notes | `thinking`, plus `content` the round marked as narration | collapsed by default; capped at 200 000 chars |
| Tool timeline | `tool_call` / `tool_result` | one row per call; ✓ ok, ✗ error, ⟳ running |
| Answer | `content` the round marked `finish`, or `result.metadata.response` | plain text, `Copy answer` writes it to the clipboard |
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
entries are hidden, `chat` sorts first). The choice travels on the next
`start_turn` only — it never mutates the session's stored default, which is why
switching capabilities and sending leaves the previous default intact.

## What is not here yet

- Steering a running turn (`user_input`) is implemented in the transport but has
  no composer affordance.
- Saved conversations, history and search belong to `session-browser`.
- Saving an answer to a file belongs to `artifact-capture`.

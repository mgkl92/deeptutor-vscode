# Acceptance

What was actually verified, by what, and what still needs human eyes. Run the whole sweep with:

```bash
npm run ci                # drift + typecheck + build + 202 unit tests + extension host
npm run test:backend      # 6 tests against a real DeepTutor backend (~50 s)
openspec validate --all --strict
```

Last full sweep: **2026-11-29**, all green.

## Requirement → evidence

### backend-lifecycle

| Requirement | Evidence |
|:--|:--|
| Locate the launcher (setting → PATH → desktop) | `src/__tests__/backend-locate-port-doctor.test.ts` — 7 tests incl. wrong setting, missing `active.json`, nothing found |
| Port from settings → `system.json` → 8001 | same file, 6 tests incl. numeric string, out-of-range, unreadable JSON |
| Start, wait for readiness, time out | real backend: `starts on demand, is reused by a second client…` |
| Reuse a running backend, refuse a foreign port | real backend: same test + `reports a port conflict without touching the program…` |
| Doctor-derived diagnoses | `classifyDoctor` tests (no model, no credentials, skipped module, unknown) |
| Only stop what we started | real backend: borrower `stop()` leaves it up; owner releases the port |

### turn-transport

| Requirement | Evidence |
|:--|:--|
| `start_turn` shape | `transport.test.ts` — asserts the exact command incl. `protocol_version: "2.0"` |
| Ordered delivery, dedupe, gap replay | fixture-driven: shuffled stream, duplicate frame, `resume_from {seq: 1}` |
| Reconnect | `reconnects after a close during an active turn…` |
| Cancel, terminal-first | `turn-cancel.ndjson` fixture: `cancelled` + `cancelled`, ack last |
| `wait_for_input` round trip | `turn-ask-user.ndjson` fixture: questions parsed, reply sent, turn finishes |
| Unknown frames, version guard | `keeps an unknown frame's payload`, `fails loudly on a protocol version…` |
| Contract pinning | `npm run drift` in CI, `vendor/upstream/upstream.lock.json` |

### chat-surface

| Requirement | Evidence |
|:--|:--|
| Narration vs answer | reducer tests: `settles streamed text into the answer…`, `sends pre-tool narration…` |
| Tool timeline (ok/fail) | reducer tests, two cases |
| Citations | `sources.test.ts` (7) + reducer citation parsing |
| Six states | `walks idle -> running -> waiting_input -> running -> completed`, cancelled-as-finished |
| Error classes | `classifyError` + "does not call a missing model a connection problem" |
| Commands and keys | manifest test: contributed + registered + no duplicate key + `editorHasSelection` |
| Capability list from the backend | `capabilities.test.ts` (10) — parse/filter/sort, cache per port, fallback, and "publishes when the backend turns ready"; real endpoint in `test:backend` |
| Answers as safe Markdown | `markdown.test.ts` (31) — blocks, code copy button, links, `$…$`/`$$…$$`/`\(…\)`/`\[…\]`, compact headings, escaped HTML/script, real-answer fixture |
| Activity fold (narration + tools) | `render.test.ts` (14) — one fold, step/failure/char summary, open while running or after failure, escaped content |
| History vs current turn | `render.test.ts` (9) — `.turn.history` + "Earlier in this conversation", `.turn.live` + "Current" |

### editor-context

| Requirement | Evidence |
|:--|:--|
| Selection as quote attachment, 12 000 clip | `context.test.ts` — exact limit, +1 clip, base64 round-trip |
| Whole file refused when oversized | `refuses an oversized file instead of clipping it` |
| Sensitive paths need confirmation | `.env`, `.git/HEAD` block; `environment.ts`, `env.example` allowed |
| Only the attached content is sent | `carries only the attached quotes, never sibling files` |
| Cited paths resolve / report | `resolveReferencedPath` incl. `file:///C:/…` and missing-with-tried-paths |
| Sent chips stay traceable | `sessions.test.ts` — history chips labelled, URL absolute |

### session-browser

| Requirement | Evidence |
|:--|:--|
| List, search, rename, delete | client tests + real backend `lists, searches, reopens, renames and deletes a conversation` |
| Transcript rebuild | `turnsFromDetail` on a real payload; tool rows folded through the live reducer |
| Resume a running turn | `subscribeTurn` unit test; host subscribes only when `active_turn_id` is set |
| Per-window selection | `workspaceState` (code review: `ChatController` ctor) |

### artifact-capture

| Requirement | Evidence |
|:--|:--|
| Save answer / export conversation | `artifacts.test.ts` document assertions incl. sources |
| Append keeps existing bytes | exact string assertion after append |
| Conflict choice, cancel writes nothing | `applyConflictChoice` |
| Write scope and sensitive paths | `decideTarget` (incl. `..` escape and `.git`) |
| Failure keeps the content | `reports a write failure instead of throwing` |

## Clean-environment install (task 9.2)

Done on 2026-11-29 with a fresh venv and a fresh runtime home, following the README:

```bash
python -m venv .clean-env
.clean-env/Scripts/python -m pip install "deeptutor[server]"   # 204 MB, 1m54s
DEEPTUTOR_HOME=<fresh> .clean-env/Scripts/deeptutor init --non-interactive
DEEPTUTOR_HOME=<fresh> PATH=<venv>/Scripts:$PATH  npm run test:backend
```

Result: all 5 real-backend tests passed, including the first question (`e2e-ok`), the quote
attachment (`pangolin`) and the session lifecycle — with the extension's own locator picking the
venv CLI off `PATH`. One step was simulated: instead of clicking **Settings → Language models**,
`model_catalog.json` was copied from the desktop install (a fresh home has no model, by design).

## Package and install (task 9.4)

```bash
npx @vscode/vsce package --pre-release --out /tmp/deeptutor-vscode-pre.vsix   # 11 files, 39 KB
code --install-extension /tmp/deeptutor-vscode-pre.vsix --force
code --list-extensions --show-versions | grep deeptutor   # mgkl92.deeptutor-vscode@0.0.1
```

Reinstalling the same artifact over itself (the update path) keeps the listing and does not touch
user settings. Publishing still needs a Marketplace token:

```bash
npx @vscode/vsce login mgkl92     # PAT with Marketplace → Manage
npx @vscode/vsce publish --pre-release
```

## Defects found during this sweep (all fixed)

| # | Defect | Fix |
|:--|:--|:--|
| 1 | `.vscodeignore` shipped `test/` inside the VSIX | added `test/**`, verified the packaged file list |
| 2 | `deeptutor.backend.autoStart` was declared but never read | activation now warms the backend when it is true |
| 3 | dead export `markStopped` | removed |
| 4 | `test:integration` loaded a stale bundle | script now builds first |
| 5 | `deeptutor.backendStatus` hung on a notification nobody dismissed | fire-and-forget |
| 6 | `repo/../../etc/passwd` passed the workspace check | lexical `..` collapse before the prefix test |
| 7 | vendored files hashed with CRLF | line endings normalised, hashing is LF-only |
| 8 | the capability dropdown stayed empty when the panel opened before the backend was ready | `CapabilityList` re-publishes on the backend-ready state change; regression test feeds the port late |

## Needs a human (cannot be asserted headlessly)

- **Look of the panel**: capability dropdown, chips, tool timeline colours, question form.
  Press <kbd>F5</kbd> (or use the installed VSIX) and send one message.
- **Markdown look**: headings, tables, code blocks and math in a real answer, in both the light
  and the dark theme; the history-vs-current styling is only asserted as class names.
- **Click-through**: a citation opening the right file at the right line, a URL opening in the
  browser, a Markdown link in an answer, and **Copy** on a code block. The decisions behind all
  of them are tested; the clicks are not.
- **Native dialogs**: the "Save as" input box and the four-way conflict menu.
- **Two windows**: open two VS Code windows and confirm they keep different conversations.

# DeepTutor for VS Code (unofficial)

[![ci](https://github.com/mgkl92/deeptutor-vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/mgkl92/deeptutor-vscode/actions/workflows/ci.yml)

An **unofficial** VS Code client for [DeepTutor](https://github.com/HKUDS/DeepTutor) — a learning
and research agent runtime with retrieval over your own knowledge bases and an auditable memory.
It puts DeepTutor's chat, research and question capabilities in the editor's sidebar, with
citations you can click and conversations you can keep.

> **Not affiliated with, endorsed by, or supported by HKUDS or the DeepTutor project.** The name
> refers to the software this extension talks to. See [NOTICE](NOTICE) for the upstream code this
> project vendors and its license.

## What it is

| It is | It is not |
|:--|:--|
| a client: all inference, retrieval and memory live in DeepTutor's own runtime | a coding agent — no patches, terminals, diffs or completion |
| built on DeepTutor's public surface: WebSocket `/ws` (turn protocol v2), REST `/api/*`, `/files/*` | a fork: upstream is untouched, and pinned by hash |
| editor-native: send a selection, click a citation, save an answer into the repo | a replacement for the DeepTutor web app |

## Features

- **Chat in the sidebar** with a capability picker (chat, ask questions, deep solve, deep
  research, quiz, …) filled from the backend. The picker applies to the next message only.
- **Answers you can audit**: streamed text, collapsible working notes, a tool-call timeline with
  arguments and results, usage/cost, and citations that open the cited file at the cited line.
- **Editor context**: <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd> sends the selection,
  <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd> attaches the current file — both as upstream quote
  attachments (selections clipped at 12 000 characters, whole files refused when too large,
  credential paths requiring confirmation).
- **Asks instead of guessing**: when DeepTutor stops to ask questions, the panel renders a form.
- **Conversations**: list, search, reopen, rename, delete; reopening a conversation rebuilds the
  transcript and re-subscribes to a turn that is still running. Per window, so two windows can
  sit in different conversations.
- **Saving**: an answer or the whole conversation as Markdown, with append / overwrite / rename /
  cancel on conflict.
- **Honest failures**: the backend is located, started and diagnosed for you; errors are sorted
  into backend, protocol, provider and tool classes so a missing model never reads as
  "connection failed".

## Requirements

- **DeepTutor** on the same machine, either the [Open DeepTutor desktop app](https://github.com/HKUDS/DeepTutor)
  (bundles its own Python) or a Python 3.11–3.14 install:

  ```bash
  python -m pip install "deeptutor[server]"
  deeptutor init
  deeptutor doctor --format json   # llm_config must be `pass`
  ```

  `deeptutor[server]` is all this panel needs — measured 205 MB / ~90 s from a cold wheel cache on
  Windows + Python 3.13. Feature modules are separate extras (`deeptutor[knowledge]` for
  knowledge bases, likewise `[memory]`, `[questions]`, `[notebook]`, `[reading]`).
- A model configured in DeepTutor (**Settings → Language models**).
- VS Code 1.90 or newer.

`doctor` reporting `rag: skip — "Knowledge module is unavailable"` is expected without
`[knowledge]`; it is not a fault.

## Settings

| Setting | Default | Meaning |
|:--|:--|:--|
| `deeptutor.backend.executable` | `""` | Absolute path to `deeptutor`. Empty: `PATH`, then the desktop runtime. |
| `deeptutor.backend.port` | `0` | Backend port. `0`: read `backend_port` from DeepTutor's settings, then 8001. |
| `deeptutor.backend.home` | `""` | `DEEPTUTOR_HOME`. Empty: the desktop workspace, else the launcher's own. |
| `deeptutor.backend.autoStart` | `true` | Start the backend when the panel is used. |

## Commands and keys

| Command | Key |
|:--|:--|
| DeepTutor: Open Panel | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> |
| DeepTutor: Send Selection to DeepTutor | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd> |
| DeepTutor: Attach Current File as Context | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd> |
| DeepTutor: Stop Current Turn | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>X</kbd> |
| DeepTutor: New Chat | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd> |
| DeepTutor: Show Backend Status | — |
| DeepTutor: Save Answer as Markdown | — |
| DeepTutor: Export Conversation as Markdown | — |

On macOS the modifier is <kbd>⌘</kbd>+<kbd>⌥</kbd>.

## Known limitations

- One local user. A backend with `AUTH_ENABLED=true` is not supported yet.
- A dropped post-`done` `session_meta` (the generated conversation title) is not re-requested;
  the title stays empty until the conversation is reopened.
- Steering a running turn is implemented in the transport but has no composer affordance.

## Documentation

| | |
|:--|:--|
| Panel, states, keys | [docs/ui.md](docs/ui.md) |
| Backend states and troubleshooting | [docs/backend-lifecycle.md](docs/backend-lifecycle.md) |
| Turn protocol, events, ordering | [docs/protocol.md](docs/protocol.md) |
| Editor context and attachments | [docs/context.md](docs/context.md) |
| Conversations | [docs/sessions.md](docs/sessions.md) |
| Saving artifacts | [docs/artifacts.md](docs/artifacts.md) |
| Measured backend behaviour | [docs/spike.md](docs/spike.md) |
| Acceptance status | [docs/acceptance.md](docs/acceptance.md) |

## Development

```bash
npm install
npm run typecheck      # tsc --noEmit
npm test               # 146 unit tests
npm run drift          # vendored upstream contract vs the pinned lock
npm run build          # dist/extension.js + dist/webview/main.js
npm run test:backend   # real backend: start, reuse, turns, attachments, sessions (~40s)
npm run test:integration  # real VS Code extension host
npm run ci             # all of the above that CI runs
```

Press <kbd>F5</kbd> (**Run Extension**) for an Extension Development Host.

```
src/
├── extension.ts        activation, commands, view registration
├── backend/            locate, port, probe, doctor, supervisor, status bar
├── transport/          turn protocol v2 client (wraps vendored state machine)
├── ui/                 events → panel state reducer, citation decisions
├── context/            selection/file → quote attachments, path resolution
├── sessions/           REST client, transcript rebuild
├── artifacts/          markdown generation, write policy
├── panel/              webview view provider, controller, HTML shell (CSP + nonce)
├── webview/            renderer (no Node, no vscode module)
└── shared/             postMessage protocol types
vendor/upstream/        pinned upstream protocol/transport (see UPSTREAM.md)
spike/                  standalone protocol probes
openspec/               proposal, specs, design, tasks
```

## License

Apache-2.0 — see [LICENSE](LICENSE). Vendored upstream files keep their upstream copyright; see
[NOTICE](NOTICE) and [vendor/upstream/UPSTREAM.md](vendor/upstream/UPSTREAM.md).

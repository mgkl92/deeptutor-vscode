# DeepTutor for VS Code (unofficial)

[![ci](https://github.com/mgkl92/deeptutor-vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/mgkl92/deeptutor-vscode/actions/workflows/ci.yml)

An **unofficial** VS Code client for [DeepTutor](https://github.com/HKUDS/DeepTutor) — a
learning and research agent runtime with retrieval over your own knowledge bases and an
auditable memory. This extension puts its chat, research and question capabilities in the
editor's sidebar.

Not affiliated with, endorsed by, or supported by HKUDS or the DeepTutor project. The name
refers to the software it talks to; this repository ships no upstream code beyond the
Apache-2.0 files vendored under `vendor/upstream/` (see that directory's `UPSTREAM.md`).

> Status: scaffold. The panel currently proves the webview ↔ extension-host bridge; the
> backend connection lands in the next milestone (see `openspec/changes/`).

## What it does (and does not) do

- It is a **client**: all inference, retrieval and memory live in DeepTutor's own runtime.
- It is **not** a coding agent. No patches, terminals, diffs or completion — pair it with
  whatever coding agent you already use.
- It talks to DeepTutor only through its public surface: WebSocket `/ws` (turn protocol
  v2), REST `/api/*`, static `/files/*`.

## Prerequisites

- DeepTutor installed and initialised on this machine, either:
  - the **Open DeepTutor desktop app** (bundles its own Python and core package), or
  - a Python 3.11–3.14 install with `pip install "deeptutor[full]"` and `deeptutor init`.
- A model configured in DeepTutor (`deeptutor doctor --format json` reports
  `llm_config: pass`).
- VS Code 1.90 or newer.

Verify the runtime before opening the panel:

```bash
deeptutor doctor --format json
```

## Develop

```bash
npm install
npm run build        # dist/extension.js + dist/webview/main.js
npm run typecheck    # tsc --noEmit
npm test             # vitest
npm run drift        # vendored upstream contract vs the pinned lock
npm run ci           # all of the above
```

Press <kbd>F5</kbd> (**Run Extension**) for an Extension Development Host with the DeepTutor
icon in the activity bar.

## Layout

| Path | What lives there |
|:--|:--|
| `src/extension.ts` | activation, commands, view registration |
| `src/panel/` | webview view provider and its HTML shell (CSP + nonce) |
| `src/webview/` | webview entry point — no Node, no `vscode` module |
| `vendor/upstream/` | pinned copies of upstream protocol/transport helpers |
| `scripts/check-contract-drift.mjs` | fails the build when the pinned contract moves |
| `spike/` | standalone protocol probes used to validate assumptions |
| `docs/spike.md` | measured behaviour of the real backend |
| `openspec/` | proposal, specs, design and task breakdown for this project |

## License

Apache-2.0. Vendored files keep their upstream copyright and license.

# Backend lifecycle

How the extension finds, starts, reuses and stops the DeepTutor backend. Spec:
`openspec/changes/add-deeptutor-vscode-extension/specs/backend-lifecycle/spec.md`.
Measured facts behind it: `docs/spike.md`.

## States

The status bar item (right side, `DeepTutor`) is the primary indicator. Click it
or run **DeepTutor: Show Backend Status**.

| State | Status bar | Meaning |
|:--|:--|:--|
| `idle` | `DeepTutor` | Nothing started in this window yet. |
| `locating` | `⟳ DeepTutor` | Looking for an install (settings → `PATH` → desktop runtime). |
| `starting` | `⟳ DeepTutor :port` | Spawned `deeptutor serve` and polling `/health/ready`. |
| `ready` (owned) | `✓ DeepTutor :port` | This window started the backend; stopping the window stops it. |
| `ready` (reused) | `✓ DeepTutor :port` | A backend was already running; we borrowed it and will leave it alone. |
| `failed` | `⊘ DeepTutor` | See the notification / `DeepTutor` output channel for the diagnosis. |

**Ready means the health endpoint said so.** A backend with no model configured
still reports ready and then fails every turn — that is a *model* problem, and
`doctor` says so (see the table below).

## Where it looks

Executable (first match wins):

1. Setting `deeptutor.backend.executable` (absolute path). If set and wrong, the
   extension stops there instead of silently using another install.
2. `deeptutor` on `PATH` (a pip install).
3. The Open DeepTutor desktop runtime: `%LOCALAPPDATA%\Open DeepTutor\active.json`
   → `runtimes\<runtimeId>\python\python.exe` with `PYTHONPATH=runtimes\<runtimeId>\core`
   and `DEEPTUTOR_HOME=%LOCALAPPDATA%\Open DeepTutor\workspace`.

Port:

1. Setting `deeptutor.backend.port` (non-zero).
2. `backend_port` in `<home>\data\user\settings\system.json` — DeepTutor's own
   Settings page writes this, so it stays the source of truth.
3. `8001`.

Runtime home: setting `deeptutor.backend.home` → the desktop workspace → the
launcher's own `DEEPTUTOR_HOME`.

## Troubleshooting

Every command below can be pasted as written. `deeptutor …` means a pip install;
with the desktop runtime use `python -m deeptutor …` from the runtime's Python.

| Symptom | What the extension says | Check | Fix |
|:--|:--|:--|:--|
| No install found | "DeepTutor is not usable: DeepTutor was not found on this machine." | `where deeptutor` (Windows) / `which deeptutor` | Install the desktop app, or `pip install "deeptutor[server]"`, or set `deeptutor.backend.executable`. |
| Desktop app installed but incomplete | "The desktop runtime is missing its python: …" | `type "%LOCALAPPDATA%\Open DeepTutor\active.json"` | Open Open DeepTutor once so it finishes installing its runtime. |
| Configured path is wrong | "The configured DeepTutor executable does not exist: …" | — | Fix or clear `deeptutor.backend.executable`. |
| Port taken by something else | "Port 8001 is taken by something that is not DeepTutor." | `curl http://127.0.0.1:8001/health/ready` | Stop that program, or set `deeptutor.backend.port` to a free port. The extension never kills a process it did not start. |
| Startup timed out / exited at once | "DeepTutor did not become ready within 120s." / "exited during startup (code N)." | `deeptutor serve --port 8001` in a terminal | Read the terminal output; the same lines are in the `DeepTutor` output channel. |
| Never initialized | doctor check `settings`/`config` failed | `deeptutor doctor --format json` | `deeptutor init` |
| No model active | "No active language model is configured." | `deeptutor doctor --format json` → `llm_config` | DeepTutor → Settings → Language models, or `deeptutor config apply setup.json`. |
| Model has no credentials | "The model provider has no credentials." | doctor → `llm_credentials` | Add the provider key in Settings → Providers. |
| RAG unavailable | "Knowledge module is unavailable." (never blocking) | doctor → `rag: skip` | Only if you want knowledge bases: `deeptutor module install knowledge` (or `pip install "deeptutor[knowledge]"`). |
| Backend keeps running after closing the window | — | `tasklist \| findstr deeptutor` | That is by design for a *reused* backend. To stop one this window started: **DeepTutor: Stop Backend**. |

## Verifying the wiring

```bash
npm run test:backend      # real serve: start, reuse, port conflict, stop (≈11s)
npm run test:integration  # extension host: activation, commands, settings defaults
```

`test:backend` uses port `8099` by default (`DEEPTUTOR_TEST_PORT` overrides) and
skips itself unless run through that script, so CI without DeepTutor stays green.

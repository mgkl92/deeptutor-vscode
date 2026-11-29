# Changelog

## 0.0.1 (unreleased)

First pre-release: the sidebar is a working DeepTutor client.

### Added

- **Chat surface** in the sidebar: streamed answers rendered as safe Markdown (code blocks
  with copy, tables, math in `$…$`, `$$…$$`, `\(…\)` and `\[…\]`, clickable links, compact
  headings), narration and tool steps folded into one **Activity** block, citations, a question
  form for `wait_for_input`, copy-to-clipboard and a category-aware error banner. Loaded history
  and the current turn are visually distinct.
- **Backend lifecycle**: finds DeepTutor via setting, `PATH` or the Open DeepTutor desktop
  runtime (`active.json` → bundled Python), starts `deeptutor serve`, waits for
  `/health/ready`, reuses an already-running backend, and only ever stops a process it started.
  Failures come with `doctor`-derived diagnoses and the command that fixes them.
- **Turn transport** speaking turn protocol v2: ordered delivery by `seq`, gap replay,
  reconnect with `resume_from`, cancel, ask-user round trip, steering, and a loud failure on a
  protocol version it cannot speak.
- **Editor context**: send a selection (`Ctrl+Alt+S`) or the current file (`Ctrl+Alt+F`) as an
  upstream quote attachment, clipped at 12 000 characters for selections, refused for whole
  files, with confirmation for credential/VCS paths.
- **Conversations**: list, search, reopen (rebuilding the transcript by folding stored events
  through the live reducer), rename, delete with confirmation, and resubscribe to a turn that
  is still running. The open conversation is remembered per window.
- **Artifacts**: save an answer or export a conversation as Markdown, with an
  append/overwrite/rename/cancel choice on conflict and never losing content on a failed write.
- **Diagnostics**: status bar state, `DeepTutor` output channel, `deeptutor.backendStatus`.

### Fixed

- The capability dropdown stayed empty when the panel opened before the backend was ready; the
  registered list is now re-published when the backend reports ready.

### Known limitations

- One local user; `AUTH_ENABLED=true` backends are not supported yet.
- No file patching, terminals or completion — this is a DeepTutor client, not a coding agent.
- Steering a running turn is implemented in the transport but has no composer affordance.
- A dropped post-`done` `session_meta` (the generated title) is not re-requested.

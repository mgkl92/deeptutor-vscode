# Turn protocol (client side)

How the extension speaks to DeepTutor's WebSocket, and what each frame means for the UI.
Spec: `specs/turn-transport/spec.md`. Measured behaviour: `docs/spike.md`. The wire
contract is vendored in `vendor/upstream/contracts/` and pinned by `npm run drift`.

Endpoint: `ws://127.0.0.1:<backend port>/ws` (no path prefix upstream). Protocol version
`2.0`; anything else is refused loudly (see *Version guard*).

## Two kinds of frame

| Kind | Has `seq` | Examples | Handling |
|:--|:--|:--|:--|
| Stream events | yes, from 1, monotonic | `session`, `content`, `thinking`, `tool_call`, `tool_result`, `progress`, `stage_start`, `stage_end`, `sources`, `result`, `error`, `wait_for_input`, `done`, `session_meta` | Ordered delivery, gap replay, dedupe |
| Command frames | **no** | `command_ack`, `pong`, `protocol_error`, `active_turn_info` | Delivered immediately, outside the sequence cursor |

Mixing these two into one cursor is the classic client bug: an unsequenced `command_ack`
would look like a huge gap. The transport keeps them separate.

## Commands the client sends

| Command | When | Notes |
|:--|:--|:--|
| `start_turn` | user sends a message | omit `session_id` for a new conversation; carries `capability`, `content`, `attachments`, `tools`, `knowledge_bases`, `language` |
| `cancel_turn` | user hits stop | needs `command_id`; the answer arrives **after** the terminal events |
| `submit_user_reply` | user answers `wait_for_input` | needs `command_id`; `text` or structured `answers` |
| `user_input` | user steers a running turn | `withdraw: <command_id>` takes back an unread instruction |
| `resume_from` | reconnect mid-turn | upstream's builder: `{turn_id, seq}`; the client sends the last seen `seq` |
| `subscribe_turn` | fresh subscribe to an existing turn | `{turn_id, after_seq}` — `after_seq` means "strictly greater than", verified against the real backend |
| `ping` | keepalive | answered by `pong` |

## Event → UI mapping

| Event | Panel shows |
|:--|:--|
| `session` | binds `session_id` + `turn_id` (in `metadata`); nothing visible yet |
| `stage_start` / `stage_end` | stage label ("responding"…) |
| `thinking` | dim, collapsible reasoning. **Volume warning**: one 25 s turn produced 652 of these — throttle renders |
| `content` | answer text; `metadata.trace_role` = `explore` (narration) vs `finish` (the answer). The final `progress` of a round carries `call_role` |
| `progress` | per-round state (`call_state`), token/usage numbers; not rendered as text |
| `tool_call` | timeline row: `content` = tool name, `metadata.args` = raw args |
| `tool_result` | same row resolves; `metadata.tool_name`/`tool_call_id`; `metadata.tool_metadata.ask_user` carries the questionnaire |
| `wait_for_input` | question form; `metadata.ask_user.questions[{id, header, prompt, multi_select, options[{label, description}]}]` maps to QuickPick/InputBox |
| `sources` | citation list (clickable) |
| `result` | `metadata.response` (full text), `usage_summary`, `cost_summary` |
| `error` | error row; `metadata.turn_terminal === true` means the turn is over |
| `done` | terminal: `metadata.status` ∈ completed \| failed \| cancelled |
| `session_meta` | `stage: "title"`, `content` = generated session title — **arrives after `done`** |
| `command_ack` | resolves the pending command (`cancel_turn`, `submit_user_reply`, `user_input`) |

## Ordering, gaps and replay

- `seq` starts at 1 and is monotonic per turn. Duplicates are dropped.
- A gap of ≤ `maxBufferedGap` (32) is buffered briefly; the client then sends `resume_from`
  for the missing suffix rather than rendering a hole.
- A larger gap triggers the replay request immediately.
- `after_seq`/`seq` are exclusive of the cursor: asking for `2` returns `3, 4, …` (verified
  against a real backend).
- On close during an active turn the state becomes `recovering`, reconnects with backoff,
  and resumes from the cursor. Terminated turns are not re-delivered.

## Terminal judgement

Only `done` (or `error` with `metadata.turn_terminal`) ends a turn. A closed socket with no
terminal frame means *recovering*, never *complete*. During a cancel the terminal frames are
held until `command_ack` arrives, then released together — so the UI never shows "cancelled"
before the server has released ownership.

## Version guard

The first frame carrying `protocol_version` is compared with `2.0`. A mismatch calls
`onIncompatible` and stops the transport, so the panel can say "this backend speaks 3.0,
update the extension" instead of spinning forever.

## Known limitations

1. **A lost post-`done` frame is not re-requested.** After `done` the client stops scheduling
   replay probes, so a dropped `session_meta` (session title) is not recovered. Mitigation
   planned for `session-browser`: if no title arrives within a few seconds of `done`, fetch
   `GET /api/sessions/{id}`.
2. **Unknown frames are kept, not rendered.** They are captured in
   `TurnTransport.unmodelledFrames` with a diagnostic line; nothing displays them yet.
3. **`thinking` volume.** Rendering must batch: ~650 chunks per turn is normal.

## Where this lives

| Piece | File |
|:--|:--|
| transport adapter (URL, version guard, typed API) | `src/transport/transport.ts` |
| raw-frame tap (unsequenced/unknown frames) | `src/transport/socket-tap.ts` |
| state machine (vendored, unmodified) | `vendor/upstream/chat/transport/TurnRuntimeClient.ts` |
| tests + real captures | `src/__tests__/transport.test.ts`, `src/__tests__/fixtures/` |

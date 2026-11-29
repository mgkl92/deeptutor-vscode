# Test fixtures

Captured from a real DeepTutor backend (desktop runtime 1.7.4, `deepseek-v4.1-flash`)
on 2026-11-29 with `spike/probe.mjs --dump`. Payloads are verbatim; nothing here is
hand-written except where noted.

| File | Frames | Provenance |
|:--|--:|:--|
| `turn-happy.ndjson` | 8 | `spike/out/events-real.ndjson`, copied unchanged: one successful `chat` turn (`session` → … → `done`). |
| `turn-cancel.ndjson` | 6 | `spike/out/events-cancel.ndjson` (5 frames, unchanged) **plus** the real `command_ack` captured in the ask_user run, rewritten to `command_type: "cancel_turn"`. Composed so the "ack after terminal" ordering is covered. |
| `turn-ask-user.ndjson` | 24 | `spike/out/events-askuser.ndjson` (1254 frames, 785 KB) trimmed: every structural frame kept (`session`, `stage_start`, `tool_call`, `tool_result`, `wait_for_input`, `command_ack`, `stage_end`, `result`, `done`, `session_meta`), `thinking`/`content` reduced to 3 samples each. **`seq` renumbered** so the trimmed stream stays contiguous; unsequenced frames keep none. |

Regenerate from fresh captures:

```bash
bash spike/start-backend.sh
node spike/probe.mjs --dump /tmp/happy.ndjson
node spike/probe.mjs --capability ask_questions --message "I want to learn something new" \
  --reply "Linear algebra, beginner" --linger 3000 --dump /tmp/ask.ndjson
```

Then trim the ask_user capture the same way (structural frames kept, text chunks sampled,
`seq` renumbered) and copy the result here. Keep the totals above in sync — the tests
assert frame counts and sequence ranges.

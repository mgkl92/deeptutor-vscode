# Conversations

Listing, searching, reopening, renaming and deleting saved conversations, and picking up a turn
that is still running. Spec: `specs/session-browser/spec.md`.

## Where the data comes from

| Action | Endpoint |
|:--|:--|
| list | `GET /api/sessions?limit=30` (backend sorts by update time) |
| search | `GET /api/sessions/search?q=<term>&limit=30` — literal term over titles **and** message text |
| open | `GET /api/sessions/{id}` — messages with `attachments` and `events` |
| rename | `PATCH /api/sessions/{id}` with `{ "title": "…" }` |
| delete | `DELETE /api/sessions/{id}` |

The panel's `History` button loads the list; the search box searches on <kbd>Enter</kbd>. Rows
show the title and the update date; the open conversation is bold.

## Rebuilding a transcript

`turnsFromDetail()` groups message rows into turns (each `user` row starts one, `assistant`
rows add to it) and folds every stored assistant `events` array through **the same reducer the
live stream uses**. That is deliberate: a tool row in history is produced by the same code that
produces it live, so the two cannot drift.

Rules:

- the persisted `content` is authoritative for an answer — old event streams may be truncated;
- a trailing user message with no answer yet is still shown (the turn is visibly unfinished);
- rows that are not shaped like events are ignored, not crashed on;
- stored attachment URLs (`/files/attachments/…`) are made absolute against the backend base so
  clicking one opens it.

## Picking up a running turn

`detail.active_turn_id` is the signal. When it is set, opening the conversation also subscribes
to that turn:

```
subscribe_turn { turn_id, after_seq: 0, protocol_version: "2.0" }
```

`after_seq` is exclusive (`0` = replay everything), so the panel rebuilds the in-flight turn from
the start and then follows it live. The transcript already loaded stays above it.

## Which conversation a window is in

The selection is stored in `workspaceState`, not `globalState`:

- reopening the panel in the same window returns to where you were;
- two windows can sit in different conversations without overwriting each other.

It is remembered as soon as the backend assigns an id, so the conversation survives closing the
panel mid-answer.

## Deleting

Deleting asks first: the `×` turns into `sure?` for four seconds, and only the second click
deletes. Deleting the conversation the panel is showing returns it to an empty state.

## Verifying

```bash
npm test             # client mapping, search, rename/delete, transcript rebuild (fixture: real session payload)
npm run test:backend # real backend: list, search by a marker word, reopen, rename, delete
```

The integration test creates its own conversation, renames it to `renamed by test`, then deletes
it — it never touches conversations it did not create.

## Not here yet

- Paging beyond the newest 30 conversations (`offset` is supported by the API, not by the UI).
- Jumping to a turn inside a long transcript.
- The recycle bin (`GET /api/sessions/recycle-bin`).

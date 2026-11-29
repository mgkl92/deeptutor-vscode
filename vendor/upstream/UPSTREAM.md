# Vendored upstream code

These files are copied from [HKUDS/DeepTutor](https://github.com/HKUDS/DeepTutor) and are the
client's wire contract. Upstream publishes no npm package and `PROTOCOL_VERSION` has already
gone breaking once, so the contract is pinned by commit and checked by
`npm run drift` (see `scripts/check-contract-drift.mjs`).

- Upstream ref: `122cd9846e692fe8e5637815a626e906d4f7dc9c` (2026-11-28, DeepTutor 1.7.4 line)
- License: Apache-2.0 (see the upstream `LICENSE`)
- Lock file: `upstream.lock.json` (file hash + per-export hash)

## Files

| Vendored path | Upstream path |
|:--|:--|
| `contracts/generated/turn-protocol.ts` | `web/contracts/generated/turn-protocol.ts` |
| `contracts/parse/turn-command.ts` | `web/contracts/parse/turn-command.ts` |
| `contracts/parse/turn-event.ts` | `web/contracts/parse/turn-event.ts` |
| `chat/model/protocol.ts` | `web/features/chat/model/protocol.ts` |
| `chat/transport/TurnRuntimeClient.ts` | `web/features/chat/transport/TurnRuntimeClient.ts` |
| `chat/transport/socket.ts` | `web/features/chat/transport/socket.ts` |
| `chat/transport/reconnect-policy.ts` | `web/features/chat/transport/reconnect-policy.ts` |
| `chat/transport/command-delivery.ts` | `web/features/chat/transport/command-delivery.ts` |
| `lib/quote-attachments.ts` | `web/lib/quote-attachments.ts` |

`chat/transport/scoped-url.ts` is **local**, not upstream: it replaces the browser-only
`web/lib/workspace-scope.ts` (see below).

## Deltas from upstream

1. **Import aliases rewritten to relative paths.** Upstream uses the Next.js alias `@/…`;
   this project has no bundler alias, so each `@/contracts/...` import points at the
   vendored file with a relative path. Text only, no logic change.
2. **`web/lib/workspace-scope.ts` replaced by a local shim.** It reads `window.location` to
   pick a content workspace, which does not exist in the extension host. The vendored
   `TurnRuntimeClient` already accepts `options.url`, so the shim only returns the path and
   the extension supplies an absolute `ws://127.0.0.1:<port>/ws`.
3. **Line endings normalised to LF.** The drift check hashes text with LF line endings only,
   so a Windows checkout with `core.autocrlf` cannot produce false drift.

Nothing else is edited. If a fix is needed that touches upstream logic, it belongs in
`src/` wrapped around the vendored module — not inside it — so the next upgrade stays a copy.

## Upgrading

```bash
# 1. copy the new versions of the files above from an upstream checkout
# 2. re-apply the two mechanical deltas (alias rewrite, scoped-url shim, LF endings)
npx prettier --write vendor/upstream   # or any LF normaliser
npm run drift:write -- --ref <new-upstream-commit>
git diff vendor/upstream/upstream.lock.json   # review which declarations changed
npm run ci
```

`npm run drift` fails when the tree no longer matches the lock, printing the exported
declarations that were added, modified, or removed.

## Known risk: the global `WebSocket`

`chat/transport/socket.ts` uses the global `WebSocket`. Node 22 has it (the spike runs on
Node 22.23.5), but the extension host's Node version follows the VS Code Electron build.
`TurnRuntimeClient` takes a `socketFactory`, so if the host's global is missing or
experimental, pass a factory backed by the `ws` package instead of changing vendored code.

# Editor context

How editor content becomes part of a question, and how the panel gets you back to it.
Spec: `specs/editor-context/spec.md`.

## What an attachment is

Everything travels as an upstream **quote** attachment — the same shape the DeepTutor web
app uses for "add to composer":

```json
{ "type": "quote", "filename": "quote.md", "base64": "<UTF-8 markdown>", "mime_type": "text/markdown" }
```

The backend prepends the decoded text to the question instead of filing it as a document.
No new endpoint, no upload, nothing to clean up.

**Limit: 12 000 characters** (`MAX_QUOTE_LENGTH` upstream). Over that:

| Kind | Behaviour |
|:--|:--|
| Selection | clipped to 12 000, marked `✂` in the chip, warning toast names the limit |
| Whole file | **refused**, with the file's size and the two alternatives (attach a selection, or index the folder as a knowledge base) |

Clipping a selection is recoverable and visible; clipping a whole file would silently attach
half a source and invite wrong answers.

## Flow

1. **Send selection** (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd>) or **Attach file**
   (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd>) builds an attachment in the extension host.
2. The panel shows a chip: `src/answer.ts:10-12` (or `src/answer.ts`), with `chars` and `✂`
   in the tooltip. `×` removes it.
3. On send, the host converts the pending list with `toWireAttachments()` and passes it to
   `start_turn`. Nothing else is read: no folder walk, no sibling files, no `.git`.
4. After sending, the chips stay on the answer (`sent`), so the source of an answer is
   still one click away.

## Paths and jump-back

| Citation | What happens |
|:--|:--|
| local path that exists (absolute or workspace-relative) | opens in the editor at the line |
| `file://` URI | scheme stripped, `%20` decoded, Windows drive preserved |
| path that no longer exists | warning naming the path; the text stays selectable |
| `http(s)` URL | opens in the browser |
| any other scheme (`javascript:`…) | refused |

Resolution order for a relative path: each workspace folder in order; the first hit wins.

## Sensitive paths

`.git`, `.hg`, `.svn`, `.ssh`, `.aws`, `.gnupg`, `.kube`, `node_modules`, `.env*`,
`id_rsa`, `id_ed25519`, `credentials*`, `secrets*`, `.npmrc`, `.pypirc`, `.netrc`, `*.pem`,
`*.key`, and any name containing `secret` are treated as sensitive:

- attaching one requires an explicit **Attach anyway** confirmation;
- refusing leaves nothing behind (no partial attachment, no clipboard fallback).

Ordinary source files, `env.example`, and `environment.ts` are **not** sensitive — the rule
matches path segments and exact names, not substrings.

## Verifying

```bash
npm test                                    # 24 context tests: limits, labels, sensitive paths, path resolution
npm run test:backend                        # real backend: a quote attachment the model actually reads
```

The end-to-end test attaches `The secret word is pangolin.` and asks for the word; it passes
only if the backend really received and used the quote.

## Not here yet

- Reopening a past conversation to see the attachments it was sent with requires the history
  work in `session-browser` (task 6.3's second half).
- Files larger than the quote limit are refused rather than chunked; indexing folders as
  knowledge bases is a later change (`add-project-knowledge-sync`).

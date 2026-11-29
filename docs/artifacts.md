# Saving artifacts

Turning an answer or a whole conversation into a Markdown file in the workspace.
Spec: `specs/artifact-capture/spec.md`.

## What you get

| Action | Command | Content |
|:--|:--|:--|
| Save answer | **DeepTutor: Save Answer as Markdown**, or `Save…` in the panel | question, attached context, answer, tool calls, sources |
| Export conversation | **DeepTutor: Export Conversation as Markdown** | every turn in order, with per-turn attachments, tool marks and a closing sources list |

Both start from `# <first line of the question>` and stamp `> Saved <ISO timestamp>`, so a file
is self-describing once it leaves the panel.

```markdown
# What is the Fourier transform?

> Saved 2026-11-29T17:04:11.503Z

## Question

What is the Fourier transform?

## Attached context

- `textbook.pdf:120`

## Answer

It maps a signal to its frequencies.

## Tool calls

- ✓ `rag` — {"query":"fourier"}

## Sources

1. textbook.pdf:120 — `docs/textbook.pdf`
2. Wikipedia — `https://en.wikipedia.org/wiki/Fourier_transform`
```

A clipped selection is marked `(clipped)` in the attached-context list, so a reader knows the
answer did not see the whole file.

## Where it may write

The default path is `.deeptutor/<slug>.md` inside the first workspace folder. Any path you type
is resolved and checked **before** anything is written:

| Input | Result |
|:--|:--|
| `notes/fourier.md` | allowed, joined onto the workspace root |
| `..\..\etc\passwd` | refused — resolves outside the workspace |
| `C:\Windows\System32\x.md` | refused — outside the workspace |
| `.git/hooks/x.md` | refused — VCS metadata / credential path |
| no folder open | refused — there is no workspace to write into |

`..` segments are collapsed lexically first; a plain prefix check would let
`repo/../../etc/passwd` through.

## When the file already exists

A four-way choice, and **Cancel writes nothing at all**:

| Choice | Effect |
|:--|:--|
| Append | the existing bytes stay a prefix of the result; one blank line is inserted between documents |
| Overwrite | replaced |
| Save with a new name | `notes.md` → `notes (2).md`, counting up until free |
| Cancel | no write |

Append is implemented as read-modify-write with a guard: if the result would not start with the
original content, the write is refused rather than performed.

## When the write fails

The content is never lost: the error names the cause and offers **Copy to clipboard**, and the
panel still holds the answer. `writeArtifact` returns a failure result instead of throwing, so a
read-only directory cannot take the panel down with it.

## Verifying

```bash
npm test    # 25 artifact tests: document shape, path policy, append byte-identity, failure path
```

The append assertion is exact: after appending to `# Notes\n\nfirst paragraph\n`, the file is
`# Notes\n\nfirst paragraph\n\n## Second\n\nmore\n` — the original is preserved byte for byte.

## Not here yet

- Saving a single turn that is *not* the latest one (the panel keeps only the current turn live;
  earlier turns come from the session and can be exported, not saved individually).
- Choosing a target with the native save dialog (the current flow uses an input box plus a
  conflict menu, which is what makes the append/rename options possible).
- Attaching the saved file back to the conversation.

---
docId: W02
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Working-tree selection

This synthetic trace is unexecuted. Let committed HEAD contain `value = 1`, the index contain `value = 2`, and the working file contain `value = 3`. Select HEAD as the requested base.

## What becomes the diff?

| Mode           | Effective base           | Effective head           | Change inspected        |
| -------------- | ------------------------ | ------------------------ | ----------------------- |
| Committed HEAD | Requested committed base | HEAD                     | No staged/working bytes |
| Staged         | Requested committed base | Synthetic index commit   | 1 → 2                   |
| Unstaged       | Synthetic index commit   | Synthetic working commit | 2 → 3                   |
| All            | Requested committed base | Synthetic working commit | 1 → 3                   |

Synthetic commits live in capture scratch metadata, not the contributor's repository. Their IDs become the authoritative capture identity. All mode can use a requested base other than HEAD; the table uses HEAD only to make the distinction visible.

## Untracked files

An untracked `helper.ts` joins unstaged/all capture only when explicitly selected. Otherwise capture records its exclusion count. Staged plus untracked is rejected rather than silently dropping the request. Git-ignored files are not discovered as eligible untracked inputs.

## Consistency and failure

`reviewRequest` validates combinations before capture. The adapter rebuilds the index from object IDs and fingerprints working files. Changed HEAD/index/working bytes during capture cause failure rather than a mixed review.

Capture then follows the same manifest, warmup, file-review and writer path as [W01](./committed.md). File eligibility still applies: explicitly including a path does not turn binary or generated output into reviewable source.

See [capture algorithms](../lld/capture.md) and [eligibility](../lld/bundle.md). Use the [user selection guide](https://github.com/dragoscirjan/redline/blob/main/docs/guides/select-changes.md) for command syntax.

## Source and checks

- [`src/cli/main.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/cli/main.ts)
- [`src/revision-source/git.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/git.ts)
- [`src/context-bundle.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/context-bundle.ts)
- [`src/revision-source/git.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/git.integration.test.ts)

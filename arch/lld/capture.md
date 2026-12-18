---
docId: L02
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-354 based on 12bc082"
status: implemented
---

# Immutable Git capture

Owner: [H02 immutable inputs](../hld/inputs.md).

`createLocalReviewLayer` supplies the lazy `GitRevisionSource.captureEffect()` to the review application. The application acquires the capture interruptibly and releases scratch metadata when the review scope closes. The Promise API `capture(signal)` remains available to other revision-source callers. Both return capture directories, coverage, resolved identity and a scratch-disposal function.

## CLI output selection

The working-tree change for [#312](https://github.com/dragoscirjan/redline/issues/312),
based on revision `27eac78`, adds default-output preparation in `src/cli/main.ts`.
`reviewRequest` generates a timestamp-and-UUID destination under
`~/.local/state/redline/reviews/` when `--output` is omitted. After configuration
validation, `prepareDefaultOutput` resolves the canonical repository and home,
creates missing parent components with mode `0700`, and checks canonical
repository exclusion at each component before proceeding. Parent symlinks into
the repository fail without creating children there. The resolved destination
is passed explicitly to `ReviewApplication` and `GitRevisionSource`; their
output contracts do not change. Explicit CLI destinations retain their existing
parent requirement. `src/cli/review.integration.test.ts` exercises both target
modes, unique repeated runs, explicit overrides and unsafe default parents.

## Algorithm

1. Resolve the real Git worktree, trusted Git executable, HEAD, refs and object directory.
2. Create a new external output directory and isolated scratch Git metadata with empty templates. Reference existing objects without copying repository executable configuration.
3. Resolve revisions in scratch metadata. Direct comparison uses the requested base; merge-base mode requires one merge base.
4. For worktree mode, rebuild the index from object IDs. Staged uses that tree. Unstaged compares working bytes against a synthetic index baseline. All compares working bytes against the requested base.
5. Export head blobs, record inert links/submodules and omissions, then call `buildBundle`. Write `capture.json`.

Working-file fingerprints, index bytes, HEAD and shallow-history boundaries are checked for consistency. Mixed snapshots fail instead of guessing. Missing history is not fetched. Intent-to-add/sparse index states require materialization/staging first.

## Bounds and side effects

Worktree reads reject unsafe paths and unsupported file states. Head export omits blobs above 512 KiB. Required changed-file omissions prevent completion. `MAX_CAPTURED_SOURCE_BYTES` in `src/revision-source/files.ts` also bounds bundle loading, authoritative head reads, static context and captured reads and searches. Capture has separate file/total-byte bounds; [bundle validation](./bundle.md) adds its own admission checks.

Only scratch metadata and the new output are written. No source checkout changes, hooks, external diff/filter execution or submodule checkout occurs.

On capture failure, owned output and scratch metadata are removed. After successful capture, application scope disposal removes scratch metadata but keeps captured artifacts. See [working-tree selection](../walkthroughs/worktree.md) and [cancellation](./execution.md).

## Source and checks

- [`src/revision-source/git.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/git.ts)
- [`src/revision-source/process.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/process.ts)
- [`src/revision-source/git.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/git.integration.test.ts)

---
docId: L03
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Eligibility and bundle authority

Owner: [H02 immutable inputs](../hld/inputs.md).

## Selection and serialization

`GitRevisionSource.capture` calls `buildBundle` with resolved revisions and no workflow policy override. Eligibility loads the policy from the trusted comparison base, or the requested committed base for worktree review. If absent, built-ins apply.

`buildManifest` parses NUL-delimited name/status and numstat data, assigns six-digit IDs and writes per-file patches/base blobs. Binary diffs, lock files and generated/vendor directories are excluded before configured eligibility rules. Rename/copy paths participate in selection. Exclusion reasons stay in the manifest.

The module also supports a trusted-workflow policy input. That is not an exposed local CLI option.

## Loading and later reads

`loadReviewBundle` checks manifest/revision/capture identity, admits bounded patches and inventories captured text. It hashes the manifest, patches, admitted base/head text and source inventory.

`loadAuthoritativeContext` re-reads file evidence and verifies fingerprints. Supporting citations select additional bounded source, not a new policy. `authorityDigest` lets the engine and writer detect authority changes between validation steps.

Initial unavailable, binary or oversized base text is not silently treated as valid evidence. Once text is admitted, later changes invalidate it. Required missing source yields omission; unrelated missing context is a separate limitation.

## Important limits

Capture allows at most 20,000 changed files. Bundle loading bounds manifest, per-file/aggregate patches, source entries, depth and admitted bytes. [Source constants](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/bundle.ts) are authoritative; these are not model/tool quotas.

Next: [tool reads](./tools.md) and [evidence validation](./validation.md).

## Source and checks

- [`src/context-bundle.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/context-bundle.ts)
- [`src/review-eligibility.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review-eligibility.ts)
- [`src/review/bundle.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/bundle.ts)
- [`src/review/bundle.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/bundle.integration.test.ts)

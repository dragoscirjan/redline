---
search: false
---

# Artifact replay and GitHub publication contract

Design record. Proposed behavior is not a user interface; implemented portions are identified below.

This record defines the owner-approved contract for [#290](https://github.com/dragoscirjan/redline/issues/290), the next slice of [#287](https://github.com/dragoscirjan/redline/issues/287), after #288 and merged PR #289. The owner approved the exact commands, schemas, trust/security boundaries, limits and deterministic test seams in the implementation session. These interfaces remain unimplemented until the delivery evidence below states otherwise.

The goal is to publish a saved review without rerunning models or reconstructing findings from Markdown. The installed CLI, Docker and a later opt-in reusable workflow must use the same validation and publication application. This slice does not implement that workflow or authorize external writes.

## Current behavior and gaps

- `ReviewWriter.write` validates source evidence, redacts selected credentials and creates authoritative JSON before Markdown.
- `validateReviewForPresentation` checks capture identity, source digests, finding identities, changed lines, suggestions, aggregate findings, verdict and synthesis. It issues a process-local validated projection.
- The GitHub formatters consume that projection and require explicit repository, PR number and reviewed head. They do not authorize a target or perform HTTP requests.
- `ReviewWriter.read`, `PublicationService.publish` and `GitHubPublisher` are explicit unfinished boundaries. Their public trust and authorization types are placeholders.
- Capture records use a local repository identity. That identity does not authorize any GitHub repository or PR. Working-tree captures can have synthetic commits.
- Artifacts produced before this slice have no replay manifest. New runs emit the manifest described below, but parsing JSON or calculating its current digest still cannot establish trusted provenance without an independently retained pin.

The protected instruction documents remain unchanged. Production automation, release publication and all other approval gates remain in force.

### Delivered foundation

Manifest emission is implemented through `ReviewWriter`, `ReviewApplication` and the CLI. Successful artifact writing now creates `reviews/provenance.json` last and returns `provenanceSha256`; the CLI prints the digest for independent trusted retention. Inventory includes binary regular files, has bounded streaming reads and rejects links, special entries and detected input changes. A failure retains completed review artifacts but does not report a provenance digest.

The initial CLI behavior test failed because the manifest was absent, then passed after implementation. Additional tests cover complete inventories, independent known source hashes, binary files, unsafe linked input, manifest absence after Markdown failure, and installed Node/Bun digest handoff through both OpenAI protocols. These are deterministic fixture checks, not live model or forge evidence. They do not prove the unimplemented replay/authorization or GitHub transport contracts below.

## Proposed commands

These commands do not exist yet. All paths must be absolute. Configuration is explicit, outside the input artifact tree and the reviewed repository when that repository is available. There is no repository configuration discovery, ambient credential discovery or legacy flag mapping.

```text
redline replay --artifact <capture-output-directory>
  --config <trusted-replay-json> --output <new-output-directory>

redline publish github --artifact <capture-output-directory>
  --config <trusted-publication-json> --output <new-output-directory>
```

`replay` reads a complete capture and authoritative review, verifies them and produces fresh redacted JSON and Markdown. It makes no network requests. `publish github` runs the same replay validation before any GitHub request. It does not need a preceding replay invocation.

Neither command composes the review engine, loads model configuration, resolves model credentials, starts MCP or runs Git capture, repository scripts, hooks or builds. Publication code has no access to model bindings. Network access is restricted to the explicitly configured GitHub API origin.

Input artifacts are read-only. Output must be a new directory with an existing canonical parent, outside the input and any supplied source repository. Reject symlinked roots, overlapping paths and existing destinations. Never overwrite or remove original artifacts. Generated output is not itself a new trusted capture.

## Establish artifact provenance

Extend successful review output with `reviews/provenance.json`. Keep the aggregate review schema unchanged for this slice. The new manifest has this strict shape:

```json
{
  "version": 1,
  "entries": [
    {
      "path": "capture.json",
      "bytes": 1234,
      "sha256": "<64 lowercase hexadecimal characters>"
    }
  ]
}
```

The example entry is illustrative, not a complete manifest. Entries cover `capture.json`, `reviews/review.json` and every regular file in `bundle/` and `source/` used for source validation. Sort entries by their exact relative path. Reject duplicate paths, unsupported entries, traversal, absolute paths, invalid byte counts, symlinks and special files. Require a complete inventory of both authoritative subtrees, not only finding excerpts. Redundant file reports, summaries, Markdown and diagnostic files do not establish authority and are not replay inputs.

Write the manifest last, with create-only semantics, after the review artifacts succeed. Hash its exact UTF-8 bytes with SHA-256. Return that digest through the review result and installed CLI so a trusted caller can retain it outside the artifact. A digest stored only beside its own artifact is not a trust anchor.

A separate trusted configuration must pin the manifest digest and the expected capture identity. Never accept those pins from reviewed files, PR metadata, artifact contents or model output. In the later Actions slice, define and approve how the trusted caller authenticates the producing workflow/run and transfers these pins. This proposal does not claim that a manually supplied digest provides GitHub workflow attestation.

Artifacts without a pinned manifest fail closed. There is no command that turns arbitrary existing JSON into an authorized review by hashing it. Old artifacts require a new trusted review or a separately approved migration procedure.

After checking the manifest pin, read and hash each listed file under resource limits into an application-owned private snapshot. Validate and render only those verified bytes. Do not validate one read and publish a later read of a mutable input. A partial or changed snapshot fails. Rebuild the capture handle from verified capture metadata, not report-selected host paths. Do not call input-provided cleanup functions or mutate the original source tree.

Replay repeats strict document parsing, supported policy ID/digest checks, identity checks, coverage consistency, captured-source validation, impact evidence validation, finding identity checks, suggestion validation and aggregate verdict/synthesis checks. It creates a new core-validated projection only after those checks succeed. An authentic but invalid report still fails.

## Trusted configuration

Use strict version-1 JSON, separate from the model/MCP configuration. Reject unknown keys, missing groups, duplicate credential references, unsupported versions and out-of-range values. The following replay shape is proposed:

```json
{
  "version": 1,
  "operation": "replay",
  "trust": {
    "manifestSha256": "<64 lowercase hexadecimal characters>",
    "repository": "<expected local capture repository identity>",
    "base": "<full captured base commit>",
    "head": "<full captured head commit>"
  },
  "redactionEnv": ["REVIEW_MODEL_SECRET"],
  "limits": {
    "timeoutMs": 120000,
    "maxArtifactBytes": 536870912,
    "maxArtifactFiles": 50000,
    "maxRequests": 250,
    "maxResponseBytes": 8388608
  }
}
```

All groups are required. The numeric values shown are hard ceilings, not implicit defaults. Each configured value must be a positive safe integer at or below its ceiling. `maxArtifactBytes` bounds aggregate copied input bytes, including provenance metadata. Provenance metadata and aggregate review JSON each have a separate 16 MiB ceiling. Existing stricter capture, manifest, diff, source and report bounds still apply. `maxResponseBytes` bounds aggregate GitHub response bytes for the operation. Additional fixed ceilings are 64 KiB of response headers per request, 2 MiB per response body, 8 MiB per request body and 60 KiB per rendered GitHub Markdown body. Reject oversized bodies rather than truncate evidence. Request count includes failed attempts and reconciliation reads. Allow at most two retries of an idempotent read, within the remaining operation limits. Do not retry an uncertain mutation without reconciliation.

Each generated review JSON or Markdown file is limited to 16 MiB. Each receipt is limited to 1 MiB. Total retained output is limited to 33 MiB, plus at most the configured artifact-byte ceiling for the private snapshot. Hash/copy files sequentially using at most 64 KiB chunks. Bound inventory metadata by the file-count and provenance-byte ceilings. Remove only application-owned temporary snapshot data when the operation ends. Never remove the input or saved output.

`redactionEnv` can be empty. Every named variable must exist and pass the existing credential/redaction compatibility checks. It selects only values needed for persistence redaction, not model credentials for SDK use. A caller must supply the original selected review secrets if it needs their redaction checked again. The saved document is not a complete list of secrets. Replay is not a general secret scanner.

A publication configuration uses `"operation": "publish-github"` and the same required groups, plus:

```json
{
  "github": {
    "apiUrl": "https://api.github.com",
    "repository": "owner/repository",
    "pullRequest": 123,
    "base": "<expected PR base commit>",
    "head": "<expected PR head commit>",
    "authentication": {
      "kind": "pat",
      "tokenEnv": "REDLINE_PUBLICATION_TOKEN",
      "expectedActor": "redline-reviewer"
    }
  }
}
```

The example PR is a placeholder, not an authorized destination. `apiUrl` selects one trusted HTTPS API base URL, including an explicitly approved private/enterprise host. Reject URL credentials, queries and fragments. Never follow redirects with credentials or send credentials to a different origin. Loopback HTTP is an injected application-test transport only, not a production bypass. Installed-CLI tests use an HTTPS loopback server and a fixture CA trusted only by the child test process. They must not disable TLS verification or add test-only production flags. Do not inherit endpoints or proxy settings from reviewed content.

Authentication kinds are `pat` and `app-token`. `expectedActor` is required for a PAT and must match the authenticated API actor. For an App token it is either an explicitly selected actor or `null` for the policy-defined discovery procedure. An unavailable PAT actor is an error, not permission to use App fallback. Tokens are referenced through the selected environment variable, never CLI arguments or JSON token values. Reject `tokenEnv` set to `GITHUB_TOKEN`. Actions `GITHUB_TOKEN` is never a publication credential, including when copied to another variable. No fallback to ambient Git/GitHub credentials is allowed.

The publication token exists only in the GitHub transport and its error-redaction boundary. It must not enter replay input, review JSON, model configuration, MCP, source snapshots, findings or persisted review data. Redact token-bearing transport failures before diagnostics or receipts. Never log request authorization headers or raw response bodies.

These contracts need explicit owner approval, including the selected credential placement, API destinations and permissions. This document supplies no credentials and authorizes no live API requests.

## Authorize the PR and reviewed revisions

Before any mutation:

1. Validate the pinned artifact and its complete coverage/status claims.
2. Fetch the explicit repository and PR through the configured API. Verify the base repository identity, PR number, base SHA and head SHA against trusted configuration.
3. Require the report head to equal the configured and current PR head. Reject working-tree/synthetic capture targets for GitHub publication.
4. For direct comparison require the captured base to equal the configured PR base. For merge-base comparison resolve the comparison base through GitHub and require the captured base to match it. Do not assume the current PR base SHA equals its merge base.
5. Validate every inline range against the current authoritative PR diff and the captured evidence. A valid local finding is not automatically a valid GitHub inline location.
6. Resolve managed-object ownership before selecting objects to update.

Fetch and pagination consume the same budget as writes. Recheck the PR revisions before each mutation and supply the reviewed commit to native review creation. Stop on observed movement. Client checks cannot eliminate a race with a concurrent push; the receipt must name the reviewed commit and any stale-head outcome. Do not claim server-side compare-and-swap protection where GitHub has none.

Incomplete or failed review documents may update the managed summary to disclose their status, but never publish file reviews or imply a clean completed review. An invalid or unauthorized artifact causes no writes. Preserve original artifacts even if validation, authorization or publication fails.

## Preserve GitHub ownership and idempotency

Public bodies must not reproduce discovered secret values. Apply public-output redaction without changing the authoritative input, and fail closed if a finding cannot be rendered safely. This does not claim general secret discovery.

Reuse the validated GitHub formatters and their existing contracts:

- The summary heading is `## Redline pull request review`, with the scoped `redline:summary:v2` marker.
- File review bodies retain their `redline:file:v1` marker and file heading.
- Inline bodies retain their `redline:finding:v1` marker and finding heading.

A marker alone never grants update authority. Require its exact scope plus the expected author. For an App token without a resolvable actor, require marker plus managed heading, reject conflicting/ambiguous ownership, learn the author from the first created managed object and use that actor for subsequent operations. Do not edit unrelated comments that copied a marker.

Enumerate all relevant pages within limits before deciding an object is absent. Duplicate candidates or budget-exhausted discovery fail closed. Repeating the same artifact against the same target reuses uniquely identified managed objects and skips byte-identical bodies. Do not create duplicates merely because a previous attempt returned a partial failure.

Create at most 25 file reviews and 100 inline comments for a publication operation. Apply deterministic file/finding order and existing synthesis decisions before transport. Report cap omissions explicitly. Create file reviews using the native GitHub review API with `COMMENT`, never approval or change-request events. Native review comments use validated side, path and start/end line fields. Existing RIGHT-side suggestion and LEFT-side manual-diff rules remain unchanged.

A rerun reconciles current-head managed objects, including objects created before a prior failure. Historical-head file reviews/comments remain untouched. This slice does not delete managed or unrelated objects, resolve conversations or modify labels, checks, branches or PR content. The scoped summary can advance to the authorized current head.

Do not retry mutations blindly after an uncertain transport failure. Re-read bounded managed-object state, reconcile unique markers and record an unresolved result if the effect cannot be established. Do not issue speculative duplicate writes.

## Budgets, cancellation and outputs

One Effect-owned operation deadline covers input reading, hashing, validation, rendering, discovery, reconciliation and mutation. Use concurrency one for publication. HTTP requests, response bytes, pagination, filesystem bytes and output bytes are bounded. Retries consume the same limits; rate limits and `Retry-After` must not extend the deadline. Cancellation reaches owned reads, requests and temporary snapshots, without affecting unrelated processes.

The proposed output contract is:

| Command          | Create-only output                                                                                                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `replay`         | `review.json`, `review.md` and `replay.json`. The receipt names the input manifest digest, capture identity, operation status and validation result. It contains no copied source tree or credential values.                             |
| `publish github` | `publication.json`. It records the authorized repository/PR/revisions, input digest, operation status, created/updated/unchanged managed IDs, cap omissions and fixed-code failures. It does not copy source evidence or raw API bodies. |

Preflight output ownership before any remote mutation. Save a bounded receipt after each confirmed remote effect and at the terminal outcome, using application-owned temporary files and atomic replacement inside the newly created receipt directory. This internal receipt update is not permission to overwrite an existing run. If a later write or request fails, retain previous receipt progress and original review artifacts. Crash recovery and remote/local atomicity are not guaranteed. Never report success after receipt persistence fails.

| Exit code | Proposed meaning                                                                                                                                                                                   |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | Replay validation completed, or publication completed within policy without partial failures or cap omissions. Findings themselves do not cause failure.                                           |
| `1`       | Invalid provenance/evidence, stale target, incomplete reviewed input, operation/deadline failure, partial publication, cap omissions or output failure. Available receipts distinguish the reason. |
| `2`       | Invalid command, trusted configuration or startup credential selection.                                                                                                                            |
| `130`     | Cancelled. Preserve completed artifacts and any saved receipt progress.                                                                                                                            |

A validated incomplete review can still produce replay output, but exits `1`. A summary-only failure notification is not completed publication. Do not report a receipt for a failure that occurred before a safe output directory could be established.

## Approved deterministic seams and proposed cases

The owner approved tests at these public boundaries. The cases below remain part of the detailed contract proposal. Use one failing public-behavior test and minimal implementation per vertical slice, not a batch of speculative internal tests.

| Seam                                                   | Required behavior                                                                                                                                                                                                                                             | Does not prove                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Installed Node/Bun CLI outside the checkout            | Pack a candidate, create a review with existing SDK/MCP loopbacks, retain its trusted digest, replay it and publish through an injected loopback GitHub API. Assert commands, exit codes, artifacts and zero model/MCP calls during replay/publication.       | Live OpenAI quality, real GitHub permissions, Docker or reusable-workflow acceptance.     |
| Artifact validation through the replay application/CLI | Reject forged pins, absent manifests, changed review/capture/source/diff bytes, invalid identities, forged findings, unsafe paths, symlinks, oversized input and cancellation. Accept valid complete and honestly incomplete reviews with distinct status.    | Authenticity of a later workflow's artifact transfer or a general secret scan.            |
| GitHub protocol through publication application/CLI    | Assert native API requests, explicit credentials/origin, base/head and changed-line checks, ownership, App discovery, pagination, idempotent reruns, both caps, stale movement, ambiguous effects, rate limits, redaction, cancellation and partial receipts. | Actual GitHub behavior, external sandbox acceptance or authorization to mutate a real PR. |

Use temporary fixture repositories and colocated tests. Fixture secrets are synthetic. Loopback credential assertions must prove the publication credential is absent from model/MCP requests, original review data and persisted receipts, while present only on authorized GitHub transport requests.

## Delivery sequence and remaining approval

1. The owner approved the commands, schemas, provenance/credential decisions, resource bounds and test cases in this record. Substantive changes require renewed approval before implementation.
2. [#290](https://github.com/dragoscirjan/redline/issues/290) tracks the agreed implementation requirements and acceptance criteria under #287. Keep #288 closed and do not claim its separate live gates were executed here.
3. Implement trusted manifest emission and local replay first. Prove rejected and accepted artifacts through the approved seams.
4. Implement GitHub target authorization, transport, ownership reconciliation and receipts using deterministic HTTP tests, then installed Node/Bun acceptance.
5. Update user guidance and capability status only for delivered behavior. Run the required validation gate and report deterministic, installed-artifact and unrun live evidence separately.
6. Propose a separate live GitHub sandbox plan with exact destination, permissions, credentials, data disclosure, mutation limits, budget and cleanup scope. No live execution occurs before its approval.
7. Define the reusable workflow and its start/failure/completion notifications as the next separately scoped slice. Fresh App tokens, the external PAT fallback, isolated untrusted-review configuration and authenticated provenance transfer remain required.

This proposal does not authorize dependency installation, paid calls, Docker execution, external GitHub acceptance, commits, pushes, releases, merging, production/dogfood activation or workspace cleanup. RPC, additional providers, cache reuse and independent verification remain deferred under their existing gates.

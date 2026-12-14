---
search: false
---

# Local review contract for #262

Approved local-review design record, implemented with the amendments recorded below. The original migration selected policy v13. Current file reviews select v14 with unchanged review criteria and updated response/tool guidance; see the [artifact reference](../../reference/artifacts.md).

This record defines the owner-approved local-review contract for [#262](https://github.com/dragoscirjan/redline/issues/262). The local command now implements this contract. Deterministic loopback evidence does not establish live-provider quality, mixed-SDK acceptance or production automation. The owner approved the contract and the parser/validator, `ReviewApplication`, and actual CLI test boundaries in the implementation session.

## Select trusted configuration

The owner-approved update in [#292](https://github.com/dragoscirjan/redline/issues/292) replaces the original explicit-only path selection. Without `--config`, the command reads `~/.config/redline/redline.json`, using `HOME` on Unix or `USERPROFILE` on Windows. An explicit `--config <absolute-path>` wins and never falls back to the default on failure. Reject an absent, empty or non-absolute home when selecting the default. Do not use the executing agent's ambient home instead of the supplied application environment.

Both paths remain subject to canonical repository exclusion, strict schema validation and explicit credential-reference selection. Redline does not search the current directory, repository, parents or `XDG_CONFIG_HOME`, create configuration, map legacy flags, or use ambient SDK credentials. A missing selected file returns exit `2` with a safe fixed-message hint, without model/MCP work or raw filesystem errors. The owner-approved update in [#297](https://github.com/dragoscirjan/redline/issues/297) merges the loaded JSON over internal defaults before schema validation. Nested objects merge by field, arrays replace, and explicit invalid values and unknown keys still fail. The owner-approved correction in [#311](https://github.com/dragoscirjan/redline/issues/311) requires one root `model` object for all phases and rejects `bindings` and `roles`. Only `model` is required at the root. The normalized version-1 configuration contains these groups:

| Group        | Contract                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `version`    | Defaults to `1`.                                                                                |
| `profile`    | Defaults to `"local"`. Other CLI profiles fail explicitly until their integration exists.       |
| `outputMode` | Optional `"portable-json"` or `"json-object"`; defaults to portable.                            |
| `model`      | One required `ModelBinding` configuration shared by every phase. Omitted controls use defaults. |
| `run`        | Defaultable `RunLimits` shared by all stages.                                                   |
| `review`     | Defaultable finding scope, concurrency, maximum attempts, and retry timeout increment.          |
| `mcp`        | Defaults to no external connections. Servers and tool permissions require explicit selection.   |
| `warmup`     | Defaults to no component checks and disabled indexing.                                          |

The owner-approved update in [#294](https://github.com/dragoscirjan/redline/issues/294) adds explicit native JSON-object selection. Root `outputMode: "json-object"` requires the configured model to declare `capabilities.jsonObject: true` and use `openai-chat-completions`. Missing, false or invalid declarations and unsupported protocols fail before execution. The selection applies to warmup and file-review calls; omitting it preserves portable output. The new capability is optional and unsupported when absent. Default values and partial-override examples are listed in the [configuration guide](../../guides/models-and-budgets.md#size-the-run-budget-for-the-target).

Native JSON-object mode requests API-level JSON syntax, not native enforcement of the full schema. Retain schema instructions and all local JSON/schema, finding and captured-source checks. Reject fenced output, invalid JSON and schema mismatches without repair or fallback. The supported model module still exposes native strict JSON separately; that is not a new local profile setting.

Credential references name exact environment variables. Resolve only selected references and isolate their values per model binding or MCP connection. Reject unknown settings, unavailable required capabilities, and unsupported controls. Preserve owner-selected reasoning. Never substitute providers implicitly. Configured timeouts, call/token/byte budgets, concurrency and retry settings have no additional Redline policy ceiling. Require safe integers with the documented minimum, not a second software cap. The request deadline and run deadline remain distinct, and the remaining run budget can still end a request.

Before execution, warn that bare local execution is unsandboxed and configured MCP tools can access files, networks, or commands. Configuration approval does not authorize reviewed scripts, repository-selected executables, inherited repository tool configuration, or broader CI permissions. The MCP module's local permissions and selected destinations still apply. One client and each configured session are shared across model calls. The CLI adds no independent MCP lifetime, call, byte or concurrency cap; explicit run-wide review/model budgets and immutable-capture limits remain enforced. The issue #322 configuration update names these optional compatibility inputs `model.controls.limits.toolTimeout` and `maxToolResult`. They normalize to internal `toolTimeoutMs` and `maxToolResultBytes` fields with no tool-limiting effect. Other public quantity keys also drop their `Ms` or `Bytes` suffixes; the [configuration reference](../../reference/configuration.md#quantity-values) owns syntax and migration.

## Invoke the command

The repository and base arguments are required. Configuration is optional only as a command argument; a valid trusted file must exist at the selected default or explicit path. The owner-approved update in [#312](https://github.com/dragoscirjan/redline/issues/312) makes `--output` optional. Omission selects `~/.local/state/redline/reviews/review-<timestamp>-<unique-id>` using the supplied environment's `HOME` on Unix or `USERPROFILE` on Windows. The CLI creates missing parents with mode `0700` where supported, rejects canonical repository-owned paths before creating children there, and passes a new explicit absolute destination to the shared application. An explicit `--output` retains the existing-parent and no-overwrite requirements. Invalid default-home selection returns exit `2`; parent preparation and capture failures return exit `1`.

```text
redline review --repository <absolute-path> --base <revision>
  [--config <absolute-path>] [--output <absolute-path>]
  --head <revision> --comparison <direct|merge-base>
```

Alternatively, replace head/comparison with `--worktree <staged|unstaged|all>`. Untracked files require `--untracked`. Capture retains its existing target compatibility and path rules.

| Exit code | Meaning                                                            |
| --------- | ------------------------------------------------------------------ |
| `0`       | A completed review, with or without findings.                      |
| `1`       | Incomplete, failed, deadline-exhausted, or artifact-write failure. |
| `2`       | Startup argument or configuration validation failed.               |
| `130`     | Cancelled.                                                         |

Findings do not themselves make execution fail. Missing required coverage must not produce a complete clean review.

Capture-time output checks return `1`. For example, an existing absolute output directory passes startup argument validation but is rejected during capture.

The shared deadline also bounds artifact finalization. If it interrupts writing, the application returns `deadline-exhausted` and retains any files already written. A partial artifact set is not a complete review. Retry with a new output directory; the runtime does not overwrite or automatically remove the partial run.

## Persist validated artifacts

Retain the [capture artifacts](../capture.md#inspect-artifacts). Root `warmup.json` is written only when warmup produced a report. A warmup failure without a report can still produce failed review artifacts; in that case, the missing `warmup.json` is not a separate artifact-write failure. The review outputs are:

- `reviews/<fileId>.json` and `reviews/<fileId>.md` for each file record.
- `reviews/summary.json` and `reviews/summary.md` for the execution summary.
- `reviews/review.json` and `reviews/review.md` for the authoritative aggregate review and its projection.
- `reviews/provenance.json` for the version-1 inventory of authoritative capture, bundle, source and aggregate review bytes.

The writer emits provenance last, after JSON and Markdown succeed. The review result returns `provenanceSha256`, and the CLI prints `Provenance SHA-256: <digest>`. Retain that digest through a trusted channel outside the artifact if you intend to use future replay. A digest copied from untrusted input does not establish authority. Direct writer callers must supply the complete persisted capture, including `capture.json`. Missing/unsafe capture inputs or manifest-write failure fail execution while retaining completed reports. Replay and GitHub publication remain unimplemented; see the [approved delivery contract](./replay-publication-contract.md).

Keep model finding-document version 4. Direct-runtime candidates retain the parked native `impactAnalysis` metadata alongside that finding portion. Validate and remove the impact metadata before parsing v4; re-resolve its caller citations from captured head and downgrade checked indexing claims without a successful per-file selected query. New runs emit version-6 file records, version-4 summaries, and version-4 aggregate reviews. Existing saved artifacts are not rewritten or migrated. Replace harness metadata with direct-runtime identity and explicit binding, driver, and native-API metadata. Include capture identity, policy digest, usage, coverage, omissions, and candidate rejection reasons. Never invent legacy harness identities for direct drivers.

Validate findings against authoritative changed lines and captured source before authoritative output. Redact selected credentials before persistence, including errors, diagnostics, suggestions, and fix prompts. Startup rejects selected credentials whose sensitive representations collide with fixed artifact field names, literals, or the redaction marker. This preserves schema validity without exempting metadata from redaction.

A unified suggestion is omitted if credential redaction would change its bytes. Keep the validated finding and redacted fix guidance; do not treat a redacted diff as an exact replacement for raw source. Use bounded, create-only writes and do not overwrite existing runs. An artifact-write failure is an execution failure, not success without reports.

Disable result-cache reuse until N07-A. Keep verifier activation gated. Restore the policy as version 13 with only the direct-runtime instruction changes required by this migration. Preserve the existing review criteria. Do not import archived runtime code into production.

## Presentation handoff for #260

Core source validation and selected-credential redaction now live in `src/review/validated-report.ts`. After those checks, core creates an immutable, process-local `ValidatedReviewProjection`. Its presentation records now include already-redacted omission reasons and rejected-candidate diagnostics. The CLI groups these recorded explanations instead of inferring causes from model text or changing review behavior. Each category shows at most eight reason groups and points to reports for additional groups. `readReviewProjection()` rejects raw model output, parsed artifact JSON and copied handles. Parsing an artifact does not grant source authority; artifact replay remains unavailable.

`ReviewWriter` retains create-only JSON and filesystem ownership. It saves the JSON artifacts before calling the pure file-Markdown formatter. It returns the projection only after artifact writing succeeds. `ReviewApplication` passes that handle to callers; the CLI renders it without rereading saved JSON. CLI parsing, help errors, capability selection and exit codes remain in the entrypoint. Formatters do not discover credentials, read source files, run models or publish.

The presentation-only update in [#295](https://github.com/dragoscirjan/redline/issues/295) makes default CLI output compact. Keep status, coverage, verdict, findings, omission totals and all recorded limitations visible. The current CLI revision replaces default omitted/excluded path inventories with grouped recorded omission and candidate-rejection reasons. Per-file inventories and omission reasons remain in saved artifacts and explicit `--verbose` output. The `Reports` footer contains already-redacted report paths and the full provenance digest. Optional `--verbose` restores omitted/excluded inventories, per-file omission reasons, full model context and query observations in the terminal without entering the review request or changing calls, results or exit codes. The unsandboxed warning remains prominent before execution.

The CLI-only progress update in [#296](https://github.com/dragoscirjan/redline/issues/296) adds opt-in `--progress`, without an alias. An optional composition observer reports capture, the captured eligible-file plan, warmup, actual file-worker starts, completed file outcomes and artifact writing. It does not replace the engine's completion accounting, enter the review request, persist events or enable telemetry. The CLI writes progress to stderr and keeps the final report on stdout. Interactive stderr uses a two-row Ora block: a dotted spinner naming an actually active file, with an additional-active count when needed, and a bounded status strip below it. Queued/running markers become green, red or yellow completed markers in captured manifest order. The processed count includes omissions and never claims complete review coverage. Long strips show an ellipsis, while counts include every eligible file. There is no scrolling per-file feed. Redirected stderr or `TERM=dumb` uses plain lifecycle lines without per-file messages, animation or carriage returns. Ora owns frame timing, cursor handling and temporary stream hooks. Stdin discarding and cursor hiding are disabled. Very narrow terminals use clipped event lines instead of animation. Chalk colors file outcomes green, red or yellow only with explicit interactive color support. Stream errors stop the spinner without removing unrelated stream listeners. Resize events redraw the bounded block; cleanup removes only the renderer's resize/error listeners. Paths pass through selected-credential redaction and terminal sanitization before display. Interactive rows are clipped by display cells. Success, failure and cancellation stop the timer. Observer/output failures cannot change review execution or authoritative results. No model prose, raw errors or inferred percentages enter progress.

The terminal formatter accepts explicit TTY, color and column capabilities. Per-render Chalk instances provide status badges, cyan headings and totals, verdict colors and highlighted security warnings without mutating global color settings. Styling remains disabled for redirected output, `NO_COLOR` and `TERM=dumb`. Supplied fix diffs use green additions and red removals without changing replacement text or the unapplied/unverified disclaimer. Presentation changes do not modify authoritative JSON, saved Markdown or forge bodies. It uses `Intl.Segmenter` and `string-width@8.3.0` to wrap full graphemes by display cells, with ambiguous-width characters treated as narrow. A grapheme too wide for the available line becomes `?` in terminal output; artifacts retain the full text. Redirected output contains no color or progress animation. Reviewed control characters cannot become terminal commands. Markdown uses an outcome/coverage summary, findings-first sections, file tables and grouped model context inside a trusted details wrapper. It retains full per-file model notes and visible recorded limitations. Reviewed prose and HTML remain escaped, fix prompts remain quoted, and code fences remain longer than embedded backtick runs. JSON retains the validated bytes; presentation sanitization does not modify authoritative artifacts.

The GitHub formatter requires an explicit repository, pull-request number and matching reviewed head. It preserves the existing summary/file/finding headings and ownership markers, renders validated RIGHT-side replacement lines as native suggestions, and uses a manual diff when sanitization would change replacement bytes. LEFT-side findings target removed base lines and remain manual, as do delete-only diffs. These are body formatters, not a publisher or proof of target authorization. Publication credentials, managed-object author checks, revision staleness and transport remain separate and unimplemented. No GitLab integration or generic renderer loader is added.

Formatter/application/CLI tests cover the handoff, immutable handles, rejected raw inputs, snapshots, suggestions, adaptive fences, markers, narrow and non-TTY output, no-color behavior and control-character filtering. A filesystem-boundary test creates a real blocker before forwarding the Markdown link operation and verifies that completed JSON remains. It does not depend on watcher delivery order. A later GitHub formatting failure also leaves saved artifacts unchanged. There is no live publisher-failure test because publication remains unavailable.

## Implement and verify in slices

Use successive red/green slices at the approved public boundaries:

| Boundary                                  | What it proves                                                  | What it does not prove                                       |
| ----------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------ |
| Finding parser and validator              | Schema rejection and authoritative diff/source evidence checks. | Review orchestration or CLI wiring.                          |
| `ReviewApplication`                       | Coverage, shared budgets, warmup gating, and artifacts.         | CLI argument and startup wiring.                             |
| Actual CLI with loopback SDK/MCP fixtures | Command-to-artifact behavior without live providers.            | Live-provider quality, billing, Docker, RPC, or publication. |

### Current parser implementation

`parseFileReviewDocument` in `src/review/report.ts` now parses version-4 candidates and retains the version-2/version-3 compatibility migrations. It adapts the compatible pure parser from `src.pre-v4/review/report.ts` without importing that archive. The archive's executor, bundle loader, and source validator are not active dependencies.

The parser enforces a 1 MiB UTF-8 input limit, six-digit manifest file IDs, at most 10 findings, bounded fields and arrays, and at most two version-4 context requests. It rejects unknown fields, invalid graph identity digests, model-claimed verification, and model-claimed verified remediation. It preserves original candidate indexes and isolates malformed candidates without changing a `findings` outcome to `clean`.

These are schema checks, not source validation. Graph identity checks do not prove a graph fact is true. Syntax and schema errors do not echo raw model text, but the parsed candidate still contains untrusted text and requires selected-credential redaction before persistence.

Run the parser and composition checks from the approved contributor checkout:

```bash
mise exec -- pnpm exec vitest run src/review/report.test.ts src/application/composition.integration.test.ts --coverage.enabled=false
```

Source/evidence validation, bounded orchestration, explicit local configuration, CLI composition and artifact migration now execute through one shared application. Review tests exercise actual OpenAI SDK/MCP loopbacks, and package tests execute installed Node/Bun review commands. Captured-byte fingerprints prevent source changes from becoming new authority on retry. The writer validates schema, identity, coverage and source evidence again before create-only JSON/Markdown persistence.

The local integration supplies bounded static-head source candidates, not an indexed graph artifact. Graph-only provenance is rejected rather than promoted to source authority. Independent verification, cache reuse, replay, RPC and publication remain unavailable. Parsing a document alone does not establish source validity or review completeness.

Protected instruction changes require separate exact-diff approval. This contract does not authorize dependency installation, live/paid calls, commits, publication, merges, releases, or workspace cleanup.

---
prev:
  text: Run your first review
  link: /get-started/first-review
next:
  text: Select changes
  link: /guides/select-changes
---

# Read the results

Use the terminal report and saved `reviews/review.md` to decide what to inspect.
`reviews/review.json` is the authoritative aggregate. This guide applies to the
output directory shown when you [ran the review](../get-started/first-review.md),
whether Redline generated it or you selected it with `--output`.
You do not need another model call to read those files.

## Check coverage before findings

1. Read execution status. `completed` means required execution finished, not that
   the change is defect-free. `incomplete`, `failed`, `cancelled` and
   `deadline-exhausted` are not clean results.
2. Compare reviewed, omitted and eligible-file totals. Inspect excluded paths and
   their reasons in the saved file-status table. Excluded files were not reviewed.
3. Read required limitations, rejected candidates and missing source. An empty
   findings list cannot clear unresolved evidence or unfinished required work.
4. Check the verdict and its reasons only after understanding that coverage.

An exit code of `0` permits both a completed review with no findings and a
completed review with source-validated defects. A defect can produce a `blocked`
verdict while execution still completes. Exit `1` reports incomplete/failed work
or artifact failure, `2` reports arguments/configuration, and `130` reports
cancellation. None grants permission to merge.

The report separates files that never reached the model from reviews that
started but did not complete. A failed startup check identifies files that never
started. If neither startup evidence nor request counts establish that state,
older reports show it as unknown rather than guessing. Untracked files excluded from capture
are separate from review failures. Include them with `--untracked` when intended.

Read stopping errors separately from coverage limits. Coverage limits explain
checks that Redline cannot guarantee; they did not necessarily stop this run.
Simple import searches can miss dynamic or indirect callers. Redline also cannot
confirm inspection of every changed function or class. Independent finding and
fix checks remain unavailable; confirm findings and test proposed fixes yourself.

The report distinguishes missing required changed source from omitted additional
context. Oversized context alone does not block every review, but it does not
become evidence that absent callers or tests do not exist. See
[selection and capture limits](./select-changes.md#understand-exclusions-and-consistency).

## Inspect each finding

Read the failure scenario, behavioral contract, reachability and impact. Compare
the trigger and supporting evidence with the captured revision, not a later edit
in your working tree. `LEFT` identifies removed base-side lines; `RIGHT`
identifies changed head-side lines.

Redline checks both trigger endpoints against changed diff lines and checks exact
start-line evidence against captured bytes. Supporting citations must resolve
from captured source. These checks do not prove the model's diagnosis or the
claimed relationship is correct. Graph references select candidates; they do not
replace source evidence. Related-code discovery reads simple relative imports
from captured source. It can miss aliases, dynamic imports and indirect callers.

Read uncertainty, assumptions and counter-evidence before deciding whether a
finding applies. Per-file `impactAnalysis` notes are model-reported context.
Source-matching caller citations do not establish exhaustive caller coverage or
an independently verified impact claim.

## Treat fixes as proposals

A report can include fix guidance, a proposed unified diff and a quoted fix
prompt. Redline does not apply them or run independent fix verification. Review
the actual source, implement the change under your own workflow, and run
appropriate tests. A supplied regression-test idea is not an executed test.

Independent finding verification and result-cache reuse are disabled. Source
validation is not semantic verification. A model cannot mark its own finding or
fix as independently confirmed.

## Open the saved detail

The default terminal view keeps status, coverage totals, verdict, findings,
grouped omission/rejection reasons and the `Reports` footer. It does not list
every clean, omitted or excluded file. Each reason category shows at most eight
groups; the reports retain the rest. The budget summary shows recorded usage,
configured limits, outstanding output allowances, time in milliseconds and unknown
cost. Refusal details describe the state when a request failed, which can differ
from final usage after concurrent requests finish. Tokens are not account funds.
See [budget settings](./models-and-budgets.md#size-the-run-budget-for-the-target).

`reviews/review.md` starts with outcome and coverage, then findings and a
file-status table. Expand its model-reported context section for full per-file
notes and selected-query observations. Per-file Markdown reports retain their
own findings, attempts and context. Open `reviews/<fileId>.json` for bounded
attempt diagnostics and rejected candidates. The
[artifact reference](../reference/artifacts.md) maps their fields and versions.

For future runs, `--verbose` includes those inventories, diagnostics and full
model-written notes in the terminal. It changes presentation only. Invoking a new
review still exports source and can incur charges; do not rerun merely to expand
a previous report. `--progress` separately controls live stderr progress.

TTY reports use color and terminal-width wrapping. Redirected output contains no
color or progress animation. `NO_COLOR` or `TERM=dumb` disables report color.
Terminal clipping or a `?` replacing an oversized glyph does not change saved
artifact text.

## Retain and protect the record

Keep the entire output tree privately. Captured source, model notes and fix
prompts can contain sensitive repository content. Selected-credential redaction
is not a general secret scanner. Do not publish an artifact just because it has
validated findings.

The footer prints the full SHA-256 of `reviews/provenance.json` after successful
writing. Retain that digest outside the artifact through a trusted channel if
you need its identity. A digest stored beside mutable input is not independent
provenance. Replay and publication commands are unavailable.

After an interrupted or failed write, existing JSON or capture data may remain.
A partial artifact set is not a completed review. Preserve it for diagnosis and
choose a new output directory after addressing the cause. Continue with
[Troubleshooting](./troubleshooting.md) for recovery or the
[artifact reference](../reference/artifacts.md) for field lookup.

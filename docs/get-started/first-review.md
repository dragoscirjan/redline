---
prev:
  text: Connect a model
  link: /get-started/configuration
next:
  text: Read the results
  link: /guides/results
---

# Run your first review

Review a small committed change and save its findings and coverage. Start with
the [Redline installation](./index.md), [private model configuration](./configuration.md)
and selected credential in the same shell. You also need a non-bare Git worktree
with a committed `HEAD` and at least two locally available commits for this example.

## Choose the input and destination

Replace `/absolute/path/to/repository` below with the canonical repository path.
`HEAD~1` and `HEAD` select the most recent commit, not application defaults. Git
history must already be available; Redline does not fetch it. For a different
selection, use [Select changes](../guides/select-changes.md).

Choose a new absolute output directory outside the reviewed repository. Its
parent must exist and be writable. Redline refuses existing destinations rather
than overwriting previous reports. Captured source and reports can contain
sensitive repository content; keep them private.

```sh
mkdir -p -m 700 "$HOME/.local/state/redline/reviews"
```

::: warning Before you run
Approve exporting captured source to the configured model and spending within
your configured budgets. Bare local execution is unsandboxed. If you added MCPs,
approve each tool's source access, credentials, command and network permissions
separately. Do not review untrusted code by executing its builds, hooks or scripts.
:::

## Run the review

From any directory, use the installed executable with absolute paths:

```sh
redline review \
  --repository /absolute/path/to/repository \
  --base HEAD~1 --head HEAD --comparison direct \
  --output "$HOME/.local/state/redline/reviews/first-review"
```

This selects the default private configuration file. Add
`--config /absolute/path/to/config.json` if you saved it elsewhere.
The CLI prints a local-execution warning, captures immutable Git bytes, runs
warmup and file reviews, then saves reports. Capture does not change the source
index or working tree. Changes after capture do not change the reviewed bytes;
concurrent changes during capture can cause explicit consistency failure.

Add `--progress` to the same command if you want live progress on stderr. It is
off by default. Progress changes display only, not the budget or review outcome.

## Recognize the result

The terminal shows execution status, reviewed and omitted totals, findings,
verdict and a `Reports` footer. For illustration, a deterministic clean fixture
produces the following summary, not a guarantee about your change:

```text
REDLINE  COMPLETED
────────────────────────────────────────────────────────────
Reviewed  1 / 1   Omitted  0   Findings  0
Verdict   Mergeable
```

A completed review can contain findings and a blocked verdict. Exit `0` means
execution completed, not that there are no defects or that you should merge.
Zero findings with omitted required work is not a clean review.

Open the files named in the footer:

- `$HOME/.local/state/redline/reviews/first-review/reviews/review.md` is the saved
  human-readable report.
- `reviews/review.json` under that output directory is the authoritative aggregate.

Keep the footer's full `Provenance SHA-256` outside the artifact through a trusted
channel if you need to preserve its identity. The digest does not authorize
publication. Proposed fix diffs are unapplied and unverified.

## Next

[Read the results](../guides/results.md) in coverage-first order before acting on
findings. For a nonzero exit, retain the available artifacts and use
[Troubleshooting](../guides/troubleshooting.md). Do not rerun paid work just to
expand terminal details; open the saved reports instead.

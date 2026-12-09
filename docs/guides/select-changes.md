# Select changes

Choose committed revisions or a working-tree snapshot for a local review. Use
the Redline installation and private configuration from
[Get started](../get-started/index.md). The repository must be a non-bare Git
worktree with a committed `HEAD`.

::: warning Before any review
These commands export captured source to your selected model and can incur
charges. Approve source access and budgets first. Bare local MCP execution is
unsandboxed. Choose a new output directory outside the canonical repository;
its parent must exist. Existing output is never overwritten.
:::

Replace `/absolute/path/to/repository` in each example. The revision names are
examples, not defaults. All referenced history must be available locally.

## Committed revisions

Use `direct` to compare exactly the resolved base and head trees. For example,
review the most recent commit when at least two commits are available:

```sh
redline review \
  --repository /absolute/path/to/repository \
  --base HEAD~1 --head HEAD --comparison direct \
  --output "$HOME/.local/state/redline/reviews/last-commit"
```

Use `merge-base` to review changes from the common ancestor with another branch:

```sh
redline review \
  --repository /absolute/path/to/repository \
  --base main --head HEAD --comparison merge-base \
  --output "$HOME/.local/state/redline/reviews/branch-change"
```

The local `main` ref must exist and point to the history you intend. Redline does
not fetch or update it. Committed selections ignore current staged and unstaged
changes. They resolve revisions to immutable object IDs before review.

## Working-tree changes

Replace `--head` and `--comparison` with `--worktree`. Do not combine these modes.
Use `--base HEAD` for changes against the current commit.

| Mode       | Selected contents                                      |
| ---------- | ------------------------------------------------------ |
| `staged`   | Index contents against the selected base               |
| `unstaged` | Working-tree changes against a captured index baseline |
| `all`      | Staged and unstaged contents against the selected base |

For staged changes:

```sh
redline review \
  --repository /absolute/path/to/repository \
  --base HEAD --worktree staged \
  --output "$HOME/.local/state/redline/reviews/staged"
```

For staged, unstaged and eligible untracked changes:

```sh
redline review \
  --repository /absolute/path/to/repository \
  --base HEAD --worktree all --untracked \
  --output "$HOME/.local/state/redline/reviews/worktree"
```

To review only unstaged differences, use `--worktree unstaged` in the same form.
`--untracked` is valid only with `unstaged` or `all`; it is not valid with `staged`
or a committed target. It does not override file eligibility rules.

## Understand exclusions and consistency

Capture preserves the source index and working tree. Changes during capture can
cause explicit consistency failure. Stop concurrent edits and retry with a new
output path if consistency cannot be established. Later changes to the original
checkout do not alter captured review bytes.

Resolve unmerged index entries and stage intent-to-add files first. Materialize
sparse or skip-worktree entries. Capture does not follow symlink targets,
initialize submodules, run hooks/filters/builds or fetch missing history.

Eligibility comes from built-in exclusions and a valid
`.redline/review-eligibility.json` at the trusted committed base. Head or
working-tree policy changes cannot select their own eligibility. Binary files,
lock files and generated/vendor directories are excluded deterministically.
Do not confuse an excluded file with a reviewed clean file.

Capture has fixed source bounds, including 128 KiB per materialized source file,
20,000 source/changed files or refs, and 256 MiB each for source and bundle bytes.
Oversized regular source files are omitted and counted. Required changed-source
omissions block completion. Unrelated context omissions remain visible but do
not alone block otherwise complete required reviews. A finding that needs
missing context must still resolve its evidence or be rejected.

## Check what was reviewed

Read `capture.json` for requested and resolved identities and capture coverage.
The review's `coverage` and per-file outcomes distinguish exclusions, omissions
and completed file reviews. Continue with [Read the results](./results.md) before
acting on findings, or [Troubleshooting](./troubleshooting.md) for missing history,
unsupported index states or incomplete coverage.

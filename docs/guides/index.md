# Choose a task

Use these guides after [installation and model setup](../get-started/index.md).
These guides follow the site's next-release interface. They describe local
review, not a hosted review service.

## Review the right input

A review needs a local Git worktree and available history. Redline generates a
new output directory unless you select one with `--output`.
Use [Select changes](./select-changes.md) to compare commits or snapshot the index
and working tree. Untracked files are opt-in. The selection becomes immutable
before model review; Redline does not fetch history or change your source files.

For your first small committed target, follow
[Run your first review](../get-started/first-review.md) instead of assembling
options from a reference.

## Decide what the result means

Start [Read the results](./results.md) with coverage and omissions, then inspect
evidence and proposed fixes. A completed execution can have a blocked verdict.
Zero findings does not establish full coverage or freedom from defects.
Retain the saved Markdown and JSON instead of paying for a new run merely to
expand terminal output.

## Control access and work

[Models and budgets](./models-and-budgets.md) explains Chat versus Responses,
compatible endpoints, native JSON-object output and shared limits. Choose those
settings before approving a run; there is no automatic provider fallback.

[Connect MCP tools](./mcp.md) adds explicitly trusted tools. Bare local execution
is unsandboxed, and tool access is separate from model source-export consent.
[Run with Docker](./docker.md) describes the container and its tested
platform boundary. It is not an untrusted-CI profile.

## Recover or look up syntax

Use [Troubleshooting](./troubleshooting.md) when a run fails, omits files or rejects
model output. Read saved diagnostics before changing a budget or trying again.
For exact flags, defaults and artifact fields, use the
[reference](../reference/index.md).

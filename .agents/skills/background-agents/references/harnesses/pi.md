# Pi background execution

Pi needs an extension for child-agent execution. The inspected `pi-subagents` 0.79.1 package documents asynchronous launches, completion notifications, durable run artifacts, status, steering, and cancellation. Verify the installed tool contract before use. A source skill cannot enable these capabilities by itself.

With a compatible `pi-subagents` runtime:

- Enable its tools through `subagents_enable` when delegation is authorized and the tools are not yet exposed. This enables existing tools, not package installation.
- Launch a bounded worker with `subagent`, using `async: true` and the explicit parent-assigned `cwd`. Use a workflow script only when branching, sequencing, or aggregation needs it.
- Disable automatic per-worker worktree creation. For workflow children, set `worktree: false` to override inherited workflow isolation. For other launch shapes, inspect the installed contract and effective settings rather than inventing an option. Verify the worker's actual working directory and ref before it writes. If the runtime cannot use the assigned worktree, stop and report that limitation.
- Serialize writable runs in that directory. Keep workspace, branch, commit, and cleanup operations parent-owned; a worker must not call worktree-management tools.
- Yield after launch. Native completion notifications wake the parent. Do not call a blocking wait merely because a child is active.
- Use the documented `status`, `steer`, and `stop` actions for recorded run IDs. Check resumability before continuing a completed child. A resumed child can receive a new run ID.
- Keep detailed reports in runtime artifacts. Pass output references between dependent tasks instead of copying full reports into parent messages.

For live inspection, `/subagents-fleet` opens the documented fleet inspector. Expanded worker details show activity, recent tools/output, and usage. The fleet view also exposes steering and stop controls. Confirm these commands exist in the installed version before offering them.

Optional Herdr and Orca integrations provide additional views when already installed and configured. A raw inspector or observer mirrors activity; it does not attach a headless worker to an interactive terminal. Ask before installing or configuring these integrations. The fleet inspector is sufficient to start without them.

Pi processes new input at its documented turn and tool boundaries. Describe background workers as concurrent jobs, not as a guarantee of instant parent replies.

Sources: [Pi interactive usage](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/usage.md), [pi-subagents](https://github.com/nicobailon/pi-subagents). Inspect local runtime documentation for the installed version. These capabilities were documentation-inspected, not end-to-end tested for this skill.

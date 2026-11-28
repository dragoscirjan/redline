# Claude Code background execution

Claude Code documents native background subagents that run while the main conversation continues. Use its general-purpose worker with a task-specific assignment. Custom specialist definitions are not required. Confirm that the launch is background execution, since foreground subagents block the main conversation.

Keep the worker in the parent-assigned current worktree. Do not request `isolation: worktree` or use a definition that automatically creates a worker worktree. Verify the actual working directory/ref and assign exact writable paths before edits. Serialize writers and keep version-control operations with the parent.

Read the installed version's task controls to identify the supported view for the worker's output, permissions, and cancellation. Surface permission requests without expanding the worker's authority. Ask the parent to route task changes when direct worker steering is unavailable.

Agent teams and agent view are separate features. Teams provide independent teammate conversations and optional split panes. Agent view monitors dispatched background sessions; spawned subagents are not separate rows there. Do not present either feature as a prerequisite for background subagents or promise that a subagent supports interactive attachment.

Sources: [background subagents](https://code.claude.com/docs/en/sub-agents#run-subagents-in-foreground-or-background), [built-in workers](https://code.claude.com/docs/en/sub-agents#built-in-subagents), [agent teams](https://code.claude.com/docs/en/agent-teams), [agent view](https://code.claude.com/docs/en/agent-view). Behavior depends on the installed version and organizational policy. These capabilities were documentation-inspected, not end-to-end tested for this skill.

# OpenCode and unlisted harnesses

Inspect the available tools and current official documentation for asynchronous child execution, completion delivery, artifact storage, inspection, steering, and cancellation. A tool named `task`, `agent`, or `background` is not sufficient evidence. Verify whether its call returns before the child finishes and whether the parent can accept another user message afterward.

Check whether worker launch inherits the current directory or silently creates a worktree. Require the parent-assigned directory and write scope, with one writer at a time. Stop if automatic workspace creation cannot be disabled for the assignment.

Do not invent commands or translate Pi arguments into another runtime. Report missing capabilities and ask for an approved execution mode or separate setup task. Portable instructions do not establish tested runtime compatibility.

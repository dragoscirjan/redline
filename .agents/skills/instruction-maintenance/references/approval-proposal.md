# Full proposal contract

Use this template for any policy, routing, declared skill dependency, skill behavior, or protected-rule change. The main skill owns the read-only audit, lightweight mechanical-drift path, approval binding, and application gates.

## Required sections

Include all seven sections before asking for approval:

1. **Mismatch and evidence.** State what broke or drifted, citing the concrete observation and affected workflow.
2. **Current and proposed behavior.** Summarize what the instructions say now and what changes.
3. **Affected files and exact diff.** List every file to edit and show the exact rule, route, dependency, or metadata diff.
4. **Context and graph impact.** State effects on startup context load, progressive disclosure, declared skill dependencies, and conditional phase handoffs.
5. **Unchanged rules.** Name which boundaries and behaviors stay intact.
6. **Validation plan.** List the checks that will verify the change.
7. **Delivery path.** State the issue, branch, commit, or pull-request workflow to follow after approval.

## Protected-rule changes

Put any proposed change to a security boundary, mandatory gate, validation requirement, or owner authority under a separate **Protected-rule changes** heading. Request explicit approval for that section on its own, and never hide a protected-rule change inside a routine proposal.

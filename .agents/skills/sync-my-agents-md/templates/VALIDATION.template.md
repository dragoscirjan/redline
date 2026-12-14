<!-- AUTHORING: Apply the skill's baseline and adaptation rules to every section and placeholder, including the inline prompts below. Preserve predefined content as the baseline. Fill facts from verified evidence; add instructions only for an evidenced gap and with owner approval of the exact diff. Leave unnecessary extension slots empty. Propose necessary project-specific substitutions separately from new policy. -->

<!-- CHECK_COMMANDS: Replace illustrative validation-command comments in the proposed output with verified applicable commands and obtain exact-diff approval. Report unavailable required checks; never publish an empty or no-op gate. -->

<!-- PROJECT_NAME: Use the project name established by repository metadata or existing documentation. Ask the owner if authoritative sources disagree. -->

# Validating {{PROJECT_NAME}}

## Required checks

Read before validating, committing, pushing, or publishing. Work from the approved repository root. Follow `CONTRIBUTING.md` for locked tools/dependencies, test isolation, opt-in, and approval rules.

Before pushing, run:

```bash
# AUTHORING: Replace this block with the project's verified required validation command(s).
# Ask the owner if the command or its required status is unresolved; never publish an empty gate.
```

For every change, review the complete diff/status, preserve unrelated work, check scope, and run `git diff --check` and `git status`. Check affected docs, links, Markdown headings/references, examples, and commands against implemented behavior. Report results as required under Completion.

<!-- REQUIRED_CHECKS: Record applicable existing checks by change type, including prerequisites, working directories, safe environment requirements, expected evidence, and verified commands. Add a new mandatory check only for an evidenced gap with approval of the exact text. Reference canonical instructions and report missing required checks rather than inventing substitutes. -->

{{REQUIRED_CHECKS}}

## Limitations

<!-- LIMITATIONS: Report verified absent checks, unavailable tools, environment constraints, and outcomes the available evidence cannot prove. State each affected requirement and needed owner decision. Do not invent limitations or treat a blocked check as waived. -->

{{LIMITATIONS}}

## Completion

Report changed paths, separate user- and engineering-documentation impact, each check as passed/failed/not run/unsupported, failures, unrun reasons, risks, and remaining owner actions.

Unexecuted checks have not passed. Distinguish static inspection, deterministic mocks, replay, live behavior, installed-artifact checks, and actual editor/forge use; also distinguish site builds, executed examples, agent walkthroughs, and actual user testing. None substitutes for another.

Blocked required checks/docs require a reported gap and explicit owner decision before claiming completion. Do not replace missing gates with no-ops.

<!-- COMPLETION: Add project-specific completion evidence only for an evidenced gap in the baseline or existing policy and with approval of the exact text. Leave this slot empty when coverage is sufficient. Preserve accurate check statuses and required owner decisions for blocked work; unexecuted checks have not passed. -->

{{COMPLETION}}

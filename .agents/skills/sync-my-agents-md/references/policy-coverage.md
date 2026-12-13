# Policy coverage

Use this review before drafting instruction routes. Account for each policy below from target-project evidence and owner decisions. An upstream proposal or a bundled template does not approve new policy for the target project.

## Record the decision

For each policy, record its evidence, applicability, status, canonical home, trigger, required instructions or runtime capabilities, availability, and conflicts. Keep this record in the review proposal unless the owner approves a project document for it. It is not a new mandatory project document.

Use these statuses:

- **Inherited:** Valid policy already governs the target project. Preserve it and its canonical home.
- **Approved new:** The owner explicitly approves the exact proposed policy change. Before approval, mark it unresolved.
- **Inapplicable:** Evidence establishes why the policy does not apply. Omit unnecessary output and routes.
- **Unresolved:** Applicability, policy, ownership, or a conflict needs an owner decision. Ask before changing the affected instructions.

Record missing instructions and unsupported or unverified runtime capabilities separately from policy status. Existing policy can be inherited but blocked by an unavailable mandatory target. Stop the affected phase and report the gap. A catalog entry or a proposed route does not establish availability.

## Check each policy

| Policy                    | Questions to resolve from evidence and approved decisions                                                                                                                                                                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Simplicity and reuse      | Where does implementation guidance require a complete, sufficient solution and evaluate existing project code, platform features, maintained modules, and custom code? Preserve project-specific compatibility, security, testing, and license rules. Identify gaps without inventing permissions or license clearance.                                                                    |
| Installed-skill selection | At task entry and phase changes, which installed descriptions and explicit routes determine the smallest applicable skill set? Which techniques are mandatory, default, or optional? How are declared requirements, order, missing targets, cycles, and explicit-invocation restrictions handled? Preserve the project's testing policy rather than inventing a universal TDD requirement. |
| Orchestration             | When is delegation authorized and applicable? Where are coordination, worker scope, write ownership, handoffs, and acceptance defined? Which runtime capabilities and effective limits are verified? Keep unsupported execution modes and unresolved runtime behavior out of generated promises.                                                                                           |

Use `AGENTS.md` for concise entry routes with clear triggers. Keep detailed procedures in their existing canonical documents or available skills. Referenced capabilities do not automatically become skill dependencies. Preserve custom policy and expose conflicts, including conflicts with template defaults, before proposing replacements.

Reconcile each applicable policy with the proposed output and every mandatory route with available instructions. Preserve explicit-invocation limits. Select only documents the project needs. A no-change result is valid when existing instructions already cover the applicable policies. Report static checks separately from executed walkthroughs and live runtime verification.

## New-project example

This is an illustrative review, not an executed generation test. The owner requests instruction documents for a project with no installed skills and has selected a single-agent workflow. Runtime inspection in this example confirms that worker execution is unavailable.

| Policy                    | Status and evidence                                                                         | Proposed output                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Simplicity and reuse      | Approved new, after the owner approves the exact reuse rule and its placement.              | Put the approved implementation rule in the selected `CONTRIBUTING.md`. Route implementation work there from `AGENTS.md`. Resolve project license decisions without inventing a license policy. |
| Installed-skill selection | Inapplicable. Inspection finds no installed skills, and the owner requests no skill routes. | Add no skill requirement or installation step.                                                                                                                                                  |
| Orchestration             | Inapplicable. The owner selected one agent and the inspected runtime cannot run workers.    | Add no worker route or asynchronous-execution promise.                                                                                                                                          |

Before approval, the proposed reuse rule remains unresolved. Selecting a contributor document does not approve all template defaults or make that document mandatory for other projects.

## Existing-project example

This is an illustrative review, not an executed generation test. The project already has custom implementation guidance and installed-skill routing. The owner asks about delegation, but its required instructions are absent and runtime support is unverified.

| Policy                    | Status and evidence                                                                                                          | Proposed output                                                                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Simplicity and reuse      | Inherited from custom engineering guidance, including the project's license restrictions.                                    | Preserve the custom document and its implementation route. Surface any conflicting template rule for a decision.                                                                |
| Installed-skill selection | Inherited. Existing routes distinguish mandatory gates from optional techniques and resolve installed requirements in order. | Retain those routes and verify their targets. Keep explicit-only skills explicit-only.                                                                                          |
| Orchestration             | Unresolved. The requested behavior lacks available instructions and verified runtime support.                                | Report the missing instructions and capability evidence. Ask the owner to resolve the proposal. Do not install skills, change runtime configuration, or claim delegation works. |

If the owner keeps the current single-agent workflow and all applicable inherited routes resolve, report no change. If an inherited mandatory skill route instead has a missing requirement or a cycle, stop the affected phase rather than substituting another skill or claiming complete coverage.

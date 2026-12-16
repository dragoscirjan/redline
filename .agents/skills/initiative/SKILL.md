---
name: initiative
disable-model-invocation: true
description: Turn an idea or research into an agreed brief covering the problem, outcomes, scope, constraints, and success measures.
requires: ["grilling"]
---

# Initiative

Turn an idea or prior findings into a short, agreed **brief** before design or code starts. Keep technical design and implementation for later phases.

1. **Grill to agreement.** Read supplied references first, flag missing expected findings, and treat prior recommendations as proposals until accepted. Use the required interview to settle four sections:
   - **Problem.** State what is broken or missing, who it affects, and why it matters now.
   - **Outcome.** State the target result and **observable** success and failure signals.
   - **Boundaries.** List in-scope work, explicit **non-goals**, and hard constraints.
   - **Risks.** List key assumptions and open unknowns.
2. **Stop on blockers.** Surface every unsettled decision as a **blocker** and wait for the user to choose. Mark the brief `agreed` only after the user confirms all four sections; if blockers remain or the user asks for an early brief, mark it `draft` and list each **blocker**.
3. **Deliver the brief.** Output the brief in chat by default. Include the four sections, source references, status as `draft` or `agreed`, and the next step, keeping confirmed decisions separate from assumptions.

Confirm the exact file or issue before writing. After a write, verify the saved record and report its path or URL. If a write fails or lacks approval, return the brief marked `not saved` and state why. Stop at the brief.

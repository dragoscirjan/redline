---
name: retro
disable-model-invocation: true
description: Review a bounded work period for evidence-backed process improvements, including workflow, instructions, tools, and handoffs.
---

# Retro

Inspect a completed work period and propose small, evidence-backed process fixes.

1. **Gather evidence.** Review the current session unless the user names another period, staying within the requested project and period. Read the available session record, diffs, review comments, and check results. State what missing records prevent you from verifying.
2. **Find recurring patterns.** Base findings on observed failures and user corrections rather than personal taste, across four lenses:
   - **Missing gates.** Check lint, type-check, test, CI, and hook gaps, including checks that never ran or failed silently. A missing automated gate is a finding even when this session stayed clean.
   - **Fog of war.** Flag wasted effort finding code, decisions, or logs. Fix stale or missing pointers before proposing a new document.
   - **Instruction drift.** Flag duplicate, conflicting, or ignored rules. Keep implementation rules where work happens instead of pushing them onto reviewers alone.
   - **Handoff friction.** Flag repeated searches, noisy output, oversized or unclear tasks, unnecessary back-and-forth, and dropped decisions or check state.
3. **Propose the smallest fix.** Keep only candidates backed by an observation in the record, ordered by impact. For each one, state the evidence, likely **root cause**, smallest fix with target file, and verification check. Keep facts separate from hypotheses. Prefer deterministic checks for mechanical rules, reuse existing standards for judgment calls, and update existing documents before adding new ones.

Report in chat by default, and confirm the destination before writing to a file or tracker. If the evidence supports no change, say so. Stop at recommendations.

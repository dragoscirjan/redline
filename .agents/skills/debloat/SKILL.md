---
name: debloat
description: "Prevent overengineering during design; simplify existing code, configuration, or dependencies while preserving required behavior, contracts, security, and operational needs."
requires: ["coding"]
metadata:
  author: dragoscirjan
  version: "1.0"
  opencode/slash: "true"
---

# Debloat

Cut AI slop and overengineering until the code expresses its real intent simply enough for a human to read in one pass. The required `coding` skill owns reuse, third-party license checks, trust boundaries, behavioral testing, and quality gates.

## 1. Set mode and scope

Pick **prevent** mode for a proposed design or **simplify** mode for existing code, config, or dependencies. Confirm allowed scope, public contracts, and edit authority. Keep reviews read-only and ask before widening scope or changing contracts.

## 2. Hunt slop and trace consumers

Look for four overengineering patterns:

- **Reinvented wheels.** Custom parsers, validators, formatters, retry loops, or helpers where the standard library, platform API, or a maintained module already solves the job.
- **Paranoid guardrails.** Redundant defensive checks, impossible-state branches, and fallback paths repeated behind an already-enforced trust boundary.
- **Speculative scaffolding.** Single-use factories, registries, pass-through wrappers, unused options, and premature abstractions built for hypothetical future features.
- **Novel-length indirection.** Tangled micro-helpers and scattered layers that hide simple linear logic.

Before marking anything removable, trace real consumers across code, tests, configs, manifests, exports, CLIs, plugins, and deploy wiring. Static import searches alone never prove disuse; defer removal whenever consumers or constraints cannot be verified.

## 3. Decide: keep, simplify, or defer

In **prevent** mode, pick the simplest project-compatible design and add structure only for a demonstrated need the direct code cannot meet.

In **simplify** mode, weigh every candidate against concrete evidence:

| Candidate                                         | Evidence to inspect                                                                                      |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Reinvented custom helper or plumbing              | Standard library, platform API, or existing maintained module that covers the behavior at lower cost.    |
| Redundant internal guardrails or fallbacks        | Whether an outer trust boundary already enforces the invariant, or a real bypass path still needs it.    |
| Factory, registry, interface, or forwarding layer | Required boundaries, real variants, and test seams that direct calls must preserve.                      |
| Repeated code, options, flags, or hooks           | A stable shared concept, real consumers, and deployment or recovery contracts.                           |
| Dependency, cache, or optimization                | Runtime, build, and maintenance roles, or measured constraints the simpler alternative must still honor. |

Never treat removing real trust-boundary checks, established cryptography, authorization, error handling, recovery, observability, or needed tests as simplification. Judge by evidence, never line quotas. Consult [decision examples](references/decision-examples.md) on disputed trade-offs.

Assign every candidate `keep`, `simplify`, or `defer` with its supporting evidence.

## 4. Collapse, verify, and report

When edits are authorized, lock in behavioral coverage at the **seam** first. Replace reinvented wheels with existing modules or direct linear code in small steps, recheck consumers, inspect the complete diff, and run applicable gates. Stop and reassess if a hidden boundary or unintended behavior change surfaces.

Report mode, scope, each `keep`, `simplify`, or `defer` verdict with evidence, checks run and gaps, and any next approval needed. Keeping the current design is a valid outcome.

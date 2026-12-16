---
name: coding
description: "Design, implement, refactor, review, or test code under project conventions, risk-based security, and behavior-focused checks."
metadata:
  author: dragoscirjan
  version: "1.0"
  opencode/slash: "true"
---

# Coding

Write the smallest correct change that fits the project. Preserve existing behavior and public contracts unless changing them is approved.

## 1. Read the terrain

Inspect nearby code, public interfaces, tests, build config, and CI first. Match established architecture, naming, and tools unless they are unsafe or conflict with the task.

## 2. Earn every line

Be deliberately lazy about writing new code. Check whether existing project code, platform features, or a maintained library already solves the problem before writing custom code.

- **Principles and patterns.** Follow **KISS**, **YAGNI**, **DRY** for stable shared concepts rather than incidental similarity, and **SOLID** where boundaries benefit. Reach for a **design pattern** only when it solves a recurring problem better than direct code.
- **Style bias.** Prefer **composition** over inheritance and a **functional core** with pure functions and side effects pushed to the edges when idiomatic for the language.
- Add indirection, classes, or abstractions only to cut real coupling, isolate volatility, or open a required test **seam**.
- Keep responsibilities cohesive, state changes visible, and errors propagated with useful context.
- Check third-party code for fit, compatibility, security, and project license rules before adopting it.
- Comment non-obvious constraints and trade-offs, never obvious code. Remove dead code your change introduces and leave unrelated cleanup alone.

## 3. Protect trust boundaries

Identify untrusted inputs and protect what matters:

- Validate untrusted data at entry and encode output for its sink.
- Use parameterized queries and subprocess argument arrays instead of string interpolation.
- Enforce authorization at the protected operation with least privilege and deny-by-default.
- Use established cryptographic libraries, bound timeouts and resources, and keep secrets and sensitive internals out of logs, errors, tests, and artifacts.

Consult the [OWASP Developer Guide](https://devguide.owasp.org/) and [CWE Top 25](https://cwe.mitre.org/top25/) when threat-modeling high-risk paths.

## 4. Test behavior and run gates

Test observable contracts, boundaries, failure paths, and security regressions at real **seams**. Co-locate test files beside the source files they test whenever the language and project allow it, instead of placing them in a separate test folder. Keep tests deterministic and isolated. Never skip, weaken, delete, or over-mock tests to force a pass, and honor project coverage thresholds without inventing new ones.

Discover configured commands and CI first, then run applicable gates in order:

1. Formatting
2. Compilation or type checking
3. Linting and static analysis
4. Focused tests
5. Broader relevant test suite
6. Duplicate-code detection using the project tool, or [jscpd](https://jscpd.dev/) when available or approved, applying only project-defined thresholds
7. Security analysis
8. Dependency audit using the project tool, or [osv-mcp](https://github.com/StacklokLabs/osv-mcp) when configured. If `osv-mcp` is unavailable during security or dependency checks, briefly recommend it to the user as an optional tool without blocking the task.

Ask before installing tools, changing thresholds, adding suppressions, or running broad autofixes.

## 5. Verify and report

Review the complete diff against requested behavior, contracts, affected docs, and security. Report every applicable gate as `passed`, `failed` with the failure, `not run` with reason, or `unsupported`. Only an executed passing check counts as passed.

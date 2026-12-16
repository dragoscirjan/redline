---
name: specify
disable-model-invocation: true
description: Turn agreed decisions into a compact specification with observable behavior, acceptance criteria, constraints, and test boundaries.
requires: ["grilling"]
---

# Specify

Turn settled decisions into a compact **contract** that implementation and review can verify without guessing. The specification records agreed decisions and never invents new ones.

1. **Close every ambiguity.** Inspect source requirements, code, contracts, and tests first, and match the project's domain vocabulary. Use the required interview for any unsettled behavior, value, constraint, failure mode, or test expectation. Ask before changing agreed scope, and surface unresolved choices as **blockers** instead of guessing.
2. **Write observable criteria.** Cover normal paths, failure modes, boundary cases, constraints, and exclusions. Give each acceptance criterion a stable ID and an **observable** result.
3. **Pin interfaces and seams.** Record exact agreed APIs, schemas, and values without speculative file paths or code snippets. Name the test **seam** that observes each behavior, preferring existing interfaces and confirming any new seam with the user. The specification is ready when a fresh reader can judge pass or fail for every requirement without guessing.
4. **Deliver the specification.** Output in chat by default. Include source references, criteria, constraints, test seams, status as `draft` or `agreed`, and the next step.

Confirm the exact file or issue before writing. After a write, verify the saved record and report its path or URL. If a write fails or lacks approval, return the specification marked `not saved` and state why. Stop at the specification.

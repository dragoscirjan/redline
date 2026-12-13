<!-- AUTHORING: Apply the skill's baseline and adaptation rules to every section and placeholder, including the inline prompts below. Preserve predefined content as the baseline. Fill facts from verified evidence; add instructions only for an evidenced gap and with owner approval of the exact diff. Leave unnecessary extension slots empty. Propose necessary project-specific substitutions separately from new policy. -->

<!-- PROJECT_NAME: Use the project name established by repository metadata or existing documentation. Ask the owner if authoritative sources disagree. -->

# Contributing to {{PROJECT_NAME}}

## Contribution workflow

1. Confirm the outcome, issue, acceptance criteria, and owner agreement.
2. Establish the task branch and location under `AGENTS.md`; verify ownership before continuing existing work.
3. For code design, edits, tests, or review, follow `coding-with-rules` and affected-language rules. Use `tdd` for implementation and `debloat` to prevent unnecessary complexity.
4. Implement a focused change. Assess user-documentation impact under `DOCUMENTATION.md` and engineering-documentation impact under `ARCHITECTURE.md`. Update affected material together or explain concretely why no update is needed.
5. Self-review implementation changes with `code-review` before delivery.
6. Follow `VALIDATION.md`, report its evidence, and complete the delivery requirements below. One phase does not authorize the next.

<!-- WORKFLOW_ADAPTATION: Preserve the baseline workflow outcomes. Inspect project policy and available instructions before adapting named techniques, task records, or review mechanisms in the proposed output. Surface conflicts and missing mandatory instructions. Additional steps require an evidenced gap and approval of their exact text. -->

<!-- CONTRIBUTION_WORKFLOW: Add only necessary project-specific steps missing from the baseline or existing canonical workflow. Identify the gap, evidence, and canonical reference; obtain approval of the exact additions. Do not repeat the numbered workflow, and leave this slot empty when it is sufficient. -->

{{CONTRIBUTION_WORKFLOW}}

## Setup and development

<!-- SETUP_AND_DEVELOPMENT: Describe verified prerequisites, pinned versions, working directories, configured commands, and required permissions. Reference canonical setup instructions rather than duplicating them. Distinguish configured commands from executed results; ask about unresolved requirements and do not run setup during synchronization. -->

{{SETUP_AND_DEVELOPMENT}}

<!-- DOCUMENTATION_LOCATIONS: Inspect the canonical locations for user and engineering documentation. Adapt the following directory names to verified project ownership, using the same selected documentation platform for both. Preserve existing content and links; proposing instruction text does not authorize moving pages or creating sites. Ask when locations are unresolved. -->

Keep user documentation in `docs/` and engineering documentation in `arch/`.

## Implementation and tests

- Prefer adequate existing project code, platform features, and maintained modules over writing replacements. Use custom code when reuse cannot meet the requirements or would add more integration and maintenance work. Keep the solution complete and the reuse/build rationale proportional to risk.
- Before adopting third-party code, use the project-root `PERMITED_LICENSES.md`. If absent, use an available installed fallback list. Preserve project restrictions and checks; resolve missing or unreadable lists, conflicts, and unclear terms with the owner before adoption. Confirm selected grants, including dual-license choices, cover the component/version, relevant embedded/transitive code, and intended use, modification, and distribution without requiring proprietary source disclosure or negotiated permission. Honor required notices, attribution, change records, and downstream, patent, and trademark conditions. Use only approved exceptions and authorized checks; list membership or passing checks do not prove product compliance. License eligibility grants neither installation approval nor permission to change project policy or enforcement.

<!-- IMPLEMENTATION_AND_TESTS: Record applicable existing conventions, invariants, test organization, compatibility requirements, and their canonical owners. Propose additional rules only for evidenced gaps, with approval of the exact text. Identify configured checks, approved exceptions, and unresolved inputs without inventing requirements or claiming unexecuted checks passed. -->

{{IMPLEMENTATION_AND_TESTS}}

## Configuration

<!-- CONFIGURATION: Describe the verified configuration owner, precedence, defaults, and public configuration contract, or link its canonical explanation. Add instructions beyond the baseline only for an evidenced gap with approval of the exact text. Do not inspect credential files or copy private configuration. -->

{{CONFIGURATION}}

<!-- CONFIGURATION_ADAPTATION: Verify which conditions in the following paragraph apply to this project. Model settings, credentials, and capabilities are conditional examples, not proof that the project has them. Propose the minimum adaptation to the supported configuration contract, preserving safety and existing requirements. Ask about unresolved behavior instead of inventing settings or constraints. -->

Allow omitted defaultable groups/fields. Preserve required model settings, unknown-setting rejection, selected credentials, explicit capability failures, and publication separation. Keep private configuration outside reviewed repositories and credentials out of CLI arguments. Never inspect credential files for documentation.

Identify the documented revision. Replace obsolete guidance when replacement behavior is delivered; do not advertise proposed files or flags as available.

## Commits, reviews, and publication

<!-- COMMIT_AND_PUBLICATION: Add only evidenced project-specific commit, review, versioning, or release instructions missing from the baseline or canonical policy. Keep them within AGENTS.md authority and obtain approval of the exact additions. Leave this slot empty when existing instructions are sufficient. -->

{{COMMIT_AND_PUBLICATION}}

<!-- DELIVERY_ADAPTATION: Inspect the selected VCS, tracker, release configuration, and distributed artifacts before adapting the following paragraphs. Do not assume release automation is parked or that npm, Docker, or Actions are used. Propose only evidence-backed wording consistent with existing policy, and preserve separate owner authorization for publication, releases, merges, and deployment. -->

Follow branch/location rules, Conventional Commits, and validation gates. Open an issue-linked PR with relevant documentation, changed-behavior tests, separate user/engineering-documentation assessments, check results, unsupported behavior, and gaps.

Release automation remains parked; restoring it requires separate approval. Keep full-version Action tags immutable, release source identical to reviewed source, and npm/Docker/Action versioning distinct.

Publication, version changes, releases, merges, and deployment require their separate owner authorization. Follow `AGENTS.md` for authority.

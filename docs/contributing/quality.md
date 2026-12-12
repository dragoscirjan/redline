---
search: false
---

# Check contributor quality

Implemented module and retained evidence.

Run these checks from the Redline repository root after the approved [contributor setup](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md#setup-and-development). Use the pinned Mise tools and frozen pnpm dependencies. The checks use published Tempel configurations, not a local link to the reference repository.

These tools check Redline's development checkout. They do not authorize executing scripts or loading configuration from repositories under review. No Git hooks, Husky setup, or lifecycle initializer is installed.

## Check and fix formatting

```bash
mise run format:check
```

A successful check exits with code `0`. A style mismatch fails without rewriting files. To format one owned file, run:

```bash
mise exec -- pnpm exec prettier --write quality.integration.test.ts
```

Review `git diff` afterward. `mise run format` formats the full configured scope. Before a broad write, preserve unrelated work and follow the [exact-diff approval rules](https://github.com/dragoscirjan/redline/blob/main/.agents/task-guidance.md#owner-authority) for protected instruction files, including whitespace-only changes.

`prettier.config.mjs` uses `@tempel/prettier`. The wrapper removes its global TypeScript parser so Prettier can infer each file's language. Shared quote, width, semicolon, and TOML settings remain in use. Unsupported inputs such as Bats and Dockerfiles are not silently parsed as TypeScript.

## Run lint checks

```bash
mise run lint
```

The command uses `@tempel/eslint` and fails on errors or warnings. Fix the reported code or configuration issue; do not hide failures with blanket exclusions.

Two owner-approved exceptions remain narrow:

- TypeScript parameters starting with `_` may be intentionally unused, for example reserved prototype inputs or unused callback arguments. Ordinary unused parameters and variables still fail.
- The control-character rejection in `src/model-runtime/contracts.ts` has one documented `no-control-regex` suppression. The security check itself is unchanged.

## Check commit messages

```bash
mise run commitlint
```

The command uses `@tempel/commitlint` and validates `origin/main..HEAD` by default. Ordinary Conventional Commit scopes such as `chore(quality): configure checks` are valid; an issue-number scope is not required. Issue-linked PR requirements remain separate.

For another approved base or endpoint, set the range explicitly:

```bash
COMMITLINT_FROM=origin/main COMMITLINT_TO=HEAD mise run commitlint
```

For stacked work, replace `origin/main` with its approved base ref. A missing ref fails the check; it is not permission to skip validation. New, uncommitted changes have no commit message yet: check the intended message through Commitlint's stdin interface, then rerun the range check after committing.

CI fetches history and supplies the PR base/head or pushed commit range. A manual workflow run falls back to `HEAD^..HEAD`. The read-only scaffold workflow accepts PRs targeting any branch, including stacked PRs; its push trigger stays limited to `main`. Production review, publication, and release workflows remain parked.

## Run the complete gate

```bash
mise run validate
```

The gate stops at its first failure. [VALIDATION.md](https://github.com/dragoscirjan/redline/blob/main/VALIDATION.md) defines the required sequence and delivery evidence. Tests and the VitePress build remain required alongside formatting, type checking, linting, and commit-message validation.

## Scope and compatibility

- `.prettierignore` and `eslint.config.mjs` exclude archives, imported skills, dependency trees, generated output, diagram artifacts, and machine-owned lockfiles. Active first-party test fixtures remain subject to style checks even though Vitest excludes fixture modules from discovery and coverage.
- `vitest.config.ts` uses `@tempel/vitest` with Vitest 4 and its matching V8 provider. Explicit includes keep untested active source in coverage. Text reporting explicitly shows fully covered files, including in agent environments.
- Redline retains its own TypeScript configurations and TypeScript 5.9.3. The wrapper's incidental `@tempel/tsconfig` dependency does not select the project's compiler configuration.
- `pnpm-workspace.yaml` pins only Tempel ESLint 2.0.0's Vitest plugin to `1.6.27`, which supports TypeScript 5. Plugin `1.6.28` requires TypeScript 6. Vitest has its compatible Vite 7 peer; VitePress retains its own Vite dependency.
- The existing release-age, Rollup override, and installer safeguards remain in force. Do not remove them to make a quality tool install.

These checks do not add duplication analysis, vulnerability audits, a dedicated security scanner, or review-quality evaluation. Bats and static Docker checks are not shell-formatting or container-runtime evidence. A successful local gate does not prove a hosted Actions run, live-model quality, publication, or release readiness.

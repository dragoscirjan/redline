---
search: false
---

# Install and check the CLI/Docker candidate

Contributor packaging procedure and historical acceptance evidence. The recorded artifacts are not a current release or a candidate identity for this revision.

This unreleased candidate uses the same `ReviewApplication` through an installed Node/Bun CLI and a Linux amd64 Docker image. It supports native OpenAI Chat Completions and Responses. It does not implement GitHub publication, artifact replay, RPC or an isolated Actions review profile. Those remain later work under [#287](https://github.com/dragoscirjan/redline/issues/287).

Do not install the published `1.2.2` release expecting this candidate. The package version has not changed. Use a tarball produced from this checkout, or an explicitly identified candidate supplied by its maintainer. No npm/GHCR publication is part of this procedure.

## Install outside the checkout

You need Node.js 24 or later, its npm command, and Git on `PATH`. Bun selection also needs Bun on `PATH`; acceptance used Bun 1.4.4. From the contributor checkout, use `REDLINE_ENV=bun mise exec -- bun bin/redline.mjs ...` to select the pinned runtime rather than an older global Bun. Model credentials and private configuration are separate prerequisites, not part of installation.

A maintainer with the [approved contributor setup](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md#setup-and-development) and `sha256sum` on `PATH` can produce the tarball from the repository root:

```sh
mise run build &&
  candidate_dir="$(mktemp -d)" &&
  mise exec -- npm pack --ignore-scripts --pack-destination "$candidate_dir" &&
  checksum="$(sha256sum -- "$candidate_dir"/*.tgz)" &&
  printf '%s\n' "$checksum" > "$candidate_dir/SHA256SUMS" &&
  printf '%s\n' "$checksum"
```

The build must succeed before `--ignore-scripts`; packing does not compile missing JavaScript. After compilation, the build rejects JavaScript left in the output directory that the current compile did not emit. It deletes nothing. If it reports stale JavaScript, obtain approval to preserve those generated files outside the package output, then rebuild. Never pack after a failed build or bypass this check to ship a candidate. The commands print the SHA-256 digest and tarball path, and save that same line in `SHA256SUMS` beside the archive. Retain both files; npm's `shasum` and `integrity` fields are not SHA-256 identities. Current archives include the compiled Node entrypoints, Bun TypeScript, v13/v14 prompt assets and package metadata. New file reviews select v14; the historical acceptance identity below predates that update. It excludes project tests, fixtures and historical code.

Install into a dedicated directory outside the reviewed repository. Replace the tarball path below with the candidate's actual path. Installation can download production dependencies from npm; approve that download separately in your environment. It does not configure model access or run reviewed scripts.

```sh
candidate="$HOME/.local/share/redline-candidate"
npm install --prefix "$candidate" --ignore-scripts --no-audit --no-fund \
  /absolute/path/to/dragoscirjan-redline-1.2.2.tgz
"$candidate/node_modules/.bin/redline" status --json
REDLINE_ENV=bun "$candidate/node_modules/.bin/redline" status --json
```

Both commands report `phase: "local-review"`, `review: "local-git"`, `docker: "local-review-candidate"` and `publication: "not-implemented"`. Status makes no model calls. The default launcher selects Node; `REDLINE_ENV=bun` selects the packaged TypeScript path without a second review engine.

## Configure and run the installed CLI

Follow [private configuration and credential selection](../get-started/configuration.md). Save your JSON as `~/.config/redline/redline.json`, outside the canonical reviewed repository. The CLI uses that file by default. An explicit `--config <absolute-path>` overrides it without fallback; missing files are not created automatically. Select the model, endpoint, capabilities and reasoning explicitly. Only `bindings` and `roles` are required at the root. Omitted defaultable sections and nested fields use the [documented defaults](../guides/models-and-budgets.md#size-the-run-budget-for-the-target). Unknown settings, invalid overrides and repository-owned configuration fail before model disclosure. The installed command does not discover ambient SDK credentials. For models that wrap portable JSON in Markdown fences, select supported [native JSON-object output](../guides/models-and-budgets.md#select-native-json-object-output) explicitly instead of expecting fence removal. Size the [run budget](../guides/models-and-budgets.md#size-the-run-budget-for-the-target) for all selected files, tool continuations and retries before authorizing a paid run.

Before the next command, approve sending captured source to the selected model and any configured MCPs. Real model calls can incur charges. Bare local execution is unsandboxed, and configured tools can access files, commands and networks. Installation is not disclosure approval.

Use the same absolute repository, configuration and new output paths described in the [first-review guide](../get-started/first-review.md):

```sh
"$candidate/node_modules/.bin/redline" review \
  --repository /absolute/path/to/repository \
  --base HEAD~1 --head HEAD --comparison direct \
  --output "$HOME/.local/state/redline/reviews/installed-first-review"
```

The output parent must exist. This example uses the default private `redline.json`. Containers with configuration mounted elsewhere must still pass the matching in-container `--config` path. `redline-review` accepts the same arguments without the `review` subcommand. Use `REDLINE_ENV=bun` before either executable to select Bun. Both paths preserve the same reasoning, credential selection, immutable capture, bounds and artifact checks.

The newly packed CLI prints a compact outcome/coverage summary, findings with supplied fix samples, grouped recorded limitation reasons and a `Reports` footer. It does not list every clean, omitted or excluded file by default. Add `--verbose` when starting a review to display omitted/excluded inventories, per-file omission reasons and full model notes in the terminal; the flag does not change review execution or results. The saved Markdown always retains those details, so do not rerun paid work just to expand a previous report. Read `reviews/review.json` and `reviews/review.md` under the output directory. Exit `0` means execution completed, not that the verdict is mergeable. A validated defect can produce a blocked verdict and exit `0`. Missing required coverage, invalid evidence, exhausted budgets and output failures exit `1`; invalid arguments/configuration exit `2`; cancellation exits `130`. See [artifact and recovery details](../guides/results.md).

Add opt-in `--progress` to either CLI executable for live phases on stderr. The final report stays on stdout. Interactive stderr uses a two-row Ora block: a spinner naming an actually active file, including an additional-active count when needed, and a bounded queued/completed status strip below it. Chalk colors clean, finding-bearing and omitted outcomes. There is no scrolling file feed. Redirected stderr or `TERM=dumb` uses plain lifecycle lines without per-file messages or animation. `NO_COLOR` disables colors while retaining interactive animation. Final TTY reports use colored status badges, headings and totals. This is separate from `--verbose` and does not change model calls, results or forge output. See [live CLI progress](../get-started/first-review.md).

## Docker prerequisites and limits

The tested platform is Linux amd64 on a Linux Docker Engine. Other architectures, Docker Desktop, rootless engines and alternate runtime users are untested. The image uses the pinned Node 24 Debian slim base, Git and CA certificates. The current definition contains compiled application modules, production dependencies, launchers and v13/v14 prompts, not Bun, project tests, acceptance fixtures or archives.

Docker packages the existing trusted `profile: "local"` configuration. It does not enable `profile: "docker"` or an isolated untrusted-CI profile. The local warning remains conservative inside the image. Container mounts and networking limit access, but do not protect against a hostile host/kernel or authorize configured tools.

For mounted reviews:

- Use a self-contained repository with the required history available. No history is fetched. A linked worktree whose Git directory is outside the mount needs a separately approved mount arrangement.
- Mount source and trusted configuration read-only, at separate paths such as `/repository` and `/config`. Mount only the output parent writable, such as `/artifacts`, and choose a new child directory for each run.
- Acceptance ran as UID/GID `1000:1000`. That user must be able to read source/configuration and write the output parent. Do not solve permission errors with privileged mode or a broader host mount.
- Pass only credential references selected by trusted configuration. Do not put credential values in arguments or mount a credential directory. Publication credentials must remain absent.
- Additional MCP executables are not bundled. A stdio executable and its approved files must exist inside the container. A host executable path is not a container path. HTTP MCPs need explicit destination, credential and network approval.
- Do not mount a Docker socket, add a host broker, use host networking, or execute reviewed builds/hooks/scripts. No such access is needed for the acceptance below.

## Run deterministic Docker acceptance

This is the tested end-to-end Docker path, not a live-provider demonstration. Run from an approved contributor checkout on Linux amd64 with Docker Engine, Node, Git and GNU `timeout` available. Obtain approval for the build downloads and these mounts/resource limits before execution. The build downloads the pinned base from Docker Hub, locked packages from npm and Git/CA packages from Debian. It receives no credentials or private configuration.

Choose a new task-owned image tag, or approve replacing an existing candidate tag:

```sh
image=redline:local-candidate
timeout 1200s docker build --platform linux/amd64 \
  --file containers/Dockerfile --tag "$image" .
```

Prepare a disposable repository, synthetic configuration and an output parent outside the checkout. The driver refuses existing fixture subdirectories rather than overwriting them:

```sh
acceptance_root="$(mktemp -d /tmp/redline-acceptance.XXXXXX)"
mise exec -- node containers/acceptance.fixture.mjs prepare "$acceptance_root"
```

Run the following Bash commands in the same shell. Each container has no external network or published ports, a read-only root, no capabilities, bounded resources and a 256 MiB temporary filesystem. Only its artifact mount is persistently writable. Test endpoints bind to container loopback. The read-only test driver starts them and invokes `/opt/redline/bin/redline.mjs`; it is not installed in the image.

```bash
limits=(
  --rm --platform linux/amd64 --user 1000:1000
  --network none --read-only --cap-drop ALL
  --security-opt no-new-privileges
  --memory 1g --cpus 2 --pids-limit 128
  --tmpfs /tmp:rw,noexec,nosuid,size=268435456,mode=1777
)
timeout 120s docker run "${limits[@]}" "$image" status --json
timeout 120s docker run "${limits[@]}" "$image" review --help
(
for scenario in chat responses invalid-evidence credential-response model-budget deadline configuration retain cancel-int cancel-term; do
  timeout 120s docker run "${limits[@]}" \
    --mount "type=bind,src=$PWD/containers/acceptance.fixture.mjs,dst=/acceptance/acceptance.fixture.mjs,readonly" \
    --mount "type=bind,src=$acceptance_root/repository,dst=/repository,readonly" \
    --mount "type=bind,src=$acceptance_root/configuration,dst=/config,readonly" \
    --mount "type=bind,src=$acceptance_root/artifacts,dst=/artifacts" \
    --entrypoint node "$image" /acceptance/acceptance.fixture.mjs run "$scenario" || exit "$?"
done
)
```

Successful scenarios print `kind: "synthetic-container-acceptance"`, the scenario, expected CLI exit, model/tool call counts and `sourceUnchanged: true`. The harness exits nonzero if an expectation fails. Its own success does not turn an expected CLI failure into a completed review. Containers are removed after exit; the image, fixture repository and artifacts remain for inspection.

The happy paths validate a source-backed finding at changed line 3, redact the synthetic MCP credential and report a blocked verdict. Negative cases check invented evidence, a model response containing its own credential, exhausted model calls, the shared deadline, repository-owned configuration, reused output and active-request cancellation. The SDK rejects a response containing its own selected credential before candidate validation; it does not persist that response or treat it as a valid finding.

A real OpenAI/MCP run needs a separate endpoint, credential, source-disclosure, egress and spend plan. Do not remove `--network none` or inherit host credentials merely to make this fixture contact a real provider. No live-provider Docker result is claimed here.

## Evidence and recovery

The historical acceptance candidate used task branch `feat/288-openai-cli-docker`, based on `4aac959511bbc12ebb8fbfcc33a58f37dee08892`, plus the then-uncommitted task changes. These hashes do not identify a build of the current documentation revision. These identities describe local artifacts, not a released version or a committed release revision:

| Item                                        | Observed identity                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------- |
| Production-input manifest, 95 files         | SHA-256 `022f6744816f2f8b7dc581d6834eb638b7c9cc39366595b5e09a75000929c050`         |
| `dragoscirjan-redline-1.2.2.tgz`, 158 files | SHA-256 `dc46ff0fd1a43e0ed33c71c10e7eb894540958a457acd3631efb71a9a0ea517a`         |
| Local image `redline:issue-288-4aac959`     | Image ID `sha256:119c76e6dbb4b0a067abbb2e40cb2d0eb46d6c7bbd49d00dba18c1782b4a3212` |
| Installed runtimes                          | Node 24.21.0 and Bun 1.4.4                                                         |
| Container runtime                           | Linux amd64, Node 24.21.0 and Git 2.39.5                                           |

The production-input fingerprint hashes an ordered JSON manifest of source/build inputs and their SHA-256 values. The actual tarball contains 74 source modules and exactly 74 corresponding compiled modules. Initial checkout packing exposed 55 stale compiled modules from preceding work. The build safeguard now rejects those outputs; the owner approved preserving the stale generated directories outside `dist/` before the clean candidate was packed. No stale code was executed for inspection.

[#288](https://github.com/dragoscirjan/redline/issues/288) covers this candidate slice. Its installed-package suite packs the real allowlist and installs local dependency tarballs offline outside the source checkout. It rejects stale compiled JavaScript without deleting it and exercises Node and Bun with both OpenAI protocols, selected reasoning/credentials, source validation/redaction, the alternate executable, deadlines, cancellation and create-only artifact retention. These are deterministic SDK/MCP loopbacks, not live model quality or billing evidence.

Real Docker build/run acceptance is separate from the ordinary gate's static Docker tests. The image acceptance checks default-entrypoint status/help and the same CLI application under the restrictions above. It does not prove a live external provider, arbitrary MCP installations, security against hostile hosts, GitHub/editor behavior, mixed-SDK acceptance or production readiness.

If a review fails, retain completed JSON/Markdown and inspect coverage, omissions and diagnostics. Correct the missing configuration, capability, source or permission, then choose a new output directory. Existing output is never an instruction to erase a previous run. A partial artifact set or cancellation without final reports is not a complete review. Missing tools and failed downloads are blockers, not reasons to weaken installer policy or container permissions.

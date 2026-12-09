# Run with Docker

Run Redline in a container when you need an explicit container boundary around
the CLI. This guide follows the [next-release scope](../reference/support.md).
It does not assume a current public image tag.

## Identify the image

Use an image supplied for your environment, with its source revision and exact
image ID or immutable digest. Obtain that identity from its maintainer through a
trusted channel. Building or packaging Redline is not a user setup step.

The recorded deterministic acceptance platform is Linux amd64 on a Linux Docker
Engine, running as UID/GID `1000:1000`. Other architectures, Docker Desktop,
rootless engines and alternate users are untested. The image contains Node 24,
Git, CA certificates and the application, not Bun or arbitrary MCP executables.
No real-provider Docker acceptance is claimed.

Load or obtain the supplied image under your local policy. Replace the image ID
below with the maintainer's full identity, then inspect the local image. Do not
infer source identity from a mutable tag:

```sh
image='sha256:REPLACE_WITH_SUPPLIED_IMAGE_ID'
docker image inspect "$image" --format '{{.Id}} {{.Os}}/{{.Architecture}}'
```

Compare the identity with the maintainer's record. Stop on a mismatch. A matching
image is not permission to disclose source or supply credentials.

## Check the entrypoint without a model

The following checks use no external network, credentials or repository mount:

```sh
docker run --rm --pull never --platform linux/amd64 --user 1000:1000 \
  --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 1g --cpus 2 --pids-limit 128 \
  --tmpfs /tmp:rw,noexec,nosuid,size=268435456,mode=1777 \
  "$image" status --json
```

Expect `phase: "local-review"`, `review: "local-git"`,
`docker: "local-review-candidate"` and `publication: "not-implemented"`.
Replacing `status --json` with `review --help` checks available flags without
calling a model. These checks do not prove model connectivity or a complete review.

## Approve mounts, credentials and egress

::: danger Container access is explicit
Docker is a container boundary, not protection against a hostile host/kernel.
Do not add privileged mode, a Docker socket, host networking, a host broker or
broader mounts to make a review work. Configured tools still require approval.
The image uses trusted `profile: "local"`; it does not activate an isolated
untrusted-CI profile. The conservative unsandboxed local warning remains visible.
:::

Before reviewing, arrange all of the following:

- A self-contained repository with required history, mounted read-only at
  `/repository`. A linked worktree with Git metadata outside that mount needs a
  separately approved mount arrangement. No history is fetched.
- Private [model configuration](../get-started/configuration.md), mounted
  read-only at `/config/redline.json`. Its paths and endpoints must make sense
  inside the container. `127.0.0.1` refers to the container, not the host.
- An existing writable output parent mounted at `/artifacts`, with a new child
  for the run. UID/GID `1000:1000` must be able to read source/configuration and
  write this parent. Correct ownership narrowly, not through privilege escalation.
- Only selected credential references. The example uses `REDLINE_MODEL_KEY`
  already set privately in the host environment. `--env REDLINE_MODEL_KEY`
  passes it without putting its value in command arguments. Do not pass an
  entire environment file, mount credential directories or include publication
  credentials.
- An explicitly approved network and destination/egress policy for the selected
  model and any HTTP MCP. A Docker network name alone is not a destination
  allowlist. The network-disabled check above cannot contact an external model.

MCP stdio executables are not bundled. Any approved executable, files and working
directory must exist inside the container. Do not execute reviewed scripts to
supply a missing tool. HTTP MCP access is a separate destination and credential
decision from model export.

## Run a review with the approved access

Only after those decisions, adapt this example. Replace each `/absolute/path`
with its approved host path. Set `network` to an already arranged, approved Docker
network; do not copy the placeholder as if it were configured. The example
configuration must select exactly the key passed here and no additional tools.
`HEAD~1` requires two commits. Choose a new output child name on each attempt.

```sh
network='REPLACE_WITH_APPROVED_NETWORK'
docker run --rm --pull never --platform linux/amd64 --user 1000:1000 \
  --network "$network" --read-only --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 1g --cpus 2 --pids-limit 128 \
  --tmpfs /tmp:rw,noexec,nosuid,size=268435456,mode=1777 \
  --env REDLINE_MODEL_KEY \
  --mount type=bind,src=/absolute/path/to/repository,dst=/repository,readonly \
  --mount type=bind,src=/absolute/path/to/private-config,dst=/config,readonly \
  --mount type=bind,src=/absolute/path/to/output-parent,dst=/artifacts \
  "$image" review --repository /repository \
  --config /config/redline.json \
  --base HEAD~1 --head HEAD --comparison direct \
  --output /artifacts/first-review
```

This action exports source and can incur model charges. Review and approve the
complete command for your environment. The command illustrates access placement;
it is not evidence that an external model has been accepted in Docker.

## Read and retain output

Open `first-review/reviews/review.md` and `review.json` under the mounted host
output parent. The CLI uses the same [exit codes](../reference/cli.md#exit-status)
and [coverage-first interpretation](./results.md) as local execution.
A completed review can contain a blocked verdict. Proposed fixes are unapplied
and unverified.

Retain any partial artifacts after failure. Correct the specific configuration,
permission or service problem and choose a new output directory. Do not broaden
container permissions, erase old runs or treat a no-network fixture result as
live-provider acceptance.

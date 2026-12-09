---
prev: false
next:
  text: Connect a model
  link: /get-started/configuration
---

# Install Redline

Install Redline to review a local Git change and save JSON and Markdown reports.
You need Node.js 24 or later, npm, and Git on `PATH`. The installed launcher uses
Node by default. Bun is optional; recorded acceptance used Bun 1.4.4.

::: warning Next-release documentation
These steps describe the next release of Redline. The published npm package
`@dragoscirjan/redline@1.2.2` does not yet include this local-review runtime.
Installing from npm today will not provide the interface in these guides; the
steps apply once the next release is available. See
[Support](../reference/support.md) for the documented revision and availability.
:::

## Check the prerequisites

These shell examples use a Unix-style terminal. Check the installed tools without
contacting a model:

```sh
node --version
npm --version
git --version
```

## Install the commands on PATH

The normal release installation uses the scoped package `@dragoscirjan/redline`.
The unscoped npm package `redline` is unrelated; do not install it for this tool.
Use your existing writable npm global prefix, outside any repository you will
review. Check its location:

```sh
npm prefix --global
```

Installation can replace an existing `redline` or `redline-review` command in that
prefix and downloads dependencies from npm. Approve both before proceeding.
It does not configure model access. Do not use `sudo`. If the prefix is not
writable by your user, arrange a user-owned npm prefix under your local policy.

For the release that contains the documented runtime, install and select its
commands in the current Unix shell:

```sh
npm install --global @dragoscirjan/redline
export PATH="$(npm prefix --global)/bin:$PATH"
redline status --json
```

Keep that bin directory on PATH in future shells using your normal shell setup.
On Windows, npm global commands live directly in the prefix; add that directory
to your user `Path` instead of its `bin` child.

## Verify the installed runtime

The documented runtime reports `phase: "local-review"`, `review: "local-git"`,
`docker: "local-review-candidate"`, and `publication: "not-implemented"` from
`redline status --json`. Status makes no model calls and reads no review input.
It checks the entrypoint, not provider connectivity or review quality.

If capabilities differ, check which `redline` command your shell resolves and
compare its distribution with the availability notice above. A package version
alone does not establish that the documented capabilities are installed.

All following guides use `redline` on PATH. `redline-review` accepts review
arguments without the `review` subcommand. If you already have the supported Bun
runtime on PATH, `REDLINE_ENV=bun redline status --json` selects the packaged
TypeScript path. It does not install Bun or select a second review engine.

## Next

[Connect a model](./configuration.md) with a private file and an explicit
credential reference. Installation alone does not authorize source export or
paid calls. For container use instead, read [Run with Docker](../guides/docker.md).

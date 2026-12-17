# Redline

Redline reviews local Git changes and saves findings, coverage, and limitations
as JSON and Markdown reports. Configure an approved local or hosted model
endpoint using OpenAI Chat Completions or Responses. The endpoint must support
the protocol and capabilities you select.

This revision is unreleased. The published npm package
`@dragoscirjan/redline@1.2.2` does not include the workflow described here.
See [availability and limits](docs/reference/support.md) before installing.
Automatic pull-request publication and editor integrations are not available.

## Run your first local review

Start with [installation](docs/get-started/index.md),
[private model configuration](docs/get-started/configuration.md), then
[your first review](docs/get-started/first-review.md) and
[the results](docs/guides/results.md).

After installing a distribution that includes this workflow, use:

```sh
redline --help
redline status --json
redline init
```

Help and status make no model calls. `init` guides you through provider and model
selection and creates private configuration. Existing targets are left unchanged.
Use `--config <absolute-path>` to select a different complete configuration file.

A review sends source to the selected model and can incur charges. Approve that
disclosure and any additional tool access first. Bare local tools are unsandboxed.
The guides explain permissions, output locations, exit codes, and recovery.
For container use and its Linux amd64 limits, see [Run with Docker](docs/guides/docker.md).

A completed review can contain findings and a blocked verdict. Missing required
coverage is incomplete, not clean. Proposed fixes are unapplied and unverified;
review and test them before use.

## Developer documentation

Development setup and packaging are separate from user installation. Follow
[CONTRIBUTING.md](CONTRIBUTING.md) and the
[contributor guide](docs/contributing/index.md).

Use the [engineering overview](arch/overview.md),
[local-review walkthrough](arch/walkthroughs/committed.md), or
[engineering catalog](arch/index.md) for implementation details.
The engineering site is separate from the user website. From an approved
contributor checkout, `mise run arch:serve` serves it locally;
`mise run docs` builds both sites. Hosting is not selected.

To validate a contributor change, run `mise run validate` after the approved
setup. See [VALIDATION.md](VALIDATION.md) for the checks, evidence limits, and
required reporting. Passing checks does not authorize publication, merge, or release.

See [Project alternatives](PROJECT_ALTERNATIVES.md) for the owner-selected
open-source projects and commercial services used in product and configuration
comparisons.

Historical designs and diagrams remain labeled records in the
[contributor documentation](docs/contributing/architecture.md). Old configuration
and command examples are not alternatives to the current setup guide.

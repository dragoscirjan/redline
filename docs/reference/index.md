# Reference

Use this section to look up commands, settings and report fields.
For a first successful run, use [Get started](../get-started/index.md); for a task,
use the [guides](../guides/index.md). This reference follows the site's
next-release interface.

## Commands and setup

The [CLI reference](./cli.md) lists commands, required target combinations,
presentation flags and exit status. It distinguishes completed execution from
a mergeability verdict. Paths are absolute, and each review needs a new output
directory outside the reviewed repository.

The [configuration reference](./configuration.md) defines private file selection,
the required model configuration, defaults, capability checks, credentials, MCP and warmup.
Unknown keys and invalid explicit values fail; there is no automatic credential
discovery or repository configuration search.

## Reports and trust

The [artifact reference](./artifacts.md) maps saved paths, versions, aggregate and
file fields, provenance and attempt diagnostics. Use it when reading JSON or
investigating an incomplete review. Source-backed evidence is not independent
semantic verification.

The [security reference](./security.md) describes separate model/tool disclosures,
unsandboxed local access, immutable capture, redaction limits and container
boundaries. Read it before authorizing source export or adding tool permissions.

## Availability

The [support reference](./support.md) separates implemented local behavior from
gated integrations and unverified environments. A declaration or historical
release is not a supported current interface. No page in this reference grants
permission to publish, merge or execute reviewed code.

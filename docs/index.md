---
layout: home
hero:
  name: Redline
  text: Review a Git change
  tagline: Find source-backed defects in local changes. Read findings, coverage and limitations in saved reports.
  actions:
    - theme: brand
      text: Get started
      link: /get-started/
    - theme: alt
      text: Read the results
      link: /guides/results
    - theme: alt
      text: Reference
      link: /reference/
features:
  - title: Choose your changes
    details: Review committed revisions or capture staged, unstaged and eligible untracked files without changing the source checkout.
    link: /guides/select-changes
  - title: Keep control of access
    details: Select a model, credentials and budgets in private configuration. Approve source export and any additional MCP tools.
    link: /reference/security
  - title: Check the result
    details: Open validated JSON and Markdown. Check omissions before findings. Proposed fixes remain unapplied and unverified.
    link: /guides/results
---

<span id="run-a-local-git-review"></span>

## Next-release documentation

These docs describe the next release of Redline. The published npm release
`1.2.2` does not yet include this local-review runtime. See
[installation and availability](./get-started/index.md) for the normal release
setup and [support](./reference/support.md) for the documented revision.

After [model setup](./get-started/configuration.md), a review looks like this.
Replace the repository path; `HEAD~1` requires two available commits. Choose a
new output path with an existing parent outside the repository.

::: warning Source export and cost
This command sends captured source to your selected model and can incur charges.
Approve that disclosure first. Bare local tools are unsandboxed; additional MCP
access needs separate approval. See [security](./reference/security.md).
:::

```sh
redline review \
  --repository /absolute/path/to/repository \
  --base HEAD~1 --head HEAD --comparison direct \
  --output "$HOME/.local/state/redline/reviews/first-review"
```

Open `reviews/review.md` and `reviews/review.json` inside the output directory.
A completed review can still contain findings or omissions. Check
[coverage and omissions](./guides/results.md) before acting on findings.

OpenAI Chat Completions and Responses, supported compatible endpoints,
trusted MCP tools and immutable local Git capture are available. Publication,
editor integrations and other model protocols are not. See the
[support reference](./reference/support.md) for the full boundary.

<details>
<summary>Looking for a section from the former local-review page?</summary>

<span id="prepare-the-checkout-and-approve-disclosure"></span>
[Installation](./get-started/index.md) and [source disclosure](./reference/security.md)
replace the former checkout preparation section.

<span id="create-private-configuration"></span>
[Create private configuration](./get-started/configuration.md).

<span id="select-native-json-object-output"></span>
[Select native JSON-object output](./guides/models-and-budgets.md#select-native-json-object-output).

<span id="size-the-run-budget-for-the-target"></span>
[Size the run budget](./guides/models-and-budgets.md#size-the-run-budget-for-the-target).

<span id="review-committed-revisions"></span>
[Review committed revisions](./get-started/first-review.md).

<span id="review-a-working-tree-snapshot"></span>
[Review a working-tree snapshot](./guides/select-changes.md#working-tree-changes).

<span id="inspect-the-result"></span>
[Inspect the result](./guides/results.md).

<span id="diagnose-a-preflight-rejection"></span>
[Diagnose a preflight rejection](./guides/troubleshooting.md#preflight-rejection).

<span id="verify-without-paid-calls"></span>
[Development validation](./contributing/quality.md) is separate from using Redline.

</details>

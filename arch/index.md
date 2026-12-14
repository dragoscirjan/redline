---
docId: C01
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Engineering documentation

Start with the [Trust and evidence architecture pilot](./hld/inputs.md). It is the first HLD revised around responsibilities, decisions and trade-offs. The remaining pages below are first drafts, not an accepted final document set; they will be revised after the pilot review.

These pages describe the local Git runtime at [`95b4c2d`](https://github.com/dragoscirjan/redline/tree/95b4c2d30a4f1211aff79074358dda4201be4960). [L01 startup and configuration](./lld/startup.md) also includes the configuration commands verified at `94ab8fc`; the review-runtime baseline and diagrams remain pinned to `95b4c2d`. A source link proves the cited implementation, not live-provider quality. Examples are synthetic and unexecuted unless stated otherwise.

The issue #311 change based on `b1b4469` updates H01, H04, L01, L07 and W01
for one configured model across all phases. Those pages keep their baseline
`verified` pins and identify the current change separately in `updatedFor`.
The diagram source pins remain historical evidence.

The issue #322 source candidate, based on `d1d09e8`, updates L01's configuration
boundary for readable quantities and suffix-free public keys. Runtime units,
report fields and diagram topology are unchanged.

## Document catalog

HLD means high-level design: responsibilities and boundaries. LLD means low-level design: callers, data, branches and side effects.

| ID  | Document                                             | Owns                                         |
| --- | ---------------------------------------------------- | -------------------------------------------- |
| O01 | [Local Git review](./overview.md)                    | The implemented system and reading path      |
| H01 | [Application control](./hld/application.md)          | Trust, composition and ownership             |
| H02 | [Trust and evidence architecture](./hld/inputs.md)   | Authority, acceptance and trade-offs; pilot  |
| H03 | [Tools and context](./hld/context.md)                | MCP, warmup and context preparation          |
| H04 | [Review execution](./hld/review.md)                  | Conversations and per-file orchestration     |
| H05 | [Validated results](./hld/results.md)                | Evidence, coverage and presentation          |
| L01 | [Startup and configuration](./lld/startup.md)        | Launcher and trusted input resolution        |
| L02 | [Git capture](./lld/capture.md)                      | Snapshot algorithms and cleanup              |
| L03 | [Eligibility and bundles](./lld/bundle.md)           | Selection and immutable evidence reads       |
| L04 | [Tool connections and dispatch](./lld/tools.md)      | Discovery, routing and transport lifecycle   |
| L05 | [Warmup and indexing](./lld/warmup.md)               | Observations and the review gate             |
| L06 | [Native conversations](./lld/conversation.md)        | Model turns, tools and continuation          |
| L07 | [Per-file review](./lld/file-review.md)              | Attempts, retries and corrections            |
| L08 | [Evidence validation](./lld/validation.md)           | Candidates, impact and remediation           |
| L09 | [Persistence and presentation](./lld/artifacts.md)   | Revalidation, writes and projections         |
| L10 | [Budgets and cancellation](./lld/execution.md)       | Shared allowances and resource lifetime      |
| W01 | [One committed review](./walkthroughs/committed.md)  | End-to-end execution                         |
| W02 | [Working-tree selection](./walkthroughs/worktree.md) | Staged, unstaged and untracked inputs        |
| W03 | [Failure paths](./walkthroughs/failures.md)          | Recovery, omissions and surviving output     |
| R01 | [Terms and contracts](./reference/terms.md)          | Shared vocabulary and types                  |
| R02 | [Prompts and context](./reference/prompts.md)        | Version selection and message assembly       |
| R03 | [Errors](./reference/errors.md)                      | Origins, propagation and recovery            |
| R04 | [Statuses and exits](./reference/statuses.md)        | Outcomes, coverage, verdict and process exit |
| R05 | [Artifact contracts](./reference/artifacts.md)       | Format versions and provenance boundaries    |

## Coverage and ownership

| Question                                        | HLD      | Details  | Trace/reference |
| ----------------------------------------------- | -------- | -------- | --------------- |
| Who selects configuration and credentials?      | H01      | L01      | W01, R01        |
| What Git contents and files are reviewed?       | H02      | L02, L03 | W02             |
| Who connects tools and prepares context?        | H03      | L04, L05 | R02             |
| What does the model receive and call?           | H04      | L06, L07 | W01, R02        |
| Which claims become findings?                   | H05      | L08      | R03             |
| How do retries, deadlines and cleanup interact? | H01, H04 | L07, L10 | W03             |
| What is saved and displayed?                    | H05      | L09      | R04, R05        |

Each LLD links its owning HLD and the next boundary. Shared references own definitions and mappings; other pages link them instead of repeating them.

## Diagram maintenance

The editable Archify specifications are [trust and evidence](https://github.com/dragoscirjan/redline/blob/main/arch/diagrams/trust-evidence.json), [local review](https://github.com/dragoscirjan/redline/blob/main/arch/diagrams/local-review.json), [warmup](https://github.com/dragoscirjan/redline/blob/main/arch/diagrams/warmup.json) and [file recovery](https://github.com/dragoscirjan/redline/blob/main/arch/diagrams/file-review.json). Their source pins verify runtime bytes, not this site's uncommitted content. Keep SVG software notices intact.

From the repository root, with the installed Archify skill and browser available, regenerate the overview:

```sh
node .agents/skills/archify/bin/archify.mjs finalize architecture arch/diagrams/local-review.json .archify/architecture-engineering-20261210-022405/local-review.html --repo-root "$PWD" --quality showcase --json
node .agents/skills/archify/bin/export-svg.mjs .archify/architecture-engineering-20261210-022405/local-review.html arch/public/diagrams/local-review.svg light
node scripts/docs/normalize-diagram-svg.mjs arch/public/diagrams/local-review.svg
```

Use `architecture` with `trust-evidence`, `sequence` with `warmup`, and `lifecycle` with `file-review` for the other specifications; each specification records its output path. Follow the skill's repair/evidence rules when changing a candidate. If tooling is missing, stop rather than install it implicitly. Interactive HTML and receipts stay ignored under `.archify/`; the site ships script-free SVGs. Recheck source relationships and read the export at document width before delivery.

## Site maintenance

From the repository root, use `mise run arch:serve`, `mise run architecture` and `mise run arch:preview`. Development uses port 5174. User documentation remains in `docs/`. Both sites use the existing lockfile; neither is another npm project.

`ENGINEERING_BASE` sets this site's URL base, default `/`. Output and cache stay in `arch/.vitepress/dist/` and `arch/.vitepress/cache/`. `mise run docs` builds both sites. Hosting and deployment are not selected.

Incoming contributor URLs remain compatibility pages. [Historical diagrams](https://github.com/dragoscirjan/redline/blob/main/docs/contributing/architecture.md), [accepted local-review amendments](https://github.com/dragoscirjan/redline/blob/main/docs/contributing/design/local-review-contract.md) and [unimplemented designs](https://github.com/dragoscirjan/redline/blob/main/docs/contributing/design/replay-publication-contract.md) remain separate evidence, not current call graphs.

Root [architecture policy](https://github.com/dragoscirjan/redline/blob/main/ARCHITECTURE.md), [contribution rules](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md) and [validation rules](https://github.com/dragoscirjan/redline/blob/main/VALIDATION.md) remain authoritative.

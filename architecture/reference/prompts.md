---
docId: R02
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Prompts and request context

This page owns prompt assembly details. Prompt source is versioned policy; documentation does not authorize changing it.

## Active version

`loadReviewPolicy` loads `prompts/v14/` in this order:

1. `core-policy.md`
2. `review-phases.md`
3. `native-impact.md`
4. `file-reporting.md`

It joins the texts and computes a SHA-256 digest. `FILE_REVIEW_PROMPT_ID` is `redline-file-review/v14`. The package includes v13 and v14; the loader, not the highest directory or package list, selects v14.

Warmup separately uses `redline-warmup/v1`, built in code.

## Messages and data

| Stage                    | Message contents                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Warmup                   | System diagnostic instructions; configured probe/index tool definitions; native tool results; claims schema     |
| File system message      | Prompt ID, policy text, tool/output guidance, exact-citation guidance and correction schema                     |
| File user message        | Explicitly untrusted JSON: identity, scope, path, diff, captured source, related spans, tool/index capabilities |
| Optional formatting aids | Bounded changed-line citations and captured-text path inventory; omitted rather than displacing required source |
| Native continuation      | Driver-owned prior native history plus new tool result messages                                                 |
| Correction               | Safe checkpoint/native history plus targeted user feedback; tool availability depends on correction kind        |

`buildReviewPrompt` bounds required JSON to 512 KiB. Policy loading separately bounds each part and combined text. Citation inventories are formatting aids, not findings or proof.

The OpenAI driver prepends a schema-format system instruction for portable JSON/native JSON-object output. This is provider serialization after logical prompt assembly. Warmup and review select their own output schemas. Native JSON mode does not replace local validation.

## What is not injected

The active bundle loader leaves instruction/requirements/summary/commit prompt paths undefined. It does not automatically load the reviewed repository's `AGENTS.md` as governing instructions. Reviewed content and tool results cannot select policy, credentials or tools.

Follow [L05](../lld/warmup.md), [L06](../lld/conversation.md), [L07](../lld/file-review.md) and [L08](../lld/validation.md) for response processing.

## Source and checks

- [`src/review/policy.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/policy.ts)
- [`prompts/v14/core-policy.md`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/prompts/v14/core-policy.md)
- [`src/review/generation-schema.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/generation-schema.ts)
- [`src/application/warmup.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup.ts)
- [`src/model-runtime/drivers/openai.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/drivers/openai.ts)
- [`package.json`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/package.json)
- [`src/application/review-prompt.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/review-prompt.integration.test.ts)

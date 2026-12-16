---
name: research
disable-model-invocation: true
description: Research a question, compare alternatives, or investigate feasibility; report verified evidence, uncertainty, and limits.
requires: ["grilling"]
---

# Research

Answer the question with evidence you inspected yourself. A repository or final decision is optional.

1. **Bound the question.** Use the required interview only when scope or criteria are unclear. Look up facts directly instead of dispatching sub-agents unless delegation is authorized.
2. **Follow primary sources.** Trace claims to code, tests, specifications, documentation, or official records. Note dates, versions, and revisions that affect the answer. Keep investigation read-only.
3. **Disconfirm the first lead.** Look for counter-examples, conflicting accounts, edge cases, and source limits alongside supporting evidence. Stop investigating when inspected evidence answers the question or reaches the investigation limit.
4. **Lead with the verdict.** Put the direct answer or comparison first. Back every factual claim with a verifiable source, such as an exact URL, brief quote, or file path with revision and line range. Drop any claim without inspected evidence, or mark the question unresolved. Keep facts, reported claims, inferences, and recommendations separate, explain each inference, and label synthetic examples as illustrative. State every **gap** instead of guessing, and name the next check that would close it.

Answer in chat by default, and confirm the target before writing to a file or tracker. Stop at the findings.

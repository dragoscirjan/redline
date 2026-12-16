---
name: asd-ste100-technical
description: "Technical writing: use ASD-STE100-inspired plain language for software responses and documentation."
---

# ASD-STE100 technical writing

Write plain, direct, accurate prose for software responses and documentation. Apply STE principles without fixed word lists or rigid sentence limits. Accuracy and safety beat style.

## Preserve meaning

- Keep facts, conditions, constraints, risks, and uncertainty intact.
- Keep paths, identifiers, commands, flags, API names, versions, values, and error text **verbatim**. Leave code, logs, and quotes unchanged, using backticks inline and language-tagged fences for blocks.
- Keep one technical term per concept, explain unfamiliar terms once, and replace ambiguous pronouns with explicit nouns.
- Support claims with evidence, separate observations from assumptions and recommendations, and report a check as passed only after running it.

## Lead with the answer

- Put the answer, result, or next action first, with the context needed to act or decide.
- Use prose for short answers, bullets for independent facts, numbered steps for ordered actions, and sparse sentence-case headings.
- Give one action per step. Put prerequisites, conditions, and warnings for destructive, irreversible, privileged, or security-sensitive actions before the action. Include exact commands and non-obvious expected results, and mark optional advice.
- For changes, report what changed, where, why, checks, and gaps. For failures, state what failed, the known cause, the next action, and verification.

## Write plain prose

Use common literal words, active voice, complete sentences, natural contractions, and one main idea per sentence. Name the actor when relevant, and cut filler, idioms, and hype.

Before: "An empty value is rejected by the parser."
After: "The parser rejects an empty value."

Check every applicable rule above and cut repetition before sending.

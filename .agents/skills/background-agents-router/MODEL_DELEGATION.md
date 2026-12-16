# Model delegation

| Tier     | Assignment                                  | Models                                              |
| -------- | ------------------------------------------- | --------------------------------------------------- |
| economy  | Search, extract or summarize                | openai-codex/gpt-6-luna                             |
| standard | Routine edits, documentation or tests       | openai-codex/gpt-6.1-sol                            |
| advanced | Debugging, cross-file refactoring or review | openai-codex/gpt-6.1-sol, openai-codex/gpt6.3-astra |
| expert   | Architecture or high-risk decisions         | openai-codex/gpt6.3-astra                           |

Priority rule: when an assignment matches more than one tier, choose the highest matching tier (bottom-most row).

---
name: coding-with-rules
description: "Language-aware coding: resolve the base workflow, then select rules for the languages and file extensions being changed."
requires: ["coding"]
metadata:
  author: dragoscirjan
  version: "1.0"
  opencode/slash: "true"
---

# Coding with rules

Use this wrapper for language-aware code and toolchain work. The required `coding` skill owns design, security, testing, quality-gate order, duplicate detection, and reporting.

## 1. Match affected contexts

Identify every language touched by the task from files plus project, build, runtime, or interpreter evidence. Include config and toolchain files under their owning language. Load only languages affected by this change, not every language in the repository.

Resolve ambiguous headers and Bash versus POSIX shells from evidence; stop and ask if interpreter evidence conflicts.

## 2. Read matching references in order

Before designing, changing, reviewing, or testing code, read each matching row in order, loading linked prerequisites first and each file once. Stop on a missing prerequisite, cycle, or missing mapped file instead of substituting another language.

| Language or file context                             | References, in order                             |
| ---------------------------------------------------- | ------------------------------------------------ |
| `.js`, JavaScript                                    | [js](references/js.md)                           |
| `.mjs`                                               | [js](references/js.md), [mjs](references/mjs.md) |
| `.cjs`                                               | [js](references/js.md), [cjs](references/cjs.md) |
| `.jsx`                                               | [js](references/js.md), [jsx](references/jsx.md) |
| `.ts`, TypeScript                                    | [ts](references/ts.md)                           |
| `.mts`                                               | [ts](references/ts.md), [mts](references/mts.md) |
| `.cts`                                               | [ts](references/ts.md), [cts](references/cts.md) |
| `.tsx`                                               | [ts](references/ts.md), [tsx](references/tsx.md) |
| `.c`, C headers                                      | [c](references/c.md)                             |
| C++ source, headers, modules                         | [cpp](references/cpp.md)                         |
| `.gd`, Godot GDScript                                | [gdscript](references/gdscript.md)               |
| `.go`, Go                                            | [go](references/go.md)                           |
| `.lua`, Lua                                          | [lua](references/lua.md)                         |
| `.php`, PHP                                          | [php](references/php.md)                         |
| `.py`, Python                                        | [py](references/py.md)                           |
| `.pyi`                                               | [py](references/py.md), [pyi](references/pyi.md) |
| `.rs`, Rust                                          | [rs](references/rs.md)                           |
| POSIX shell                                          | [sh](references/sh.md)                           |
| Bash, including `.sh` with Bash interpreter evidence | [bash](references/bash.md)                       |
| `.swift`, Swift                                      | [swift](references/swift.md)                     |
| `.zig`, Zig                                          | [zig](references/zig.md)                         |

## 3. Apply precedence

Project configuration overrides fallback tool defaults in these references. For an unsupported language, use the base workflow and project conventions, state that no language reference exists, and invent no substitute rules.

Begin code work only once every affected context has its references loaded or its unsupported-language fallback noted.

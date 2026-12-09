---
docId: L01
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Startup and trusted configuration

Owner: [H01 application control](../hld/application.md).

## Calls and decisions

`bin/redline.mjs` calls `runtime.mjs::run`. `REDLINE_ENV` selects Node by default or Bun explicitly. A mismatched running runtime is re-executed without a shell or silent fallback. Node requires version 24+ and compiled `dist/cli/main.js`; Bun uses `src/cli/main.ts`. The launcher removes its selector before passing the environment to `main`.

`main` uses Commander to parse help, status, local review and unavailable RPC. `reviewRequest` validates the explicit target. `loadConfiguration` then:

1. Selects `--config`, or `~/.config/redline/redline.json` using the supported home environment.
2. Requires absolute paths and resolves the reviewed Git root.
3. Rejects configuration inside that repository, unreadable/oversized data and unknown/invalid settings.
4. Applies defaults, validates local OpenAI bindings/capabilities and selected tool configuration.
5. Resolves only referenced environment credentials. Configured stdio executable/cwd must resolve outside reviewed content.

There is no repository configuration discovery or XDG fallback. Never inspect a credential file to infer this interface.

## Handoff and failure

After preflight, the CLI prints the unsandboxed-execution warning, attaches signal handlers and provides `createLocalReviewLayer`. Configuration failures exit 2 before review. Runtime failures exit 1; cancellation exits 130. [R04](../reference/statuses.md) owns the full mapping.

The configuration schema/defaults remain canonical in source and the [user configuration reference](https://github.com/dragoscirjan/redline/blob/main/docs/reference/configuration.md). Next: [capture](./capture.md).

## Source and checks

- [`bin/runtime.mjs`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/bin/runtime.mjs)
- [`src/cli/main.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/cli/main.ts)
- [`src/application/configuration.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/configuration.ts)
- [`src/application/configuration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/configuration.test.ts)

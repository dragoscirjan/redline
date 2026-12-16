# Excalidraw local rendering reference

Use this reference with `@excalidraw/cli` version 0.3.0. Local rendering runs an installed browser headlessly with a temporary profile and needs no login, API key, MCP server, or canvas server.

## Prerequisites and setup

Check installed tools first:

```sh
node --version
excalidraw --version
```

You need Node.js 22 or newer, the official `@excalidraw/cli` 0.3.0 package, and an installed Chrome, Chromium, Edge, or Firefox browser. Never substitute a different package named `excalidraw`. With user approval, install the pinned CLI:

```sh
npm install --global @excalidraw/cli@0.3.0
```

## Commands

All `--out` paths overwrite existing files. Convert a Mermaid file, such as the illustrative [project-structure.mmd](../examples/project-structure.mmd), to scene JSON, then render paired light and dark SVGs with transparent backgrounds:

```sh
excalidraw mermaid <input.mmd> --out <name>.excalidraw
excalidraw render <name>.excalidraw --out <name>.light.svg --theme light --transparent
excalidraw render <name>.excalidraw --out <name>.dark.svg --theme dark --transparent
```

Common `render` flags for SVG:

- `--out <path>` sets the `.svg` output path.
- `--theme <light|dark>` renders the light or dark palette from the same `.excalidraw` scene.
- `--transparent` removes the canvas background so the diagram blends with the page theme. Omit it only when an opaque canvas is requested.
- `--padding <px>` adjusts outer canvas padding around non-frame diagrams.
- `--browser-path <executable>` points the CLI to a browser when auto-detection fails.

## Documentation theme switching

Reuse the target project's existing theme-switching convention first. Otherwise, embed the paired SVGs using the pattern that fits the host platform:

- **VitePress.** Add two CSS rules in `.vitepress/theme/custom.css` (`html.dark .light-only { display: none; }` and `html:not(.dark) .dark-only { display: none; }`) and pair both images so the site's appearance toggle switches them immediately:

```markdown
![Diagram description](/diagrams/example.light.svg){class="light-only"}
![Diagram description](/diagrams/example.dark.svg){class="dark-only"}
```

- **MkDocs Material.** Use the built-in hash fragments so the theme toggle switches images without custom CSS:

```markdown
![Diagram description](diagrams/example.light.svg#only-light)
![Diagram description](diagrams/example.dark.svg#only-dark)
```

- **GitHub Markdown or plain HTML.** Use `<picture>` for OS color-scheme switching, or `#gh-light-mode-only` and `#gh-dark-mode-only` in GitHub Markdown:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="example.dark.svg" />
  <img src="example.light.svg" alt="Diagram description" />
</picture>
```

## Fonts, images, and failures

- **Strict local fonts.** Pass `--fonts-url` pointing to a local copy of `@excalidraw/excalidraw@0.18.1`'s `dist/prod/` folder to prevent network font fetches. Otherwise some CJK fonts download on first use and cache locally.
- **Offline fallback glyphs.** Pass `--fonts-url none` to disable font downloads. Inspect wrapping and label widths after any font warning because fallback glyphs can change text metrics.
- **Inline image assets.** Store images inside the scene data. The local renderer does not fetch external image URLs or website embeds.
- **Render failures.** Treat a missing browser, parse error, nonzero exit, or unreadable output as a **blocker**, keeping the last accepted SVGs intact until the cause is fixed.

## Upstream references

These commands target `@excalidraw/cli` 0.3.0. Check `excalidraw --help` before changing the pinned version.

- [Official CLI and prerequisites](https://github.com/excalidraw/cli/blob/d1e716f1aef2c2417772366b3869bbaee7b385c6/README.md)
- [Local rendering, limits, and fonts](https://github.com/excalidraw/cli/blob/d1e716f1aef2c2417772366b3869bbaee7b385c6/docs/rendering.md)
- [Mermaid conversion](https://github.com/excalidraw/cli/blob/d1e716f1aef2c2417772366b3869bbaee7b385c6/docs/mermaid.md)

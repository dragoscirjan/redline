---
name: excalidraw
disable-model-invocation: true
description: Generate paired light and dark SVG diagrams with local Excalidraw rendering and retain editable scene JSON.
compatibility: Requires Node.js 22 or newer, the official @excalidraw/cli 0.3.0 package, and an installed Chrome, Chromium, Edge, or Firefox.
license: MIT
---

# Excalidraw diagrams

Deliver vector SVG diagrams first, and keep the `.excalidraw` scene JSON as editable source. Export SVG only, never PNG or other raster formats. By default, render a paired `<name>.light.svg` and `<name>.dark.svg` with transparent backgrounds so the diagram adapts to both light and dark documentation themes.

## 1. Scope the view

Identify the question the diagram answers, its audience, and its output path, reusing project conventions and asking only for blocking choices. For a project diagram, trace entry points, modules, and interfaces in code, and label assumptions or illustrative elements. Pick the smallest useful view with grouped components, short labels, and one meaning per arrow.

## 2. Check the local renderer

Read [rendering setup and commands](references/rendering.md) to verify the local CLI, browser, flags, font handling, and documentation theme embedding. Use local `render` and `mermaid` commands only, without cloud uploads or accounts. Obtain explicit user approval before downloading, installing, or upgrading dependencies, including a first `npx` download. If prerequisites are missing and installation is unapproved, stop and report the **blocker**.

## 3. Author or revise the scene

- Start simple new diagrams in Mermaid and convert them with `excalidraw mermaid`. Author native scene JSON directly with stable element IDs when Mermaid cannot express the layout.
- Once a `.excalidraw` file exists, edit its JSON as the **single source of truth** for later revisions. Preserve element IDs, drawing seeds, bindings, embedded images, and unrelated properties, and regenerate from an older Mermaid file only when intentionally replacing prior scene edits.
- Keep the scene beside the SVG outputs unless the project uses another location. Write to candidate files first, preserving prior files until every candidate passes inspection, and confirm before overwriting existing files.

## 4. Render and inspect

Render `<name>.light.svg` with `--theme light --transparent` and `<name>.dark.svg` with `--theme dark --transparent` from the same `.excalidraw` scene, passing diagram content through files or stdin rather than shell-interpolated arguments. Render a single theme or omit `--transparent` only when the user explicitly asks.

Open and visually inspect both SVGs at reading scale. Check readable labels, unclipped text, distinct groups, connected arrows, contrast in both light and dark themes, and agreement with verified code or supplied evidence. Repair the scene JSON and rerender when a check fails, then move accepted files into place within approved scope. Stop and report remaining **blockers** or defects if rendering or inspection cannot finish. A clean CLI exit never proves visual quality. If you cannot view an SVG, mark it `rendered, visually unverified` and state why.

## 5. Deliver and stop

Link `<name>.light.svg` and `<name>.dark.svg` first, using matching theme-switch markup when embedding in documentation, then offer the `.excalidraw` JSON as editable source. State the view's scope, omitted details that change interpretation, assumptions or rendering limits, and the substantive change when revising. Stop at the delivered diagram.

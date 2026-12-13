# dsh-latex-workshop

LaTeX Workshop Plus plugin for DeepSeek Harness (DSH `0.2.0+`).

## Features

- **Full LaTeX-Workshop Plus Compilation**: PDF recipes (`latexmk`, `pdflatex`, `xelatex`, `lualatex`, `bibtex`, `biber`), Magic Comments, default `.output` directory, Docker support, Pandoc/make4ht HTML5 compilation with preamble sanitization & PDF-to-PNG figure conversion, and parallel HTML+PDF builds.
- **Dual-Surface DSH UI**:
  - **Conversation View Tab (`LaTeX`)**: Full-canvas workbench beside `对话 | 轨迹 | 话题 | 画廊` with collapsible project rail (Files, Outline, Recipes, Symbols/Snippets, Problems), multi-file tabs, flexible 1/2/3-pane views (`LaTeX` / `HTML` / `PDF` / `LaTeX+PDF` / `LaTeX+HTML` / `HTML+PDF` / `3-Pane`), and bottom log/diagnostics/tools drawer.
  - **Right Sidebar + Native 「文件」 Tree Integration**: Claims `*.tex`, `*.bib`, `*.cls`, `*.sty`, `*.ltx`, `*.dtx`, `*.rnw` at `priority: 'extension'`. Supports Mode A (native DSH multi-tab editor + one-click split preview) and Mode B (unified workbench tab), with automatic root-file resolution (`%! TeX root`, `\subfiles`, `\documentclass`) and Agent external-edit conflict protection.
- **Live SyncTeX & Bilingual Translation**: Scroll-preserving PDF.js hot reload, Light/Dark/Sepia themes, bidirectional SyncTeX (`Ctrl/Cmd+Click`), inline HTML translation, and SyncTeX-backed PDF translation overlay with Google / Microsoft / AI / DSH-LLM + automatic fallback.
- **Visual 7-Tab Settings Center**: One-click presets, live toolchain health check, visual Recipe builder, translation connection test, secure DSH Credentials storage, and VS Code `settings.json` one-click import/export.
- **Native Agent Tools**: `latex_build`, `latex_diagnostics`, `latex_outline`, `latex_wordcount`, `latex_clean`, `latex_checkcites`.

## Command arguments

Gray italic hints such as `options` and `name` are editor decorations, not saved text. Pick a file or type a path in `\includegraphics[]{}` to fill the required argument. Tab accepts an open LaTeX suggestion; otherwise Tab and Shift+Tab move between numbered arguments. Type `width=\linewidth` in the options field to add brackets automatically, or leave it empty to omit them. Esc dismisses the hints without removing your input.

## Inline completion

Tab suggestions use the configured DSH model. In English prose the model returns the full first word. The editor inserts only the missing letters and the rest of the sentence. A suffix-only reply must match a unique entry in the built-in academic word list. A same-line gap can end before existing text; TeX math and commands use a separate insertion prompt. Local delimiter checks are not a LaTeX parser.

On a blank line after the last `\includegraphics` in a `figure`, `figure*` or `subfigure`, the editor suggests a missing `\caption{...}` and derives a `\label{fig:...}` from the filename. It checks both sides of the caret within the context window and avoids keys in the project index or current file. The model supplies only the caption text. If the reply is incomplete or unusable, Tab inserts the template with the caret inside `\caption{}`. A missing label alone needs no model call.

While the sparkle is pulsing, the gray text is a preview. The accept controls appear only after the request finishes and the insertion passes validation. Tab accepts the suggestion, Cmd/Ctrl+Right accepts one word, and Esc dismisses it. Failed or canceled streams do not populate the suggestion caches. Oversized suggestions are rejected rather than cut mid-word.

## Build & Test

```sh
pnpm install --ignore-workspace
pnpm run typecheck
pnpm run build
pnpm run test
```

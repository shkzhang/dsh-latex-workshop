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

## Build & Test

```sh
pnpm install --ignore-workspace
pnpm run typecheck
pnpm run build
pnpm run test
```

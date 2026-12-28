# DSH LaTeX Workshop · Full Usage & Technical Reference

> **[简体中文](README.zh.md)** · **[English](README.md)** · **[Back to README](../README.en.md)** · **[Release & Site Guide (ZH)](publishing.zh.md)**

**DSH LaTeX Workshop** is an AI-native, full-featured academic writing and LaTeX publishing plugin for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness). It brings a multi-file academic workbench, fast local TeX Live / Pandoc compilation, live PDF.js & HTML5 preview, 3-way SyncTeX, math-preserving bilingual translation, smart completion (virtual argument hints + bundled ECDICT + AI Tab ghost text), bidirectional AI–author review annotations, whole-paper version diffing, and 18 native DSH Agent tools into one cohesive workspace.

---

## Table of Contents

1. [Installation & Upgrades](#install)
2. [Local TeX Toolchain Setup](#toolchain)
3. [Dual-Surface Workbench & 3-Pane Preview](#workbench)
4. [3-Way SyncTeX & Bilingual Academic Translation](#sync-translate)
5. [Smart Completion System (LaTeX / Dictionary / AI)](#completion)
6. [Bidirectional Review Annotations & Whole-Paper History Diff](#collab-history)
7. [18 Native DSH Agent Tools](#agent-tools)
8. [6-Tab Visual Settings Center](#settings)
9. [Architecture & Local Development](#architecture)

---

<a id="install"></a>
## 1. Installation & Upgrades

Requires Node.js `>= 22` and DeepSeek Harness `0.2.0 – 0.4.x` (`0.2.2-rc.5+` / `0.3.x` / `0.4.x` recommended for full integration).

### 1.1 Install via DSH CLI (Recommended)

```sh
dsh plugin add dsh-latex-workshop
# Or target a specific profile (e.g. web):
dsh plugin --profile web add dsh-latex-workshop
```

### 1.2 Install in DeepSeek Harness Desktop UI

Open **DeepSeek Harness Desktop → Plugins → Add plugin**, enter `dsh-latex-workshop`, install and enable it, then quit (`Cmd + Q` / `Ctrl + Q`) and reopen Desktop so both host routes and client bundles activate cleanly.

### 1.3 Offline Tarball (GitHub Releases)

Download `dsh-latex-workshop-<version>.tgz` from [GitHub Releases](https://github.com/shkzhang/dsh-latex-workshop/releases) and install locally:

```sh
dsh plugin add ./dsh-latex-workshop-<version>.tgz
```

---

<a id="toolchain"></a>
## 2. Local TeX Toolchain Setup

The plugin automatically discovers system `PATH` and common macOS / Linux / Windows TeX distributions, and lets you configure custom `latex.env.path` entries with live one-click health checks inside **Settings → LaTeX Workshop → General**.

| Tool | Role | Recommended Install |
| --- | --- | --- |
| **TeX Live / MacTeX / MiKTeX** (`latexmk`, `pdflatex`, `xelatex`, `lualatex`, `bibtex`, `biber`) | Core PDF build engines | macOS: `brew install --cask mactex` or `basictex`; Linux: `apt install texlive-full` / `latexmk`; Windows: TeX Live or MiKTeX |
| **SyncTeX** (`synctex`) | Exact coordinate mapping between `.tex` and `.pdf` | Bundled with TeX Live / MacTeX |
| **Pandoc** (`pandoc`) or `make4ht` | Real-time LaTeX → HTML5 compilation & bilingual reading | macOS: `brew install pandoc`; Linux/Windows: [pandoc.org](https://pandoc.org) |
| **TeXcount / ChkTeX / latexindent** (optional) | Word counting, static linting, and formatting | Included in full TeX Live installations |

---

<a id="workbench"></a>
## 3. Dual-Surface Workbench & 3-Pane Preview

### 3.1 Full-Canvas Conversation Tab (`LaTeX`)

Mounted alongside DSH's native `Chat | Trace | Topic | Gallery` views, the full-canvas workbench collapses the bottom chat composer by default to maximize writing space, while showing live Agent run status and elapsed time in a compact bottom-right floating orb:

- **Split Project Sidebar**: Top section hosts a stable project file tree anchored to the paper root (drag-to-move, file upload, create file/folder, rename, copy/paste, delete, inline image/PDF inspection, one-click `\includegraphics` insertion, and reveal in Finder/Explorer). Bottom section hosts resizable tools (numbered Outline, Recipes, Math Symbols, and Problems).
- **Seam Toggle & Persisted State**: Includes a sidebar seam collapse/expand toggle handle, smooth drag-to-resize splitters between any adjacent panes, and automatic persistence of open tabs, cursor lines, scroll offsets, PDF page numbers, and zoom levels per conversation.
- **Independent 3-Pane Toggles**: Toggle `LaTeX`, `HTML`, and `PDF` independently (always keeping at least one active) for single, split, or 3-pane live preview.
- **Project Search & TODO Scanner**: Full-project search & replace (case-sensitive, regex, whole-word) plus `% TODO / FIXME / NOTE` and `\todo{}` comment scanning with inline color-coded editor badges.
- **Native Quote Bridge**: Selecting or double-clicking text in LaTeX, HTML, or PDF pops a quick bar to quote directly into the main composer or side chat as clickable DSH reference chips.

### 3.2 Native Right Sidebar & Files Tree Integration

Registers `*.tex`, `*.ltx`, `*.bib`, `*.cls`, `*.sty`, `*.dtx`, and `*.rnw` at `priority: 'extension'`. Clicking any LaTeX-family file in DSH's built-in **Files** tree opens it inside the shared CodeMirror 6 editor with zero duplicate memory footprint and automatic idle resource reclamation.

---

<a id="sync-translate"></a>
## 4. 3-Way SyncTeX & Bilingual Academic Translation

### 4.1 3-Way Bidirectional Sync (`LaTeX ↔ HTML ↔ PDF`)

- Supports configurable `Ctrl/Cmd + Click` or `Double-Click` sync gestures (independent or shared between editor and previews).
- Triggering sync in any view automatically synchronizes every other active preview pane:
  - **LaTeX → HTML + PDF**: Forward SyncTeX highlights the exact PDF bounding box and scrolls HTML to the matching section/paragraph.
  - **PDF → LaTeX + HTML**: Backward SyncTeX jumps to the exact source `.tex` file and line and updates HTML.
  - **HTML → LaTeX + PDF**: Maps heading/label/text anchors to source lines and triggers forward PDF sync.

### 4.2 Math-Preserving Bilingual Translation (HTML & PDF)

- **4 Built-In Engines + Automatic Fallback**: Google, Microsoft Azure, OpenAI-compatible AI, and direct **DSH LLM** reuse, with automatic fallback on rate limits or network errors and `0600` / DSH Credentials key storage.
- **Viewport-First Progressive HTML Translation**: Translates paragraphs currently inside the user's viewport first with per-block loading indicators and native KaTeX rendering for inline/display math.
- **PDF Selection/Click Translation Popover**: Uses backward SyncTeX to extract the underlying LaTeX block, protects formulas and citations during translation, renders math via KaTeX, and supports pinning the popover open.
- **Adaptive Preview Theme**: Defaults to `auto` (tracks DSH Light/Dark mode seamlessly), with manual Light, Dark, and Sepia overrides.

---

<a id="completion"></a>
## 5. Smart Completion System (LaTeX / Dictionary / AI)

### 5.1 LaTeX Intellisense & Virtual Argument Hints

- Zero-latency popups on `\`, `{`, `,`, and `/` for commands, environments, packages, `\label` refs, `.bib` citations, and project file paths (`\includegraphics` prioritizes images & PDFs).
- **Non-Intrusive Virtual Argument Hints**: Selecting parameterized templates such as `\includegraphics[]{}` or `\cite[]{}` renders gray italic `options` / `name` decorations that never enter the saved document or undo history.
- **Fluid Field Navigation**: `Tab` accepts an open LaTeX menu or jumps to the next numbered argument; `Shift+Tab` moves back; `Esc` closes the menu and dismisses hints in one stroke. Typing inside an optional slot automatically inserts `[...]`, and clearing it removes the brackets cleanly in a single undo step.

### 5.2 English Word Completion (Bundled ECDICT + Frequency/Frecency + Optional AI)

- **Zero-Download Offline Core Dictionary**: Bundles a compressed MIT-licensed **ECDICT Core Frequency Edition** (58,199 words, 3.6 MB) with IPA phonetics, Chinese/English definitions, corpus frequency ranks, and Oxford/CET/IELTS/TOEFL/GRE tags. Optionally download the **Full Extended Edition** (up to 450k rare & specialized terms) in Settings and restore the bundled core anytime.
- **Corpus Frequency + User Recent Frecency Ranking**: Promotes words you recently use most frequently (7-day half-life decay, persisted across restarts), followed strictly by real ECDICT corpus frequency (`frq` + `bnc`).
- **Optional AI Word Completion Mode**: Switch source to **AI** for context-aware and typo-tolerant word suggestions with its own dedicated DSH model setting and dual-layer (client + host) context & prefix caching.

### 5.3 AI Contextual Tab Ghost-Text Completion

- Disabled by default; enable in **Settings → Editor** and pick any configured DSH model.
- **Streamed Preview with Strict Acceptance Gating**: Displays a compact pulsing sparkle indicator near the caret while streaming; `Tab` acceptance (`Cmd/Ctrl + →` word-by-word, `Esc` dismiss) unlocks only after validation passes (mid-word prefix alignment, sentence boundary, and anti-repetition checks).
- **Figure Environment Awareness**: On a blank line after `\includegraphics` inside `figure` / `figure*` / `subfigure`, suggests a contextual `\caption{...}` paired with a deduplicated `\label{fig:...}` derived from the image filename.
- **Context Cache & Zero Re-Prediction on Matching Input**: Client + host context caches reuse prior predictions at 0 ms, and typing characters matching active ghost text (including finishing the final character) suppresses redundant API calls until new text is entered.

---

<a id="collab-history"></a>
## 6. Bidirectional Review Annotations & Whole-Paper History Diff

### 6.1 Bidirectional Review Annotations

- Both authors (from LaTeX / PDF / HTML) and AI Agents (via `latex_add_annotation`) can attach categorized comments (`comment`, `suggestion`, `issue`, `todo`) to exact line ranges.
- Open annotations display gutter indicators with hover popovers; clicking an annotated line scrolls the sidebar list straight to that note; resolving a note automatically clears editor highlights.

### 6.2 Whole-Paper History Snapshots & LCS Diff

- Stored outside your manuscript in `~/.dsh/dsh-latex-workshop/history/` with content-addressed blobs — **never polluting your paper folder or Git repo**.
- Smart checkpoint throttling avoids version spam during frequent auto-saves while capturing meaningful edit deltas, manual named checkpoints, and pre-AI-edit snapshots across all `.tex`, `.bib`, and figure files.
- Interactive modal offers changed-file filtering, line-by-line LCS diffing, inline source comparison, and one-click backup-protected restore.

---

<a id="agent-tools"></a>
## 7. 18 Native DSH Agent Tools

When `dsh.agentTools.enabled` is on (default), Agents inside DSH conversations can call these structured tools directly:

| Category | Tool Name | Capability |
| --- | --- | --- |
| **Build & Diagnostics** | `latex_build` | Compile PDF, HTML, or parallel targets with structured status, output paths, and parsed diagnostics |
| | `latex_diagnostics` | Inspect structured LaTeX / BibTeX / ChkTeX errors and warnings |
| | `latex_read_log` | Read recent build log tails for deep troubleshooting |
| | `latex_clean` | Clean auxiliary build artifacts (`.aux`, `.bbl`, `.fls`, etc.) |
| **Structure & Metrics** | `latex_project_info` | Discover root `.tex`, paper directory, file inventory, and build state |
| | `latex_set_root` | Persist and synchronize the workspace's main `.tex` file, root lock, and paper directory |
| | `latex_outline` | Parse hierarchical sections, figures, tables, and labels |
| | `latex_wordcount` | Run TeXcount for body, header, caption, and math word counts |
| | `latex_checkcites` | Detect unused bibliography entries and undefined `\cite{}` keys |
| **Navigation & Sync** | `latex_synctex` | Run forward (`tex → pdf`) or backward (`pdf → tex`) SyncTeX lookups |
| | `latex_navigate_highlight` | Auto-switch to the `LaTeX` tab and pulse-highlight a target line range |
| **Review Annotations** | `latex_add_annotation` | Attach AI review notes/suggestions to exact manuscript lines |
| | `latex_list_annotations` | List open or resolved annotations filtered by file/author/status |
| | `latex_resolve_annotation` | Mark an annotation resolved with an optional resolution note |
| | `latex_delete_annotation` | Delete an annotation by ID |
| **Version History** | `latex_history` | List whole-paper snapshots and disk usage statistics |
| | `latex_diff` | Compute line-level diffs between any two snapshots or current files |
| | `latex_checkpoint` | Save a labeled whole-paper safety checkpoint before major edits |

Ask the Agent to switch the main file (for example, `paper/ICML/main.tex`). `latex_set_root` and the workbench root selector share the workspace binding saved in `.dsh-latex.json`, and `latex_project_info` reads the current binding. Set `root_file` to `null` to resume automatic root detection, or `paper_dir` to an empty string to follow the root file's directory. Open workbenches receive binding updates immediately.

All 18 tools return structured data and text content blocks to DSH. Results omit unset optional fields, such as the PDF modification time before the first build.

---

<a id="settings"></a>
## 8. 6-Tab Visual Settings Center

Available under **DeepSeek Harness → Settings → LaTeX Workshop**, with instant auto-save and immediate live sync across active and idle workspaces:

1. **General**: One-click academic presets (XeLaTeX CJK, PDFLaTeX CCF/arXiv, HTML+PDF Parallel, LuaLaTeX), paper subdirectory, live toolchain health check, custom `PATH`, Agent tools toggle, and composer auto-hide on send.
2. **Compile**: Default recipe, auto-build triggers, `.output` directory, visual recipe editor, Pandoc/make4ht HTML compiler, and Docker build options.
3. **Preview**: Adaptive `auto` / Light / Dark / Sepia themes, SyncTeX keybinding (`Ctrl/Cmd+Click` or `Double-Click`), and auto-sync options.
4. **Translate**: Primary engine (Google / Microsoft / OpenAI-compatible AI / DSH LLM), automatic fallback engine, language pair, and one-click connection testing.
5. **Editor**: Font size, preset/custom font family with live preview, word wrap, VS Code-style auto-save delay, LaTeX Intellisense, English word completion (Bundled ECDICT / Full Extended download / dedicated AI model), and Tab AI ghost completion model & debounce delay.
6. **Lint**: ChkTeX / LaCheck linting, duplicate `\label` checks, and `latexindent` / `tex-fmt` formatting.

---

<a id="architecture"></a>
## 9. Architecture & Local Development

`dsh-latex-workshop` strictly respects DeepSeek Harness plugin extension seams without touching DSH core:

```text
dsh-latex-workshop/
├── src/
│   ├── index.ts                  # Host entry: Cordis composition, DSH LLM bridge, Agent tools
│   ├── host/                     # Same-origin HTTP/WS routes, PDF.js/HTML preview server, config store
│   ├── engine/                   # Headless LaTeX engine: build, lint, SyncTeX, translation, history diff, ECDICT
│   ├── client/                   # React + CodeMirror 6 UI (Workbench, Editor, Settings Center)
│   └── shared/                   # Shared types, defaults, route constants, inline context classifier
├── assets/
│   ├── data/                     # LaTeX command/package/symbol catalogs + bundled 3.6MB ECDICT index
│   ├── pdfjs/ & viewer/          # Mozilla PDF.js 5.4.394 same-origin interactive viewer
│   └── katex/                    # KaTeX 0.16.47 math renderer
├── tests/                        # Vitest unit suites & real TeX Live + Pandoc end-to-end tests
├── docs/                         # Full bilingual documentation & release guide
└── site/                         # Static bilingual GitHub Pages showcase website
```

Local development commands:

```sh
pnpm install --ignore-workspace
pnpm run typecheck
pnpm run build
pnpm run test
```

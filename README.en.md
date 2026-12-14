<div align="center">

<img src="assets/latex-workshop-color.svg" width="84" height="84" alt="DSH LaTeX Workshop" />

# DSH LaTeX Workshop

### **Write papers where AI lives. Full-stack AI-native LaTeX publishing inside DeepSeek Harness.**

Bring an **Overleaf-grade multi-file LaTeX workbench, 3-way SyncTeX live preview, math-preserving bilingual translation, AI Tab ghost text + 58k academic dictionary, bidirectional annotations, whole-paper version diff, and 18 native Agent tools** straight into DeepSeek Harness.

<p>
  <a href="README.md">简体中文</a> ·
  <strong>English</strong> ·
  <a href="https://shkzhang.github.io/dsh-latex-workshop/en.html">Website</a> ·
  <a href="docs/README.md">Full Docs</a>
</p>

<p>
  <a href="https://www.npmjs.com/package/dsh-latex-workshop"><img src="https://img.shields.io/npm/v/dsh-latex-workshop?style=flat-square&color=6366f1&label=npm" alt="npm version" /></a>
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-Plugin-6366f1?style=flat-square" alt="DeepSeek Harness Plugin" />
  <img src="https://img.shields.io/badge/Agent%20Tools-18%20Built--in-10b981?style=flat-square" alt="18 Native Agent Tools" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" /></a>
</p>

<br />

<img src="assets/showcase/demo-tour.gif" alt="DSH LaTeX Workshop tour — Overleaf-style workbench, 3-pane sync, AI completion and inline notes, whole-paper LCS diff, and 6-tab visual settings" width="100%" />

</div>

<br />

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>📝 Overleaf-Grade Workbench &amp; Native Files Integration</h3>
      <p>Stable project tree, numbered outline, project-wide search &amp; replace, TODO tracker, command recipes, and LaTeX symbol palette. Natively claims <code>.tex / .bib / .cls / .sty</code> across both the full-canvas <code>LaTeX</code> conversation tab and the right sidebar with live synced state.</p>
    </td>
    <td width="50%" valign="top">
      <h3>🔄 3-Way SyncTeX &amp; Math-Preserving Bilingual Reading</h3>
      <p>Switch seamlessly between single, split, and <strong>LaTeX + Pandoc HTML5 + PDF.js</strong> 3-pane views with configurable double-click or <code>⌘/Ctrl+Click</code> bidirectional SyncTeX. Inline HTML and PDF translation overlays render KaTeX formulas natively and prioritize the active viewport.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>⚡ 3-Tier Smart Completion: Args + Dictionary + AI Tab</h3>
      <p>Instant LaTeX macro, environment, citation, and path completion with non-intrusive virtual argument hints (<code>Tab / Shift+Tab</code> navigation); bundled <strong>58,199-word ECDICT</strong> frequency-ranked academic dictionary; optional <strong>AI Tab ghost text</strong> with figure <code>\caption</code> &amp; <code>\label</code> suggestions.</p>
    </td>
    <td width="50%" valign="top">
      <h3>🤖 18 Native Agent Tools, Inline Notes &amp; Whole-Paper Diff</h3>
      <p>Let your AI compile, parse diagnostics, count words, audit citations, jump-highlight lines, and leave inline notes alongside you. Throttled whole-paper snapshots (including figures) with named semantic tags, changed-files filtering, and line-level LCS diffs.</p>
    </td>
  </tr>
</table>

<br />

## Core Engines & Capability Matrix

<div align="center">
<table>
  <tr>
    <td align="center" width="108"><img src="assets/icons/texlive.svg" width="40" height="40" alt="TeX Live" /><br /><sub><strong>TeX Live</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/pdfjs.svg" width="40" height="40" alt="PDF.js" /><br /><sub><strong>PDF.js</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/pandoc.svg" width="40" height="40" alt="Pandoc HTML5" /><br /><sub><strong>Pandoc</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/synctex.svg" width="40" height="40" alt="3-Way SyncTeX" /><br /><sub><strong>SyncTeX</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/translate.svg" width="40" height="40" alt="Bilingual Translation" /><br /><sub><strong>Translate</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/ai-tab.svg" width="40" height="40" alt="AI Tab Ghost Text" /><br /><sub><strong>AI Tab</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/ecdict.svg" width="40" height="40" alt="ECDICT Dictionary" /><br /><sub><strong>ECDICT</strong></sub></td>
    <td align="center" width="108"><img src="assets/icons/agent.svg" width="40" height="40" alt="18 Native Agent Tools" /><br /><sub><strong>18 Tools</strong></sub></td>
  </tr>
</table>
</div>

---

## Visual Spotlight

### 1. Overleaf-Grade Multi-File Workbench (Dark / Light / Adaptive Themes)
Pinned left project file tree and numbered outline (supporting drag-to-move, rename, create, copy path, and one-click figure insertion), connected multi-file tabs with formatting bar, and a built-in PDF.js viewer with scroll preservation, `Auto` theme adaptation, page jump, and Reveal in Finder.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/showcase/workbench-hero-dark.png" alt="Spotlight: Dark Overleaf-style LaTeX workbench with live PDF.js preview" width="100%" />
      <p align="center"><strong>Dark Immersive Workbench</strong><br /><sub>File tree, numbered outline, CodeMirror 6 editor, and dark PDF preview side by side.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/showcase/workbench-hero-light.png" alt="Spotlight: Light academic paper theme LaTeX workbench" width="100%" />
      <p align="center"><strong>Light Academic Paper Theme</strong><br /><sub>Tracks the host theme in Auto mode, or pins Light / Dark / Sepia independently.</sub></p>
    </td>
  </tr>
</table>

### 2. 3-Pane Synced Reading (`LaTeX + Pandoc HTML5 + PDF`) & Math-Preserving Translation
Open the 3-pane layout to compare LaTeX source, responsive Pandoc/make4ht HTML5, and final typeset PDF simultaneously — vector TikZ figures convert automatically for HTML preview. Selection popovers (pinnable) and full-document bilingual translation preserve KaTeX equations cleanly, backed by DSH-LLM / Google / Microsoft / OpenAI-compatible endpoints with automatic fallback.

<p align="center">
  <img src="assets/showcase/focus-3pane-translate.png" alt="Spotlight: 3-pane LaTeX, Pandoc HTML5, and PDF.js live sync with vector figure rendering" width="96%" />
</p>

### 3. 3-Tier Smart Completion & Bidirectional Inline Notes
- **Virtual Command Arguments**: Gray italic hints (such as `options` and `name`) are editor decorations rather than saved text. Pick a file or type a path inside `\includegraphics[]{}` to fill the required slot; press `Tab` / `Shift+Tab` to navigate fields; typing in the optional field wraps brackets automatically, and `Esc` dismisses hints cleanly.
- **Academic Word Completion**: Bundled **58,199-word ECDICT** core lexicon (3.6 MB, zero-latency offline lookup) ranked by word frequency plus your recent usage, with phonetics, exam tags, and bilingual definitions in the side card — plus one-click full extended dictionary download or AI contextual word completion.
- **AI Tab Ghost Text**: Opt in via Settings with any configured DSH model. A pulsing sparkle previews streaming output, and accept controls appear once validated (`Tab` accepts all, `⌘/Ctrl+Right` accepts one word, `Esc` dismisses). Inside `figure` blocks after `\includegraphics`, it also suggests missing `\caption{...}` and filename-derived `\label{fig:...}` without colliding with existing project keys.
- **Author & AI Bidirectional Notes**: Hover inline `NOTE` gutter badges to peek at notes, sync selection with the notes drawer, and clear highlights automatically once resolved.

<p align="center">
  <img src="assets/showcase/focus-completion-notes.png" alt="Spotlight: Bidirectional author and AI notes, AI Tab ghost text, and ECDICT academic word completion" width="96%" />
</p>

### 4. Whole-Paper Snapshots, Semantic Tags & Line-Level LCS Diff
Instead of flooding history on every auto-save, smart throttling captures **whole-paper snapshots** (covering `.tex`, `.bib`, and figures) whenever meaningful edits accumulate or you add a named semantic tag (e.g., `Refined Routing Equation`, `Camera Ready`). The history modal highlights **Changed Only** files by default with red/green LCS diffs and single-file or full-paper rollback.

<p align="center">
  <img src="assets/showcase/focus-history-diff.png" alt="Spotlight: Whole-paper history timeline, changed-files filter, and LCS red/green diff" width="94%" />
</p>

### 5. Visual 6-Tab Settings Center & VS Code Migration
Skip hand-editing JSON: six organized tabs cover **General & Health Check, Compile Recipes, Preview & SyncTeX, Translation, Editor & Smart Completion, and Diagnostics & Linting**. Inspect 16 local TeX/Pandoc tools with custom `PATH` overrides, and import/export VS Code `settings.json` in one click.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/showcase/focus-settings-general.png" alt="Spotlight: Visual 6-tab settings center with workflow presets and 16-tool live health check" width="100%" />
      <p align="center"><strong>Presets &amp; 16-Tool Live Health Check</strong><br /><sub>Switch academic build presets and diagnose TeX / Pandoc / ChkTeX availability live.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/showcase/focus-settings-ai.png" alt="Spotlight: Editor font, auto-save, bundled ECDICT dictionary, and AI Tab model settings" width="100%" />
      <p align="center"><strong>Dictionary &amp; AI Tab Model Settings</strong><br /><sub>Configure auto-save, bundled/extended ECDICT, word completion source, and AI Tab model.</sub></p>
    </td>
  </tr>
</table>

---

## Quick Start

Requires **DeepSeek Harness `0.2.0+`** and Node.js `>= 22.19`. See [installation & environment setup](docs/README.md#install).

### 1. Install the Plugin

**Option A: Install via DSH CLI (Recommended)**

```sh
dsh plugin add dsh-latex-workshop
# Or target a specific profile (e.g. web):
dsh plugin --profile web add dsh-latex-workshop
```

**Option B: Install in Desktop UI**

In **DeepSeek Harness Desktop**, open **Plugins → Add plugin**, enter `dsh-latex-workshop`, install and enable it (restart Desktop if prompted).

### 2. Verify Your Local TeX Toolchain

- Install **TeX Live** ([MacTeX](https://www.tug.org/mactex/) on macOS, TeX Live or MiKTeX on Windows/Linux) so `latexmk`, `pdflatex` / `xelatex`, and `bibtex` / `biber` are available.
- For **3-pane HTML5 preview**, also install [Pandoc](https://pandoc.org/) (or `make4ht`).
- Open **Settings → General** inside the workbench to run the 16-tool health check; if binaries live outside your default login shell path, configure a custom `PATH` right in Settings.

### 3. Collaborate with AI in Your Paper Workspace

Open any folder containing `.tex` sources in DeepSeek Harness and switch to the **`LaTeX`** conversation tab (or click any `.tex` file in the native **Files** sidebar). Try asking your AI:

> *"Compile the paper, fix all build warnings and undefined citations, tighten the Method derivation, and leave inline notes on every revision."*

---

## Open-Source Attribution & Notice

DSH LaTeX Workshop is an independent open-source plugin for DeepSeek Harness released under the MIT License. It builds on and takes inspiration from outstanding open-source projects, including:

- **[LaTeX-Workshop](https://github.com/James-Yu/LaTeX-Workshop)** (MIT) — Recipe architecture, completion data, and ecosystem inspiration
- **[Mozilla PDF.js](https://github.com/mozilla/pdf.js)** (Apache-2.0) — Embedded high-fidelity PDF rendering and text layer
- **[KaTeX](https://github.com/KaTeX/KaTeX)** (MIT) — Fast math typesetting in translation overlays and HTML views
- **[ECDICT](https://github.com/skywind3000/ECDICT)** (MIT) — Bundled offline English-Chinese academic dictionary and frequency data
- **[CodeMirror 6](https://codemirror.net/)** (MIT) & **unimathsymbols** (LPPL-1.3c+) — Modern source editing and LaTeX math symbol catalog

Full third-party license texts and copyright attributions live in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## Support This Project

<div align="center">
  <a href="https://github.com/shkzhang/dsh-latex-workshop">
    <img src="assets/showcase/star-cta.gif" alt="If DSH LaTeX Workshop helps your writing, give us a Star on GitHub!" width="86%" />
  </a>
</div>

---

## Resources

- 📖 **[Full Usage & Technical Reference](docs/README.md)** — Build recipes, 3-way SyncTeX, 18 native Agent tools, smart completion contracts, inline notes, and architecture
- 🇨🇳 **[简体中文 README](README.md)** · **[完整中文参考](docs/README.zh.md)**
- 🚀 **[Publishing & Ops Guide (ZH)](docs/publishing.zh.md)** — One-command release script, npm OIDC Trusted Publishing, and GitHub Pages setup
- ⚖️ **[Third-Party Notices](THIRD_PARTY_NOTICES.md)** · Released under the **[MIT License](LICENSE)**

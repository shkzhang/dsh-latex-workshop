/**
 * Native DSH Design-System Stylesheet for `dsh-latex-workshop`.
 * Fully bound to official `--dsw-alias-*` & `--dsh-content-font-size` tokens so
 * Light, Dark (`[data-ds-dark-theme]`), DeepSeek, and Claude Style themes harmonize seamlessly.
 */
export const LATEX_WORKSHOP_CSS = `
/* ============================================================================
   1. Full-Viewport LaTeX Tab Layout, Zero Top Gap & Overlay Composer (Zero Double Scrollbar)
   ============================================================================ */
/* Lock outer conversation scrollport so showing/hiding the composer NEVER creates an outer scrollbar */
[data-conversation-scroll]:has([data-dsh-latex-full="true"]) {
  overflow: hidden !important;
  scrollbar-gutter: auto !important;
  margin-right: 0 !important;
}

[data-slot="conversation.session"]:has([data-dsh-latex-full="true"]),
[data-dsh-claude-part~="view-area"]:has([data-dsh-latex-full="true"]) {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  height: 100% !important;
  padding: 0 !important;
  margin: 0 !important;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
}

/* Keep the DSH conversation header height identical across all tabs (对话 | 轨迹 | 话题 | 画廊 | LaTeX)
   so switching tabs never shifts header height or clips the tab pills.
   When a skin (e.g. dsh-claude-style on macOS) lifts view tabs onto Row 1 while leaving
   Row 2 empty, pull [data-conversation-content] upward over ONLY that measured dead space
   without mutating <header> height or [data-dsh-view-tabs-row] layout. */
[data-conversation-content]:has([data-dsh-latex-full="true"]) {
  margin-top: calc(-1 * var(--dsh-lw-header-reclaim, 0px)) !important;
  position: relative !important;
}
[data-conversation-content]:has([data-dsh-latex-full="true"][data-dsh-latex-reclaimed="true"]) {
  z-index: 2 !important;
}
body[data-dsh-claude-style] [data-dsh-latex-reclaim-header="1"],
[data-dsh-latex-reclaim-header="1"] {
  border-bottom-color: transparent !important;
}
[data-dsh-latex-full="true"][data-dsh-latex-reclaimed="true"] .dsh-lw-topbar {
  border-top: 0.5px solid var(--lw-border);
}
[data-dsh-latex-full="true"] .dsh-lw-topbar,
[data-dsh-latex-full="true"] .dsh-lw-topbar * {
  -webkit-app-region: no-drag;
}

/* Hide composer completely when collapsed */
:is([data-phase], [data-conversation-scroll]):has([data-dsh-latex-full="true"][data-dsh-latex-composer="hidden"]) [data-composer-seat],
:is([data-phase], [data-conversation-scroll]):has([data-dsh-latex-full="true"][data-dsh-latex-composer="hidden"]) [data-dsh-claude-part~="composer-seat"] {
  display: none !important;
}

/* Float composer cleanly over the bottom when expanded (zero page scroll, zero layout shift) */
:is([data-phase], [data-conversation-scroll]):has([data-dsh-latex-full="true"][data-dsh-latex-composer="visible"]) [data-composer-seat],
:is([data-phase], [data-conversation-scroll]):has([data-dsh-latex-full="true"][data-dsh-latex-composer="visible"]) [data-dsh-claude-part~="composer-seat"] {
  position: absolute !important;
  left: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  z-index: 24 !important;
  background: linear-gradient(to top, var(--dsw-alias-bg-base, #18181b) 72%, transparent) !important;
  padding-top: 12px !important;
}

/* Hide column width drag handles on the full-canvas LaTeX Tab */
:has([data-dsh-latex-full="true"]) [class*="widthHandle"] {
  display: none !important;
}

/* ============================================================================
   2. Root Workbench Tokens & Ultra-Thin Borderless Theme-Harmonized Scrollbars
   ============================================================================ */
.dsh-lw-root {
  --lw-bg: var(--dsw-alias-bg-base, #ffffff);
  --lw-bg-layer1: var(--dsw-alias-bg-layer-1, #f8fafc);
  --lw-bg-layer2: var(--dsw-alias-bg-layer-2, #f1f5f9);
  --lw-hover: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.1));
  --lw-fg: var(--dsw-alias-label-primary, #111827);
  --lw-fg-secondary: var(--dsw-alias-label-secondary, #6b7280);
  --lw-fg-tertiary: var(--dsw-alias-label-tertiary, #9ca3af);
  --lw-border: var(--dsw-alias-border-l3, rgba(148, 163, 184, 0.2));
  --lw-border-strong: var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.34));
  --lw-accent: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4c6ef5));
  --lw-accent-text: var(--dsw-alias-label-primary-foreground, #ffffff);
  --lw-accent-soft: color-mix(in srgb, var(--lw-accent) 14%, transparent);
  --lw-selection-bg: rgba(76, 110, 245, 0.22);
  --lw-selection-bg-unfocused: rgba(76, 110, 245, 0.14);
  --lw-success: #22c55e;
  --lw-warn: #f59e0b;
  --lw-danger: #ef4444;
  --lw-scroll-thumb: color-mix(in srgb, var(--lw-fg-tertiary) 32%, transparent);
  --lw-scroll-thumb-hover: color-mix(in srgb, var(--lw-fg-secondary) 52%, transparent);

  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  overflow: hidden;
  box-sizing: border-box;
  -webkit-app-region: no-drag;
}

.dsh-lw-root * {
  box-sizing: border-box;
  scrollbar-width: thin;
  scrollbar-color: var(--lw-scroll-thumb) transparent;
}
.dsh-lw-root *::-webkit-scrollbar,
.dsh-lw-settings *::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}
.dsh-lw-root *::-webkit-scrollbar-track,
.dsh-lw-settings *::-webkit-scrollbar-track {
  background: transparent;
  border: none;
}
.dsh-lw-root *::-webkit-scrollbar-thumb,
.dsh-lw-settings *::-webkit-scrollbar-thumb {
  background: var(--lw-scroll-thumb, rgba(148, 163, 184, 0.28));
  border-radius: 999px;
  border: none;
}
.dsh-lw-root *::-webkit-scrollbar-thumb:hover,
.dsh-lw-settings *::-webkit-scrollbar-thumb:hover {
  background: var(--lw-scroll-thumb-hover, rgba(148, 163, 184, 0.5));
}
.dsh-lw-root *::-webkit-scrollbar-corner,
.dsh-lw-settings *::-webkit-scrollbar-corner {
  background: transparent;
}

[data-ds-dark-theme] .dsh-lw-root,
[data-ds-dark-theme] .dsh-lw-settings {
  color-scheme: dark;
}

/* ============================================================================
   3. Unified Single-Row Ultra-Compact Top Bar & Animated Split Compile Button
   ============================================================================ */
.dsh-lw-topbar {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  height: 34px;
  padding: 0 8px 0 6px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
  position: relative;
  z-index: 12;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.dsh-lw-root .dsh-lw-topbar::-webkit-scrollbar {
  display: none !important;
  height: 0 !important;
}

.dsh-lw-inline-tabs {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 4px 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.dsh-lw-root .dsh-lw-inline-tabs::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}

.dsh-lw-root-dot {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: var(--lw-accent);
  flex-shrink: 0;
}

.dsh-lw-select.compact-root {
  height: 24px;
  max-width: 140px;
  padding: 0 18px 0 7px;
  font-size: 11.5px;
}

/* Animated Split Compile Button */
.dsh-lw-compile-split {
  position: relative;
  display: inline-flex;
  align-items: center;
  border-radius: 7px;
  flex-shrink: 0;
}

.dsh-lw-compile-main {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  min-width: 66px;
  padding: 0 10px;
  border: none;
  border-radius: 7px 0 0 7px;
  background: var(--lw-accent);
  color: var(--lw-accent-text);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.24s ease, filter 0.16s ease, transform 0.15s ease;
}
.dsh-lw-compile-main:hover:not(:disabled) { filter: brightness(1.08); }
.dsh-lw-compile-main:disabled { opacity: 0.55; cursor: not-allowed; }
.dsh-lw-compile-main.building {
  background: color-mix(in srgb, var(--lw-accent) 82%, var(--lw-bg-layer2));
}
.dsh-lw-compile-main.success {
  background: #16a34a;
  color: #ffffff;
}
.dsh-lw-compile-main.error {
  background: #dc2626;
  color: #ffffff;
}

.dsh-lw-compile-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 26px;
  border: none;
  border-left: 1px solid color-mix(in srgb, var(--lw-accent-text) 24%, transparent);
  border-radius: 0 7px 7px 0;
  background: var(--lw-accent);
  color: var(--lw-accent-text);
  cursor: pointer;
  transition: filter 0.14s ease, background-color 0.18s ease;
}
.dsh-lw-compile-caret:hover { filter: brightness(1.12); }
.dsh-lw-compile-caret.danger { background: #dc2626; color: #ffffff; }

@keyframes dshLwSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes dshLwPop {
  0% { transform: scale(0.6); opacity: 0.2; }
  65% { transform: scale(1.15); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
.dsh-lw-spin { animation: dshLwSpin 0.9s linear infinite; }
.dsh-lw-pop { animation: dshLwPop 0.28s ease-out both; }

.dsh-lw-popover-menu {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  min-width: 210px;
  max-height: 360px;
  overflow-y: auto;
  padding: 5px;
  border-radius: 10px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer1);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-lw-popover-section {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--lw-fg-tertiary);
  padding: 4px 8px 2px;
}
.dsh-lw-popover-item {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg);
  font-size: 12px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-lw-popover-item:hover { background: var(--lw-hover); }
.dsh-lw-popover-item.active { color: var(--lw-accent); font-weight: 600; }
.dsh-lw-popover-divider {
  height: 0.5px;
  background: var(--lw-border);
  margin: 4px 4px;
}

.dsh-lw-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  min-height: 36px;
  padding: 4px 10px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg);
  flex-shrink: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.dsh-lw-toolbar::-webkit-scrollbar { display: none; }

.dsh-lw-toolbar-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.dsh-lw-divider-v {
  width: 1px;
  height: 14px;
  background: var(--lw-border);
  margin: 0 1px;
  flex-shrink: 0;
}

.dsh-lw-spacer { flex: 1; min-width: 6px; }

.dsh-lw-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  border: 0.5px solid transparent;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.dsh-lw-btn:hover:not(:disabled) {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.dsh-lw-btn.icon-only {
  width: 26px;
  padding: 0;
}
.dsh-lw-btn.subtle {
  background: var(--lw-bg-layer1);
  border-color: var(--lw-border);
  color: var(--lw-fg);
}
.dsh-lw-btn.subtle:hover:not(:disabled) {
  background: var(--lw-hover);
  border-color: var(--lw-border-strong);
}
.dsh-lw-btn.primary {
  background: var(--lw-accent);
  color: var(--lw-accent-text);
  border-color: transparent;
}
.dsh-lw-btn.primary:hover:not(:disabled) {
  filter: brightness(1.08);
  color: var(--lw-accent-text);
}
.dsh-lw-btn.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  border-color: color-mix(in srgb, var(--lw-accent) 32%, transparent);
}
.dsh-lw-btn.danger {
  color: var(--lw-danger);
  border-color: color-mix(in srgb, var(--lw-danger) 35%, transparent);
}

.dsh-lw-select {
  height: 28px;
  padding: 0 24px 0 9px;
  border-radius: 7px;
  border: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  color: var(--lw-fg);
  font-size: 12px;
  font-family: inherit;
  max-width: 220px;
  cursor: pointer;
  outline: none;
  transition: border-color 0.14s ease, background 0.14s ease;
}
.dsh-lw-select:hover, .dsh-lw-select:focus {
  border-color: var(--lw-border-strong);
}

/* Three Independent View Toggle Pills: [LaTeX] [HTML] [PDF] */
.dsh-lw-pane-toggles {
  display: inline-flex;
  align-items: center;
  background: var(--lw-bg-layer2);
  border: 0.5px solid var(--lw-border);
  border-radius: 8px;
  padding: 2px;
  gap: 2px;
}
.dsh-lw-pane-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg-tertiary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.dsh-lw-pane-toggle:hover {
  color: var(--lw-fg-secondary);
}
.dsh-lw-pane-toggle.on {
  background: var(--lw-bg);
  color: var(--lw-fg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
}
.dsh-lw-pane-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--lw-fg-tertiary);
  opacity: 0.45;
  transition: background 0.14s ease, opacity 0.14s ease;
}
.dsh-lw-pane-toggle.on .dsh-lw-pane-dot {
  background: var(--lw-accent);
  opacity: 1;
}

/* ============================================================================
   4. Left Navigation Rail & Native DSH Files-Style Directory Tree
   ============================================================================ */
.dsh-lw-main {
  flex: 1;
  display: flex;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.dsh-lw-rail {
  width: 236px;
  min-width: 170px;
  max-width: 520px;
  flex-shrink: 0;
  background: var(--lw-bg);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.dsh-lw-rail-tabs {
  display: flex;
  padding: 5px 6px;
  gap: 2px;
  border-bottom: 0.5px solid var(--lw-border);
}
.dsh-lw-rail-tabs button {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 3px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 11px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-rail-tabs button:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-rail-tabs button.active {
  background: var(--lw-bg-layer2);
  color: var(--lw-fg);
  font-weight: 600;
}
.dsh-lw-rail-dot {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: var(--lw-danger);
  flex-shrink: 0;
}

.dsh-lw-rail-subhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 10px;
  border-bottom: 0.5px solid var(--lw-border);
  font-size: 11px;
  color: var(--lw-fg-tertiary);
}
.dsh-lw-rail-count {
  font-size: 10.5px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--lw-bg-layer2);
  color: var(--lw-fg-secondary);
}

.dsh-lw-rail-body {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px 6px 14px;
}

/* Overleaf-Style Directory Tree with Vertical Indent Guide Lines */
.dsh-lw-tree {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-lw-tree-branch {
  display: flex;
  flex-direction: column;
}
.dsh-lw-tree-children {
  position: relative;
  margin-left: 14px;
  padding-left: 7px;
  border-left: 1px solid color-mix(in srgb, var(--lw-border-strong) 85%, transparent);
}
.dsh-lw-tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  height: 27px;
  padding: 0 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 12.5px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-tree-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--lw-fg-tertiary);
}
.dsh-lw-tree-row.dir {
  color: var(--lw-fg);
  font-weight: 450;
}
.dsh-lw-tree-row:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-tree-row.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  font-weight: 500;
}
.dsh-lw-outline-root {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-lw-outline-branch {
  display: flex;
  flex-direction: column;
}
.dsh-lw-outline-children {
  margin-left: 12px;
  padding-left: 6px;
  border-left: 1px solid color-mix(in srgb, var(--lw-border-strong) 80%, transparent);
}
.dsh-lw-outline-item {
  padding: 5px 7px !important;
  border-radius: 6px !important;
}
.dsh-lw-tree-icon {
  flex: none;
  color: var(--lw-fg-tertiary);
  transition: color 0.12s ease;
}
.dsh-lw-tree-icon.folder {
  color: var(--lw-fg-secondary);
}
.dsh-lw-tree-icon.folder-open {
  color: var(--lw-accent);
}
.dsh-lw-tree-icon.tex {
  color: color-mix(in srgb, var(--lw-accent) 78%, var(--lw-fg-tertiary));
}
.dsh-lw-tree-icon.bib {
  color: #f59e0b;
}
.dsh-lw-tree-row.active .dsh-lw-tree-icon {
  color: var(--lw-accent);
}
.dsh-lw-tree-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-tree-row .dsh-lw-badge {
  flex-shrink: 0;
  font-size: 10px;
  padding: 1px 5px;
}

.dsh-lw-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--lw-fg);
  font-size: 12px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-lw-list-item:hover { background: var(--lw-hover); }
.dsh-lw-list-item.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  font-weight: 600;
}

.dsh-lw-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: var(--lw-bg-layer2);
  color: var(--lw-fg-secondary);
}
.dsh-lw-badge.root { background: var(--lw-accent-soft); color: var(--lw-accent); }
.dsh-lw-badge.error { background: color-mix(in srgb, var(--lw-danger) 16%, transparent); color: var(--lw-danger); }
.dsh-lw-badge.warn { background: color-mix(in srgb, var(--lw-warn) 16%, transparent); color: var(--lw-warn); }
.dsh-lw-badge.ok { background: color-mix(in srgb, var(--lw-success) 16%, transparent); color: var(--lw-success); }

/* ============================================================================
   5. Workspace Split Panes, File Tabs & Editor
   ============================================================================ */
.dsh-lw-workspace-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.dsh-lw-panes {
  flex: 1;
  display: flex;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.dsh-lw-panes[data-resizing="true"] iframe {
  pointer-events: none;
}

.dsh-lw-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--lw-bg);
}

.dsh-lw-resizer {
  position: relative;
  width: 6px;
  cursor: col-resize;
  background: transparent;
  flex-shrink: 0;
  z-index: 4;
  transition: background 0.15s ease;
}
.dsh-lw-resizer::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 2.5px;
  width: 1px;
  background: var(--lw-border);
  transition: background 0.15s ease, width 0.15s ease, left 0.15s ease;
}
.dsh-lw-resizer:hover,
.dsh-lw-resizer.dragging {
  background: var(--lw-accent-soft);
}
.dsh-lw-resizer:hover::after,
.dsh-lw-resizer.dragging::after {
  left: 2px;
  width: 2px;
  background: var(--lw-accent);
}

.dsh-lw-latex-pane {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--lw-bg);
}

/* Overleaf-Style Connected Top-Rounded File Tab Strip (flows seamlessly into formatting bar) */
.dsh-lw-editor-tabstrip {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 34px;
  padding: 5px 6px 0 8px;
  background: var(--lw-bg-layer2);
  border-bottom: 0.5px solid var(--lw-border);
  flex-shrink: 0;
  position: relative;
  z-index: 3;
}
.dsh-lw-editor-tabs-scroll {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  flex: 1;
  min-width: 0;
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.dsh-lw-root .dsh-lw-editor-tabs-scroll::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}

.dsh-lw-filetab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 29px;
  padding: 0 10px;
  border-radius: 7px 7px 0 0;
  border: 0.5px solid transparent;
  border-bottom: none;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  position: relative;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-filetab:hover:not(.active) {
  background: color-mix(in srgb, var(--lw-bg-layer1) 55%, transparent);
  color: var(--lw-fg);
}
.dsh-lw-filetab.active {
  background: var(--lw-bg-layer1);
  color: var(--lw-fg);
  border-color: var(--lw-border);
  border-bottom: none;
  margin-bottom: -1px;
  padding-bottom: 1px;
  font-weight: 500;
  z-index: 4;
}
.dsh-lw-filetab-name {
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-filetab-close {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.55;
  cursor: pointer;
  padding: 0 2px;
  font-size: 13px;
  line-height: 1;
  border-radius: 4px;
}
.dsh-lw-filetab-close:hover {
  opacity: 1;
  background: var(--lw-hover);
}

/* Editor Shell + Overleaf Formatting Toolbar (seamlessly joined below active tab) */
.dsh-lw-editor-shell {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.dsh-lw-format-bar {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 32px;
  padding: 3px 8px;
  background: var(--lw-bg-layer1);
  border-bottom: 0.5px solid var(--lw-border);
  flex-shrink: 0;
  flex-wrap: wrap;
  overflow: visible;
  position: relative;
  z-index: 4;
}
.dsh-lw-root .dsh-lw-format-bar::-webkit-scrollbar {
  display: none !important;
  height: 0 !important;
}
.dsh-lw-fmt-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lw-fg-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-fmt-btn.wide {
  width: auto;
  padding: 0 5px;
}
.dsh-lw-fmt-btn:hover,
.dsh-lw-fmt-btn.active {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-fmt-sep {
  width: 1px;
  height: 15px;
  margin: 0 4px;
  background: var(--lw-border);
  flex-shrink: 0;
}
.dsh-lw-fmt-spacer {
  flex: 1;
  min-width: 6px;
}
.dsh-lw-fmt-dropdown {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.dsh-lw-fmt-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  min-width: 175px;
  padding: 4px;
  border-radius: 8px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer1);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.24);
  z-index: 90;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-lw-fmt-menu-item {
  border: none;
  background: transparent;
  color: var(--lw-fg);
  font-size: 12px;
  font-family: inherit;
  text-align: left;
  padding: 5px 8px;
  border-radius: 5px;
  cursor: pointer;
}
.dsh-lw-fmt-menu-item:hover {
  background: var(--lw-hover);
}

.dsh-lw-conflict-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  background: color-mix(in srgb, var(--lw-warn) 14%, transparent);
  border-bottom: 0.5px solid color-mix(in srgb, var(--lw-warn) 35%, transparent);
  font-size: 12px;
}

.dsh-lw-editor-wrap {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  position: relative;
  background: var(--lw-bg);
}
.dsh-lw-editor-wrap .cm-editor {
  height: 100%;
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.dsh-lw-editor-wrap .cm-scroller { overflow: auto; }

/* Adaptive CodeMirror Syntax Tokens (Light + Dark) */
.dsh-lw-editor-wrap .cm-tex-comment { color: #64748b; font-style: italic; }
.dsh-lw-editor-wrap .cm-tex-heading { color: #2563eb; font-weight: 600; }
.dsh-lw-editor-wrap .cm-tex-keyword { color: #7c3aed; font-weight: 600; }
.dsh-lw-editor-wrap .cm-tex-atom { color: #0284c7; }
.dsh-lw-editor-wrap .cm-tex-tag { color: #0f766e; }
.dsh-lw-editor-wrap .cm-tex-math { color: #b45309; }
.dsh-lw-editor-wrap .cm-tex-bracket { color: #64748b; }

[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tex-comment { color: #71717a; }
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tex-heading { color: #93c5fd; }
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tex-keyword { color: #c4b5fd; }
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tex-atom { color: #7dd3fc; }
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tex-tag { color: #5eead4; }
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tex-math { color: #fcd34d; }

/* Theme-adaptive CodeMirror 6 selection highlight (overrides CM6's light #d7d4f0 default) */
[data-ds-dark-theme] .dsh-lw-root,
.dark .dsh-lw-root {
  --lw-selection-bg: rgba(96, 134, 255, 0.34);
  --lw-selection-bg-unfocused: rgba(96, 134, 255, 0.2);
}
.dsh-lw-editor-wrap .cm-editor.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground {
  background-color: var(--lw-selection-bg) !important;
}
.dsh-lw-editor-wrap .cm-editor > .cm-scroller > .cm-selectionLayer .cm-selectionBackground {
  background-color: var(--lw-selection-bg-unfocused) !important;
}
.dsh-lw-editor-wrap .cm-selectionMatch {
  background-color: color-mix(in srgb, var(--lw-accent) 18%, transparent) !important;
  border-radius: 2px;
}

/* AI Attention Highlight (stays steady until clicked -> 3 flashes -> auto fade out) */
.dsh-lw-editor-wrap .cm-dsh-attention-line {
  background: color-mix(in srgb, var(--lw-warn) 22%, transparent) !important;
  box-shadow: inset 3px 0 0 var(--lw-warn);
  cursor: pointer;
  transition: background 0.2s ease;
}
.dsh-lw-editor-wrap .cm-dsh-attention-flash {
  animation: dshLwAttentionFlash3 1.05s ease-in-out forwards !important;
}
@keyframes dshLwAttentionFlash3 {
  0%   { background: color-mix(in srgb, var(--lw-warn) 48%, transparent); box-shadow: inset 3px 0 0 var(--lw-warn); }
  16%  { background: color-mix(in srgb, var(--lw-warn) 8%, transparent); }
  33%  { background: color-mix(in srgb, var(--lw-warn) 48%, transparent); }
  50%  { background: color-mix(in srgb, var(--lw-warn) 8%, transparent); }
  66%  { background: color-mix(in srgb, var(--lw-warn) 48%, transparent); }
  85%  { background: color-mix(in srgb, var(--lw-warn) 10%, transparent); }
  100% { background: transparent; box-shadow: none; }
}
.dsh-lw-attention-banner {
  position: absolute;
  top: 8px;
  right: 14px;
  z-index: 25;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: min(440px, calc(100% - 28px));
  padding: 5px 11px;
  border-radius: 999px;
  border: 0.5px solid color-mix(in srgb, var(--lw-warn) 55%, transparent);
  background: color-mix(in srgb, var(--lw-bg-layer1) 92%, var(--lw-warn) 8%);
  color: var(--lw-fg);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(10px);
}
.dsh-lw-attention-banner svg { color: var(--lw-warn); flex-shrink: 0; }
.dsh-lw-attention-msg {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-attention-hint {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--lw-warn);
  font-weight: 600;
}
.dsh-lw-attention-banner.flashing {
  animation: dshLwBannerFade 1.05s ease-out forwards;
}
@keyframes dshLwBannerFade {
  0%, 70% { opacity: 1; }
  100% { opacity: 0; transform: translateY(-4px); }
}

/* Open review annotation subtle line stripe */
.dsh-lw-editor-wrap .cm-dsh-note-line.cm-dsh-note-ai {
  box-shadow: inset 3px 0 0 var(--lw-accent);
  background: color-mix(in srgb, var(--lw-accent) 7%, transparent);
}
.dsh-lw-editor-wrap .cm-dsh-note-line.cm-dsh-note-user {
  box-shadow: inset 3px 0 0 var(--lw-warn);
  background: color-mix(in srgb, var(--lw-warn) 7%, transparent);
}

/* Prominent inline TODO / FIXME / NOTE / \todo highlights in the LaTeX editor */
.dsh-lw-editor-wrap .cm-dsh-todo-line.cm-dsh-todo-line-todo {
  box-shadow: inset 3px 0 0 #f59e0b;
  background: rgba(245, 158, 11, 0.11);
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-line.cm-dsh-todo-line-todo {
  box-shadow: inset 3px 0 0 #fbbf24;
  background: rgba(245, 158, 11, 0.14);
}
.dsh-lw-editor-wrap .cm-dsh-todo-line.cm-dsh-todo-line-fixme {
  box-shadow: inset 3px 0 0 #ef4444;
  background: rgba(239, 68, 68, 0.11);
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-line.cm-dsh-todo-line-fixme {
  box-shadow: inset 3px 0 0 #f87171;
  background: rgba(239, 68, 68, 0.16);
}
.dsh-lw-editor-wrap .cm-dsh-todo-line.cm-dsh-todo-line-note {
  box-shadow: inset 3px 0 0 #10b981;
  background: rgba(16, 185, 129, 0.10);
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-line.cm-dsh-todo-line-note {
  box-shadow: inset 3px 0 0 #34d399;
  background: rgba(16, 185, 129, 0.14);
}

.dsh-lw-editor-wrap .cm-dsh-todo-badge,
.dsh-lw-editor-wrap .cm-dsh-todo-badge * {
  font-weight: 700 !important;
  font-style: normal !important;
  letter-spacing: 0.02em;
}
.dsh-lw-editor-wrap .cm-dsh-todo-badge {
  border-radius: 4px;
  padding: 1px 5px;
  margin: 0 2px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
.dsh-lw-editor-wrap .cm-dsh-todo-badge-todo,
.dsh-lw-editor-wrap .cm-dsh-todo-badge-todo * {
  background: #f59e0b;
  color: #ffffff !important;
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-badge-todo,
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-badge-todo * {
  background: #fbbf24;
  color: #1c1917 !important;
}
.dsh-lw-editor-wrap .cm-dsh-todo-badge-fixme,
.dsh-lw-editor-wrap .cm-dsh-todo-badge-fixme * {
  background: #ef4444;
  color: #ffffff !important;
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-badge-fixme,
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-badge-fixme * {
  background: #f87171;
  color: #1f0a0a !important;
}
.dsh-lw-editor-wrap .cm-dsh-todo-badge-note,
.dsh-lw-editor-wrap .cm-dsh-todo-badge-note * {
  background: #10b981;
  color: #ffffff !important;
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-badge-note,
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-badge-note * {
  background: #34d399;
  color: #052e16 !important;
}

.dsh-lw-editor-wrap .cm-dsh-todo-body,
.dsh-lw-editor-wrap .cm-dsh-todo-body * {
  font-style: normal !important;
  font-weight: 500;
}
.dsh-lw-editor-wrap .cm-dsh-todo-body-todo,
.dsh-lw-editor-wrap .cm-dsh-todo-body-todo * {
  color: #b45309 !important;
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-body-todo,
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-body-todo * {
  color: #fde68a !important;
}
.dsh-lw-editor-wrap .cm-dsh-todo-body-fixme,
.dsh-lw-editor-wrap .cm-dsh-todo-body-fixme * {
  color: #b91c1c !important;
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-body-fixme,
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-body-fixme * {
  color: #fecaca !important;
}
.dsh-lw-editor-wrap .cm-dsh-todo-body-note,
.dsh-lw-editor-wrap .cm-dsh-todo-body-note * {
  color: #047857 !important;
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-body-note,
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-dsh-todo-body-note * {
  color: #a7f3d0 !important;
}

/* Floating annotation hover popover below the left note stripe (viewport-fixed, never clipped) */
.dsh-lw-note-hover-card {
  position: fixed;
  z-index: 10045;
  width: min(328px, calc(100vw - 24px));
  max-height: 240px;
  overflow: hidden;
  padding: 8px 10px;
  border-radius: 9px;
  border: 0.5px solid var(--lw-border-strong);
  background: color-mix(in srgb, var(--lw-bg-layer1) 96%, transparent);
  color: var(--lw-fg);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(12px);
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  animation: dshLwPopIn 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.dsh-lw-note-hover-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-lw-note-hover-item + .dsh-lw-note-hover-item {
  padding-top: 7px;
  border-top: 0.5px solid var(--lw-border);
}
.dsh-lw-note-hover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-lw-note-hover-loc {
  font-size: 10.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--lw-fg-tertiary);
}
.dsh-lw-note-hover-anchor {
  font-size: 11px;
  color: var(--lw-fg-secondary);
  font-style: italic;
  border-left: 2px solid var(--lw-border-strong);
  padding-left: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-note-hover-body {
  font-size: 12px;
  line-height: 1.48;
  color: var(--lw-fg);
  white-space: pre-wrap;
  word-break: break-word;
}

/* Dual-action floating selection bar inside CodeMirror (viewport-fixed above PDF/HTML panes) */
.dsh-lw-quote-bar {
  position: fixed;
  z-index: 10050;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 2px 3px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border-strong);
  background: color-mix(in srgb, var(--lw-bg-layer1) 96%, transparent);
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.24), 0 1px 3px rgba(0, 0, 0, 0.1);
  backdrop-filter: blur(12px);
  animation: dshLwPopIn 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.dsh-lw-quote-bar-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--lw-fg);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-quote-bar-btn:hover {
  background: var(--lw-accent);
  color: var(--lw-accent-text);
}
.dsh-lw-quote-bar-sep {
  width: 1px;
  height: 14px;
  background: var(--lw-border);
}

/* Native DSH file tree icon sizing */
.dsh-lw-native-folder-icon {
  flex-shrink: 0;
  color: var(--dsw-static-amber-400, #f5b027);
}
.dsh-lw-native-file-icon {
  flex-shrink: 0;
}

/* PDF Fit Page / Fit Width floating pill */
.dsh-lw-pdf-fit-bar {
  position: absolute;
  top: 40px;
  right: 14px;
  z-index: 12;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  border: 0.5px solid var(--lw-border-strong);
  background: color-mix(in srgb, var(--lw-bg-layer1) 88%, transparent);
  backdrop-filter: blur(10px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}
.dsh-lw-pdf-fit-btn {
  width: 30px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--lw-fg-secondary);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-pdf-fit-btn:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-pdf-fit-btn.active {
  background: var(--lw-bg-layer2);
  color: var(--lw-fg);
  box-shadow: inset 0 0 0 0.5px var(--lw-border-strong);
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tex-bracket { color: #a1a1aa; }

.dsh-lw-iframe-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  position: relative;
  background: var(--lw-bg);
}
.dsh-lw-iframe-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 36px;
  padding: 0 12px;
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
  background: var(--lw-bg);
  border-bottom: 0.5px solid var(--lw-border);
  flex-shrink: 0;
}
.dsh-lw-iframe {
  flex: 1;
  width: 100%;
  height: 100%;
  border: none;
  background: var(--lw-bg);
}

.dsh-lw-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 28px;
  text-align: center;
  color: var(--lw-fg-secondary);
  background: var(--lw-bg);
}

.dsh-lw-drawer {
  border-top: 0.5px solid var(--lw-border);
  background: var(--lw-bg);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}
.dsh-lw-drawer-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
  cursor: pointer;
}
.dsh-lw-drawer-content {
  height: 160px;
  overflow: auto;
  padding: 8px 12px;
  border-top: 0.5px solid var(--lw-border);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.55;
  background: var(--lw-bg-layer1);
  color: var(--lw-fg);
}

/* ============================================================================
   6. Claude-Style Settings Page (Matches dsh-claude-style/settings.css)
   ============================================================================ */
.dsh-lw-settings {
  --lw-accent: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4c6ef5));
  --lw-accent-text: var(--dsw-alias-label-primary-foreground, #ffffff);
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px 0 32px;
  color: var(--dsw-alias-label-primary, #e4e4e7);
  font-family: var(--dsw-font-family, inherit);
  font-size: var(--dsh-content-font-size, 13.5px);
}

.dsh-lw-settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dsh-lw-settings-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}

.dsh-lw-settings-saved {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

/* Full-width pill tab strip matching dsh-claude-style screenshot */
.dsh-lw-settings-tabstrip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.14));
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(148, 163, 184, 0.16));
}

.dsh-lw-settings-tab {
  flex: 1 1 0;
  min-width: max-content;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.dsh-lw-settings-tab:hover {
  color: var(--dsw-alias-label-primary);
}
.dsh-lw-settings-tab.active {
  background: var(--dsw-alias-bg-layer-1, rgba(255, 255, 255, 0.12));
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
}

/* Flat setting rows separated by clean hairlines (no clunky boxes) */
.dsh-lw-settings-rows {
  display: flex;
  flex-direction: column;
}

.dsh-lw-srow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 15px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l3, rgba(148, 163, 184, 0.18));
}
.dsh-lw-srow:last-child {
  border-bottom: none;
}
.dsh-lw-srow.stacked {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}

.dsh-lw-srow-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.dsh-lw-srow-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dsh-lw-srow-desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary);
}

.dsh-lw-srow-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* iOS-style toggle switch matching dsh-claude-style screenshot */
.dsh-lw-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 40px;
  height: 22px;
  padding: 2px;
  border-radius: 999px;
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.3));
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.24));
  cursor: pointer;
  transition: background 0.18s ease, border-color 0.18s ease;
  flex-shrink: 0;
}
.dsh-lw-switch[aria-checked="true"] {
  background: var(--lw-accent);
  border-color: transparent;
}
.dsh-lw-switch-thumb {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transform: translateX(0);
  transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}
.dsh-lw-switch[aria-checked="true"] .dsh-lw-switch-thumb {
  transform: translateX(18px);
  background: var(--lw-accent-text);
}

/* Segmented pills inside settings rows (like "随系统 | 0.8x | 1x | 1.25x") */
.dsh-lw-seg-pills {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  gap: 2px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.14));
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(148, 163, 184, 0.18));
}
.dsh-lw-seg-pill {
  height: 26px;
  padding: 0 11px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease;
}
.dsh-lw-seg-pill:hover {
  color: var(--dsw-alias-label-primary);
}
.dsh-lw-seg-pill.active {
  background: var(--dsw-alias-bg-layer-1, rgba(255, 255, 255, 0.14));
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}

/* Theme-adapted Inputs & Selects (never white-on-white!) */
.dsh-lw-input, .dsh-lw-sselect, .dsh-lw-textarea {
  padding: 6px 10px;
  border-radius: 8px;
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.28));
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  font-family: inherit;
  outline: none;
  transition: border-color 0.14s ease, background 0.14s ease;
}
.dsh-lw-input:focus, .dsh-lw-sselect:focus, .dsh-lw-textarea:focus {
  border-color: var(--lw-accent);
}
.dsh-lw-input.compact, .dsh-lw-sselect.compact {
  min-width: 190px;
  max-width: 260px;
  height: 30px;
}
.dsh-lw-textarea {
  width: 100%;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  min-height: 112px;
  resize: vertical;
}

/* Visual Preset Cards (matching DeepSeek / Claude brand selection cards) */
.dsh-lw-preset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.dsh-lw-preset-card {
  border: 1px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.25));
  border-radius: 10px;
  padding: 12px 14px;
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06));
  color: var(--dsw-alias-label-primary);
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}
.dsh-lw-preset-card:hover {
  border-color: var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.45));
}
.dsh-lw-preset-card.active {
  border-color: var(--lw-accent);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, transparent), var(--lw-accent) 9%);
  box-shadow: 0 0 0 1px var(--lw-accent);
}

.dsh-lw-env-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(145px, 1fr));
  gap: 8px;
}
.dsh-lw-env-chip {
  padding: 7px 10px;
  border-radius: 8px;
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(148, 163, 184, 0.2));
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dsh-lw-recipe-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 0.5px solid var(--dsw-alias-border-l3, rgba(148, 163, 184, 0.2));
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.05));
}

/* Tool result card in chat */
.dsh-lw-toolcard {
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.28));
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--dsw-alias-bg-layer-1, rgba(148, 163, 184, 0.06));
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* ============================================================================
   8. Selection Quote Pill, Floating Toast, AI Progress Orb & History/Diff Modal
   ============================================================================ */
.dsh-lw-quote-pill {
  position: absolute;
  z-index: 30;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 27px;
  padding: 0 11px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border-strong);
  background: color-mix(in srgb, var(--lw-bg-layer1) 92%, transparent);
  color: var(--lw-fg);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(10px);
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.dsh-lw-quote-pill:hover {
  background: var(--lw-accent);
  border-color: var(--lw-accent);
  color: var(--lw-accent-text);
}

.dsh-lw-floating-toast {
  position: absolute;
  bottom: 38px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  padding: 5px 12px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border-strong);
  background: color-mix(in srgb, var(--lw-bg-layer1) 94%, transparent);
  color: var(--lw-fg);
  font-size: 12px;
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.22);
  backdrop-filter: blur(10px);
  pointer-events: none;
}

/* Floating AI Dock Orb */
.dsh-lw-ai-orb {
  position: absolute;
  right: 16px;
  bottom: 40px;
  z-index: 32;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 38px;
  min-width: 38px;
  padding: 0 11px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border-strong);
  background: color-mix(in srgb, var(--lw-bg-layer1) 88%, transparent);
  color: var(--lw-fg);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(14px);
  transition: transform 0.18s ease, bottom 0.22s ease, border-color 0.18s ease, box-shadow 0.18s ease;
}
.dsh-lw-ai-orb:not(.running) {
  padding: 0;
  width: 38px;
  justify-content: center;
}
.dsh-lw-ai-orb:hover {
  transform: translateY(-2px);
  border-color: var(--lw-accent);
  box-shadow: 0 10px 30px color-mix(in srgb, var(--lw-accent) 26%, rgba(0, 0, 0, 0.28));
}
.dsh-lw-ai-orb.open {
  bottom: 168px;
  border-color: var(--lw-accent);
  background: var(--lw-accent);
  color: var(--lw-accent-text);
}
.dsh-lw-ai-orb.running {
  border-color: color-mix(in srgb, var(--lw-accent) 65%, transparent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--lw-accent) 18%, transparent), 0 8px 26px rgba(0, 0, 0, 0.28);
}
.dsh-lw-ai-orb-ring {
  position: absolute;
  inset: -2px;
  border-radius: 999px;
  pointer-events: none;
  opacity: 0;
}
.dsh-lw-ai-orb.running .dsh-lw-ai-orb-ring {
  opacity: 1;
  border: 1.5px solid transparent;
  border-top-color: var(--lw-accent);
  border-right-color: color-mix(in srgb, var(--lw-accent) 45%, transparent);
  animation: dshLwSpin 1.4s linear infinite;
}
.dsh-lw-ai-orb-core {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.dsh-lw-orb-sparkle {
  color: var(--lw-accent);
  animation: dshLwOrbPulse 1.6s ease-in-out infinite;
}
.dsh-lw-ai-orb.open .dsh-lw-orb-sparkle {
  color: var(--lw-accent-text);
}
.dsh-lw-ai-orb-label {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-lw-ai-orb-done {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--lw-success);
  box-shadow: 0 0 0 2px var(--lw-bg);
}
@keyframes dshLwOrbPulse {
  0%, 100% { opacity: 0.75; transform: scale(0.95); }
  50% { opacity: 1; transform: scale(1.12); }
}

/* History & Diff Modal */
.dsh-lw-modal-backdrop {
  position: absolute;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.dsh-lw-history-modal {
  width: min(980px, 94%);
  height: min(640px, 88%);
  border-radius: 12px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.42);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.dsh-lw-history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
}
.dsh-lw-history-body {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
.dsh-lw-history-list {
  width: 270px;
  flex-shrink: 0;
  border-right: 0.5px solid var(--lw-border);
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-lw-history-item {
  width: 100%;
  text-align: left;
  padding: 8px 9px;
  border-radius: 8px;
  border: 0.5px solid transparent;
  background: transparent;
  color: var(--lw-fg);
  font-family: inherit;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.dsh-lw-history-item:hover { background: var(--lw-hover); }
.dsh-lw-history-item.active {
  background: var(--lw-accent-soft);
  border-color: color-mix(in srgb, var(--lw-accent) 35%, transparent);
}
.dsh-lw-history-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-lw-history-tag {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--lw-bg-layer2);
  color: var(--lw-fg-secondary);
}
.dsh-lw-history-tag.checkpoint { background: var(--lw-accent-soft); color: var(--lw-accent); }
.dsh-lw-history-tag.ai-change { background: rgba(168, 85, 247, 0.16); color: #c084fc; }
.dsh-lw-history-tag.build { background: rgba(34, 197, 94, 0.14); color: #22c55e; }
.dsh-lw-history-time {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10.5px;
  color: var(--lw-fg-tertiary);
  font-variant-numeric: tabular-nums;
}
.dsh-lw-history-item-title {
  font-size: 12.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-history-item-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--lw-fg-tertiary);
}
.dsh-lw-history-diff-pane {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.dsh-lw-history-diff-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
}
.dsh-lw-diff-view {
  flex: 1;
  overflow: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
  font-size: 12px;
  line-height: 1.55;
  padding: 6px 0;
}
.dsh-lw-diff-row {
  display: grid;
  grid-template-columns: 42px 42px 20px minmax(0, 1fr);
  padding: 0 10px 0 4px;
  white-space: pre-wrap;
  word-break: break-word;
}
.dsh-lw-diff-row .ln {
  text-align: right;
  padding-right: 8px;
  color: var(--lw-fg-tertiary);
  user-select: none;
  font-size: 11px;
}
.dsh-lw-diff-row .sig {
  text-align: center;
  user-select: none;
  font-weight: 600;
}
.dsh-lw-diff-row.add {
  background: rgba(34, 197, 94, 0.13);
}
.dsh-lw-diff-row.add .sig { color: #22c55e; }
.dsh-lw-diff-row.del {
  background: rgba(239, 68, 68, 0.13);
}
.dsh-lw-diff-row.del .sig { color: #ef4444; }
.dsh-lw-diff-row.ellipsis {
  color: var(--lw-fg-tertiary);
  background: var(--lw-bg-layer1);
  padding-top: 3px;
  padding-bottom: 3px;
  font-style: italic;
}
.dsh-lw-history-empty {
  padding: 28px 16px;
  text-align: center;
  color: var(--lw-fg-tertiary);
  font-size: 12.5px;
}

/* In-Source Inline Diff View with Per-Hunk Keep / Revert */
.dsh-lw-inline-diff {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--lw-bg);
  overflow: hidden;
}
.dsh-lw-inline-diff-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
  font-size: 12px;
}
.dsh-lw-inline-diff-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.55;
  padding-bottom: 24px;
}
.dsh-lw-hunk-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 12px;
  margin-top: 4px;
  background: var(--lw-bg-layer1);
  border-top: 0.5px solid var(--lw-border);
  border-bottom: 0.5px solid var(--lw-border);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
}
.dsh-lw-hunk-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.dsh-lw-hunk-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-size: 11px;
  cursor: pointer;
}
.dsh-lw-hunk-btn.keep:hover {
  border-color: var(--lw-success);
  color: var(--lw-success);
}
.dsh-lw-hunk-btn.revert:hover {
  border-color: var(--lw-danger);
  color: var(--lw-danger);
}
.dsh-lw-hunk-kept {
  color: var(--lw-success);
  font-size: 11px;
  font-weight: 500;
}

/* Bidirectional Review Annotations & TODO Filter Pills (narrow-width safe) */
.dsh-lw-notes-filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 4px 2px 8px;
}
.dsh-lw-notes-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 22px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border);
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 11px;
  line-height: 1.25;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.1s ease;
}
.dsh-lw-notes-pill:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-notes-pill:active {
  transform: scale(0.96);
}
.dsh-lw-notes-pill.active {
  background: var(--lw-accent-soft);
  border-color: color-mix(in srgb, var(--lw-accent) 42%, transparent);
  color: var(--lw-accent);
  font-weight: 500;
}
.dsh-lw-note-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 9px;
  margin-bottom: 6px;
  border-radius: 8px;
  border: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  transition: border-color 0.12s ease;
}
.dsh-lw-note-card:hover {
  border-color: var(--lw-border-strong);
}
.dsh-lw-note-card.resolved {
  opacity: 0.62;
}
.dsh-lw-note-card.focused {
  border-color: var(--lw-accent);
  background: color-mix(in srgb, var(--lw-accent) 11%, var(--lw-bg-layer1));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--lw-accent) 22%, transparent);
}
.dsh-lw-note-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
}
.dsh-lw-note-author {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
}
.dsh-lw-note-author.ai {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
}
.dsh-lw-note-author.user {
  background: color-mix(in srgb, var(--lw-warn) 16%, transparent);
  color: var(--lw-warn);
}
.dsh-lw-note-loc {
  border: none;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  cursor: pointer;
  padding: 0;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-note-loc:hover { color: var(--lw-accent); text-decoration: underline; }
.dsh-lw-note-body {
  font-size: 12px;
  line-height: 1.48;
  color: var(--lw-fg);
  white-space: pre-wrap;
  word-break: break-word;
}
.dsh-lw-note-anchor {
  font-size: 11px;
  color: var(--lw-fg-tertiary);
  padding: 3px 6px;
  border-left: 2px solid var(--lw-border-strong);
  background: var(--lw-bg);
  border-radius: 0 4px 4px 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-note-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
.dsh-lw-note-modal {
  width: min(440px, 92%);
  border-radius: 12px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
  box-shadow: 0 20px 56px rgba(0, 0, 0, 0.42);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-lw-note-textarea {
  width: 100%;
  min-height: 82px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer1);
  color: var(--lw-fg);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.5;
  resize: vertical;
  outline: none;
}
.dsh-lw-note-textarea:focus {
  border-color: var(--lw-accent);
}

/* Floating Draggable Streaming Translation Card (Unified across LaTeX / PDF / HTML) */
.dsh-lw-drag-shield {
  position: fixed;
  inset: 0;
  z-index: 9998;
  cursor: grabbing;
  background: transparent;
}
.dsh-lw-translate-card {
  position: fixed;
  left: 20px;
  bottom: 54px;
  z-index: 9999;
  width: min(520px, calc(100vw - 32px));
  max-height: min(460px, calc(100vh - 80px));
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer1);
  color: var(--lw-fg);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.36);
  overflow: hidden;
  backdrop-filter: blur(14px);
}
.dsh-lw-translate-card.dragging {
  user-select: none;
  box-shadow: 0 22px 52px rgba(0, 0, 0, 0.48);
  border-color: var(--lw-accent);
}
.dsh-lw-translate-card-hdr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 0.5px solid var(--lw-border);
  font-size: 12px;
  font-weight: 600;
  cursor: grab;
  user-select: none;
}
.dsh-lw-translate-card.dragging .dsh-lw-translate-card-hdr {
  cursor: grabbing;
}
.dsh-lw-translate-card-body {
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.7;
  overflow-y: auto;
  word-break: break-word;
}
.dsh-lw-tr-stream-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  color: var(--lw-accent);
  background: var(--lw-accent-soft);
  flex-shrink: 0;
}
.dsh-lw-tr-stream-cursor {
  display: inline-block;
  width: 6px;
  height: 14px;
  margin-left: 3px;
  vertical-align: -2px;
  border-radius: 2px;
  background: var(--lw-accent);
  animation: dshLwStreamBlink 0.85s ease-in-out infinite;
}
@keyframes dshLwStreamBlink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.2; }
}
/* CodeMirror active click-to-translate mode & translated source highlights */
.dsh-lw-editor-translate-mode .cm-content {
  cursor: pointer;
}
.cm-dsh-tr-source-line {
  background: rgba(59, 130, 246, 0.13) !important;
  box-shadow: inset 3px 0 0 #3b82f6;
}
[data-ds-dark-theme] .cm-dsh-tr-source-line {
  background: rgba(96, 165, 250, 0.16) !important;
  box-shadow: inset 3px 0 0 #60a5fa;
}
.cm-dsh-tr-source-mark {
  background: rgba(245, 158, 11, 0.24);
  border-bottom: 1.5px solid #f59e0b;
  border-radius: 2px;
}
[data-ds-dark-theme] .cm-dsh-tr-source-mark {
  background: rgba(251, 191, 36, 0.26);
  border-bottom: 1.5px solid #fbbf24;
}
.dsh-lw-tr-rich {
  white-space: pre-wrap;
}
.dsh-lw-tr-raw {
  white-space: pre-wrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
}
.dsh-lw-tr-math.inline {
  display: inline;
  vertical-align: baseline;
}
.dsh-lw-tr-math.display {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  margin: 6px 0;
}
.dsh-lw-tr-math .katex {
  font-size: 1.04em;
}
.dsh-lw-tr-math .katex-display {
  margin: 4px 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
}
.dsh-lw-tr-math .katex-mathml {
  position: absolute;
  clip: rect(1px, 1px, 1px, 1px);
  padding: 0;
  border: 0;
  height: 1px;
  width: 1px;
  overflow: hidden;
}
.dsh-lw-tr-code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--lw-bg-layer2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.9em;
}
.dsh-lw-tr-ref {
  display: inline-block;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  font-size: 0.9em;
  font-weight: 500;
}
.dsh-lw-tr-heading {
  display: inline-block;
  margin-bottom: 2px;
  font-size: 1.04em;
}

/* ============================================================================
   Context Menu, KaTeX Symbol/TikZ Gallery, Outline Numbers & AI Ghost Text
   ============================================================================ */
.dsh-lw-ctx-menu {
  position: fixed;
  z-index: 1200;
  min-width: 186px;
  max-width: 260px;
  padding: 5px;
  border-radius: 10px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer1);
  color: var(--lw-fg);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  gap: 1px;
  font-size: 12px;
}
.dsh-lw-ctx-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 9px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg);
  font-size: 12px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-lw-ctx-item:hover:not(:disabled) {
  background: var(--lw-accent);
  color: var(--lw-accent-text);
}
.dsh-lw-ctx-item:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.dsh-lw-ctx-item.danger {
  color: var(--lw-danger);
}
.dsh-lw-ctx-item.danger:hover:not(:disabled) {
  background: var(--lw-danger);
  color: #fff;
}
.dsh-lw-ctx-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  flex-shrink: 0;
  opacity: 0.85;
}
.dsh-lw-ctx-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-lw-ctx-kbd {
  font-size: 10.5px;
  opacity: 0.65;
  flex-shrink: 0;
}
.dsh-lw-ctx-sep {
  height: 0.5px;
  background: var(--lw-border);
  margin: 4px 6px;
}

/* Symbol & TikZ Panel (KaTeX math grid + grouped TikZ reference) */
.dsh-lw-sym-tabs {
  display: flex;
  gap: 4px;
  border-bottom: 0.5px solid var(--lw-border);
  margin-bottom: 8px;
}
.dsh-lw-sym-tab {
  flex: 1;
  height: 28px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: color 0.14s ease, border-color 0.14s ease;
}
.dsh-lw-sym-tab:hover { color: var(--lw-fg); }
.dsh-lw-sym-tab.active {
  color: var(--lw-fg);
  font-weight: 600;
  border-bottom-color: var(--lw-accent);
}
.dsh-lw-sym-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(36px, 1fr));
  gap: 3px;
}
.dsh-lw-sym-grid.wide {
  grid-template-columns: repeat(auto-fill, minmax(66px, 1fr));
}
.dsh-lw-sym-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 4px 5px;
  border-radius: 7px;
  border: 0.5px solid transparent;
  background: transparent;
  color: var(--lw-fg);
  cursor: pointer;
  overflow: hidden;
  transition: background 0.12s ease, border-color 0.12s ease, transform 0.1s ease;
}
.dsh-lw-sym-cell:hover {
  background: var(--lw-hover);
  border-color: var(--lw-border-strong);
  transform: translateY(-1px);
}
.dsh-lw-sym-cell .katex {
  font-size: 1.08em;
  line-height: 1.1;
}
.dsh-lw-sym-cell.wide .katex {
  font-size: 0.92em;
}
.dsh-lw-sym-cat-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--lw-fg-secondary);
  margin: 10px 2px 5px;
  letter-spacing: 0.01em;
}
.dsh-lw-tikz-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 5px 7px;
  border: none;
  border-radius: 7px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease;
}
.dsh-lw-tikz-row:hover {
  background: var(--lw-hover);
}
.dsh-lw-tikz-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  color: var(--lw-accent);
  line-height: 1.4;
  word-break: break-word;
}
.dsh-lw-tikz-desc {
  font-size: 11px;
  color: var(--lw-fg-secondary);
  text-align: right;
  flex-shrink: 0;
  max-width: 46%;
}

/* Outline Section Number Badge */
.dsh-lw-outline-num {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  color: var(--lw-accent);
  opacity: 0.85;
  flex-shrink: 0;
  margin-right: 4px;
}

/* CodeMirror VS Code IntelliSense-style LaTeX Autocomplete UI */
.dsh-lw-editor-wrap .cm-tooltip.cm-tooltip-autocomplete {
  border: 0.5px solid var(--lw-border-strong) !important;
  border-radius: 9px !important;
  background: var(--lw-bg-layer1) !important;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.08) !important;
  overflow: visible !important;
  padding: 4px !important;
  min-width: 260px;
  max-width: 440px;
  z-index: 60;
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-tooltip.cm-tooltip-autocomplete {
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.28) !important;
}
.dsh-lw-editor-wrap .cm-tooltip-autocomplete > ul {
  max-height: 270px !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
  font-size: 12.5px !important;
  padding: 0 !important;
  margin: 0 !important;
}
.dsh-lw-editor-wrap .cm-tooltip-autocomplete > ul > li {
  display: flex !important;
  align-items: center !important;
  gap: 7px !important;
  padding: 4px 9px !important;
  border-radius: 6px !important;
  line-height: 1.45 !important;
  color: var(--lw-fg) !important;
  border: 1px solid transparent;
  cursor: pointer;
}
.dsh-lw-editor-wrap .cm-tooltip-autocomplete > ul > li[aria-selected] {
  background: color-mix(in srgb, var(--lw-accent) 16%, transparent) !important;
  border-color: color-mix(in srgb, var(--lw-accent) 55%, transparent) !important;
  color: var(--lw-fg) !important;
}
.dsh-lw-editor-wrap .cm-completionLabel {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-editor-wrap .cm-completionMatchedText {
  text-decoration: none !important;
  color: var(--lw-accent) !important;
  font-weight: 700 !important;
}
.dsh-lw-editor-wrap .cm-completionDetail {
  margin-left: 8px !important;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, sans-serif) !important;
  font-size: 11px !important;
  font-style: normal !important;
  color: var(--lw-fg-tertiary) !important;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-editor-wrap .cm-completionIcon {
  width: 16px !important;
  height: 16px !important;
  padding: 0 !important;
  margin: 0 !important;
  opacity: 1 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  font-size: 11px !important;
  font-weight: 700 !important;
  font-style: normal !important;
  flex-shrink: 0;
  border-radius: 4px;
}
.dsh-lw-editor-wrap .cm-completionIcon:after {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
/* Purple macro cube (matching VS Code \cmd icon) */
.dsh-lw-editor-wrap .cm-completionIcon-function {
  color: #8b5cf6;
  background: rgba(139, 92, 246, 0.12);
}
.dsh-lw-editor-wrap .cm-completionIcon-function:after { content: "⬡"; font-size: 12px; }
/* Curly braces {} (matching VS Code environment icon) */
.dsh-lw-editor-wrap .cm-completionIcon-keyword {
  color: #4f46e5;
  background: rgba(79, 70, 229, 0.12);
}
.dsh-lw-editor-wrap .cm-completionIcon-keyword:after { content: "{}"; font-size: 9.5px; letter-spacing: -0.5px; }
/* Blue # label ref icon */
.dsh-lw-editor-wrap .cm-completionIcon-constant {
  color: #2563eb;
  background: rgba(37, 99, 235, 0.12);
}
.dsh-lw-editor-wrap .cm-completionIcon-constant:after { content: "#"; font-size: 11px; }
/* Amber @ citation icon */
.dsh-lw-editor-wrap .cm-completionIcon-variable {
  color: #d97706;
  background: rgba(217, 119, 6, 0.13);
}
.dsh-lw-editor-wrap .cm-completionIcon-variable:after { content: "@"; font-size: 10.5px; }
/* Emerald package icon */
.dsh-lw-editor-wrap .cm-completionIcon-namespace {
  color: #059669;
  background: rgba(5, 150, 105, 0.12);
}
.dsh-lw-editor-wrap .cm-completionIcon-namespace:after { content: "P"; font-size: 10px; }
/* Slate file/path icon */
.dsh-lw-editor-wrap .cm-completionIcon-text {
  color: #64748b;
  background: rgba(100, 116, 139, 0.13);
}
.dsh-lw-editor-wrap .cm-completionIcon-text:after { content: "/"; font-size: 11px; }

/* English dictionary word completion icon */
.dsh-lw-editor-wrap .cm-completionIcon-word {
  color: #059669;
  background: rgba(16, 185, 129, 0.14);
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-completionIcon-word {
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.2);
}
.dsh-lw-editor-wrap .cm-completionIcon-word:after {
  content: "Aa";
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

/* AI contextual word completion icon */
.dsh-lw-editor-wrap .cm-completionIcon-aiword {
  color: #7c3aed;
  background: rgba(124, 58, 237, 0.14);
}
[data-ds-dark-theme] .dsh-lw-editor-wrap .cm-completionIcon-aiword {
  color: #c4b5fd;
  background: rgba(139, 92, 246, 0.22);
}
.dsh-lw-editor-wrap .cm-completionIcon-aiword:after {
  content: "✦";
  font-size: 11px;
}

/* Side documentation card (matching VS Code IntelliSense detail popup) */
.dsh-lw-editor-wrap .cm-completionInfo {
  border: 0.5px solid var(--lw-border-strong) !important;
  border-radius: 9px !important;
  background: var(--lw-bg-layer1) !important;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.15) !important;
  padding: 0 !important;
  min-width: 220px;
  max-width: 340px !important;
  max-height: 270px !important;
  overflow: auto !important;
  margin-left: 6px !important;
}
.dsh-lw-comp-info-card {
  display: flex;
  flex-direction: column;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
  color: var(--lw-fg);
}
.dsh-lw-comp-info-head {
  padding: 8px 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
  color: var(--lw-fg);
  border-bottom: 0.5px solid var(--lw-border);
  white-space: pre-wrap;
  word-break: break-word;
}
.dsh-lw-word-info-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-lw-word-info-title {
  font-weight: 700;
  font-size: 13px;
  color: var(--lw-fg);
}
.dsh-lw-word-info-phonetic {
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
}
.dsh-lw-word-info-tag {
  margin-left: auto;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.14);
  color: #059669;
}
[data-ds-dark-theme] .dsh-lw-word-info-tag {
  color: #6ee7b7;
}
.dsh-lw-word-info-tag.ai {
  background: rgba(124, 58, 237, 0.14);
  color: #7c3aed;
}
[data-ds-dark-theme] .dsh-lw-word-info-tag.ai {
  color: #c4b5fd;
}
.dsh-lw-word-info-trans {
  font-size: 12px;
  line-height: 1.55;
  color: var(--lw-fg);
  white-space: pre-wrap;
}
.dsh-lw-word-info-def {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 0.5px dashed var(--lw-border);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--lw-fg-secondary);
  white-space: pre-wrap;
}
.dsh-lw-comp-info-body {
  padding: 8px 11px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--lw-fg-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

.cm-lw-argument-hint {
  color: var(--lw-fg-tertiary, #71717a);
  font-style: italic;
  user-select: none;
  cursor: text;
}
.cm-lw-argument-active {
  text-decoration: underline dotted;
  text-underline-offset: 0.2em;
}

/* CodeMirror AI Inline Ghost Text (Cursor/VS Code Tab style, multi-line aware) */
.cm-dsh-ghost-text {
  color: var(--lw-fg-tertiary, #71717a);
  opacity: 0.68;
  font-style: italic;
  pointer-events: none;
  user-select: none;
  white-space: pre-wrap;
}
.cm-dsh-ghost-block {
  color: var(--lw-fg-tertiary, #71717a);
  opacity: 0.68;
  font-style: italic;
  pointer-events: none;
  user-select: none;
  white-space: pre-wrap;
  word-break: break-word;
  padding: 0 2px 0 6px;
  line-height: inherit;
}
.dsh-lw-ai-ghost-pill {
  position: absolute;
  right: 12px;
  bottom: 10px;
  z-index: 32;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border-strong);
  background: color-mix(in srgb, var(--lw-bg-layer1) 94%, transparent);
  backdrop-filter: blur(10px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
  font-size: 11px;
  line-height: 1.3;
  color: var(--lw-fg-secondary);
  pointer-events: auto;
  user-select: none;
  white-space: nowrap;
  animation: dshLwPopIn 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.dsh-lw-ai-ghost-pill.anchored {
  right: auto;
  bottom: auto;
}
.dsh-lw-ai-ghost-pill.icon-only {
  width: 22px;
  height: 22px;
  padding: 0;
  justify-content: center;
  border-radius: 999px;
  gap: 0;
  pointer-events: none;
}
.dsh-lw-ai-icon-loader {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
}
.dsh-lw-ai-icon-loader::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1.5px solid transparent;
  border-top-color: var(--lw-accent);
  border-right-color: color-mix(in srgb, var(--lw-accent) 45%, transparent);
  animation: dshLwSpin 0.85s linear infinite;
}
.dsh-lw-ai-ghost-pill.loading {
  color: var(--lw-accent);
  border-color: color-mix(in srgb, var(--lw-accent) 48%, transparent);
}
.dsh-lw-dict-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 440px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer1);
}
.dsh-lw-dict-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--lw-fg);
}
.dsh-lw-dict-sub {
  font-size: 11px;
  color: var(--lw-fg-secondary);
  line-height: 1.45;
}
.dsh-lw-dict-progress-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--lw-bg-layer2);
  overflow: hidden;
}
.dsh-lw-dict-progress-bar {
  height: 100%;
  border-radius: 999px;
  background: var(--lw-accent);
  transition: width 0.25s ease;
}
.dsh-lw-dict-progress-bar.indeterminate {
  width: 45%;
  animation: dshLwDictSlide 1.1s ease-in-out infinite;
}
@keyframes dshLwDictSlide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(260%); }
}
.dsh-lw-ai-ghost-pill.error {
  color: #dc2626;
  border-color: rgba(220, 38, 38, 0.45);
}
.dsh-lw-ai-ghost-pill kbd {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  padding: 1px 4px;
  border-radius: 4px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
}
.dsh-lw-ai-sparkle-pulse {
  animation: dshLwAiPulse 1.15s ease-in-out infinite;
}
@keyframes dshLwAiPulse {
  0%, 100% { opacity: 0.55; transform: scale(0.92); }
  50% { opacity: 1; transform: scale(1.14); }
}
.dsh-lw-ai-loading-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 500;
}
.dsh-lw-ai-dots {
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
  margin-left: 1px;
}
.dsh-lw-ai-dots i {
  display: block;
  width: 3.5px;
  height: 3.5px;
  border-radius: 50%;
  background: currentColor;
  animation: dshLwAiDot 1.1s ease-in-out infinite;
}
.dsh-lw-ai-dots i:nth-child(2) { animation-delay: 0.16s; }
.dsh-lw-ai-dots i:nth-child(3) { animation-delay: 0.32s; }
@keyframes dshLwAiDot {
  0%, 80%, 100% { opacity: 0.25; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-2px); }
}
.dsh-lw-ai-accept-row {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.dsh-lw-ai-kbd-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--lw-fg);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
.dsh-lw-ai-kbd-btn:hover {
  color: var(--lw-accent);
}
.dsh-lw-ai-sep {
  opacity: 0.45;
}

/* Native DSH-Themed CodeMirror Search & Replace Panel (⌘F / ⌘H) */
.dsh-lw-editor-wrap .cm-panels {
  background: var(--lw-bg-layer1) !important;
  color: var(--lw-fg) !important;
  border-color: var(--lw-border-strong) !important;
  z-index: 20;
}
.dsh-lw-editor-wrap .cm-panels-bottom {
  border-top: 1px solid var(--lw-border-strong) !important;
}
.dsh-lw-editor-wrap .cm-panels-top {
  border-bottom: 1px solid var(--lw-border-strong) !important;
}
.dsh-lw-editor-wrap .cm-search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 7px;
  padding: 8px 34px 8px 10px !important;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif) !important;
  font-size: 12px !important;
  color: var(--lw-fg) !important;
  background: var(--lw-bg-layer1) !important;
}
.dsh-lw-editor-wrap .cm-search br {
  flex-basis: 100%;
  height: 0;
  margin: 0;
}
.dsh-lw-editor-wrap .cm-search .cm-textfield {
  height: 26px;
  min-width: 150px;
  padding: 0 8px;
  border: 1px solid var(--lw-border-strong);
  border-radius: 6px;
  background: var(--lw-bg) !important;
  color: var(--lw-fg) !important;
  font-size: 12px;
  font-family: inherit;
  outline: none;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.dsh-lw-editor-wrap .cm-search .cm-textfield:focus {
  border-color: var(--lw-accent);
  box-shadow: 0 0 0 2px var(--lw-accent-soft);
}
.dsh-lw-editor-wrap .cm-search .cm-button {
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--lw-border-strong) !important;
  border-radius: 6px;
  background: var(--lw-bg) !important;
  background-image: none !important;
  color: var(--lw-fg) !important;
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.dsh-lw-editor-wrap .cm-search .cm-button:hover {
  background: var(--lw-hover) !important;
  border-color: var(--lw-accent) !important;
  color: var(--lw-accent) !important;
}
.dsh-lw-editor-wrap .cm-search label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
  cursor: pointer;
  user-select: none;
  margin: 0 2px;
}
.dsh-lw-editor-wrap .cm-search input[type="checkbox"] {
  accent-color: var(--lw-accent);
  width: 13px;
  height: 13px;
  margin: 0;
  cursor: pointer;
}
.dsh-lw-editor-wrap .cm-search button[name="close"] {
  position: absolute;
  top: 7px;
  right: 8px;
  width: 22px;
  height: 22px;
  border-radius: 5px;
  color: var(--lw-fg-secondary) !important;
  font-size: 16px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.dsh-lw-editor-wrap .cm-search button[name="close"]:hover {
  background: var(--lw-hover);
  color: var(--lw-fg) !important;
}

/* Overleaf-Style Sidebar Seam Collapse / Expand Handle */
.dsh-lw-rail-seam {
  position: relative;
  flex-shrink: 0;
  z-index: 8;
  display: flex;
  align-items: center;
  justify-content: center;
}
.dsh-lw-rail-seam.open {
  width: 8px;
}
.dsh-lw-rail-seam.open::after {
  left: 3.5px;
}
.dsh-lw-rail-seam.open:hover::after,
.dsh-lw-rail-seam.open.dragging::after {
  left: 3px;
}
.dsh-lw-rail-seam.collapsed {
  width: 0;
  overflow: visible;
}
.dsh-lw-rail-seam-btn {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 14px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--lw-border-strong);
  border-radius: 7px;
  background: var(--lw-bg-layer1);
  color: var(--lw-fg-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  z-index: 12;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, width 0.14s ease, box-shadow 0.14s ease;
}
.dsh-lw-rail-seam.collapsed .dsh-lw-rail-seam-btn {
  left: 0;
  transform: translate(0, -50%);
  border-left: none;
  border-radius: 0 7px 7px 0;
  width: 13px;
}
.dsh-lw-rail-seam-btn:hover {
  background: var(--lw-accent);
  border-color: var(--lw-accent);
  color: var(--lw-accent-text);
  width: 16px;
  box-shadow: 0 3px 12px color-mix(in srgb, var(--lw-accent) 42%, transparent);
}
.dsh-lw-rail-seam-grip {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  width: 3px;
  height: 16px;
  background-image: radial-gradient(circle, var(--lw-fg-tertiary) 1px, transparent 1.2px);
  background-size: 3px 4px;
  opacity: 0.45;
  pointer-events: none;
  transition: opacity 0.14s ease;
}
.dsh-lw-rail-seam-grip.top {
  top: calc(50% - 56px);
}
.dsh-lw-rail-seam-grip.bottom {
  top: calc(50% + 40px);
}
.dsh-lw-rail-seam.open:hover .dsh-lw-rail-seam-grip,
.dsh-lw-rail-seam.open.dragging .dsh-lw-rail-seam-grip {
  opacity: 0.9;
}

/* Unified Search & Replace Extensions */
.dsh-lw-search-scope {
  display: inline-flex;
  align-items: center;
  padding: 1px;
  border-radius: 6px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
}
.dsh-lw-search-scope-btn {
  height: 19px;
  padding: 0 6px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-search-scope-btn.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  font-weight: 600;
}
.dsh-lw-search-status {
  padding: 5px 10px;
  font-size: 11px;
  color: var(--lw-accent);
  background: var(--lw-accent-soft);
  border-bottom: 0.5px solid var(--lw-border);
  flex-shrink: 0;
}
.dsh-lw-search-file-row {
  display: flex;
  align-items: center;
  gap: 2px;
}
.dsh-lw-search-file-row .dsh-lw-search-file-hdr {
  flex: 1;
  min-width: 0;
}
.dsh-lw-search-match-wrap {
  display: flex;
  align-items: center;
  gap: 2px;
}
.dsh-lw-search-match-wrap .dsh-lw-search-match-row {
  flex: 1;
  min-width: 0;
}
.dsh-lw-search-inline-act {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--lw-fg-tertiary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
  opacity: 0.72;
  transition: background 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}
.dsh-lw-search-inline-act:hover:not(:disabled) {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  opacity: 1;
}
.dsh-lw-search-hit.replacing {
  background: rgba(239, 68, 68, 0.22);
  text-decoration: line-through;
}
.dsh-lw-search-rep-preview {
  background: rgba(22, 163, 74, 0.22);
  color: #15803d;
  border-radius: 3px;
  padding: 0 2px;
  margin-left: 2px;
  font-weight: 600;
}
[data-ds-dark-theme] .dsh-lw-search-rep-preview {
  background: rgba(34, 197, 94, 0.26);
  color: #86efac;
}

/* Structured Localized Stats & Tools Cards (TeXcount & CheckCites) */
.dsh-lw-tools-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-lw-tools-empty {
  font-size: 12px;
  color: var(--lw-fg-secondary);
  padding: 4px 2px;
}
.dsh-lw-tools-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 10px;
}
.dsh-lw-stat-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 9px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer1);
}
.dsh-lw-stat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-lw-stat-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--lw-fg);
}
.dsh-lw-stat-sub {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--lw-fg-tertiary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.dsh-lw-stat-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
}
.dsh-lw-stat-pill.ok {
  background: rgba(22, 163, 74, 0.16);
  color: #15803d;
}
[data-ds-dark-theme] .dsh-lw-stat-pill.ok {
  background: rgba(34, 197, 94, 0.2);
  color: #86efac;
}
.dsh-lw-stat-pill.warn {
  background: rgba(245, 158, 11, 0.18);
  color: #b45309;
}
[data-ds-dark-theme] .dsh-lw-stat-pill.warn {
  background: rgba(245, 158, 11, 0.22);
  color: #fcd34d;
}
.dsh-lw-stat-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(74px, 1fr));
  gap: 6px;
}
.dsh-lw-metric-tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 8px;
  border-radius: 7px;
  border: 0.5px solid var(--lw-border);
  background: var(--lw-bg);
}
.dsh-lw-metric-tile.primary {
  border-color: color-mix(in srgb, var(--lw-accent) 42%, transparent);
  background: color-mix(in srgb, var(--lw-accent) 8%, var(--lw-bg));
}
.dsh-lw-metric-val {
  font-size: 15px;
  font-weight: 700;
  color: var(--lw-fg);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}
.dsh-lw-metric-tile.primary .dsh-lw-metric-val {
  color: var(--lw-accent);
}
.dsh-lw-metric-lbl {
  font-size: 10.5px;
  color: var(--lw-fg-secondary);
}
.dsh-lw-cite-rows {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.dsh-lw-cite-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-lw-cite-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--lw-fg-secondary);
}
.dsh-lw-cite-ok {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: #15803d;
}
[data-ds-dark-theme] .dsh-lw-cite-ok {
  color: #86efac;
}
.dsh-lw-cite-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-lw-cite-chip {
  padding: 2px 7px;
  border-radius: 5px;
  border: 0.5px solid transparent;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  cursor: pointer;
  transition: filter 0.12s ease;
}
.dsh-lw-cite-chip:hover {
  filter: brightness(1.08);
}
.dsh-lw-cite-chip.unused {
  background: rgba(245, 158, 11, 0.15);
  border-color: rgba(245, 158, 11, 0.35);
  color: #b45309;
}
[data-ds-dark-theme] .dsh-lw-cite-chip.unused {
  color: #fcd34d;
}
.dsh-lw-cite-chip.undef {
  background: rgba(239, 68, 68, 0.15);
  border-color: rgba(239, 68, 68, 0.38);
  color: #dc2626;
}
[data-ds-dark-theme] .dsh-lw-cite-chip.undef {
  color: #fca5a5;
}

/* ============================================================================
   Overleaf UI Overhaul: Project Pill, Activity Bar, Split Sidebar, Search/TODO, PDF Bar
   ============================================================================ */
.dsh-lw-topbar-project {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-lw-project-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 9px;
  border-radius: 6px;
  background: var(--lw-bg-layer1);
  border: 0.5px solid var(--lw-border);
  color: var(--lw-fg);
  font-size: 12px;
  font-weight: 500;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-project-pill svg {
  color: var(--lw-accent);
  flex-shrink: 0;
}

/* Left Vertical Activity Bar (Overleaf / VS Code style) */
.dsh-lw-activity-bar {
  width: 38px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 7px 0 8px;
  background: var(--lw-bg-layer1);
  border-right: 0.5px solid var(--lw-border);
  z-index: 6;
}
.dsh-lw-act-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--lw-fg-secondary);
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.dsh-lw-act-btn:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-act-btn.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
}
.dsh-lw-act-btn.active::before {
  content: '';
  position: absolute;
  left: -4px;
  top: 6px;
  bottom: 6px;
  width: 2.5px;
  border-radius: 0 2px 2px 0;
  background: var(--lw-accent);
}
.dsh-lw-act-sep {
  width: 18px;
  height: 1px;
  background: var(--lw-border);
  margin: 2px 0;
}
.dsh-lw-act-spacer {
  flex: 1;
}
.dsh-lw-act-badge {
  position: absolute;
  top: 2px;
  right: 1px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--lw-accent);
  color: var(--lw-accent-text);
  font-size: 9px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}
.dsh-lw-act-badge.subtle {
  background: color-mix(in srgb, var(--lw-fg-secondary) 22%, var(--lw-bg-layer2));
  color: var(--lw-fg);
  border: 0.5px solid var(--lw-border-strong);
}
.dsh-lw-act-badge.danger {
  background: var(--lw-danger);
  color: #ffffff;
}

/* Split Left Sidebar: Top File Tree + Horizontal Grip + Bottom Functional Area */
.dsh-lw-rail-split {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.dsh-lw-rail-section {
  display: flex;
  flex-direction: column;
  min-height: 88px;
  overflow: hidden;
}
.dsh-lw-rail-vsplitter {
  position: relative;
  height: 9px;
  flex-shrink: 0;
  cursor: row-resize;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--lw-bg-layer1);
  border-top: 0.5px solid var(--lw-border);
  border-bottom: 0.5px solid var(--lw-border);
  transition: background 0.14s ease;
}
.dsh-lw-rail-vsplitter:hover,
.dsh-lw-rail-vsplitter.dragging {
  background: var(--lw-accent-soft);
}
.dsh-lw-rail-vsplitter-grip {
  width: 24px;
  height: 3px;
  border-radius: 999px;
  background: repeating-linear-gradient(
    90deg,
    var(--lw-fg-tertiary) 0 3px,
    transparent 3px 6px
  );
  opacity: 0.65;
}
.dsh-lw-rail-vsplitter:hover .dsh-lw-rail-vsplitter-grip,
.dsh-lw-rail-vsplitter.dragging .dsh-lw-rail-vsplitter-grip {
  opacity: 1;
  background: repeating-linear-gradient(
    90deg,
    var(--lw-accent) 0 3px,
    transparent 3px 6px
  );
}

/* Shared Side Panel Header & Body (Files, Search, TODO, Notes) */
.dsh-lw-sidepanel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.dsh-lw-sidepanel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  height: 34px;
  padding: 0 10px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
}
.dsh-lw-sidepanel-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--lw-fg);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-rail-path-sub {
  font-size: 11px;
  font-weight: 400;
  color: var(--lw-fg-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-sidepanel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 6px 6px 14px;
}
.dsh-lw-sidepanel-empty {
  padding: 14px 10px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--lw-fg-tertiary);
}

/* Overleaf-Style Project Search & TODO Panels */
.dsh-lw-search-controls {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
}
.dsh-lw-search-row {
  display: flex;
  align-items: center;
  gap: 5px;
}
.dsh-lw-search-input {
  flex: 1;
  min-width: 0;
  height: 27px !important;
  font-size: 12px !important;
  padding: 0 8px !important;
}
.dsh-lw-search-go {
  height: 27px !important;
  padding: 0 10px !important;
  font-size: 12px !important;
  flex-shrink: 0;
}
.dsh-lw-search-flags {
  display: flex;
  align-items: center;
  gap: 4px;
}
.dsh-lw-flag-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  min-width: 26px;
  padding: 0 6px;
  border: 0.5px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.dsh-lw-flag-btn:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-flag-btn.active {
  background: var(--lw-accent-soft);
  border-color: color-mix(in srgb, var(--lw-accent) 45%, transparent);
  color: var(--lw-accent);
}
.dsh-lw-search-summary {
  padding: 4px 6px 6px;
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
}
.dsh-lw-search-error {
  padding: 8px;
  font-size: 12px;
  color: var(--lw-danger);
}
.dsh-lw-search-group {
  margin-bottom: 6px;
}
.dsh-lw-search-file-hdr {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 4px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.dsh-lw-search-file-hdr:hover {
  background: var(--lw-hover);
}
.dsh-lw-search-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-search-count {
  min-width: 18px;
  height: 17px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--lw-bg-layer2);
  border: 0.5px solid var(--lw-border-strong);
  color: var(--lw-fg-secondary);
  font-size: 10.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.dsh-lw-search-matches {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-left: 11px;
  padding-left: 7px;
  border-left: 1px solid color-mix(in srgb, var(--lw-border-strong) 80%, transparent);
}
.dsh-lw-search-match-row,
.dsh-lw-todo-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  padding: 3.5px 6px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
}
.dsh-lw-search-match-row:hover,
.dsh-lw-todo-row:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-search-ln {
  min-width: 24px;
  text-align: right;
  font-size: 10.5px;
  color: var(--lw-fg-tertiary);
  flex-shrink: 0;
}
.dsh-lw-search-snippet {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-lw-search-hit {
  background: rgba(217, 119, 6, 0.28);
  color: var(--lw-fg);
  border-radius: 3px;
  padding: 0 2px;
  font-weight: 600;
}
[data-ds-dark-theme] .dsh-lw-search-hit {
  background: rgba(245, 158, 11, 0.34);
  color: #fef3c7;
}
.dsh-lw-todo-tag {
  font-size: 9.5px;
  font-weight: 700;
  padding: 1px 4px;
  border-radius: 4px;
  flex-shrink: 0;
  line-height: 1.25;
}
.dsh-lw-todo-tag.todo,
.dsh-lw-todo-tag.latex_todo {
  background: rgba(59, 130, 246, 0.16);
  color: #2563eb;
}
[data-ds-dark-theme] .dsh-lw-todo-tag.todo,
[data-ds-dark-theme] .dsh-lw-todo-tag.latex_todo {
  color: #93c5fd;
}
.dsh-lw-todo-tag.fixme,
.dsh-lw-todo-tag.xxx,
.dsh-lw-todo-tag.hack {
  background: rgba(239, 68, 68, 0.16);
  color: #dc2626;
}
[data-ds-dark-theme] .dsh-lw-todo-tag.fixme,
[data-ds-dark-theme] .dsh-lw-todo-tag.xxx,
[data-ds-dark-theme] .dsh-lw-todo-tag.hack {
  color: #fca5a5;
}
.dsh-lw-todo-tag.note {
  background: rgba(16, 185, 129, 0.16);
  color: #059669;
}
[data-ds-dark-theme] .dsh-lw-todo-tag.note {
  color: #6ee7b7;
}
.dsh-lw-todo-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
  font-size: 11.5px;
}

/* Overleaf-Style PDF Preview Top Bar (Page Jump + Zoom + Fit + Finder Reveal) */
.dsh-lw-pdf-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 8px;
  background: var(--lw-bg-layer1);
  border-bottom: 0.5px solid var(--lw-border);
  flex-shrink: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.dsh-lw-root .dsh-lw-pdf-bar::-webkit-scrollbar {
  display: none !important;
  height: 0 !important;
}
.dsh-lw-pdf-bar-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.dsh-lw-pdf-bar-spacer {
  flex: 1;
  min-width: 4px;
}
.dsh-lw-pdf-bar-sep {
  width: 1px;
  height: 15px;
  background: var(--lw-border);
  flex-shrink: 0;
}
.dsh-lw-pdf-bar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 24px;
  padding: 0 7px;
  border: 0.5px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-pdf-bar-btn.icon {
  width: 24px;
  padding: 0;
}
.dsh-lw-pdf-bar-btn:hover:not(:disabled) {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-pdf-bar-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}
.dsh-lw-pdf-bar-btn.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  border-color: color-mix(in srgb, var(--lw-accent) 40%, transparent);
}
.dsh-lw-pdf-page-nav {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}
.dsh-lw-pdf-page-input {
  width: 34px;
  height: 22px;
  padding: 0 4px;
  border-radius: 5px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  text-align: center;
  outline: none;
}
.dsh-lw-pdf-page-input:focus {
  border-color: var(--lw-accent);
}
.dsh-lw-pdf-page-total {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--lw-fg-tertiary);
  user-select: none;
}
.dsh-lw-pdf-zoom-pct {
  min-width: 36px;
  text-align: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
  user-select: none;
}

/* ============================================================================
   Compact Unified Topbar File Tabs + Bottom-Left Sidebar Root Selector
   ============================================================================ */
.dsh-lw-topbar-tabs {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 4px 4px 0 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.dsh-lw-root .dsh-lw-topbar-tabs::-webkit-scrollbar {
  display: none !important;
  height: 0 !important;
}
.dsh-lw-topbar-tabs .dsh-lw-filetab {
  height: 30px;
  padding: 0 8px 0 9px;
  border-radius: 7px 7px 0 0;
  border: 0.5px solid transparent;
  border-bottom: none;
  font-size: 12px;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.dsh-lw-topbar-tabs .dsh-lw-filetab.active {
  background: var(--lw-bg);
  border-color: var(--lw-border);
  border-bottom-color: var(--lw-bg);
  margin-bottom: -1px;
  padding-bottom: 1px;
  color: var(--lw-fg);
  font-weight: 500;
}

.dsh-lw-rail-root-footer {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-top: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
  min-width: 0;
}
.dsh-lw-rail-root-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--lw-fg-tertiary);
  white-space: nowrap;
  flex-shrink: 0;
  letter-spacing: 0.02em;
}
.dsh-lw-rail-root-select {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 20px 0 7px;
  border-radius: 6px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease;
}
.dsh-lw-rail-root-select:hover {
  border-color: var(--lw-accent);
}
.dsh-lw-rail-root-static {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--lw-fg-secondary);
  overflow: hidden;
}
.dsh-lw-rail-root-static span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ============================================================================
   Fast Styled Delegated Floating Tooltip (above all panes & overflow containers)
   ============================================================================ */
.dsh-lw-floating-tip {
  position: fixed;
  z-index: 10090;
  max-width: 280px;
  padding: 5px 9px;
  border-radius: 7px;
  background: #18181b;
  color: #f4f4f5;
  border: 0.5px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 11.5px;
  font-weight: 450;
  line-height: 1.38;
  white-space: pre-line;
  pointer-events: none;
  opacity: 0;
  transform: translateY(3px) scale(0.97);
  transition: opacity 0.12s ease, transform 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
}
[data-ds-dark-theme] .dsh-lw-floating-tip {
  background: #27272a;
  color: #fafafa;
  border-color: rgba(255, 255, 255, 0.18);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.5);
}
.dsh-lw-floating-tip.visible {
  opacity: 1;
  transform: translateY(0) scale(1);
}

/* ============================================================================
   File Tree Drag-and-Drop Upload Feedback & Inline New-Item Input
   ============================================================================ */
.dsh-lw-tree-dropzone {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
.dsh-lw-tree-dropzone.drag-over-root {
  background: color-mix(in srgb, var(--lw-accent) 7%, transparent);
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--lw-accent) 65%, transparent);
  border-radius: 6px;
}
.dsh-lw-tree-row.drop-target {
  background: color-mix(in srgb, var(--lw-accent) 18%, transparent) !important;
  box-shadow: inset 0 0 0 1.5px var(--lw-accent);
  color: var(--lw-accent) !important;
  animation: dshLwDropPulse 1.1s ease-in-out infinite;
}
.dsh-lw-drop-banner {
  position: sticky;
  bottom: 4px;
  margin: 6px 4px 2px;
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px dashed var(--lw-accent);
  background: color-mix(in srgb, var(--lw-accent) 14%, var(--lw-bg-layer1));
  color: var(--lw-accent);
  font-size: 11px;
  font-weight: 500;
  text-align: center;
  pointer-events: none;
  animation: dshLwPopIn 0.14s ease;
}
.dsh-lw-tree-create-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  margin: 2px 4px 4px;
  border-radius: 6px;
  background: var(--lw-bg-layer1);
  border: 0.5px solid var(--lw-accent);
  animation: dshLwPopIn 0.14s ease;
}
.dsh-lw-tree-create-row input {
  flex: 1;
  min-width: 0;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--lw-fg);
  font-size: 11.5px;
  outline: none;
}

/* ============================================================================
   Overleaf-Style 3-Column Version History Modal
   ============================================================================ */
.dsh-lw-ov-history-modal {
  width: min(1320px, 96vw);
  height: min(820px, 90vh);
  border-radius: 12px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
  box-shadow: 0 28px 72px rgba(0, 0, 0, 0.45);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: dshLwModalIn 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.dsh-lw-ov-history-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 44px;
  padding: 0 12px;
  background: var(--lw-bg-layer1);
  border-bottom: 0.5px solid var(--lw-border);
  flex-shrink: 0;
}
.dsh-lw-ov-back-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 11px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
}
.dsh-lw-ov-back-btn:hover {
  background: var(--lw-hover);
  border-color: var(--lw-accent);
}
.dsh-lw-ov-back-btn:active { transform: scale(0.97); }

.dsh-lw-ov-history-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 216px minmax(0, 1fr) 292px;
  overflow: hidden;
}
@media (max-width: 900px) {
  .dsh-lw-ov-history-grid {
    grid-template-columns: 160px minmax(0, 1fr) 230px;
  }
}
@media (max-width: 680px) {
  .dsh-lw-ov-history-grid {
    grid-template-columns: minmax(0, 1fr) 220px;
  }
  .dsh-lw-ov-files-col {
    display: none !important;
  }
}

.dsh-lw-ov-files-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  overflow: hidden;
}
.dsh-lw-ov-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 10px;
  font-size: 11px;
  font-weight: 600;
  color: var(--lw-fg-secondary);
  border-bottom: 0.5px solid var(--lw-border);
  flex-shrink: 0;
}
.dsh-lw-ov-files-list {
  flex: 1;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-lw-ov-file-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.dsh-lw-ov-file-row:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-ov-file-row.active {
  background: rgba(22, 163, 74, 0.16);
  color: var(--lw-fg);
  font-weight: 500;
}
.dsh-lw-ov-edited-pill {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(22, 163, 74, 0.18);
  color: #15803d;
  flex-shrink: 0;
}
[data-ds-dark-theme] .dsh-lw-ov-edited-pill {
  background: rgba(34, 197, 94, 0.22);
  color: #86efac;
}

.dsh-lw-ov-diff-col {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--lw-bg);
  overflow: hidden;
}
.dsh-lw-ov-diff-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
}
.dsh-lw-ov-diff-row-flash {
  animation: dshLwHunkFlash 1.2s ease-out;
}
.dsh-lw-diff-inline-add {
  background: rgba(34, 197, 94, 0.32);
  border-radius: 2px;
  padding: 0 1px;
}
.dsh-lw-diff-inline-del {
  background: rgba(239, 68, 68, 0.34);
  border-radius: 2px;
  padding: 0 1px;
  text-decoration: line-through;
}
.dsh-lw-ov-hunk-fab {
  position: absolute;
  right: 18px;
  bottom: 16px;
  z-index: 8;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  border: 0.5px solid var(--lw-border-strong);
  background: #1f2937;
  color: #f9fafb;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  transition: transform 0.14s ease, background 0.14s ease;
  animation: dshLwPopIn 0.16s ease;
}
.dsh-lw-ov-hunk-fab:hover {
  background: #111827;
  transform: translateY(-1px);
}
.dsh-lw-ov-hunk-fab:active { transform: scale(0.97); }

.dsh-lw-ov-timeline-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  overflow: hidden;
}
.dsh-lw-ov-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  margin: 8px 10px 6px;
  padding: 2px;
  border-radius: 999px;
  background: var(--lw-bg-layer2);
  border: 0.5px solid var(--lw-border);
  flex-shrink: 0;
}
.dsh-lw-ov-seg button {
  height: 24px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.dsh-lw-ov-seg button.active {
  background: #16a34a;
  color: #ffffff;
}
.dsh-lw-ov-file-filter-row {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0 10px 6px;
  padding: 3px 6px 3px 8px;
  border-radius: 7px;
  background: var(--lw-bg);
  border: 0.5px solid var(--lw-border);
  flex-shrink: 0;
  transition: border-color 0.14s ease;
}
.dsh-lw-ov-file-filter-row:focus-within {
  border-color: var(--lw-accent);
}
.dsh-lw-ov-file-select {
  flex: 1;
  min-width: 0;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--lw-fg);
  font-family: inherit;
  font-size: 11.5px;
  outline: none;
  cursor: pointer;
  text-overflow: ellipsis;
}
.dsh-lw-ov-file-filter-quick {
  height: 20px;
  padding: 0 6px;
  border-radius: 5px;
  border: 0.5px solid var(--lw-border-strong);
  background: var(--lw-bg-layer2);
  color: var(--lw-fg-secondary);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}
.dsh-lw-ov-file-filter-quick:hover {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  border-color: var(--lw-accent);
}
.dsh-lw-ov-file-filter-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  border: none;
  background: transparent;
  color: var(--lw-fg-secondary);
  cursor: pointer;
  flex-shrink: 0;
}
.dsh-lw-ov-file-filter-clear:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-ov-file-filter-banner {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0 10px 6px;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--lw-accent-soft);
  border: 0.5px solid rgba(59, 130, 246, 0.28);
  font-size: 11px;
  color: var(--lw-fg);
  flex-shrink: 0;
}
.dsh-lw-ov-file-filter-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.dsh-lw-ov-file-filter-count {
  font-size: 10.5px;
  color: var(--lw-accent);
  font-weight: 600;
  flex-shrink: 0;
}
.dsh-lw-ov-file-filter-reset {
  border: none;
  background: transparent;
  color: var(--lw-accent);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  padding: 0 2px;
  cursor: pointer;
  flex-shrink: 0;
  text-decoration: underline;
}
.dsh-lw-ov-tree-file-wrap {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  border-radius: 6px;
}
.dsh-lw-ov-tree-file-wrap > .dsh-lw-tree-row.file {
  flex: 1;
  min-width: 0;
}
.dsh-lw-ov-tree-filter-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lw-fg-tertiary);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}
.dsh-lw-ov-tree-file-wrap:hover .dsh-lw-ov-tree-filter-btn,
.dsh-lw-ov-tree-file-wrap.active .dsh-lw-ov-tree-filter-btn,
.dsh-lw-ov-tree-file-wrap.filtered .dsh-lw-ov-tree-filter-btn,
.dsh-lw-ov-tree-filter-btn:focus-visible {
  opacity: 1;
}
.dsh-lw-ov-tree-filter-btn:hover {
  background: var(--lw-hover);
  color: var(--lw-accent);
}
.dsh-lw-ov-tree-filter-btn.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
}
.dsh-lw-ov-timeline-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-lw-ov-day-hdr {
  padding: 8px 6px 3px;
  font-size: 11px;
  font-weight: 600;
  color: var(--lw-fg-tertiary);
}
.dsh-lw-ov-rev-card {
  width: 100%;
  text-align: left;
  padding: 8px 10px;
  border-radius: 8px;
  border: 0.5px solid transparent;
  background: transparent;
  color: var(--lw-fg);
  font-family: inherit;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.dsh-lw-ov-rev-card:hover {
  background: var(--lw-hover);
}
.dsh-lw-ov-rev-card.active {
  background: rgba(22, 163, 74, 0.16);
  border-color: rgba(22, 163, 74, 0.45);
}
.dsh-lw-ov-rev-author {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--lw-fg-secondary);
}
.dsh-lw-ov-author-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  flex-shrink: 0;
}
.dsh-lw-ov-author-dot.user { background: #e11d48; }
.dsh-lw-ov-author-dot.ai { background: #8b5cf6; }
.dsh-lw-ov-author-dot.build { background: #16a34a; }

.dsh-lw-ov-label-row {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 7px 10px;
  border-top: 0.5px solid var(--lw-border);
  background: var(--lw-bg);
  flex-shrink: 0;
}

/* ============================================================================
   Smooth GPU Micro-Interactions & Animations
   ============================================================================ */
@keyframes dshLwPopIn {
  from {
    opacity: 0;
    transform: translateY(4px) scale(0.97);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes dshLwModalIn {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes dshLwRailReveal {
  from {
    opacity: 0.35;
    transform: translateX(-6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes dshLwHunkFlash {
  0% { background: rgba(59, 130, 246, 0.34); }
  100% { background: transparent; }
}
@keyframes dshLwDropPulse {
  0%, 100% { box-shadow: inset 0 0 0 1.5px var(--lw-accent); }
  50% { box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--lw-accent) 60%, #ffffff); }
}

.dsh-lw-rail {
  animation: dshLwRailReveal 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.dsh-lw-popover-menu,
.dsh-lw-ctx-menu,
.dsh-lw-fmt-menu {
  animation: dshLwPopIn 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.dsh-lw-btn:active:not(:disabled),
.dsh-lw-act-btn:active:not(:disabled),
.dsh-lw-fmt-btn:active:not(:disabled),
.dsh-lw-pdf-bar-btn:active:not(:disabled) {
  transform: scale(0.95);
}
.dsh-lw-rail-tabs {
  overflow-x: auto;
  scrollbar-width: none;
}
.dsh-lw-root .dsh-lw-rail-tabs::-webkit-scrollbar {
  display: none !important;
  height: 0 !important;
}
.dsh-lw-rail-tabs button {
  white-space: nowrap;
  flex-shrink: 0;
}

/* Tree inline rename, selection highlight, and delete confirmation modal */
.dsh-lw-tree-row.selected:not(.active) {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-tree-row.renaming {
  background: var(--lw-bg-layer1);
  outline: 1px solid var(--lw-accent);
  padding-right: 4px;
}
.dsh-lw-tree-rename-input {
  flex: 1;
  min-width: 0;
  height: 20px;
  padding: 0 5px;
  border: 1px solid var(--lw-accent);
  border-radius: 4px;
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-size: 12px;
  outline: none;
}
.dsh-lw-confirm-modal {
  width: min(412px, 90vw);
  background: var(--lw-bg, #ffffff);
  color: var(--lw-fg);
  border: 1px solid var(--lw-border-strong);
  border-radius: 12px;
  padding: 18px 20px;
  box-shadow: 0 20px 56px rgba(0, 0, 0, 0.34), 0 0 0 1px rgba(255, 255, 255, 0.06) inset;
  animation: dshLwModalIn 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}
[data-ds-dark-theme] .dsh-lw-confirm-modal {
  background: var(--lw-bg-layer1, #1f2128);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(255, 255, 255, 0.06) inset;
}

/* History Modal Left Tree Changed-Only Filter Bar */
.dsh-lw-ov-files-filter {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 0.5px solid var(--lw-border);
  background: var(--lw-bg-layer1);
  flex-shrink: 0;
}
.dsh-lw-ov-filter-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 24px;
  padding: 0 7px;
  border-radius: 6px;
  border: 0.5px solid var(--lw-border);
  background: var(--lw-bg);
  color: var(--lw-fg-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.dsh-lw-ov-filter-btn:hover:not(:disabled) {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-ov-filter-btn.active {
  background: var(--lw-accent-soft);
  border-color: color-mix(in srgb, var(--lw-accent) 45%, transparent);
  color: var(--lw-accent);
  font-weight: 600;
}
.dsh-lw-ov-filter-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.dsh-lw-ov-baseline-pill {
  font-size: 9.5px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--lw-hover);
  color: var(--lw-fg-secondary);
  flex-shrink: 0;
}
.dsh-lw-btn.danger {
  background: #dc2626;
  color: #ffffff;
  border-color: #dc2626;
}
.dsh-lw-btn.danger:hover:not(:disabled) {
  background: #b91c1c;
  border-color: #b91c1c;
}

/* History Modal Icon Tree Badges & Whole-Paper Binary Diff Preview */
.dsh-lw-ov-scope-pill {
  font-size: 9.5px;
  font-weight: 650;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  flex-shrink: 0;
}
.dsh-lw-ov-dir-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #16a34a;
  margin-left: auto;
  flex-shrink: 0;
}
.dsh-lw-ov-status-pill {
  margin-left: auto;
  font-size: 9.5px;
  font-weight: 650;
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
  line-height: 1.3;
}
.dsh-lw-ov-status-pill.modified {
  background: rgba(22, 163, 74, 0.16);
  color: #15803d;
}
.dsh-lw-ov-status-pill.added {
  background: rgba(37, 99, 235, 0.15);
  color: #1d4ed8;
}
.dsh-lw-ov-status-pill.deleted {
  background: rgba(220, 38, 38, 0.15);
  color: #dc2626;
}
.dsh-lw-ov-status-pill.same {
  background: var(--lw-hover);
  color: var(--lw-fg-secondary);
}
[data-ds-dark-theme] .dsh-lw-ov-status-pill.modified { color: #86efac; }
[data-ds-dark-theme] .dsh-lw-ov-status-pill.added { color: #93c5fd; }
[data-ds-dark-theme] .dsh-lw-ov-status-pill.deleted { color: #fca5a5; }
.dsh-lw-bin-diff-wrap {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.dsh-lw-bin-diff-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--lw-fg);
}
.dsh-lw-bin-diff-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 14px;
}
.dsh-lw-bin-diff-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--lw-border);
  border-radius: 10px;
  overflow: hidden;
  background: var(--lw-bg-layer1);
}
.dsh-lw-bin-diff-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--lw-fg-secondary);
  border-bottom: 1px solid var(--lw-border);
  background: var(--lw-bg);
}
.dsh-lw-bin-diff-body {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 200px;
  padding: 12px;
  background: var(--lw-bg-layer1);
}
.dsh-lw-bin-diff-img {
  max-width: 100%;
  max-height: 360px;
  object-fit: contain;
  border-radius: 6px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.14);
}

.dsh-lw-sidechat-picker-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2600;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(2px);
}
.dsh-lw-sidechat-picker-card {
  width: min(380px, calc(100vw - 28px));
  background: var(--lw-bg-layer1);
  color: var(--lw-fg);
  border: 1px solid var(--lw-border-strong);
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-lw-sidechat-picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
}
.dsh-lw-sidechat-picker-preview {
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
  background: var(--lw-bg-layer2);
  border-radius: 7px;
  padding: 6px 9px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-lw-sidechat-picker-actions {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.dsh-lw-sidechat-picker-opt {
  text-align: left;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--lw-border);
  background: var(--lw-bg);
  color: var(--lw-fg);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
  transition: border-color 140ms ease, background 140ms ease;
}
.dsh-lw-sidechat-picker-opt:hover {
  border-color: var(--lw-accent);
  background: var(--lw-hover);
}
.dsh-lw-sidechat-picker-opt-title {
  font-size: 12.5px;
  font-weight: 600;
}
.dsh-lw-sidechat-picker-opt-desc {
  font-size: 11px;
  color: var(--lw-fg-secondary);
}
.dsh-lw-sidechat-picker-remember {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
  cursor: pointer;
  user-select: none;
}

@media (prefers-reduced-motion: reduce) {
  .dsh-lw-rail,
  .dsh-lw-popover-menu,
  .dsh-lw-ctx-menu,
  .dsh-lw-fmt-menu,
  .dsh-lw-quote-bar,
  .dsh-lw-note-hover-card,
  .dsh-lw-ov-history-modal,
  .dsh-lw-floating-tip,
  .dsh-lw-tree-row.drop-target {
    animation: none !important;
    transition: none !important;
  }
}
`

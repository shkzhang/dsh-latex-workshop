/**
 * Native DSH Design-System Stylesheet for `dsh-latex-workshop`.
 * Fully bound to official `--dsw-alias-*` & `--dsh-content-font-size` tokens so
 * Light, Dark (`[data-ds-dark-theme]`), DeepSeek, and Claude Style themes harmonize seamlessly.
 */
export const LATEX_WORKSHOP_CSS = `
/* ============================================================================
   1. Collapsible Bottom Composer & Width Handle Control on Full LaTeX Tab
   ============================================================================ */
:is([data-phase], [data-conversation-scroll]):has([data-dsh-latex-full="true"][data-dsh-latex-composer="hidden"]) [data-composer-seat],
:is([data-phase], [data-conversation-scroll]):has([data-dsh-latex-full="true"][data-dsh-latex-composer="hidden"]) [data-dsh-claude-part~="composer-seat"] {
  display: none !important;
}

/* Remove the 40px bottom transcript clearance while the composer is collapsed */
[data-dsh-claude-part~="view-area"]:has([data-dsh-latex-full="true"][data-dsh-latex-composer="hidden"]) {
  padding-bottom: 0 !important;
  height: 100% !important;
}

/* Hide column width drag handles on the full-canvas LaTeX Tab */
:has([data-dsh-latex-full="true"]) [class*="widthHandle"] {
  display: none !important;
}

/* ============================================================================
   2. Root Workbench Tokens (100% Native DSH --dsw-alias-* Binding)
   ============================================================================ */
.dsh-lw-root {
  --lw-bg: var(--dsw-alias-bg-base, #ffffff);
  --lw-bg-layer1: var(--dsw-alias-bg-layer-1, #f8fafc);
  --lw-bg-layer2: var(--dsw-alias-bg-layer-2, #f1f5f9);
  --lw-hover: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.1));
  --lw-fg: var(--dsw-alias-label-primary, #111827);
  --lw-fg-secondary: var(--dsw-alias-label-secondary, #6b7280);
  --lw-fg-tertiary: var(--dsw-alias-label-tertiary, #9ca3af);
  --lw-border: var(--dsw-alias-border-l3, rgba(148, 163, 184, 0.22));
  --lw-border-strong: var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.34));
  --lw-accent: var(--dsw-alias-brand-primary, var(--dsw-alias-state-active-primary, #4c6ef5));
  --lw-accent-text: var(--dsw-alias-brand-text, #ffffff);
  --lw-accent-soft: color-mix(in srgb, var(--lw-accent) 14%, transparent);
  --lw-success: #22c55e;
  --lw-warn: #f59e0b;
  --lw-danger: #ef4444;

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
}

.dsh-lw-root * { box-sizing: border-box; }

[data-ds-dark-theme] .dsh-lw-root,
[data-ds-dark-theme] .dsh-lw-settings {
  color-scheme: dark;
}

/* ============================================================================
   3. Sleek Single-Row Workbench Toolbar
   ============================================================================ */
.dsh-lw-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  min-height: 40px;
  padding: 5px 12px;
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
  gap: 4px;
  flex-shrink: 0;
}

.dsh-lw-divider-v {
  width: 1px;
  height: 16px;
  background: var(--lw-border);
  margin: 0 2px;
  flex-shrink: 0;
}

.dsh-lw-spacer { flex: 1; min-width: 8px; }

.dsh-lw-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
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
  width: 28px;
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
  width: 242px;
  flex-shrink: 0;
  border-right: 0.5px solid var(--lw-border);
  background: var(--lw-bg);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.dsh-lw-rail-tabs {
  display: flex;
  padding: 6px 8px;
  gap: 2px;
  border-bottom: 0.5px solid var(--lw-border);
}
.dsh-lw-rail-tabs button {
  flex: 1;
  height: 26px;
  padding: 0 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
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

.dsh-lw-rail-subhead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 0.5px solid var(--lw-border);
  font-size: 11.5px;
  color: var(--lw-fg-secondary);
}

.dsh-lw-rail-body {
  flex: 1;
  overflow: auto;
  padding: 6px 6px 12px;
}

/* Directory Tree matching packages/client/ui-sidebar-files/FilesBody.module.css */
.dsh-lw-tree-level {
  margin: 0;
  padding: 0;
  list-style: none;
}
.dsh-lw-tree-level .dsh-lw-tree-level {
  padding-left: 14px;
}
.dsh-lw-tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 5px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--lw-fg);
  font-size: 12.5px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s ease;
}
.dsh-lw-tree-row:hover {
  background: var(--lw-hover);
}
.dsh-lw-tree-row.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  font-weight: 500;
}
.dsh-lw-tree-icon {
  flex: none;
  color: var(--lw-fg-tertiary);
  display: inline-flex;
  align-items: center;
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

.dsh-lw-filetabs {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 36px;
  padding: 0 8px;
  background: var(--lw-bg);
  border-bottom: 0.5px solid var(--lw-border);
  overflow-x: auto;
  flex-shrink: 0;
  scrollbar-width: none;
}
.dsh-lw-filetabs::-webkit-scrollbar { display: none; }

.dsh-lw-filetab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  border: 0.5px solid transparent;
  background: transparent;
  color: var(--lw-fg-secondary);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-lw-filetab:hover {
  background: var(--lw-hover);
  color: var(--lw-fg);
}
.dsh-lw-filetab.active {
  background: var(--lw-bg-layer2);
  color: var(--lw-fg);
  border-color: var(--lw-border);
  font-weight: 500;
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
}
.dsh-lw-filetab-close:hover { opacity: 1; }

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
  --lw-accent: var(--dsw-alias-brand-primary, var(--dsw-alias-state-active-primary, #4c6ef5));
  --lw-accent-text: var(--dsw-alias-brand-text, #ffffff);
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
`

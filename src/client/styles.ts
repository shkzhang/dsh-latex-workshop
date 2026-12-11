/**
 * Scoped stylesheet injected into DSH client document head on plugin load.
 * Follows DSH theme tokens and --dsh-content-font-size seamlessly.
 */
export const LATEX_WORKSHOP_CSS = `
/* Hide floating chat composer and width handles when the full-canvas LaTeX conversation.view tab is active */
[data-conversation-scroll]:has([data-dsh-latex-full="true"]) [data-composer-seat],
:has(> [data-conversation-scroll]:has([data-dsh-latex-full="true"])) > [class*="widthHandle"],
:has([data-dsh-latex-full="true"]) [class*="widthHandle"] {
  display: none !important;
}

.dsh-lw-root {
  --lw-bg: var(--bg-primary, #ffffff);
  --lw-bg-subtle: var(--bg-secondary, #f8fafc);
  --lw-bg-elevated: var(--bg-tertiary, #f1f5f9);
  --lw-fg: var(--text-primary, #0f172a);
  --lw-fg-muted: var(--text-secondary, #64748b);
  --lw-border: var(--border-color, rgba(148, 163, 184, 0.28));
  --lw-accent: #2563eb;
  --lw-accent-soft: rgba(37, 99, 235, 0.12);
  --lw-success: #16a34a;
  --lw-warn: #d97706;
  --lw-danger: #dc2626;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-size: var(--dsh-content-font-size, 13px);
  overflow: hidden;
  box-sizing: border-box;
}

[data-theme="dark"] .dsh-lw-root,
.dark .dsh-lw-root {
  --lw-bg: var(--bg-primary, #141417);
  --lw-bg-subtle: var(--bg-secondary, #1b1b20);
  --lw-bg-elevated: var(--bg-tertiary, #25252c);
  --lw-fg: var(--text-primary, #e4e4e7);
  --lw-fg-muted: var(--text-secondary, #a1a1aa);
  --lw-border: var(--border-color, rgba(255, 255, 255, 0.12));
  --lw-accent: #60a5fa;
  --lw-accent-soft: rgba(96, 165, 250, 0.16);
}

.dsh-lw-root * { box-sizing: border-box; }

.dsh-lw-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--lw-border);
  background: var(--lw-bg-subtle);
  flex-shrink: 0;
}

.dsh-lw-toolbar-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dsh-lw-spacer { flex: 1; min-width: 8px; }

.dsh-lw-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--lw-border);
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease;
}
.dsh-lw-btn:hover:not(:disabled) {
  background: var(--lw-bg-elevated);
}
.dsh-lw-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.dsh-lw-btn.primary {
  background: var(--lw-accent);
  color: #ffffff;
  border-color: var(--lw-accent);
}
.dsh-lw-btn.primary:hover:not(:disabled) {
  filter: brightness(1.06);
}
.dsh-lw-btn.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  border-color: var(--lw-accent);
}
.dsh-lw-btn.danger {
  color: var(--lw-danger);
  border-color: rgba(220, 38, 38, 0.35);
}

.dsh-lw-select {
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--lw-border);
  background: var(--lw-bg);
  color: var(--lw-fg);
  font-size: 12px;
  max-width: 190px;
}

.dsh-lw-seg {
  display: inline-flex;
  align-items: center;
  background: var(--lw-bg-elevated);
  border: 1px solid var(--lw-border);
  border-radius: 7px;
  padding: 2px;
  gap: 2px;
}
.dsh-lw-seg button {
  height: 22px;
  padding: 0 8px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lw-fg-muted);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-lw-seg button.active {
  background: var(--lw-bg);
  color: var(--lw-fg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.dsh-lw-main {
  flex: 1;
  display: flex;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.dsh-lw-rail {
  width: 228px;
  flex-shrink: 0;
  border-right: 1px solid var(--lw-border);
  background: var(--lw-bg-subtle);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.dsh-lw-rail-tabs {
  display: flex;
  border-bottom: 1px solid var(--lw-border);
  padding: 4px;
  gap: 2px;
}
.dsh-lw-rail-tabs button {
  flex: 1;
  padding: 4px 2px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--lw-fg-muted);
  font-size: 11px;
  cursor: pointer;
}
.dsh-lw-rail-tabs button.active {
  background: var(--lw-accent-soft);
  color: var(--lw-accent);
  font-weight: 600;
}

.dsh-lw-rail-body {
  flex: 1;
  overflow: auto;
  padding: 6px;
}

.dsh-lw-list-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  padding: 5px 7px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lw-fg);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.dsh-lw-list-item:hover { background: var(--lw-bg-elevated); }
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
  background: var(--lw-bg-elevated);
  color: var(--lw-fg-muted);
}
.dsh-lw-badge.root { background: var(--lw-accent-soft); color: var(--lw-accent); }
.dsh-lw-badge.error { background: rgba(220, 38, 38, 0.14); color: var(--lw-danger); }
.dsh-lw-badge.warn { background: rgba(217, 119, 6, 0.14); color: var(--lw-warn); }
.dsh-lw-badge.ok { background: rgba(22, 163, 74, 0.14); color: var(--lw-success); }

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

.dsh-lw-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsh-lw-resizer {
  width: 5px;
  cursor: col-resize;
  background: transparent;
  border-left: 1px solid var(--lw-border);
  flex-shrink: 0;
  transition: background 0.15s ease;
}
.dsh-lw-resizer:hover { background: var(--lw-accent-soft); }

.dsh-lw-filetabs {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px 6px 0;
  background: var(--lw-bg-subtle);
  border-bottom: 1px solid var(--lw-border);
  overflow-x: auto;
  flex-shrink: 0;
}
.dsh-lw-filetab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 6px 6px 0 0;
  border: 1px solid transparent;
  border-bottom: none;
  background: transparent;
  color: var(--lw-fg-muted);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-lw-filetab.active {
  background: var(--lw-bg);
  color: var(--lw-fg);
  border-color: var(--lw-border);
  font-weight: 600;
}
.dsh-lw-filetab-close {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.6;
  cursor: pointer;
  padding: 0 2px;
  font-size: 13px;
}
.dsh-lw-filetab-close:hover { opacity: 1; }

.dsh-lw-conflict-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  background: rgba(217, 119, 6, 0.14);
  border-bottom: 1px solid rgba(217, 119, 6, 0.3);
  font-size: 12px;
}

.dsh-lw-editor-wrap {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  position: relative;
}
.dsh-lw-editor-wrap .cm-editor {
  height: 100%;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.dsh-lw-editor-wrap .cm-scroller { overflow: auto; }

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
  padding: 4px 10px;
  font-size: 11.5px;
  color: var(--lw-fg-muted);
  background: var(--lw-bg-subtle);
  border-bottom: 1px solid var(--lw-border);
}
.dsh-lw-iframe {
  flex: 1;
  width: 100%;
  height: 100%;
  border: none;
  background: #ffffff;
}

.dsh-lw-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px;
  text-align: center;
  color: var(--lw-fg-muted);
}

.dsh-lw-drawer {
  border-top: 1px solid var(--lw-border);
  background: var(--lw-bg-subtle);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}
.dsh-lw-drawer-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  font-size: 11.5px;
  cursor: pointer;
}
.dsh-lw-drawer-content {
  height: 165px;
  overflow: auto;
  padding: 8px 12px;
  border-top: 1px solid var(--lw-border);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.5;
  background: var(--lw-bg);
}

/* Settings page */
.dsh-lw-settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 4px 2px 32px;
  color: var(--lw-fg, inherit);
  font-size: var(--dsh-content-font-size, 13px);
}
.dsh-lw-settings-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}
.dsh-lw-settings-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  border-bottom: 1px solid var(--border-color, rgba(148, 163, 184, 0.28));
  padding-bottom: 8px;
}
.dsh-lw-settings-card {
  border: 1px solid var(--border-color, rgba(148, 163, 184, 0.28));
  border-radius: 10px;
  padding: 14px 16px;
  background: var(--bg-secondary, rgba(148, 163, 184, 0.06));
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-lw-form-row {
  display: grid;
  grid-template-columns: minmax(160px, 240px) 1fr;
  align-items: center;
  gap: 10px;
}
.dsh-lw-input, .dsh-lw-textarea {
  width: 100%;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-color, rgba(148, 163, 184, 0.35));
  background: var(--bg-primary, #ffffff);
  color: inherit;
  font-size: 12.5px;
}
.dsh-lw-textarea {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  min-height: 120px;
  resize: vertical;
}
.dsh-lw-preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}
.dsh-lw-preset-card {
  border: 1px solid var(--border-color, rgba(148, 163, 184, 0.3));
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--bg-primary, transparent);
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-lw-preset-card:hover {
  border-color: #2563eb;
}
.dsh-lw-env-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
}

/* Tool result card in chat */
.dsh-lw-toolcard {
  border: 1px solid var(--border-color, rgba(148, 163, 184, 0.3));
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--bg-secondary, rgba(148, 163, 184, 0.06));
  font-size: 12.5px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
`

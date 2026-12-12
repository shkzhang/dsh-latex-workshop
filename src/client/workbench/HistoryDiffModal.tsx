/**
 * Standalone LaTeX Version History & Line Diff Modal:
 * - Browse per-file or whole-project snapshots (editor saves, AI edits, builds, checkpoints)
 * - Create named manual checkpoints
 * - Inspect colored line-level diffs (+add / -del with old/new line numbers)
 * - One-click restore (automatically backs up current state before restoring)
 */
import { useEffect, useMemo, useState } from 'react'
import { BookmarkPlus, Clock, FileDiff, GitCompareArrows, HardDrive, RotateCcw, Trash2, X } from 'lucide-react'
import type {
  DiffLine,
  HistorySource,
  LatexHistoryDiff,
  LatexHistoryEntry,
  LatexHistoryStorageStats,
} from '../../shared/types.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'

export interface HistoryDiffModalProps {
  workspace: string
  activeFile: string | null
  lang: PluginLang
  onClose: () => void
  onRestored: (filePath: string) => void
  onOpenInlineDiff?: (entry: LatexHistoryEntry) => void
}

function sourceBadgeLabel(source: HistorySource, isZh: boolean): string {
  switch (source) {
    case 'save': return isZh ? '保存' : 'Save'
    case 'ai-change': return isZh ? 'AI/外部' : 'AI/Ext'
    case 'build': return isZh ? '编译' : 'Build'
    case 'checkpoint': return isZh ? '快照' : 'Tag'
    case 'restore-backup': return isZh ? '备份' : 'Backup'
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function HistoryDiffModal({
  workspace,
  activeFile,
  lang,
  onClose,
  onRestored,
  onOpenInlineDiff,
}: HistoryDiffModalProps) {
  const isZh = lang === 'zh'
  const [scope, setScope] = useState<'active' | 'all'>(activeFile ? 'active' : 'all')
  const [entries, setEntries] = useState<LatexHistoryEntry[]>([])
  const [stats, setStats] = useState<LatexHistoryStorageStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [diff, setDiff] = useState<LatexHistoryDiff | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [contextOnly, setContextOnly] = useState(true)
  const [checkpointLabel, setCheckpointLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const loadList = async (keepSelected?: string | null): Promise<void> => {
    setLoading(true)
    try {
      const fileFilter = scope === 'active' && activeFile ? activeFile : undefined
      const res = await latexApi.historyList(workspace, fileFilter)
      setEntries(res.entries)
      if (res.stats) setStats(res.stats)
      const nextId = keepSelected && res.entries.some(e => e.id === keepSelected)
        ? keepSelected
        : (res.entries[0]?.id ?? null)
      setSelectedId(nextId)
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadList()
  }, [workspace, activeFile, scope])

  useEffect(() => {
    if (!selectedId) {
      setDiff(null)
      return
    }
    setDiffLoading(true)
    void latexApi.historyDiff(workspace, selectedId, 'current')
      .then(res => setDiff(res))
      .catch(err => setMsg(err instanceof Error ? err.message : String(err)))
      .finally(() => setDiffLoading(false))
  }, [workspace, selectedId])

  const visibleLines = useMemo(() => {
    if (!diff) return [] as Array<DiffLine | { type: 'ellipsis'; skipped: number }>
    if (!contextOnly) return diff.lines
    const lines = diff.lines
    const keep = new Set<number>()
    const radius = 3
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.type !== 'equal') {
        for (let k = Math.max(0, i - radius); k <= Math.min(lines.length - 1, i + radius); k++) {
          keep.add(k)
        }
      }
    }
    if (keep.size === 0) return lines.slice(0, 80)
    const folded: Array<DiffLine | { type: 'ellipsis'; skipped: number }> = []
    let skipped = 0
    for (let i = 0; i < lines.length; i++) {
      if (keep.has(i)) {
        if (skipped > 0) {
          folded.push({ type: 'ellipsis', skipped })
          skipped = 0
        }
        folded.push(lines[i]!)
      } else {
        skipped++
      }
    }
    if (skipped > 0) folded.push({ type: 'ellipsis', skipped })
    return folded
  }, [diff, contextOnly])

  const handleCreateCheckpoint = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await latexApi.historyCheckpoint(workspace, activeFile ?? undefined, checkpointLabel.trim() || undefined)
      setCheckpointLabel('')
      setMsg(isZh ? '已保存版本快照' : 'Checkpoint saved')
      await loadList(res.entry.id)
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRestore = async (): Promise<void> => {
    if (!selectedId) return
    setBusy(true)
    try {
      const res = await latexApi.historyRestore(workspace, selectedId)
      setMsg(isZh ? '已恢复并自动备份当前版本' : 'Restored with auto-backup')
      onRestored(res.path)
      await loadList(selectedId)
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handlePruneAuto = async (): Promise<void> => {
    setBusy(true)
    try {
      const fileFilter = scope === 'active' && activeFile ? activeFile : undefined
      const res = await latexApi.historyPrune(workspace, { keepLatestAuto: 0, file: fileFilter })
      setEntries(res.entries)
      setStats(res.stats)
      setSelectedId(prev => (prev && res.entries.some(e => e.id === prev) ? prev : (res.entries[0]?.id ?? null)))
      setMsg(
        isZh
          ? `已清理 ${res.removedEntries} 条自动快照，释放 ${formatBytes(res.freedBytes)}（保留 ${res.stats.checkpointEntries} 条手动快照）`
          : `Cleared ${res.removedEntries} auto snapshots, freed ${formatBytes(res.freedBytes)} (${res.stats.checkpointEntries} manual kept)`,
      )
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dsh-lw-modal-backdrop" onMouseDown={onClose}>
      <div className="dsh-lw-history-modal" onMouseDown={ev => ev.stopPropagation()}>
        <div className="dsh-lw-history-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitCompareArrows size={15} style={{ color: 'var(--lw-accent)' }} />
            <strong>{isZh ? 'LaTeX 版本历史与 Diff 对比' : 'LaTeX History & Diff'}</strong>
            <div className="dsh-lw-pane-toggles" style={{ marginLeft: 6 }}>
              <button
                type="button"
                className={`dsh-lw-pane-toggle ${scope === 'active' ? 'on' : ''}`}
                disabled={!activeFile}
                onClick={() => setScope('active')}
              >
                {isZh ? '当前文件' : 'Current File'}
              </button>
              <button
                type="button"
                className={`dsh-lw-pane-toggle ${scope === 'all' ? 'on' : ''}`}
                onClick={() => setScope('all')}
              >
                {isZh ? '全部文件' : 'All Files'}
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {stats ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 8px',
                  borderRadius: 999,
                  fontSize: 11,
                  color: 'var(--lw-fg-secondary)',
                  background: 'var(--lw-bg-layer2)',
                  border: '0.5px solid var(--lw-border)',
                  whiteSpace: 'nowrap',
                }}
                title={
                  isZh
                    ? `Gzip 压缩占用 ${formatBytes(stats.diskBytes)}（原始 ${formatBytes(stats.logicalBytes)}），单工作区上限 ${formatBytes(stats.maxDiskBytes)} / ${stats.maxAutoEntries} 条 / ${stats.retentionDays} 天；自动 ${stats.autoEntries} 条，手动 ${stats.checkpointEntries} 条`
                    : `Gzipped disk usage ${formatBytes(stats.diskBytes)} (${formatBytes(stats.logicalBytes)} raw), cap ${formatBytes(stats.maxDiskBytes)} / ${stats.maxAutoEntries} auto / ${stats.retentionDays}d; ${stats.autoEntries} auto, ${stats.checkpointEntries} manual`
                }
              >
                <HardDrive size={11} />
                <span>{formatBytes(stats.diskBytes)} / {formatBytes(stats.maxDiskBytes)}</span>
              </span>
            ) : null}
            <button
              type="button"
              className="dsh-lw-btn subtle"
              style={{ height: 26 }}
              disabled={busy || !stats || stats.autoEntries === 0}
              onClick={() => { void handlePruneAuto() }}
              title={isZh ? '清理所有自动快照并回收磁盘空间（保留全部手动快照）' : 'Clear all automatic snapshots and reclaim disk space (keeps manual checkpoints)'}
            >
              <Trash2 size={12} />
              <span>{isZh ? '清理自动快照' : 'Clear Auto'}</span>
            </button>
            <input
              className="dsh-lw-input"
              style={{ width: 150, height: 26, fontSize: 12 }}
              placeholder={isZh ? '快照备注（可选）' : 'Checkpoint label…'}
              value={checkpointLabel}
              onChange={e => setCheckpointLabel(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') void handleCreateCheckpoint() }}
            />
            <button
              type="button"
              className="dsh-lw-btn primary"
              style={{ height: 26 }}
              disabled={busy}
              onClick={() => { void handleCreateCheckpoint() }}
            >
              <BookmarkPlus size={12} />
              <span>{isZh ? '保存快照' : 'Snapshot'}</span>
            </button>
            <button type="button" className="dsh-lw-btn icon-only" onClick={onClose}>
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="dsh-lw-history-body">
          <div className="dsh-lw-history-list">
            {loading ? (
              <div className="dsh-lw-history-empty">{isZh ? '加载历史记录…' : 'Loading…'}</div>
            ) : entries.length === 0 ? (
              <div className="dsh-lw-history-empty">
                {isZh ? '暂无历史快照。保存、编译或点击「保存快照」后会自动记录变更。' : 'No snapshots yet.'}
              </div>
            ) : (
              entries.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={`dsh-lw-history-item ${selectedId === item.id ? 'active' : ''}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <div className="dsh-lw-history-item-top">
                    <span className={`dsh-lw-history-tag ${item.source}`}>
                      {sourceBadgeLabel(item.source, isZh)}
                    </span>
                    <span className="dsh-lw-history-time">
                      <Clock size={10} />
                      {formatTime(item.timestamp)}
                    </span>
                  </div>
                  <div className="dsh-lw-history-item-title">
                    {item.label || item.relativePath.split('/').pop()}
                  </div>
                  <div className="dsh-lw-history-item-meta">
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.relativePath}
                    </span>
                    <span style={{ flexShrink: 0, display: 'inline-flex', gap: 5 }}>
                      {item.added > 0 ? <span style={{ color: '#22c55e' }}>+{item.added}</span> : null}
                      {item.removed > 0 ? <span style={{ color: '#ef4444' }}>-{item.removed}</span> : null}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="dsh-lw-history-diff-pane">
            {msg ? (
              <div style={{ padding: '4px 12px', fontSize: 11.5, color: 'var(--lw-accent)', background: 'var(--lw-accent-soft)' }}>
                {msg}
              </div>
            ) : null}
            {diff ? (
              <>
                <div className="dsh-lw-history-diff-bar">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {diff.relativePath}
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--lw-fg-tertiary)' }}>
                      {diff.baseLabel} → {diff.targetLabel}
                    </span>
                    <span style={{ fontSize: 11.5, color: '#22c55e' }}>+{diff.added}</span>
                    <span style={{ fontSize: 11.5, color: '#ef4444' }}>-{diff.removed}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className={`dsh-lw-btn ${contextOnly ? 'active' : ''}`}
                      style={{ height: 24, fontSize: 11.5 }}
                      onClick={() => setContextOnly(v => !v)}
                    >
                      {contextOnly ? (isZh ? '仅看差异' : 'Changes') : (isZh ? '完整内容' : 'Full')}
                    </button>
                    {onOpenInlineDiff ? (
                      <button
                        type="button"
                        className="dsh-lw-btn primary"
                        style={{ height: 24, fontSize: 11.5 }}
                        disabled={busy || (diff.added === 0 && diff.removed === 0)}
                        onClick={() => {
                          const entry = entries.find(e => e.id === selectedId)
                          if (entry) {
                            onOpenInlineDiff(entry)
                            onClose()
                          }
                        }}
                        title={isZh ? '在 LaTeX 源码视图中打开按块对比，支持逐块保留或还原' : 'Open in-source per-hunk diff'}
                      >
                        <FileDiff size={12} />
                        <span>{isZh ? '源内按块对比' : 'In-Source Diff'}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="dsh-lw-btn subtle"
                      style={{ height: 24, fontSize: 11.5 }}
                      disabled={busy || (diff.added === 0 && diff.removed === 0)}
                      onClick={() => { void handleRestore() }}
                    >
                      <RotateCcw size={12} />
                      <span>{isZh ? '恢复此版本' : 'Restore'}</span>
                    </button>
                  </div>
                </div>

                <div className="dsh-lw-diff-view">
                  {diffLoading ? (
                    <div className="dsh-lw-history-empty">{isZh ? '正在计算 Diff…' : 'Computing diff…'}</div>
                  ) : diff.added === 0 && diff.removed === 0 ? (
                    <div className="dsh-lw-history-empty">{isZh ? '该快照与当前文件内容完全一致。' : 'No differences from current file.'}</div>
                  ) : (
                    visibleLines.map((row, idx) => {
                      if (row.type === 'ellipsis') {
                        return (
                          <div key={`el-${idx}`} className="dsh-lw-diff-row ellipsis">
                            <span className="ln" /><span className="ln" /><span className="sig">⋯</span>
                            <span className="code">{isZh ? `省略 ${row.skipped} 行相同内容` : `${row.skipped} unchanged lines`}</span>
                          </div>
                        )
                      }
                      return (
                        <div key={idx} className={`dsh-lw-diff-row ${row.type}`}>
                          <span className="ln">{row.oldLine ?? ''}</span>
                          <span className="ln">{row.newLine ?? ''}</span>
                          <span className="sig">{row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}</span>
                          <span className="code">{row.text}</span>
                        </div>
                      )
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="dsh-lw-history-empty">
                {isZh ? '选择左侧任意版本以对比与当前文件的差异。' : 'Select a snapshot on the left to inspect diff.'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * In-Source Inline Diff View with Per-Hunk Keep / Revert:
 * - Renders the full source file inline inside the LaTeX editor pane while keeping PDF/HTML preview side-by-side
 * - Groups contiguous +/- edits into reviewable hunks
 * - Supports per-hunk 「保留当前」 (marks hunk accepted) and 「还原此块」 (reverts ONLY that hunk in the source file)
 */
import { useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, GitCompareArrows, RotateCcw, X } from 'lucide-react'
import type { DiffLine, LatexHistoryDiff, LatexHistoryEntry } from '../../shared/types.js'
import type { PluginLang } from '../i18n.js'

export interface InlineSourceDiffViewProps {
  entry: LatexHistoryEntry
  diff: LatexHistoryDiff
  lang: PluginLang
  mode?: 'history' | 'external-conflict'
  onApplyContent: (nextContent: string) => Promise<void>
  onAcceptAllBase?: () => Promise<void>
  onKeepAllCurrent?: () => void
  onClose: () => void
}

type DiffSegment =
  | { kind: 'equal'; lines: DiffLine[] }
  | {
    kind: 'hunk'
    hunkIndex: number
    lines: DiffLine[]
    oldLines: string[]
    newLines: string[]
    added: number
    removed: number
    startLine: number
  }

function buildSegments(lines: DiffLine[]): DiffSegment[] {
  const segments: DiffSegment[] = []
  let i = 0
  let hunkIndex = 0

  while (i < lines.length) {
    if (lines[i]!.type === 'equal') {
      const start = i
      while (i < lines.length && lines[i]!.type === 'equal') i++
      segments.push({ kind: 'equal', lines: lines.slice(start, i) })
    } else {
      const start = i
      const oldLines: string[] = []
      const newLines: string[] = []
      let startLine = 0
      while (i < lines.length && lines[i]!.type !== 'equal') {
        const line = lines[i]!
        if (!startLine) startLine = line.newLine ?? line.oldLine ?? 1
        if (line.type === 'del') oldLines.push(line.text)
        else if (line.type === 'add') newLines.push(line.text)
        i++
      }
      segments.push({
        kind: 'hunk',
        hunkIndex: hunkIndex++,
        lines: lines.slice(start, i),
        oldLines,
        newLines,
        added: newLines.length,
        removed: oldLines.length,
        startLine: startLine || 1,
      })
    }
  }

  return segments
}

export function reconstructWithRevertedHunk(segments: DiffSegment[], targetHunkIndex: number): string {
  const out: string[] = []
  for (const seg of segments) {
    if (seg.kind === 'equal') {
      for (const line of seg.lines) out.push(line.text)
    } else if (seg.hunkIndex === targetHunkIndex) {
      for (const text of seg.oldLines) out.push(text)
    } else {
      for (const text of seg.newLines) out.push(text)
    }
  }
  return out.join('\n')
}

export function InlineSourceDiffView({
  entry,
  diff,
  lang,
  mode = 'history',
  onApplyContent,
  onAcceptAllBase,
  onKeepAllCurrent,
  onClose,
}: InlineSourceDiffViewProps) {
  const isZh = lang === 'zh'
  const isConflict = mode === 'external-conflict'
  const segments = useMemo(() => buildSegments(diff.lines), [diff.lines])
  const hunks = useMemo(() => segments.filter((s): s is Extract<DiffSegment, { kind: 'hunk' }> => s.kind === 'hunk'), [segments])
  const [keptHunks, setKeptHunks] = useState<Record<number, boolean>>({})
  const [busyHunk, setBusyHunk] = useState<number | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [cursorHunk, setCursorHunk] = useState(0)
  const hunkRefs = useRef<Record<number, HTMLDivElement | null>>({})

  const jumpToHunk = (nextIdx: number): void => {
    if (hunks.length === 0) return
    const wrapped = (nextIdx + hunks.length) % hunks.length
    setCursorHunk(wrapped)
    hunkRefs.current[wrapped]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const handleRevertHunk = async (hunkIdx: number): Promise<void> => {
    setBusyHunk(hunkIdx)
    try {
      const nextContent = reconstructWithRevertedHunk(segments, hunkIdx)
      await onApplyContent(nextContent)
      setKeptHunks({})
    } finally {
      setBusyHunk(null)
    }
  }

  const handleKeepHunk = (hunkIdx: number): void => {
    setKeptHunks(prev => ({ ...prev, [hunkIdx]: true }))
  }

  const pendingCount = hunks.filter(h => !keptHunks[h.hunkIndex]).length

  return (
    <div className="dsh-lw-inline-diff">
      <div className="dsh-lw-inline-diff-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <GitCompareArrows size={14} style={{ color: 'var(--lw-accent)', flexShrink: 0 }} />
          <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {isConflict ? (isZh ? '冲突对比' : 'Conflict Diff') : (isZh ? '源内对比' : 'In-Source Diff')} · {diff.relativePath}
          </span>
          <span style={{ fontSize: 11, color: 'var(--lw-fg-tertiary)', whiteSpace: 'nowrap' }}>
            {isConflict
              ? (isZh ? '磁盘最新（红-）→ 我的编辑（绿+）' : 'Disk (red -) → My Edits (green +)')
              : `${entry.label || diff.baseLabel} → ${isZh ? '当前' : 'Current'}`}
          </span>
          <span style={{ fontSize: 11.5, color: '#22c55e' }}>+{diff.added}</span>
          <span style={{ fontSize: 11.5, color: '#ef4444' }}>-{diff.removed}</span>
          <span style={{ fontSize: 11, color: 'var(--lw-fg-tertiary)' }}>
            ({isZh ? `待确认 ${pendingCount}/${hunks.length} 块` : `${pendingCount}/${hunks.length} hunks`})
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {isConflict && onAcceptAllBase ? (
            <button
              type="button"
              className="dsh-lw-btn primary"
              style={{ height: 24, fontSize: 11.5 }}
              disabled={bulkBusy}
              onClick={() => {
                setBulkBusy(true)
                void onAcceptAllBase().finally(() => setBulkBusy(false))
              }}
              title={isZh ? '放弃当前未保存修改，全部采用磁盘最新内容' : 'Discard unsaved edits and reload disk version'}
            >
              <span>{isZh ? '全部采用磁盘' : 'Use Disk'}</span>
            </button>
          ) : null}
          {isConflict && onKeepAllCurrent ? (
            <button
              type="button"
              className="dsh-lw-btn subtle"
              style={{ height: 24, fontSize: 11.5 }}
              disabled={bulkBusy}
              onClick={onKeepAllCurrent}
              title={isZh ? '保留当前编辑器中的内容（含已逐块合并的修改）并退出对比' : 'Keep current editor content (including merged hunks) and dismiss conflict'}
            >
              <span>{isZh ? '全部保留我的' : 'Keep Mine'}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="dsh-lw-btn icon-only"
            style={{ width: 24, height: 24 }}
            disabled={hunks.length === 0}
            onClick={() => jumpToHunk(cursorHunk - 1)}
            title={isZh ? '上一处变更块' : 'Previous hunk'}
          >
            <ChevronUp size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-btn icon-only"
            style={{ width: 24, height: 24 }}
            disabled={hunks.length === 0}
            onClick={() => jumpToHunk(cursorHunk + 1)}
            title={isZh ? '下一处变更块' : 'Next hunk'}
          >
            <ChevronDown size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-btn subtle"
            style={{ height: 24, fontSize: 11.5 }}
            onClick={onClose}
          >
            <X size={12} />
            <span>{isZh ? '退出对比' : 'Exit Diff'}</span>
          </button>
        </div>
      </div>

      <div className="dsh-lw-inline-diff-scroll">
        {hunks.length === 0 ? (
          <div className="dsh-lw-history-empty">
            {isConflict
              ? (isZh ? '当前编辑内容与磁盘文件已完全一致。' : 'Editor content already matches disk file.')
              : (isZh ? '当前源文件与该历史快照已完全一致。' : 'Current file matches this snapshot.')}
          </div>
        ) : (
          segments.map((seg, segIdx) => {
            if (seg.kind === 'equal') {
              return seg.lines.map((line, i) => (
                <div key={`eq-${segIdx}-${i}`} className="dsh-lw-diff-row equal">
                  <span className="ln">{line.oldLine ?? ''}</span>
                  <span className="ln">{line.newLine ?? ''}</span>
                  <span className="sig"> </span>
                  <span className="code">{line.text}</span>
                </div>
              ))
            }

            const isKept = Boolean(keptHunks[seg.hunkIndex])
            const isBusy = busyHunk === seg.hunkIndex
            return (
              <div
                key={`hunk-${seg.hunkIndex}`}
                ref={el => { hunkRefs.current[seg.hunkIndex] = el }}
              >
                <div className="dsh-lw-hunk-bar">
                  <span>
                    {isZh
                      ? `变更块 #${seg.hunkIndex + 1} · L${seg.startLine} (+${seg.added} / -${seg.removed})`
                      : `Hunk #${seg.hunkIndex + 1} · L${seg.startLine} (+${seg.added} / -${seg.removed})`}
                  </span>
                  <div className="dsh-lw-hunk-actions">
                    {isKept ? (
                      <span className="dsh-lw-hunk-kept">
                        ✓ {isConflict ? (isZh ? '已保留我的' : 'Kept mine') : (isZh ? '已保留当前' : 'Kept current')}
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="dsh-lw-hunk-btn keep"
                          disabled={isBusy}
                          onClick={() => handleKeepHunk(seg.hunkIndex)}
                        >
                          <Check size={11} />
                          <span>{isConflict ? (isZh ? '保留我的此块' : 'Keep mine') : (isZh ? '保留当前' : 'Keep')}</span>
                        </button>
                        <button
                          type="button"
                          className="dsh-lw-hunk-btn revert"
                          disabled={isBusy}
                          onClick={() => { void handleRevertHunk(seg.hunkIndex) }}
                        >
                          <RotateCcw size={11} />
                          <span>{isConflict ? (isZh ? '采用磁盘此块' : 'Use disk') : (isZh ? '还原此块' : 'Revert')}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {seg.lines.map((line, i) => {
                  if (isKept && line.type === 'del') return null
                  return (
                    <div
                      key={`h-${seg.hunkIndex}-${i}`}
                      className={`dsh-lw-diff-row ${isKept ? 'equal' : line.type}`}
                    >
                      <span className="ln">{line.oldLine ?? ''}</span>
                      <span className="ln">{line.newLine ?? ''}</span>
                      <span className="sig">{isKept ? ' ' : line.type === 'add' ? '+' : '-'}</span>
                      <span className="code">{line.text}</span>
                    </div>
                  )
                })}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

/**
 * Overleaf-inspired Project Full-Text Search Sidebar Panel:
 * - Query input + Search button + `Aa` (case-sensitive), `[.*]` (regex), `W` (whole word) toggles
 * - Collapsible per-file match groups with match count badge, vertical indent guide,
 *   line numbers, highlighted match snippets, and click-to-jump
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, X } from 'lucide-react'
import type { ProjectSearchMatch, ProjectSearchResponse } from '../../shared/types.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'

export interface ProjectSearchPanelProps {
  workspace: string
  lang: PluginLang
  getBufferOverrides: () => Record<string, string>
  onJumpToMatch: (file: string, line: number, column: number) => void
  onClose?: () => void
}

function renderHighlightedLine(match: ProjectSearchMatch) {
  const full = match.text
  const start = Math.max(0, Math.min(full.length, match.column))
  const end = Math.max(start, Math.min(full.length, start + Math.max(1, match.matchLength)))

  // Trim leading indentation & keep a focused window around the match for narrow sidebars
  const windowStart = Math.max(0, start - 26)
  const windowEnd = Math.min(full.length, end + 64)
  const prefix = (windowStart > 0 ? '…' : '') + full.slice(windowStart, start).replace(/^\s+/, windowStart === 0 ? '' : ' ')
  const hit = full.slice(start, end)
  const suffix = full.slice(end, windowEnd) + (windowEnd < full.length ? '…' : '')

  return (
    <span className="dsh-lw-search-snippet">
      <span>{prefix}</span>
      <mark className="dsh-lw-search-hit">{hit}</mark>
      <span>{suffix}</span>
    </span>
  )
}

export function ProjectSearchPanel({
  workspace,
  lang,
  getBufferOverrides,
  onJumpToMatch,
  onClose,
}: ProjectSearchPanelProps) {
  const isZh = lang === 'zh'
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regex, setRegex] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<ProjectSearchResponse | null>(null)
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({})
  const inputRef = useRef<HTMLInputElement | null>(null)
  const reqSeqRef = useRef(0)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const runSearch = async (qOverride?: string): Promise<void> => {
    const q = qOverride ?? query
    if (!q.trim()) {
      setResult(null)
      return
    }
    const seq = ++reqSeqRef.current
    setLoading(true)
    try {
      const res = await latexApi.searchProject({
        workspace,
        query: q,
        caseSensitive,
        regex,
        wholeWord,
        bufferOverrides: getBufferOverrides(),
      })
      if (reqSeqRef.current !== seq) return
      setResult(res)
    } catch (err) {
      if (reqSeqRef.current !== seq) return
      setResult({
        query: q,
        totalMatches: 0,
        fileCount: 0,
        truncated: false,
        error: err instanceof Error ? err.message : String(err),
        files: [],
      })
    } finally {
      if (reqSeqRef.current === seq) setLoading(false)
    }
  }

  // Re-run automatically when toggles change while a query is active
  useEffect(() => {
    if (query.trim()) {
      void runSearch(query)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseSensitive, regex, wholeWord])

  return (
    <div className="dsh-lw-sidepanel">
      <div className="dsh-lw-sidepanel-head">
        <span className="dsh-lw-sidepanel-title">{isZh ? '项目搜索' : 'Search'}</span>
        {onClose ? (
          <button
            type="button"
            className="dsh-lw-btn icon-only"
            style={{ width: 22, height: 22 }}
            onClick={onClose}
            title={isZh ? '关闭搜索' : 'Close'}
          >
            <X size={13} />
          </button>
        ) : null}
      </div>

      <div className="dsh-lw-search-controls">
        <div className="dsh-lw-search-row">
          <input
            ref={inputRef}
            className="dsh-lw-input dsh-lw-search-input"
            placeholder={isZh ? '搜索项目文本…' : 'Search in project…'}
            value={query}
            onChange={ev => setQuery(ev.target.value)}
            onKeyDown={ev => {
              if (ev.key === 'Enter') {
                ev.preventDefault()
                void runSearch()
              }
            }}
          />
          <button
            type="button"
            className="dsh-lw-btn primary dsh-lw-search-go"
            disabled={loading || !query.trim()}
            onClick={() => { void runSearch() }}
          >
            {loading ? <Loader2 size={12} className="dsh-lw-spin" /> : (isZh ? '搜索' : 'Search')}
          </button>
        </div>

        <div className="dsh-lw-search-flags">
          <button
            type="button"
            className={`dsh-lw-flag-btn ${caseSensitive ? 'active' : ''}`}
            onClick={() => setCaseSensitive(v => !v)}
            title={isZh ? '区分大小写 (Aa)' : 'Match Case (Aa)'}
          >
            Aa
          </button>
          <button
            type="button"
            className={`dsh-lw-flag-btn ${regex ? 'active' : ''}`}
            onClick={() => setRegex(v => !v)}
            title={isZh ? '正则表达式 ([.*])' : 'Use Regular Expression'}
          >
            [.*]
          </button>
          <button
            type="button"
            className={`dsh-lw-flag-btn ${wholeWord ? 'active' : ''}`}
            onClick={() => setWholeWord(v => !v)}
            title={isZh ? '全词匹配 (W)' : 'Match Whole Word'}
          >
            W
          </button>
        </div>
      </div>

      <div className="dsh-lw-sidepanel-body">
        {result?.error ? (
          <div className="dsh-lw-search-error">{result.error}</div>
        ) : result ? (
          <>
            <div className="dsh-lw-search-summary">
              {isZh
                ? `共 ${result.totalMatches}${result.truncated ? '+' : ''} 条匹配，分布于 ${result.fileCount} 个文件`
                : `${result.totalMatches}${result.truncated ? '+' : ''} results in ${result.fileCount} files`}
            </div>
            {result.files.length === 0 ? (
              <div className="dsh-lw-sidepanel-empty">
                {isZh ? '未找到匹配结果' : 'No matches found'}
              </div>
            ) : (
              result.files.map(group => {
                const isCollapsed = Boolean(collapsedFiles[group.file])
                return (
                  <div key={group.file} className="dsh-lw-search-group">
                    <button
                      type="button"
                      className="dsh-lw-search-file-hdr"
                      onClick={() =>
                        setCollapsedFiles(prev => ({ ...prev, [group.file]: !prev[group.file] }))
                      }
                      title={group.relativePath}
                    >
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      <span className="dsh-lw-search-file-name">{group.relativePath}</span>
                      <span className="dsh-lw-search-count">{group.matches.length}</span>
                    </button>
                    {!isCollapsed ? (
                      <div className="dsh-lw-search-matches">
                        {group.matches.map((m, idx) => (
                          <button
                            key={`${group.file}:${m.line}:${m.column}:${idx}`}
                            type="button"
                            className="dsh-lw-search-match-row"
                            onClick={() => onJumpToMatch(group.file, m.line, m.column)}
                            title={`${group.relativePath}:${m.line}`}
                          >
                            <span className="dsh-lw-search-ln">{m.line}</span>
                            {renderHighlightedLine(m)}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
          </>
        ) : (
          <div className="dsh-lw-sidepanel-empty">
            {isZh
              ? '输入关键词并按回车，在当前论文所有 .tex / .bib / .sty 文件中全文检索。'
              : 'Enter a query and press Enter to search across all paper source files.'}
          </div>
        )}
      </div>
    </div>
  )
}

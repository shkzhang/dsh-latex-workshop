/**
 * Overleaf / VS Code-inspired Unified Project & Current-File Search & Replace Sidebar Panel:
 * - Scope switch: All paper files vs. Current active file
 * - Query input + expandable Replace input + `Aa` (case-sensitive), `[.*]` (regex), `W` (whole word) toggles
 * - Collapsible per-file match groups with match count badge, vertical indent guide,
 *   line numbers, highlighted match snippets (with live replace diff preview),
 *   click-to-jump, single-match replace, per-file replace, and replace-all
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, Replace, ReplaceAll, X } from 'lucide-react'
import type { ProjectSearchMatch, ProjectSearchResponse } from '../../shared/types.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'

export type SearchScope = 'all' | 'current'

export interface ReplaceRequestOptions {
  query: string
  replacement: string
  caseSensitive: boolean
  regex: boolean
  wholeWord: boolean
}

export interface SingleMatchTarget {
  file: string
  line: number
  column: number
  matchLength: number
}

export interface ProjectSearchPanelProps {
  workspace: string
  lang: PluginLang
  activeFile?: string | null
  getBufferOverrides: () => Record<string, string>
  onJumpToMatch: (file: string, line: number, column: number) => void
  onReplaceAllInFiles?: (
    files: string[],
    opts: ReplaceRequestOptions,
  ) => Promise<{ replacedCount: number; fileCount: number }>
  onReplaceSingleMatch?: (
    target: SingleMatchTarget,
    opts: ReplaceRequestOptions,
  ) => Promise<boolean>
  onClose?: () => void
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildSearchRegExp(
  query: string,
  opts: { caseSensitive: boolean; regex: boolean; wholeWord: boolean },
): RegExp {
  let pattern = opts.regex ? query : escapeRegExp(query)
  if (opts.wholeWord) {
    pattern = `\\b(?:${pattern})\\b`
  }
  return new RegExp(pattern, opts.caseSensitive ? 'g' : 'gi')
}

export function applyReplaceAllToContent(
  content: string,
  opts: ReplaceRequestOptions,
): { nextContent: string; count: number } {
  if (!opts.query) return { nextContent: content, count: 0 }
  const re = buildSearchRegExp(opts.query, opts)
  let count = 0
  const nextContent = content.replace(re, (...args) => {
    const matchStr = String(args[0] ?? '')
    if (matchStr.length === 0) return matchStr
    count++
    if (!opts.regex) {
      return opts.replacement
    }
    // Preserve standard regex capture replacement ($1, $&, etc.)
    const singleRe = new RegExp(re.source, opts.caseSensitive ? '' : 'i')
    return matchStr.replace(singleRe, opts.replacement)
  })
  return { nextContent, count }
}

export function applyReplaceSingleToContent(
  content: string,
  target: { line: number; column: number; matchLength: number },
  opts: ReplaceRequestOptions,
): { nextContent: string; replaced: boolean } {
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  const lines = content.split(/\r?\n/)
  const idx = target.line - 1
  if (idx < 0 || idx >= lines.length) return { nextContent: content, replaced: false }
  const lineText = lines[idx]!
  const start = Math.max(0, Math.min(lineText.length, target.column))
  const end = Math.max(start, Math.min(lineText.length, start + Math.max(0, target.matchLength)))
  const slice = lineText.slice(start, end)
  if (!slice) return { nextContent: content, replaced: false }

  let replacedSlice = opts.replacement
  if (opts.regex) {
    try {
      const singleRe = new RegExp(
        opts.wholeWord ? `\\b(?:${opts.query})\\b` : opts.query,
        opts.caseSensitive ? '' : 'i',
      )
      replacedSlice = slice.replace(singleRe, opts.replacement)
    } catch {
      replacedSlice = opts.replacement
    }
  }
  lines[idx] = lineText.slice(0, start) + replacedSlice + lineText.slice(end)
  return { nextContent: lines.join(eol), replaced: true }
}

function renderHighlightedLine(
  match: ProjectSearchMatch,
  showReplacePreview: boolean,
  replacement: string,
) {
  const full = match.text
  const start = Math.max(0, Math.min(full.length, match.column))
  const end = Math.max(start, Math.min(full.length, start + Math.max(1, match.matchLength)))

  // Trim leading indentation & keep a focused window around the match for narrow sidebars
  const windowStart = Math.max(0, start - 22)
  const windowEnd = Math.min(full.length, end + 60)
  const prefix = (windowStart > 0 ? '…' : '') + full.slice(windowStart, start).replace(/^\s+/, windowStart === 0 ? '' : ' ')
  const hit = full.slice(start, end)
  const suffix = full.slice(end, windowEnd) + (windowEnd < full.length ? '…' : '')

  return (
    <span className="dsh-lw-search-snippet">
      <span>{prefix}</span>
      <mark className={`dsh-lw-search-hit ${showReplacePreview ? 'replacing' : ''}`}>{hit}</mark>
      {showReplacePreview ? (
        <span className="dsh-lw-search-rep-preview">{replacement}</span>
      ) : null}
      <span>{suffix}</span>
    </span>
  )
}

export function ProjectSearchPanel({
  workspace,
  lang,
  activeFile,
  getBufferOverrides,
  onJumpToMatch,
  onReplaceAllInFiles,
  onReplaceSingleMatch,
  onClose,
}: ProjectSearchPanelProps) {
  const isZh = lang === 'zh'
  const [scope, setScope] = useState<SearchScope>('all')
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regex, setRegex] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [loading, setLoading] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [statusNote, setStatusNote] = useState<string | null>(null)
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

  const effectiveScope: SearchScope = scope === 'current' && activeFile ? 'current' : 'all'

  const visibleGroups = useMemo(() => {
    if (!result) return []
    if (effectiveScope === 'current' && activeFile) {
      return result.files.filter(g => g.file === activeFile)
    }
    return result.files
  }, [result, effectiveScope, activeFile])

  const visibleMatchCount = useMemo(
    () => visibleGroups.reduce((acc, g) => acc + g.matches.length, 0),
    [visibleGroups],
  )

  const handleReplaceFiles = async (targetFiles: string[]): Promise<void> => {
    if (!onReplaceAllInFiles || !query || targetFiles.length === 0 || replacing) return
    setReplacing(true)
    setStatusNote(null)
    try {
      const res = await onReplaceAllInFiles(targetFiles, {
        query,
        replacement,
        caseSensitive,
        regex,
        wholeWord,
      })
      setStatusNote(
        isZh
          ? `已替换 ${res.replacedCount} 处（${res.fileCount} 个文件）`
          : `Replaced ${res.replacedCount} occurrence(s) in ${res.fileCount} file(s)`,
      )
      await runSearch(query)
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : String(err))
    } finally {
      setReplacing(false)
    }
  }

  const handleReplaceOne = async (target: SingleMatchTarget): Promise<void> => {
    if (!onReplaceSingleMatch || !query || replacing) return
    setReplacing(true)
    setStatusNote(null)
    try {
      const ok = await onReplaceSingleMatch(target, {
        query,
        replacement,
        caseSensitive,
        regex,
        wholeWord,
      })
      if (ok) {
        setStatusNote(isZh ? '已替换 1 处匹配' : 'Replaced 1 match')
        await runSearch(query)
      }
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : String(err))
    } finally {
      setReplacing(false)
    }
  }

  const canReplace = Boolean(onReplaceAllInFiles && onReplaceSingleMatch)

  return (
    <div className="dsh-lw-sidepanel">
      <div className="dsh-lw-sidepanel-head">
        <span className="dsh-lw-sidepanel-title">
          {isZh ? '搜索与替换' : 'Search & Replace'}
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {activeFile ? (
            <div className="dsh-lw-search-scope" role="group" aria-label={isZh ? '搜索范围' : 'Search scope'}>
              <button
                type="button"
                className={`dsh-lw-search-scope-btn ${effectiveScope === 'all' ? 'active' : ''}`}
                onClick={() => setScope('all')}
                title={isZh ? '在整篇论文所有源文件中搜索' : 'Search across all paper files'}
              >
                {isZh ? '全部' : 'All'}
              </button>
              <button
                type="button"
                className={`dsh-lw-search-scope-btn ${effectiveScope === 'current' ? 'active' : ''}`}
                onClick={() => setScope('current')}
                title={isZh ? `仅在当前文件 (${activeFile.split('/').pop()}) 中搜索` : 'Search in current file only'}
              >
                {isZh ? '当前' : 'File'}
              </button>
            </div>
          ) : null}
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
      </div>

      <div className="dsh-lw-search-controls">
        <div className="dsh-lw-search-row">
          {canReplace ? (
            <button
              type="button"
              className={`dsh-lw-flag-btn ${replaceOpen ? 'active' : ''}`}
              style={{ minWidth: 22, padding: '0 3px' }}
              onClick={() => setReplaceOpen(v => !v)}
              title={replaceOpen ? (isZh ? '收起替换栏' : 'Hide replace') : (isZh ? '展开替换栏' : 'Show replace')}
            >
              {replaceOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : null}
          <input
            ref={inputRef}
            className="dsh-lw-input dsh-lw-search-input"
            placeholder={isZh ? '搜索内容（回车检索）…' : 'Search…'}
            value={query}
            onChange={ev => setQuery(ev.target.value)}
            onKeyDown={ev => {
              if (ev.key === 'Enter') {
                ev.preventDefault()
                void runSearch(query)
              }
            }}
          />
          <button
            type="button"
            className="dsh-lw-btn primary dsh-lw-search-go"
            disabled={loading || !query.trim()}
            onClick={() => { void runSearch(query) }}
            title={isZh ? '执行检索' : 'Search'}
          >
            {loading ? <Loader2 size={12} className="dsh-lw-spin" /> : (isZh ? '搜索' : 'Go')}
          </button>
        </div>

        {canReplace && replaceOpen ? (
          <div className="dsh-lw-search-row">
            <span style={{ width: 22, flexShrink: 0 }} />
            <input
              className="dsh-lw-input dsh-lw-search-input"
              placeholder={isZh ? '替换为…' : 'Replace with…'}
              value={replacement}
              onChange={ev => setReplacement(ev.target.value)}
              onKeyDown={ev => {
                if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
                  ev.preventDefault()
                  void handleReplaceFiles(visibleGroups.map(g => g.file))
                }
              }}
            />
            <button
              type="button"
              className="dsh-lw-btn subtle dsh-lw-search-go"
              disabled={replacing || loading || visibleMatchCount === 0 || !query}
              onClick={() => { void handleReplaceFiles(visibleGroups.map(g => g.file)) }}
              title={isZh ? `全部替换 (${visibleMatchCount} 处)` : `Replace all (${visibleMatchCount})`}
              style={{ gap: 3, padding: '0 7px' }}
            >
              <ReplaceAll size={12} />
              <span>{isZh ? '全替' : 'All'}</span>
            </button>
          </div>
        ) : null}

        <div className="dsh-lw-search-flags">
          <button
            type="button"
            className={`dsh-lw-flag-btn ${caseSensitive ? 'active' : ''}`}
            onClick={() => setCaseSensitive(v => !v)}
            title={isZh ? '区分大小写 (Match Case)' : 'Match Case'}
          >
            Aa
          </button>
          <button
            type="button"
            className={`dsh-lw-flag-btn ${regex ? 'active' : ''}`}
            onClick={() => setRegex(v => !v)}
            title={isZh ? '使用正则表达式 (Regex)' : 'Use Regular Expression'}
          >
            .*
          </button>
          <button
            type="button"
            className={`dsh-lw-flag-btn ${wholeWord ? 'active' : ''}`}
            onClick={() => setWholeWord(v => !v)}
            title={isZh ? '全词匹配 (Whole Word)' : 'Match Whole Word'}
          >
            W
          </button>
          {canReplace && !replaceOpen ? (
            <button
              type="button"
              className="dsh-lw-flag-btn"
              style={{ marginLeft: 'auto', fontFamily: 'inherit', fontWeight: 500, gap: 3 }}
              onClick={() => setReplaceOpen(true)}
              title={isZh ? '打开替换模式' : 'Toggle Replace'}
            >
              <Replace size={11} />
              <span>{isZh ? '替换' : 'Replace'}</span>
            </button>
          ) : null}
        </div>
      </div>

      {statusNote ? (
        <div className="dsh-lw-search-status">{statusNote}</div>
      ) : null}

      <div className="dsh-lw-sidepanel-body">
        {result?.error ? (
          <div className="dsh-lw-search-error">{result.error}</div>
        ) : result ? (
          <>
            <div className="dsh-lw-search-summary">
              {effectiveScope === 'current'
                ? (isZh
                  ? `当前文件共 ${visibleMatchCount} 条匹配`
                  : `${visibleMatchCount} results in current file`)
                : (isZh
                  ? `共 ${result.totalMatches}${result.truncated ? '+' : ''} 条匹配，分布于 ${result.fileCount} 个文件`
                  : `${result.totalMatches}${result.truncated ? '+' : ''} results in ${result.fileCount} files`)}
            </div>
            {visibleGroups.length === 0 ? (
              <div className="dsh-lw-sidepanel-empty">
                {isZh ? '未找到匹配结果' : 'No matches found'}
              </div>
            ) : (
              visibleGroups.map(group => {
                const isCollapsed = Boolean(collapsedFiles[group.file])
                return (
                  <div key={group.file} className="dsh-lw-search-group">
                    <div className="dsh-lw-search-file-row">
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
                      {canReplace && replaceOpen ? (
                        <button
                          type="button"
                          className="dsh-lw-search-inline-act"
                          disabled={replacing}
                          onClick={ev => {
                            ev.stopPropagation()
                            void handleReplaceFiles([group.file])
                          }}
                          title={isZh ? `替换「${group.name}」中的全部 ${group.matches.length} 处匹配` : `Replace all in ${group.name}`}
                        >
                          <ReplaceAll size={12} />
                        </button>
                      ) : null}
                    </div>
                    {!isCollapsed ? (
                      <div className="dsh-lw-search-matches">
                        {group.matches.map((m, idx) => (
                          <div
                            key={`${group.file}:${m.line}:${m.column}:${idx}`}
                            className="dsh-lw-search-match-wrap"
                          >
                            <button
                              type="button"
                              className="dsh-lw-search-match-row"
                              onClick={() => onJumpToMatch(group.file, m.line, m.column)}
                              title={`${group.relativePath}:${m.line}`}
                            >
                              <span className="dsh-lw-search-ln">{m.line}</span>
                              {renderHighlightedLine(m, canReplace && replaceOpen, replacement)}
                            </button>
                            {canReplace && replaceOpen ? (
                              <button
                                type="button"
                                className="dsh-lw-search-inline-act"
                                disabled={replacing}
                                onClick={ev => {
                                  ev.stopPropagation()
                                  void handleReplaceOne({
                                    file: group.file,
                                    line: m.line,
                                    column: m.column,
                                    matchLength: m.matchLength,
                                  })
                                }}
                                title={isZh ? '替换此处匹配' : 'Replace this occurrence'}
                              >
                                <Replace size={11} />
                              </button>
                            ) : null}
                          </div>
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
              ? '输入关键词并按回车，在当前文件或整篇论文所有 .tex / .bib / .sty 文件中搜索与替换。'
              : 'Enter a query and press Enter to search and replace across current file or all paper source files.'}
          </div>
        )}
      </div>
    </div>
  )
}

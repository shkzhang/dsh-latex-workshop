/**
 * Project TODO Comment & `\todo{...}` Scanner Sidebar Panel:
 * Scans `% TODO`, `% FIXME`, `% XXX`, `% NOTE`, `% HACK`, and `\todo{...}` tags
 * across the paper directory with quick tag filters and one-click jump to line.
 */
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, RefreshCw, X } from 'lucide-react'
import type { TodoCommentItem, TodoCommentKind } from '../../shared/types.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'

export interface TodoPanelProps {
  workspace: string
  lang: PluginLang
  items: TodoCommentItem[]
  loading: boolean
  onRefresh: () => void
  onJumpToTodo: (file: string, line: number, column: number) => void
  onClose?: () => void
}

type TodoFilter = 'all' | 'TODO' | 'FIXME' | 'NOTE' | 'LATEX_TODO'

export function TodoPanel({
  lang,
  items,
  loading,
  onRefresh,
  onJumpToTodo,
  onClose,
}: TodoPanelProps) {
  const isZh = lang === 'zh'
  const [filter, setFilter] = useState<TodoFilter>('all')
  const [query, setQuery] = useState('')
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({})

  useEffect(() => {
    onRefresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter(item => {
      if (filter !== 'all') {
        if (filter === 'FIXME' && item.kind !== 'FIXME' && item.kind !== 'XXX' && item.kind !== 'HACK') {
          return false
        } else if (filter !== 'FIXME' && item.kind !== filter) {
          return false
        }
      }
      if (!q) return true
      return (
        item.text.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q) ||
        item.kind.toLowerCase().includes(q)
      )
    })
  }, [items, filter, query])

  const grouped = useMemo(() => {
    const map = new Map<string, { file: string; relativePath: string; items: TodoCommentItem[] }>()
    for (const item of filtered) {
      let grp = map.get(item.file)
      if (!grp) {
        grp = { file: item.file, relativePath: item.relativePath, items: [] }
        map.set(item.file, grp)
      }
      grp.items.push(item)
    }
    return [...map.values()]
  }, [filtered])

  const tagLabel = (kind: TodoCommentKind): string => {
    if (kind === 'LATEX_TODO') return '\\todo'
    return kind
  }

  return (
    <div className="dsh-lw-sidepanel">
      <div className="dsh-lw-sidepanel-head">
        <span className="dsh-lw-sidepanel-title">
          {isZh ? `TODO 待办 (${items.length})` : `TODOs (${items.length})`}
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
          <button
            type="button"
            className="dsh-lw-btn icon-only"
            style={{ width: 22, height: 22 }}
            onClick={onRefresh}
            title={isZh ? '重新扫描 TODO 注释' : 'Rescan TODOs'}
          >
            <RefreshCw size={12} className={loading ? 'dsh-lw-spin' : undefined} />
          </button>
          {onClose ? (
            <button
              type="button"
              className="dsh-lw-btn icon-only"
              style={{ width: 22, height: 22 }}
              onClick={onClose}
              title={isZh ? '关闭面板' : 'Close'}
            >
              <X size={13} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="dsh-lw-search-controls">
        <input
          className="dsh-lw-input dsh-lw-search-input"
          placeholder={isZh ? '筛选待办内容或文件名…' : 'Filter TODOs…'}
          value={query}
          onChange={ev => setQuery(ev.target.value)}
        />
        <div className="dsh-lw-notes-filter" style={{ marginBottom: 0 }}>
          {([
            ['all', isZh ? '全部' : 'All'],
            ['TODO', 'TODO'],
            ['FIXME', 'FIXME'],
            ['NOTE', 'NOTE'],
            ['LATEX_TODO', '\\todo'],
          ] as Array<[TodoFilter, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`dsh-lw-notes-pill ${filter === id ? 'active' : ''}`}
              onClick={() => setFilter(id)}
              title={isZh ? `按 ${label} 筛选待办注释` : `Filter TODOs by ${label}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="dsh-lw-sidepanel-body">
        {loading && items.length === 0 ? (
          <div className="dsh-lw-sidepanel-empty">
            <Loader2 size={14} className="dsh-lw-spin" />
          </div>
        ) : grouped.length === 0 ? (
          <div className="dsh-lw-sidepanel-empty">
            {isZh
              ? '未发现待办注释。支持自动识别 % TODO / % FIXME / % NOTE / \\todo{...}。'
              : 'No TODO items found. Supports % TODO, % FIXME, % NOTE, and \\todo{...}.'}
          </div>
        ) : (
          grouped.map(group => {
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
                  <span className="dsh-lw-search-count">{group.items.length}</span>
                </button>
                {!isCollapsed ? (
                  <div className="dsh-lw-search-matches">
                    {group.items.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        className="dsh-lw-todo-row"
                        onClick={() => onJumpToTodo(item.file, item.line, item.column)}
                        title={item.rawLine}
                      >
                        <span className="dsh-lw-search-ln">{item.line}</span>
                        <span className={`dsh-lw-todo-tag ${item.kind.toLowerCase()}`}>
                          {tagLabel(item.kind)}
                        </span>
                        <span className="dsh-lw-todo-text">{item.text}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

export async function fetchWorkspaceTodos(
  workspace: string,
  bufferOverrides?: Record<string, string>,
): Promise<TodoCommentItem[]> {
  const res = await latexApi.listTodos(workspace, bufferOverrides)
  return res.items ?? []
}

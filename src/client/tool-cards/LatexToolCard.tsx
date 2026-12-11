/**
 * Chat tool-call result cards for `latex_build`, `latex_diagnostics`, and `latex_wordcount`
 * registered into `tool.call.toolview`.
 */

interface ToolCardBlock {
  meta?: {
    latexBuild?: {
      success?: boolean
      target?: string
      recipeName?: string
      pdfPath?: string
      htmlPath?: string
      durationMs?: number
      errorCount?: number
      warningCount?: number
      error?: string
    }
    latexDiagnostics?: {
      total?: number
      errors?: number
      warnings?: number
      diagnostics?: Array<{ severity: string; source: string; file: string; line: number; message: string }>
    }
    latexWordcount?: {
      words?: number
      headers?: number
      captions?: number
      mathInline?: number
      mathDisplay?: number
    }
  }
  resultView?: {
    meta?: ToolCardBlock['meta']
  }
}

export function LatexToolCard(props: { block?: ToolCardBlock }) {
  const meta = props.block?.meta ?? props.block?.resultView?.meta
  if (meta?.latexBuild) {
    const b = meta.latexBuild
    return (
      <div className="dsh-lw-toolcard">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <strong>LaTeX Build · {b.recipeName || b.target || 'pdf'}</strong>
          <span className={`dsh-lw-badge ${b.success ? 'ok' : 'error'}`}>
            {b.success ? `OK · ${b.durationMs ?? 0}ms` : 'Failed'}
          </span>
        </div>
        {b.pdfPath ? <div style={{ fontSize: 11.5, opacity: 0.8 }}>PDF: {b.pdfPath.split('/').pop()}</div> : null}
        {b.htmlPath ? <div style={{ fontSize: 11.5, opacity: 0.8 }}>HTML: {b.htmlPath.split('/').pop()}</div> : null}
        <div style={{ display: 'flex', gap: 8 }}>
          <span className="dsh-lw-badge error">Errors: {b.errorCount ?? 0}</span>
          <span className="dsh-lw-badge warn">Warnings: {b.warningCount ?? 0}</span>
        </div>
        {b.error ? <div style={{ color: '#dc2626', fontSize: 12 }}>{b.error}</div> : null}
      </div>
    )
  }

  if (meta?.latexDiagnostics) {
    const d = meta.latexDiagnostics
    return (
      <div className="dsh-lw-toolcard">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <strong>LaTeX Diagnostics</strong>
          <span>{d.errors ?? 0} errors · {d.warnings ?? 0} warnings</span>
        </div>
        {(d.diagnostics ?? []).slice(0, 6).map((item, i) => (
          <div key={i} style={{ fontSize: 11.5 }}>
            <strong>[{item.source}]</strong> {item.file.split('/').pop()}:{item.line} — {item.message}
          </div>
        ))}
      </div>
    )
  }

  if (meta?.latexWordcount) {
    const w = meta.latexWordcount
    return (
      <div className="dsh-lw-toolcard">
        <strong>TeXcount Word Count</strong>
        <div>
          Text: <b>{w.words ?? 0}</b> · Headers: <b>{w.headers ?? 0}</b> · Captions: <b>{w.captions ?? 0}</b> · Math: <b>{(w.mathInline ?? 0) + (w.mathDisplay ?? 0)}</b>
        </div>
      </div>
    )
  }

  return null
}

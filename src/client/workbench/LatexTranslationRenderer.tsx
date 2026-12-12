/**
 * Renders translated academic text containing LaTeX math (`$...$`, `$$...$$`,
 * `\(...\)`, `\[...\]`, `\begin{equation|align|...}`) and inline LaTeX syntax
 * (`\textbf`, `\emph`, `\texttt`, `\cite`, `\eqref`, `\ref`, etc.) using KaTeX.
 *
 * The DSH host renderer already loads `katex/dist/katex.min.css` and fonts via
 * `@deepseek-ai/dsh-client-ui-primitives`; minimal fallback rules in `styles.ts`
 * ensure clean display across all themes.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import katex from 'katex'
import { parseLatexRichNodes, type LatexRichNode } from '../../shared/latex-rich-text.js'
import { API_ROUTES } from '../../shared/routes.js'

const KATEX_CSS_LINK_ID = 'dsh-lw-katex-css'

export function ensureKatexStylesheet(): void {
  if (typeof document === 'undefined' || !document.head) return
  if (document.getElementById(KATEX_CSS_LINK_ID)) return
  const link = document.createElement('link')
  link.id = KATEX_CSS_LINK_ID
  link.rel = 'stylesheet'
  link.href = `${API_ROUTES.katexAssets}/katex.min.css`
  document.head.appendChild(link)
}

function KatexMath({ tex, display }: { tex: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    try {
      katex.render(tex, el, {
        displayMode: display,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        maxExpand: 1000,
        output: 'htmlAndMathml',
      })
    } catch {
      el.textContent = tex
    }
  }, [tex, display])

  return (
    <span
      ref={ref}
      className={display ? 'dsh-lw-tr-math display' : 'dsh-lw-tr-math inline'}
    />
  )
}

function renderNodes(nodes: LatexRichNode[], prefix: string): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${prefix}-${idx}`
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.value}</Fragment>
      case 'math':
        return <KatexMath key={key} tex={node.tex} display={node.display} />
      case 'strong':
        return <strong key={key}>{renderNodes(node.children, key)}</strong>
      case 'em':
        return <em key={key}>{renderNodes(node.children, key)}</em>
      case 'underline':
        return <u key={key}>{renderNodes(node.children, key)}</u>
      case 'smallcaps':
        return <span key={key} style={{ fontVariant: 'small-caps' }}>{renderNodes(node.children, key)}</span>
      case 'heading':
        return <strong key={key} className="dsh-lw-tr-heading">{renderNodes(node.children, key)}</strong>
      case 'code':
        return <code key={key} className="dsh-lw-tr-code">{node.value}</code>
      case 'ref':
        return (
          <span key={key} className="dsh-lw-tr-ref">
            {node.kind === 'eqref' ? `(${node.label})` : `[${node.label}]`}
          </span>
        )
      case 'break':
        return <br key={key} />
    }
  })
}

export function LatexTranslationContent({ text }: { text: string }) {
  useEffect(() => {
    ensureKatexStylesheet()
  }, [])
  const nodes = useMemo(() => parseLatexRichNodes(text), [text])
  return <div className="dsh-lw-tr-rich">{renderNodes(nodes, 'n')}</div>
}

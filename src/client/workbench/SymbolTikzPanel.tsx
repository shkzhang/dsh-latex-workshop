/**
 * Visual LaTeX Math Symbol & TikZ Snippet Gallery (modeled on VS Code LaTeX-Workshop):
 * - Sub-tabs: 符号 (Symbols) | TikZ
 * - Symbols tab: search + category filter + publication-grade KaTeX-rendered math grid
 * - TikZ tab: grouped TikZ reference snippets with monospace syntax + concise Zh/En labels
 * - Clicking any cell/row inserts the LaTeX command/snippet directly at the editor cursor
 */
import { useEffect, useMemo, useState } from 'react'
import katex from 'katex'
import type { PluginLang } from '../i18n.js'
import { ensureKatexStylesheet } from './LatexTranslationRenderer.js'

interface MathSymbolItem {
  tex: string
  insert: string
  category:
    | 'greek'
    | 'delimiters'
    | 'calculus'
    | 'operators'
    | 'relations'
    | 'arrows'
    | 'accents'
    | 'logic'
  keywords: string
  wide?: boolean
}

const MATH_SYMBOLS: readonly MathSymbolItem[] = [
  // Greek lowercase & uppercase
  { tex: '\\alpha', insert: '\\alpha', category: 'greek', keywords: 'alpha greek' },
  { tex: '\\beta', insert: '\\beta', category: 'greek', keywords: 'beta greek' },
  { tex: '\\gamma', insert: '\\gamma', category: 'greek', keywords: 'gamma greek' },
  { tex: '\\delta', insert: '\\delta', category: 'greek', keywords: 'delta greek' },
  { tex: '\\epsilon', insert: '\\epsilon', category: 'greek', keywords: 'epsilon greek' },
  { tex: '\\varepsilon', insert: '\\varepsilon', category: 'greek', keywords: 'varepsilon greek' },
  { tex: '\\zeta', insert: '\\zeta', category: 'greek', keywords: 'zeta greek' },
  { tex: '\\eta', insert: '\\eta', category: 'greek', keywords: 'eta greek' },
  { tex: '\\theta', insert: '\\theta', category: 'greek', keywords: 'theta greek' },
  { tex: '\\vartheta', insert: '\\vartheta', category: 'greek', keywords: 'vartheta greek' },
  { tex: '\\iota', insert: '\\iota', category: 'greek', keywords: 'iota greek' },
  { tex: '\\kappa', insert: '\\kappa', category: 'greek', keywords: 'kappa greek' },
  { tex: '\\lambda', insert: '\\lambda', category: 'greek', keywords: 'lambda greek' },
  { tex: '\\mu', insert: '\\mu', category: 'greek', keywords: 'mu greek' },
  { tex: '\\nu', insert: '\\nu', category: 'greek', keywords: 'nu greek' },
  { tex: '\\xi', insert: '\\xi', category: 'greek', keywords: 'xi greek' },
  { tex: '\\pi', insert: '\\pi', category: 'greek', keywords: 'pi greek' },
  { tex: '\\varpi', insert: '\\varpi', category: 'greek', keywords: 'varpi greek' },
  { tex: '\\rho', insert: '\\rho', category: 'greek', keywords: 'rho greek' },
  { tex: '\\varrho', insert: '\\varrho', category: 'greek', keywords: 'varrho greek' },
  { tex: '\\sigma', insert: '\\sigma', category: 'greek', keywords: 'sigma greek' },
  { tex: '\\varsigma', insert: '\\varsigma', category: 'greek', keywords: 'varsigma greek' },
  { tex: '\\tau', insert: '\\tau', category: 'greek', keywords: 'tau greek' },
  { tex: '\\upsilon', insert: '\\upsilon', category: 'greek', keywords: 'upsilon greek' },
  { tex: '\\phi', insert: '\\phi', category: 'greek', keywords: 'phi greek' },
  { tex: '\\varphi', insert: '\\varphi', category: 'greek', keywords: 'varphi greek' },
  { tex: '\\chi', insert: '\\chi', category: 'greek', keywords: 'chi greek' },
  { tex: '\\psi', insert: '\\psi', category: 'greek', keywords: 'psi greek' },
  { tex: '\\omega', insert: '\\omega', category: 'greek', keywords: 'omega greek' },
  { tex: '\\Gamma', insert: '\\Gamma', category: 'greek', keywords: 'Gamma capital greek' },
  { tex: '\\Delta', insert: '\\Delta', category: 'greek', keywords: 'Delta capital greek' },
  { tex: '\\Theta', insert: '\\Theta', category: 'greek', keywords: 'Theta capital greek' },
  { tex: '\\Lambda', insert: '\\Lambda', category: 'greek', keywords: 'Lambda capital greek' },
  { tex: '\\Xi', insert: '\\Xi', category: 'greek', keywords: 'Xi capital greek' },
  { tex: '\\Pi', insert: '\\Pi', category: 'greek', keywords: 'Pi capital greek' },
  { tex: '\\Sigma', insert: '\\Sigma', category: 'greek', keywords: 'Sigma capital greek' },
  { tex: '\\Upsilon', insert: '\\Upsilon', category: 'greek', keywords: 'Upsilon capital greek' },
  { tex: '\\Phi', insert: '\\Phi', category: 'greek', keywords: 'Phi capital greek' },
  { tex: '\\Psi', insert: '\\Psi', category: 'greek', keywords: 'Psi capital greek' },
  { tex: '\\Omega', insert: '\\Omega', category: 'greek', keywords: 'Omega capital greek' },
  { tex: '\\aleph', insert: '\\aleph', category: 'greek', keywords: 'aleph hebrew' },

  // Delimiters & Brackets
  { tex: '|x|', insert: '\\left|  \\right|', category: 'delimiters', keywords: 'abs vertical bar', wide: true },
  { tex: '\\|x\\|', insert: '\\left\\|  \\right\\|', category: 'delimiters', keywords: 'norm double bar', wide: true },
  { tex: '(abc)', insert: '\\left(  \\right)', category: 'delimiters', keywords: 'parentheses brackets', wide: true },
  { tex: '[abc]', insert: '\\left[  \\right]', category: 'delimiters', keywords: 'square brackets', wide: true },
  { tex: '\\{abc\\}', insert: '\\left\\{  \\right\\}', category: 'delimiters', keywords: 'curly braces set', wide: true },
  { tex: '\\langle abc \\rangle', insert: '\\left\\langle  \\right\\rangle', category: 'delimiters', keywords: 'angle inner product', wide: true },
  { tex: '\\lfloor abc \\rfloor', insert: '\\left\\lfloor  \\right\\rfloor', category: 'delimiters', keywords: 'floor bracket', wide: true },
  { tex: '\\lceil abc \\rceil', insert: '\\left\\lceil  \\right\\rceil', category: 'delimiters', keywords: 'ceil bracket', wide: true },

  // Calculus, Fractions & Large Operators
  { tex: '\\frac{a}{b}', insert: '\\frac{}{}', category: 'calculus', keywords: 'frac fraction divide', wide: true },
  { tex: '\\frac{d^n y}{dx^n}', insert: '\\frac{d^n y}{dx^n}', category: 'calculus', keywords: 'derivative diff', wide: true },
  { tex: '\\frac{\\partial f}{\\partial x}', insert: '\\frac{\\partial f}{\\partial x}', category: 'calculus', keywords: 'partial derivative', wide: true },
  { tex: '\\int_a^b', insert: '\\int_{a}^{b} \\,dx', category: 'calculus', keywords: 'integral int', wide: true },
  { tex: '\\oint_C', insert: '\\oint_{C}', category: 'calculus', keywords: 'contour integral oint', wide: true },
  { tex: '\\lim_{x\\to\\infty}', insert: '\\lim_{x \\to \\infty}', category: 'calculus', keywords: 'limit lim', wide: true },
  { tex: '\\sum_{n=1}^{\\infty}', insert: '\\sum_{n=1}^{\\infty}', category: 'calculus', keywords: 'sum summation', wide: true },
  { tex: '\\prod_{i=1}^{n}', insert: '\\prod_{i=1}^{n}', category: 'calculus', keywords: 'prod product', wide: true },
  { tex: '\\sqrt{abc}', insert: '\\sqrt{}', category: 'calculus', keywords: 'sqrt square root', wide: true },
  { tex: '\\sqrt[n]{abc}', insert: '\\sqrt[n]{}', category: 'calculus', keywords: 'nth root sqrt', wide: true },
  { tex: '\\binom{n}{k}', insert: '\\binom{n}{k}', category: 'calculus', keywords: 'binomial choose', wide: true },
  { tex: '\\mathbb{E}[X]', insert: '\\mathbb{E}\\left[  \\right]', category: 'calculus', keywords: 'expectation mathbb E', wide: true },
  { tex: '\\arg\\min_x', insert: '\\arg\\min_{x}', category: 'calculus', keywords: 'argmin argmax', wide: true },
  { tex: '\\arg\\max_x', insert: '\\arg\\max_{x}', category: 'calculus', keywords: 'argmax', wide: true },

  // Accents & Decorations
  { tex: '\\overline{abc}', insert: '\\overline{}', category: 'accents', keywords: 'overline bar', wide: true },
  { tex: '\\underline{abc}', insert: '\\underline{}', category: 'accents', keywords: 'underline', wide: true },
  { tex: '\\widehat{abc}', insert: '\\widehat{}', category: 'accents', keywords: 'widehat hat', wide: true },
  { tex: '\\widetilde{abc}', insert: '\\widetilde{}', category: 'accents', keywords: 'widetilde tilde', wide: true },
  { tex: '\\vec{x}', insert: '\\vec{}', category: 'accents', keywords: 'vec vector arrow', wide: true },
  { tex: '\\mathbf{x}', insert: '\\mathbf{}', category: 'accents', keywords: 'mathbf bold vector', wide: true },
  { tex: '\\mathcal{L}', insert: '\\mathcal{}', category: 'accents', keywords: 'mathcal calligraphic', wide: true },
  { tex: '\\mathbb{R}', insert: '\\mathbb{R}', category: 'accents', keywords: 'mathbb real numbers', wide: true },
  { tex: '\\dot{x}', insert: '\\dot{}', category: 'accents', keywords: 'dot time derivative' },
  { tex: '\\ddot{x}', insert: '\\ddot{}', category: 'accents', keywords: 'ddot second derivative' },
  { tex: '\\bar{x}', insert: '\\bar{}', category: 'accents', keywords: 'bar mean' },
  { tex: '\\hat{x}', insert: '\\hat{}', category: 'accents', keywords: 'hat estimate' },

  // Binary Operators
  { tex: '\\pm', insert: '\\pm', category: 'operators', keywords: 'pm plus minus' },
  { tex: '\\mp', insert: '\\mp', category: 'operators', keywords: 'mp minus plus' },
  { tex: '\\times', insert: '\\times', category: 'operators', keywords: 'times multiply cross' },
  { tex: '\\div', insert: '\\div', category: 'operators', keywords: 'div divide' },
  { tex: '\\cdot', insert: '\\cdot', category: 'operators', keywords: 'cdot dot product' },
  { tex: '\\circ', insert: '\\circ', category: 'operators', keywords: 'circ compose' },
  { tex: '\\bullet', insert: '\\bullet', category: 'operators', keywords: 'bullet' },
  { tex: '\\oplus', insert: '\\oplus', category: 'operators', keywords: 'oplus direct sum' },
  { tex: '\\otimes', insert: '\\otimes', category: 'operators', keywords: 'otimes tensor product' },
  { tex: '\\odot', insert: '\\odot', category: 'operators', keywords: 'odot hadamard elementwise' },
  { tex: '\\nabla', insert: '\\nabla', category: 'operators', keywords: 'nabla gradient' },
  { tex: '\\partial', insert: '\\partial', category: 'operators', keywords: 'partial' },
  { tex: '\\infty', insert: '\\infty', category: 'operators', keywords: 'infty infinity' },
  { tex: '\\ell', insert: '\\ell', category: 'operators', keywords: 'ell loss' },
  { tex: '\\top', insert: '\\top', category: 'operators', keywords: 'top transpose' },
  { tex: '\\perp', insert: '\\perp', category: 'operators', keywords: 'perp orthogonal perpendicular' },

  // Relations
  { tex: '\\le', insert: '\\le', category: 'relations', keywords: 'le leq less equal' },
  { tex: '\\ge', insert: '\\ge', category: 'relations', keywords: 'ge geq greater equal' },
  { tex: '\\neq', insert: '\\neq', category: 'relations', keywords: 'neq not equal' },
  { tex: '\\approx', insert: '\\approx', category: 'relations', keywords: 'approx approximately' },
  { tex: '\\equiv', insert: '\\equiv', category: 'relations', keywords: 'equiv equivalent' },
  { tex: '\\sim', insert: '\\sim', category: 'relations', keywords: 'sim distributed similar' },
  { tex: '\\simeq', insert: '\\simeq', category: 'relations', keywords: 'simeq' },
  { tex: '\\cong', insert: '\\cong', category: 'relations', keywords: 'cong congruent' },
  { tex: '\\propto', insert: '\\propto', category: 'relations', keywords: 'propto proportional' },
  { tex: '\\ll', insert: '\\ll', category: 'relations', keywords: 'll much less' },
  { tex: '\\gg', insert: '\\gg', category: 'relations', keywords: 'gg much greater' },
  { tex: '\\triangleq', insert: '\\triangleq', category: 'relations', keywords: 'triangleq defined as' },
  { tex: '\\preceq', insert: '\\preceq', category: 'relations', keywords: 'preceq psd' },
  { tex: '\\succeq', insert: '\\succeq', category: 'relations', keywords: 'succeq psd' },

  // Sets & Logic
  { tex: '\\in', insert: '\\in', category: 'logic', keywords: 'in member element' },
  { tex: '\\notin', insert: '\\notin', category: 'logic', keywords: 'notin not member' },
  { tex: '\\subset', insert: '\\subset', category: 'logic', keywords: 'subset' },
  { tex: '\\subseteq', insert: '\\subseteq', category: 'logic', keywords: 'subseteq' },
  { tex: '\\cup', insert: '\\cup', category: 'logic', keywords: 'cup union' },
  { tex: '\\cap', insert: '\\cap', category: 'logic', keywords: 'cap intersection' },
  { tex: '\\setminus', insert: '\\setminus', category: 'logic', keywords: 'setminus difference' },
  { tex: '\\emptyset', insert: '\\emptyset', category: 'logic', keywords: 'emptyset empty set' },
  { tex: '\\forall', insert: '\\forall', category: 'logic', keywords: 'forall for all' },
  { tex: '\\exists', insert: '\\exists', category: 'logic', keywords: 'exists there exists' },
  { tex: '\\neg', insert: '\\neg', category: 'logic', keywords: 'neg not logic' },
  { tex: '\\land', insert: '\\land', category: 'logic', keywords: 'land and' },
  { tex: '\\lor', insert: '\\lor', category: 'logic', keywords: 'lor or' },
  { tex: '\\therefore', insert: '\\therefore', category: 'logic', keywords: 'therefore' },
  { tex: '\\because', insert: '\\because', category: 'logic', keywords: 'because' },

  // Arrows
  { tex: '\\to', insert: '\\to', category: 'arrows', keywords: 'to rightarrow arrow' },
  { tex: '\\leftarrow', insert: '\\leftarrow', category: 'arrows', keywords: 'leftarrow' },
  { tex: '\\leftrightarrow', insert: '\\leftrightarrow', category: 'arrows', keywords: 'leftrightarrow' },
  { tex: '\\Rightarrow', insert: '\\Rightarrow', category: 'arrows', keywords: 'Rightarrow implies' },
  { tex: '\\Leftarrow', insert: '\\Leftarrow', category: 'arrows', keywords: 'Leftarrow' },
  { tex: '\\Leftrightarrow', insert: '\\Leftrightarrow', category: 'arrows', keywords: 'Leftrightarrow iff' },
  { tex: '\\mapsto', insert: '\\mapsto', category: 'arrows', keywords: 'mapsto maps to' },
  { tex: '\\uparrow', insert: '\\uparrow', category: 'arrows', keywords: 'uparrow' },
  { tex: '\\downarrow', insert: '\\downarrow', category: 'arrows', keywords: 'downarrow' },
  { tex: '\\hookrightarrow', insert: '\\hookrightarrow', category: 'arrows', keywords: 'hookrightarrow injection' },
  { tex: '\\xrightarrow{f}', insert: '\\xrightarrow{}', category: 'arrows', keywords: 'xrightarrow labeled arrow', wide: true },
]

interface TikzGroup {
  titleZh: string
  titleEn: string
  items: Array<{
    code: string
    insert: string
    descZh: string
    descEn: string
  }>
}

const TIKZ_GROUPS: readonly TikzGroup[] = [
  {
    titleZh: '通用',
    titleEn: 'General',
    items: [
      {
        code: '\\begin{tikzpicture} ... \\end{tikzpicture}',
        insert: '\\begin{tikzpicture}[>=stealth, node distance=1.2cm]\n  \n\\end{tikzpicture}',
        descZh: 'TikZ 绘图环境',
        descEn: 'TikZ picture env',
      },
      {
        code: '\\coordinate (X) at (3,5);',
        insert: '\\coordinate (X) at (3,5);',
        descZh: '命名点 X',
        descEn: 'Named coordinate X',
      },
      {
        code: '\\node (X) at (3,5) {};',
        insert: '\\node (X) at (3,5) {};',
        descZh: '放置节点并命名为 X',
        descEn: 'Place named node X',
      },
    ],
  },
  {
    titleZh: '坐标规格',
    titleEn: 'Coordinates',
    items: [
      { code: '(x,y)', insert: '(0,0)', descZh: '笛卡尔坐标', descEn: 'Cartesian coords' },
      { code: '(\\theta:r)', insert: '(45:2cm)', descZh: '极坐标', descEn: 'Polar coords' },
      { code: '($(A) + {sin(60)}*(B)$)', insert: '($(A) + {sin(60)}*(B)$)', descZh: '坐标计算 (calc)', descEn: 'Coordinate calc' },
      { code: '($(A)!.25!(B)$)', insert: '($(A)!.25!(B)$)', descZh: '从 (A) 25% 到 (B)', descEn: '25% from A to B' },
      { code: '($(A)!3cm!30:(B)$)', insert: '($(A)!3cm!30:(B)$)', descZh: '距 A 3cm 并旋转 30°', descEn: '3cm rotated 30°' },
      { code: '($(A)!(B)!(C)$)', insert: '($(A)!(B)!(C)$)', descZh: '(B) 在线段 (AC) 上投影', descEn: 'Projection of B on AC' },
    ],
  },
  {
    titleZh: '节点与定位 (positioning)',
    titleEn: 'Nodes & Positioning',
    items: [
      {
        code: '\\node[above=1cm of A.north] {text};',
        insert: '\\node[above=1cm of A.north] {};',
        descZh: '在现有锚点上方 1cm 定位',
        descEn: 'Place 1cm above anchor',
      },
      {
        code: '\\node[draw, rounded corners, fill=blue!10] (B) {Block};',
        insert: '\\node[draw, rounded corners, fill=blue!10, minimum width=2cm, minimum height=0.8cm] (B) {Block};',
        descZh: '圆角带边框填充模块',
        descEn: 'Styled rounded block',
      },
      {
        code: '\\node[circle, draw, inner sep=2pt] (C) {$x$};',
        insert: '\\node[circle, draw, inner sep=2pt] (C) {$x$};',
        descZh: '圆形数学节点',
        descEn: 'Circular math node',
      },
    ],
  },
  {
    titleZh: '路径与箭头',
    titleEn: 'Paths & Arrows',
    items: [
      { code: '\\draw (A) -- (B);', insert: '\\draw (A) -- (B);', descZh: '直线', descEn: 'Straight line' },
      { code: '\\draw[->, thick] (A) -- (B);', insert: '\\draw[->, thick] (A) -- (B);', descZh: '粗箭头连线', descEn: 'Thick arrow' },
      { code: '\\draw[->] (A) |- (B);', insert: '\\draw[->] (A) |- (B);', descZh: '先竖后横折线', descEn: 'Vertical then horizontal' },
      { code: '\\draw[->] (A) -| (B);', insert: '\\draw[->] (A) -| (B);', descZh: '先横后竖折线', descEn: 'Horizontal then vertical' },
      { code: '\\draw[->] (A) to[bend left=20] (B);', insert: '\\draw[->] (A) to[bend left=20] (B);', descZh: '平滑弯曲箭头', descEn: 'Curved bend arrow' },
      { code: '\\draw[dashed] (0,0) rectangle (2,1);', insert: '\\draw[dashed] (0,0) rectangle (2,1);', descZh: '虚线矩形框', descEn: 'Dashed rectangle' },
    ],
  },
  {
    titleZh: '循环与样式',
    titleEn: 'Loops & Styles',
    items: [
      {
        code: '\\foreach \\x in {1,...,5} { ... }',
        insert: '\\foreach \\x in {1,...,5} {\n  \\node at (\\x,0) {\\x};\n}',
        descZh: '循环批量绘制',
        descEn: 'Foreach loop',
      },
      {
        code: '\\begin{scope}[shift={(3,0)}] ... \\end{scope}',
        insert: '\\begin{scope}[shift={(3,0)}]\n  \n\\end{scope}',
        descZh: '局部平移/缩放作用域',
        descEn: 'Local transform scope',
      },
    ],
  },
]

const katexHtmlCache = new Map<string, string>()

function renderSymbolKatex(tex: string): string {
  const cached = katexHtmlCache.get(tex)
  if (cached !== undefined) return cached
  try {
    const html = katex.renderToString(tex, {
      displayMode: false,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'html',
    })
    katexHtmlCache.set(tex, html)
    return html
  } catch {
    return tex
  }
}

export interface SymbolTikzPanelProps {
  lang: PluginLang
  onInsert: (snippet: string) => void
}

export function SymbolTikzPanel({ lang, onInsert }: SymbolTikzPanelProps) {
  const isZh = lang === 'zh'
  const [subTab, setSubTab] = useState<'symbols' | 'tikz'>('symbols')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<string>('all')

  useEffect(() => {
    ensureKatexStylesheet()
  }, [])

  const q = search.trim().toLowerCase()

  const filteredSymbols = useMemo(() => {
    return MATH_SYMBOLS.filter(item => {
      if (category !== 'all' && item.category !== category) return false
      if (!q) return true
      return (
        item.tex.toLowerCase().includes(q) ||
        item.insert.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
      )
    })
  }, [category, q])

  const normalSymbols = useMemo(() => filteredSymbols.filter(s => !s.wide), [filteredSymbols])
  const wideSymbols = useMemo(() => filteredSymbols.filter(s => s.wide), [filteredSymbols])

  const filteredTikz = useMemo(() => {
    if (!q) return TIKZ_GROUPS
    return TIKZ_GROUPS.map(g => ({
      ...g,
      items: g.items.filter(
        it =>
          it.code.toLowerCase().includes(q) ||
          it.descZh.toLowerCase().includes(q) ||
          it.descEn.toLowerCase().includes(q),
      ),
    })).filter(g => g.items.length > 0)
  }, [q])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div className="dsh-lw-sym-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'symbols'}
          className={`dsh-lw-sym-tab ${subTab === 'symbols' ? 'active' : ''}`}
          onClick={() => setSubTab('symbols')}
        >
          {isZh ? '符号' : 'Symbols'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'tikz'}
          className={`dsh-lw-sym-tab ${subTab === 'tikz' ? 'active' : ''}`}
          onClick={() => setSubTab('tikz')}
        >
          TikZ
        </button>
      </div>

      <input
        className="dsh-lw-input"
        style={{ height: 26, fontSize: 12, marginBottom: 4 }}
        placeholder={isZh ? '搜索符号、命令或 TikZ…' : 'Search symbols or TikZ…'}
        value={search}
        onChange={e => setSearch(e.target.value)}
      />

      {subTab === 'symbols' ? (
        <>
          <select
            className="dsh-lw-select"
            style={{ width: '100%', maxWidth: 'none', height: 26, fontSize: 12, marginBottom: 6 }}
            value={category}
            onChange={e => setCategory(e.target.value)}
          >
            <option value="all">{isZh ? '全部类别 (All)' : 'All Categories'}</option>
            <option value="greek">{isZh ? '希腊字母 (Greek)' : 'Greek Letters'}</option>
            <option value="delimiters">{isZh ? '括号与定界符 (Delimiters)' : 'Delimiters'}</option>
            <option value="calculus">{isZh ? '微积分与结构 (Calculus & Frac)' : 'Calculus & Structures'}</option>
            <option value="accents">{isZh ? '修饰与字体 (Accents & Fonts)' : 'Accents & Fonts'}</option>
            <option value="operators">{isZh ? '运算符 (Operators)' : 'Operators'}</option>
            <option value="relations">{isZh ? '关系符号 (Relations)' : 'Relations'}</option>
            <option value="logic">{isZh ? '集合与逻辑 (Sets & Logic)' : 'Sets & Logic'}</option>
            <option value="arrows">{isZh ? '箭头 (Arrows)' : 'Arrows'}</option>
          </select>

          {normalSymbols.length > 0 ? (
            <div className="dsh-lw-sym-grid">
              {normalSymbols.map(item => (
                <button
                  key={item.tex}
                  type="button"
                  className="dsh-lw-sym-cell"
                  title={item.insert}
                  onClick={() => onInsert(item.insert)}
                  dangerouslySetInnerHTML={{ __html: renderSymbolKatex(item.tex) }}
                />
              ))}
            </div>
          ) : null}

          {wideSymbols.length > 0 ? (
            <>
              {normalSymbols.length > 0 ? (
                <div className="dsh-lw-sym-cat-title">
                  {isZh ? '结构与大型算子' : 'Structures & Operators'}
                </div>
              ) : null}
              <div className="dsh-lw-sym-grid wide">
                {wideSymbols.map(item => (
                  <button
                    key={item.tex}
                    type="button"
                    className="dsh-lw-sym-cell wide"
                    title={item.insert}
                    onClick={() => onInsert(item.insert)}
                    dangerouslySetInnerHTML={{ __html: renderSymbolKatex(item.tex) }}
                  />
                ))}
              </div>
            </>
          ) : null}

          {filteredSymbols.length === 0 ? (
            <div style={{ padding: 12, textAlign: 'center', fontSize: 12, color: 'var(--lw-fg-tertiary)' }}>
              {isZh ? '未找到匹配的数学符号' : 'No matching symbols'}
            </div>
          ) : null}
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {filteredTikz.map(group => (
            <div key={group.titleEn}>
              <div className="dsh-lw-sym-cat-title">{isZh ? group.titleZh : group.titleEn}</div>
              {group.items.map(it => (
                <button
                  key={it.code}
                  type="button"
                  className="dsh-lw-tikz-row"
                  title={it.insert}
                  onClick={() => onInsert(it.insert)}
                >
                  <span className="dsh-lw-tikz-code">{it.code}</span>
                  <span className="dsh-lw-tikz-desc">{isZh ? it.descZh : it.descEn}</span>
                </button>
              ))}
            </div>
          ))}
          {filteredTikz.length === 0 ? (
            <div style={{ padding: 12, textAlign: 'center', fontSize: 12, color: 'var(--lw-fg-tertiary)' }}>
              {isZh ? '未找到匹配的 TikZ 片段' : 'No matching TikZ snippets'}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

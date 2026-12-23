import type { LatexWorkshopConfig } from './types.js'

/**
 * Default configuration aligned with LaTeX-Workshop Plus (10.12.4-plus.0):
 * - Default output directory: `.output`
 * - Full PDF + Pandoc/make4ht HTML recipes & tools
 * - Translation with primary + fallback engine
 * - DSH multi-file native-tabs sidebar integration
 */
export const DEFAULT_CONFIG: LatexWorkshopConfig = {
  'latex.outDir': '.output',
  'latex.recipe.default': 'first',
  'latex.autoBuild.run': 'onFileChange',
  'latex.autoBuild.interval': 1000,
  'latex.autoBuild.cleanAndRetry.enabled': true,
  'latex.tools': [
    {
      name: 'latexmk',
      command: 'latexmk',
      args: [
        '-synctex=1',
        '-interaction=nonstopmode',
        '-file-line-error',
        '-pdf',
        '-outdir=%OUTDIR%',
        '%DOC%',
      ],
    },
    {
      name: 'xelatexmk',
      command: 'latexmk',
      args: [
        '-synctex=1',
        '-interaction=nonstopmode',
        '-file-line-error',
        '-xelatex',
        '-outdir=%OUTDIR%',
        '%DOC%',
      ],
    },
    {
      name: 'lualatexmk',
      command: 'latexmk',
      args: [
        '-synctex=1',
        '-interaction=nonstopmode',
        '-file-line-error',
        '-lualatex',
        '-outdir=%OUTDIR%',
        '%DOC%',
      ],
    },
    {
      name: 'pdflatex',
      command: 'pdflatex',
      args: [
        '-synctex=1',
        '-interaction=nonstopmode',
        '-file-line-error',
        '-output-directory=%OUTDIR%',
        '%DOC%',
      ],
    },
    {
      name: 'xelatex',
      command: 'xelatex',
      args: [
        '-synctex=1',
        '-interaction=nonstopmode',
        '-file-line-error',
        '-output-directory=%OUTDIR%',
        '%DOC%',
      ],
    },
    {
      name: 'lualatex',
      command: 'lualatex',
      args: [
        '-synctex=1',
        '-interaction=nonstopmode',
        '-file-line-error',
        '-output-directory=%OUTDIR%',
        '%DOC%',
      ],
    },
    {
      name: 'bibtex',
      command: 'bibtex',
      args: ['%DOCFILE%'],
    },
    {
      name: 'biber',
      command: 'biber',
      args: ['--output-directory=%OUTDIR%', '%DOCFILE%'],
    },
    {
      name: 'pandoc',
      command: 'pandoc',
      args: [
        '%DOC%',
        '-f',
        'latex',
        '-t',
        'html5',
        '--standalone',
        '--mathjax',
        '--citeproc',
        '-o',
        '%OUTDIR%/%DOCFILE%.html',
      ],
    },
    {
      name: 'make4ht',
      command: 'make4ht',
      args: [
        '-d',
        '%OUTDIR%',
        '-u',
        '%DOC%',
        'mathjax',
      ],
    },
  ],
  'latex.recipes': [
    { name: 'latexmk (pdflatex)', tools: ['latexmk'] },
    { name: 'latexmk (xelatex)', tools: ['xelatexmk'] },
    { name: 'latexmk (lualatex)', tools: ['lualatexmk'] },
    { name: 'pdflatex -> bibtex -> pdflatex*2', tools: ['pdflatex', 'bibtex', 'pdflatex', 'pdflatex'] },
    { name: 'xelatex -> bibtex -> xelatex*2', tools: ['xelatex', 'bibtex', 'xelatex', 'xelatex'] },
    { name: 'pdflatex -> biber -> pdflatex*2', tools: ['pdflatex', 'biber', 'pdflatex', 'pdflatex'] },
    { name: 'pdflatex', tools: ['pdflatex'] },
    { name: 'xelatex', tools: ['xelatex'] },
  ],
  'latex.build.forceRecipeUsage': true,
  'latex.rootFile.doNotPrompt': true,
  'latex.rootFile.useSubFile': true,
  'latex.clean.fileTypes': [
    '*.aux', '*.bbl', '*.blg', '*.idx', '*.ind', '*.lof', '*.lot', '*.out',
    '*.toc', '*.acn', '*.acr', '*.alg', '*.glg', '*.glo', '*.gls', '*.fls',
    '*.log', '*.fdb_latexmk', '*.snm', '*.synctex(busy)', '*.synctex.gz(busy)',
    '*.nav', '*.vrb', '*.run.xml', '*.bcf',
  ],
  'latex.clean.method': 'glob',
  'latex.autoClean.run': 'never',
  'latex.external.build.command': '',
  'latex.external.build.args': [],
  'latex.env.path': '',
  'docker.enabled': false,
  'docker.image.latex': '',

  'html.recipe': 'pandoc',
  'html.tools': [
    {
      name: 'pandoc',
      command: 'pandoc',
      args: [
        '%DOC%',
        '-f',
        'latex',
        '-t',
        'html5',
        '--standalone',
        '--mathjax',
        '-o',
        '%OUTDIR%/%DOCFILE%.html',
      ],
    },
    {
      name: 'make4ht',
      command: 'make4ht',
      args: [
        '-d',
        '%OUTDIR%',
        '-u',
        '%DOC%',
        'mathjax',
      ],
    },
  ],
  'html.outDir': '.output',
  'html.theme': 'auto',
  'html.viewer': 'tab',
  'htmlPdf.build.parallel.enabled': true,

  'html.translation.enabled': false,
  'html.translation.engine': 'google',
  'html.translation.sourceLanguage': 'auto',
  'html.translation.targetLanguage': 'zh-CN',
  'html.translation.maxConcurrency': 4,
  'html.translation.maxRetries': 2,
  'html.translation.fallback.enabled': false,
  'html.translation.fallback.engine': 'google',
  'html.translation.fallback.maxRetries': 2,
  'html.translation.google': {
    baseUrl: 'https://translate.googleapis.com/translate_a/single',
  },
  'html.translation.microsoft': {
    baseUrl: 'https://api.cognitive.microsofttranslator.com/translate',
    region: '',
    credentialRef: 'dsh-latex-workshop.microsoft.apiKey',
  },
  'html.translation.ai': {
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    credentialRef: 'dsh-latex-workshop.ai.apiKey',
    extraBody: {},
  },
  'html.translation.fallback.google': {
    baseUrl: 'https://translate.googleapis.com/translate_a/single',
  },
  'html.translation.fallback.microsoft': {
    baseUrl: 'https://api.cognitive.microsofttranslator.com/translate',
    region: '',
    credentialRef: 'dsh-latex-workshop.fallback.microsoft.apiKey',
  },
  'html.translation.fallback.ai': {
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    credentialRef: 'dsh-latex-workshop.fallback.ai.apiKey',
    extraBody: {},
  },
  'view.pdf.translation.enabled': true,

  'view.pdf.theme': 'auto',
  'view.pdf.zoom': 'page-width',
  'view.pdf.invert': 0,
  'view.pdf.synctex.keybinding': 'ctrl-click',
  'view.pdf.ref.viewer': 'auto',
  'synctex.path': 'synctex',
  'synctex.afterBuild.enabled': false,

  'intellisense.enabled': true,
  'intellisense.package.enabled': true,
  'intellisense.citation.label': 'bibtex key',
  'hover.preview.enabled': true,
  'hover.preview.mathjax.enabled': true,
  'hover.ref.enabled': true,
  'hover.citation.enabled': true,
  'view.outline.sections': ['section', 'subsection', 'subsubsection', 'paragraph', 'chapter', 'part'],
  'view.outline.floats.enabled': true,
  'view.outline.sync.viewer': true,

  'linting.chktex.enabled': false,
  'linting.chktex.exec.path': 'chktex',
  'linting.chktex.exec.args': ['-wall', '-n22', '-n30', '-e16', '-q'],
  'linting.lacheck.enabled': false,
  'linting.duplicateLabel.enabled': true,
  'formatting.latex': 'latexindent',
  'latexindent.path': 'latexindent',
  'latexindent.args': ['-c', '%DIR%/', '%TMPFILE%', '-y=defaultIndent: \'%INDENT%\''],
  'bibtex-format.tab': '2 spaces',
  'bibtex-format.sort.enabled': false,
  'bibtex-format.sortby': ['key'],
  'texcount.path': 'texcount',

  'dsh.paperDir': '',
  'dsh.rootFile': '',
  'dsh.rootLocked': false,
  'dsh.sidebar.openMode': 'native-tabs',
  'dsh.sidebar.defaultView': 'latex-pdf',
  'dsh.tab.defaultView': 'latex-pdf',
  'dsh.splitRatio': 0.5,
  'dsh.editor.fontSize': 13,
  'dsh.editor.fontFamily': '',
  'dsh.editor.wordWrap': true,
  'dsh.editor.autoSave': 'afterDelay',
  'dsh.editor.autoSaveDelay': 1000,
  'dsh.editor.autoSaveOnBuild': true,
  'dsh.editor.synctex.keybinding': 'follow',
  'dsh.composer.autoHideOnSend': true,
  'dsh.quote.sideChatTarget': 'ask',
  'dsh.agentTools.enabled': true,
  'dsh.completion.dictionary.enabled': true,
  'dsh.completion.dictionary.source': 'dictionary',
  'dsh.completion.dictionary.ai.provider': '',
  'dsh.completion.dictionary.ai.model': '',
  'dsh.completion.ai.enabled': false,
  'dsh.completion.ai.provider': '',
  'dsh.completion.ai.model': '',
  'dsh.completion.ai.debounceMs': 250,

  extra: {},
}

export interface PresetProfile {
  id: string
  nameZh: string
  nameEn: string
  descriptionZh: string
  descriptionEn: string
  patch: Partial<LatexWorkshopConfig>
}

export const PRESET_PROFILES: readonly PresetProfile[] = [
  {
    id: 'xelatex-zh',
    nameZh: 'XeLaTeX 学术中文（推荐）',
    nameEn: 'XeLaTeX Academic (CJK)',
    descriptionZh: '默认使用 xelatexmk + .output 输出目录，原生支持中文/Unicode 字体与自动增量编译。',
    descriptionEn: 'Uses xelatexmk with .output directory for full Unicode/CJK font support and incremental builds.',
    patch: {
      'latex.recipe.default': 'latexmk (xelatex)',
      'latex.outDir': '.output',
      'htmlPdf.build.parallel.enabled': false,
    },
  },
  {
    id: 'pdflatex-ccf',
    nameZh: 'PDFLaTeX + BibTeX（英文顶会）',
    nameEn: 'PDFLaTeX + BibTeX (CCF/arXiv)',
    descriptionZh: '标准英文论文编译链（latexmk -pdf），完美兼容 IEEE/ACM/ICML/NeurIPS/AAAI 模板。',
    descriptionEn: 'Standard English conference toolchain (latexmk -pdf) compatible with IEEE/ACM/ICML/NeurIPS/AAAI.',
    patch: {
      'latex.recipe.default': 'latexmk (pdflatex)',
      'latex.outDir': '.output',
      'htmlPdf.build.parallel.enabled': false,
    },
  },
  {
    id: 'dual-html-pdf',
    nameZh: 'HTML + PDF 并行双编（含双语翻译）',
    nameEn: 'Parallel HTML + PDF + Translation',
    descriptionZh: '同时编译 PDF 与 Pandoc HTML5，默认开启双屏预览与 PDF/HTML 翻译支持。',
    descriptionEn: 'Compiles PDF and Pandoc HTML5 in parallel with combined split preview and translation enabled.',
    patch: {
      'latex.recipe.default': 'latexmk (pdflatex)',
      'html.recipe': 'pandoc',
      'htmlPdf.build.parallel.enabled': true,
      'dsh.tab.defaultView': 'html-pdf',
      'view.pdf.translation.enabled': true,
      'html.translation.enabled': true,
    },
  },
  {
    id: 'lualatex-modern',
    nameZh: 'LuaLaTeX 现代引擎 + Biber',
    nameEn: 'LuaLaTeX + Biber',
    descriptionZh: '适合 BibLaTeX 现代文献管理、TikZ 大图与 OpenType 字体排版。',
    descriptionEn: 'Ideal for BibLaTeX, complex TikZ graphics, and modern OpenType typography.',
    patch: {
      'latex.recipe.default': 'latexmk (lualatex)',
      'latex.outDir': '.output',
    },
  },
]

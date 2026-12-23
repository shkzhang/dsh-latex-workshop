/**
 * Shared types across Host engine, HTTP/WS transport, and Client React UI.
 * Zero Node/DOM runtime imports so both Node and browser bundles import cleanly.
 */

export type ViewMode =
  | 'latex'
  | 'html'
  | 'pdf'
  | 'latex-pdf'
  | 'latex-html'
  | 'html-pdf'
  | 'triple'

export interface VisiblePanes {
  latex: boolean
  html: boolean
  pdf: boolean
}

export type PreviewTheme = 'auto' | 'normal' | 'dark' | 'sepia'
export type ResolvedPreviewTheme = 'normal' | 'dark' | 'sepia'
export type SidebarOpenMode = 'native-tabs' | 'workbench-tabs'
export type AutoBuildMode = 'onFileChange' | 'onSave' | 'never'
export type EditorAutoSaveMode = 'off' | 'afterDelay' | 'onFocusChange'
export type TranslationEngineName = 'google' | 'microsoft' | 'ai' | 'dsh'

export interface LatexToolConfig {
  name: string
  command: string
  args?: string[]
  env?: Record<string, string>
}

export interface LatexRecipeConfig {
  name: string
  tools: string[]
}

export interface TranslationEngineSettings {
  baseUrl: string
  apiKey?: string
  credentialRef?: string
  region?: string
  model?: string
  extraBody?: Record<string, unknown>
}

export interface LatexWorkshopConfig {
  /** Compilation */
  'latex.outDir': string
  'latex.recipe.default': string
  'latex.autoBuild.run': AutoBuildMode
  'latex.autoBuild.interval': number
  'latex.autoBuild.cleanAndRetry.enabled': boolean
  'latex.tools': LatexToolConfig[]
  'latex.recipes': LatexRecipeConfig[]
  'latex.build.forceRecipeUsage': boolean
  'latex.rootFile.doNotPrompt': boolean
  'latex.rootFile.useSubFile': boolean
  'latex.clean.fileTypes': string[]
  'latex.clean.method': 'glob' | 'latexmk'
  'latex.autoClean.run': 'never' | 'onFailed' | 'onBuilt'
  'latex.external.build.command': string
  'latex.external.build.args': string[]
  'latex.env.path': string
  'docker.enabled': boolean
  'docker.image.latex': string

  /** HTML & Parallel Build (LaTeX-Workshop Plus) */
  'html.recipe': string
  'html.tools': LatexToolConfig[]
  'html.outDir': string
  'html.theme': PreviewTheme
  'html.viewer': 'tab' | 'browser'
  'htmlPdf.build.parallel.enabled': boolean

  /** Translation (LaTeX-Workshop Plus + DSH LLM) */
  'html.translation.enabled': boolean
  'html.translation.engine': TranslationEngineName
  'html.translation.sourceLanguage': string
  'html.translation.targetLanguage': string
  'html.translation.maxConcurrency': number
  'html.translation.maxRetries': number
  'html.translation.fallback.enabled': boolean
  'html.translation.fallback.engine': TranslationEngineName
  'html.translation.fallback.maxRetries': number
  'html.translation.google': TranslationEngineSettings
  'html.translation.microsoft': TranslationEngineSettings
  'html.translation.ai': TranslationEngineSettings
  'html.translation.fallback.google': TranslationEngineSettings
  'html.translation.fallback.microsoft': TranslationEngineSettings
  'html.translation.fallback.ai': TranslationEngineSettings
  'view.pdf.translation.enabled': boolean

  /** PDF Viewer & SyncTeX */
  'view.pdf.theme': PreviewTheme
  'view.pdf.zoom': string
  'view.pdf.invert': number
  'view.pdf.synctex.keybinding': 'ctrl-click' | 'double-click'
  'view.pdf.ref.viewer': 'auto' | 'tab' | 'external'
  'synctex.path': string
  'synctex.afterBuild.enabled': boolean

  /** Editor, Intellisense, Hover & Outline */
  'intellisense.enabled': boolean
  'intellisense.package.enabled': boolean
  'intellisense.citation.label': 'bibtex key' | 'title' | 'authors'
  'hover.preview.enabled': boolean
  'hover.preview.mathjax.enabled': boolean
  'hover.ref.enabled': boolean
  'hover.citation.enabled': boolean
  'view.outline.sections': string[]
  'view.outline.floats.enabled': boolean
  'view.outline.sync.viewer': boolean

  /** Linting, Formatting & Extras */
  'linting.chktex.enabled': boolean
  'linting.chktex.exec.path': string
  'linting.chktex.exec.args': string[]
  'linting.lacheck.enabled': boolean
  'linting.duplicateLabel.enabled': boolean
  'formatting.latex': 'latexindent' | 'tex-fmt' | 'none'
  'latexindent.path': string
  'latexindent.args': string[]
  'bibtex-format.tab': string
  'bibtex-format.sort.enabled': boolean
  'bibtex-format.sortby': string[]
  'texcount.path': string

  /** DSH UI & Multi-file Integration */
  'dsh.paperDir': string
  'dsh.rootFile': string
  'dsh.rootLocked': boolean
  'dsh.sidebar.openMode': SidebarOpenMode
  'dsh.sidebar.defaultView': ViewMode
  'dsh.tab.defaultView': ViewMode
  'dsh.splitRatio': number
  'dsh.editor.fontSize': number
  'dsh.editor.fontFamily': string
  'dsh.editor.wordWrap': boolean
  'dsh.editor.autoSave': EditorAutoSaveMode
  'dsh.editor.autoSaveDelay': number
  'dsh.editor.autoSaveOnBuild': boolean
  'dsh.editor.synctex.keybinding': 'follow' | 'ctrl-click' | 'double-click'
  'dsh.composer.autoHideOnSend': boolean
  'dsh.quote.sideChatTarget'?: SideChatTargetPreference
  'dsh.agentTools.enabled': boolean
  'dsh.completion.dictionary.enabled': boolean
  'dsh.completion.dictionary.source': WordCompletionSource
  'dsh.completion.dictionary.ai.provider': string
  'dsh.completion.dictionary.ai.model': string
  'dsh.completion.ai.enabled': boolean
  'dsh.completion.ai.provider': string
  'dsh.completion.ai.model': string
  'dsh.completion.ai.debounceMs': number

  /** Preserved raw extra latex-workshop.* keys (for full 213-key fidelity) */
  extra: Record<string, unknown>
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info'

export interface LatexDiagnostic {
  id: string
  file: string
  line: number
  column?: number
  severity: DiagnosticSeverity
  source: 'LaTeX' | 'BibTeX' | 'Biber' | 'ChkTeX' | 'LaCheck' | 'DuplicateLabel' | 'HTML'
  message: string
  raw?: string
}

export interface OutlineNode {
  id: string
  label: string
  number?: string
  detail?: string
  kind: 'section' | 'subsection' | 'subsubsection' | 'figure' | 'table' | 'label' | 'bib' | 'input' | 'frame'
  level: number
  file: string
  line: number
  children: OutlineNode[]
}

export interface DshModelGroup {
  id: string
  name: string
  models: Array<{ id: string; name: string }>
}

export interface ProjectFileEntry {
  path: string
  relativePath: string
  name: string
  ext: string
  isRootCandidate: boolean
  isCurrentRoot: boolean
  includedByRoot: boolean
  errorCount: number
  warningCount: number
  mtimeMs: number
}

export interface BuildState {
  pdfBuilding: boolean
  htmlBuilding: boolean
  lastRecipe?: string
  lastStatus: 'idle' | 'building' | 'success' | 'error'
  lastBuildAt?: number
  lastDurationMs?: number
  lastError?: string
  pdfPath?: string
  pdfExists: boolean
  pdfMtimeMs?: number
  htmlPath?: string
  htmlExists: boolean
  htmlMtimeMs?: number
}

export interface RootProjectOption {
  path: string
  relativePath: string
  paperDir: string
  paperDirRelative: string
}

export interface WorkspaceProjectSnapshot {
  workspace: string
  paperDir: string
  paperDirRelative: string
  rootFile: string | null
  rootLocked: boolean
  activeFile: string | null
  rootProjects: RootProjectOption[]
  files: ProjectFileEntry[]
  dirs?: string[]
  build: BuildState
  diagnostics: LatexDiagnostic[]
  outline: OutlineNode[]
  recentLogs: string[]
}

export interface SyncTexBox {
  page: number
  h: number
  v: number
  width: number
  height: number
}

export interface SyncTexForwardResult {
  pdfFile: string
  page: number
  x: number
  y: number
  h?: number
  v?: number
  width?: number
  height?: number
  boxes?: SyncTexBox[]
}

export interface SyncTexBackwardResult {
  file: string
  line: number
  column: number
}

export interface WordCountResult {
  words: number
  headers: number
  captions: number
  mathInline: number
  mathDisplay: number
  files: number
  rawOutput: string
}

export interface CheckCitesResult {
  unused: string[]
  undefinedCites: string[]
  rawOutput: string
}

export interface ToolEnvCheck {
  name: string
  command: string
  available: boolean
  resolvedPath?: string
  version?: string
  category: 'tex' | 'html' | 'sync' | 'lint' | 'format' | 'media'
}

export type WordCompletionSource = 'dictionary' | 'ai'

export interface CompletionEntry {
  label: string
  insertText: string
  kind: 'command' | 'environment' | 'package' | 'citation' | 'reference' | 'symbol' | 'snippet' | 'file'
  detail?: string
  documentation?: string
  packageName?: string
  triggerSuggest?: boolean
  boost?: number
}

export interface DictionaryWordEntry {
  word: string
  phonetic?: string
  translation: string
  definition?: string
  tag?: string
  rank?: number
  userFreq?: number
}

export interface DictionaryStatus {
  installed: boolean
  bundled?: boolean
  edition?: 'builtin' | 'bundled' | 'full'
  bundledWordCount?: number
  bundledBytes?: number
  source: 'builtin' | 'ecdict'
  wordCount: number
  builtinCount: number
  diskBytes: number
  updatedAt?: number
  downloading: boolean
  phase: 'idle' | 'downloading' | 'indexing' | 'ready' | 'error'
  downloadedBytes: number
  totalBytes: number
  parsedCount: number
  error?: string
  license: string
  sourceName: string
  sourceUrl: string
}

export interface TranslationRequestPayload {
  parts: string[]
  engine?: TranslationEngineName
  sourceLanguage?: string
  targetLanguage?: string
  workspace?: string
  stream?: boolean
}

export interface TranslationResponsePayload {
  engine: TranslationEngineName
  targetLanguage: string
  translatedParts: string[]
  cached: boolean
  fallback?: boolean
}

export interface PdfTranslationRequestPayload {
  workspace: string
  pdfFile: string
  page: number
  x: number
  y: number
  endPage?: number
  endX?: number
  endY?: number
  selectedText?: string
  sourceLanguage?: string
  targetLanguage?: string
  stream?: boolean
}

export interface TranslationStreamChunk {
  type: 'meta' | 'delta' | 'done' | 'error'
  text?: string
  engine?: TranslationEngineName
  targetLanguage?: string
  cached?: boolean
  fallback?: boolean
  error?: string
  sourceFile?: string
  startLine?: number
  endLine?: number
  sourceLatex?: string
  highlightPage?: number
  boxes?: SyncTexBox[]
}

export interface PdfTranslationResponsePayload {
  sourceFile: string
  startLine: number
  endLine: number
  sourceLatex: string
  translatedLatex: string
  translationText: string
  translationHtml: string
  engine: TranslationEngineName
  cached: boolean
  fallback?: boolean
}

export type HistorySource = 'save' | 'ai-change' | 'build' | 'checkpoint' | 'restore-backup'

export interface HistoryFileSnapshot {
  hash: string
  bytes: number
  binary?: boolean
}

export interface HistoryChangedFile {
  relativePath: string
  status: 'added' | 'modified' | 'deleted'
  binary?: boolean
  added?: number
  removed?: number
}

export interface LatexHistoryEntry {
  id: string
  file: string
  relativePath: string
  timestamp: number
  source: HistorySource
  label?: string
  hash: string
  bytes: number
  added: number
  removed: number
  scope?: 'file' | 'project'
  paperDir?: string
  files?: Record<string, HistoryFileSnapshot>
  changedFiles?: HistoryChangedFile[]
}

export interface LatexHistoryStorageStats {
  totalEntries: number
  autoEntries: number
  checkpointEntries: number
  blobCount: number
  diskBytes: number
  logicalBytes: number
  maxDiskBytes: number
  maxAutoEntries: number
  retentionDays: number
}

export interface LatexHistoryPruneResult {
  removedEntries: number
  removedBlobs: number
  freedBytes: number
  stats: LatexHistoryStorageStats
}

export interface DiffLine {
  type: 'equal' | 'add' | 'del'
  oldLine?: number
  newLine?: number
  text: string
}

export interface LatexHistoryDiff {
  file: string
  relativePath: string
  baseId: string
  baseLabel: string
  baseTimestamp: number
  targetId: string
  targetLabel: string
  targetTimestamp: number
  added: number
  removed: number
  lines: DiffLine[]
  isBinary?: boolean
  baseHash?: string
  baseBytes?: number
  targetHash?: string
  targetBytes?: number
  targetIsCurrent?: boolean
  /** All files that actually differ between `baseId` and `targetId` (or live current workspace). */
  compareChangedFiles?: HistoryChangedFile[]
  /** Sorted union of all relative file paths across `baseId` and `targetId` (or live current workspace). */
  compareAllFiles?: string[]
}

export type AnnotationAuthor = 'ai' | 'user'
export type AnnotationStatus = 'open' | 'resolved'
export type AnnotationCategory = 'comment' | 'suggestion' | 'issue' | 'todo'

export interface LatexAnnotation {
  id: string
  file: string
  relativePath: string
  line: number
  endLine: number
  anchorText: string
  contextBefore?: string
  contextAfter?: string
  targetView: 'latex' | 'pdf' | 'html'
  pdfPage?: number
  author: AnnotationAuthor
  content: string
  category: AnnotationCategory
  status: AnnotationStatus
  createdAt: number
  updatedAt: number
  resolvedAt?: number
  resolutionNote?: string
}

export interface NavigateHighlightPayload {
  id: string
  workspace: string
  file: string
  line: number
  endLine: number
  view?: 'latex' | 'pdf' | 'html'
  message?: string
  openTab?: boolean
}

export interface HtmlSyncTarget {
  file: string
  line: number
  heading?: string
  isHeading?: boolean
  label?: string
  lineText?: string
  paragraphText?: string
  lineRatio?: number
}

export interface HtmlSyncAnchor {
  tagName?: string
  elementId?: string
  heading?: string
  clickedSentence?: string
  blockText?: string
  docRatio?: number
}

export interface HtmlSyncSourceResult {
  file: string
  line: number
  column: number
  matchedBy: 'label' | 'heading' | 'text' | 'ratio'
}

export interface ProjectSearchMatch {
  line: number
  column: number
  matchLength: number
  text: string
}

export interface ProjectSearchFileGroup {
  file: string
  relativePath: string
  name: string
  matches: ProjectSearchMatch[]
}

export interface ProjectSearchResponse {
  query: string
  totalMatches: number
  fileCount: number
  truncated: boolean
  error?: string
  files: ProjectSearchFileGroup[]
}

export type TodoCommentKind = 'TODO' | 'FIXME' | 'XXX' | 'NOTE' | 'HACK' | 'LATEX_TODO'

export interface TodoCommentItem {
  id: string
  file: string
  relativePath: string
  name: string
  line: number
  column: number
  kind: TodoCommentKind
  text: string
  rawLine: string
}

export interface ExternalQuoteRelayPayload {
  sourceView: 'latex' | 'pdf' | 'html'
  workspace?: string
  file?: string
  startLine?: number
  endLine?: number
  page?: number
  heading?: string
  displayName: string
  text: string
}

export type SideChatProviderId = 'side-chat' | 'better-sidebar'
export type SideChatTargetPreference = 'ask' | SideChatProviderId

export interface HostThemeSnapshot {
  dark: boolean
  tokens: Record<string, string>
}

export interface StandaloneWindowBounds {
  x: number
  y: number
  width: number
  height: number
  screenWidth?: number
  screenHeight?: number
  updatedAt?: number
}

export type WsServerEvent =
  | { type: 'snapshot'; workspace: string; snapshot: WorkspaceProjectSnapshot }
  | { type: 'log'; workspace: string; line: string; channel: 'pdf' | 'html' | 'system' }
  | { type: 'build-status'; workspace: string; build: BuildState }
  | { type: 'pdf-updated'; workspace: string; pdfPath: string; mtimeMs: number }
  | { type: 'html-updated'; workspace: string; htmlPath: string; mtimeMs: number }
  | { type: 'file-changed'; workspace: string; file: string; mtimeMs: number }
  | { type: 'synctex-forward'; workspace: string; target: SyncTexForwardResult }
  | { type: 'synctex-backward'; workspace: string; target: SyncTexBackwardResult }
  | { type: 'config-updated'; workspace?: string; config: LatexWorkshopConfig }
  | { type: 'annotations-updated'; workspace: string; annotations: LatexAnnotation[] }
  | { type: 'navigate-highlight'; workspace: string; payload: NavigateHighlightPayload }
  | {
      type: 'external-quote'
      workspace: string
      sessionId?: string
      target: 'composer' | 'sidechat'
      sideChatProvider?: SideChatProviderId
      quote: ExternalQuoteRelayPayload
    }
  | {
      type: 'focus-dsh-session'
      workspace: string
      sessionId?: string
      target: 'composer' | 'sidechat'
      sideChatProvider?: SideChatProviderId
    }
  | { type: 'focus-standalone'; workspace: string; sessionId?: string }
  | { type: 'host-theme'; workspace?: string; theme: HostThemeSnapshot }
  | { type: 'host-capabilities'; sideChatProviders: SideChatProviderId[] }
  | { type: 'host-shutdown'; reason?: string }

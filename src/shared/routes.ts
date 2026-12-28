/**
 * Shared HTTP & WebSocket route constants and DSH `dsh-resource://` file address helpers.
 */

export const ROUTE_PREFIX = '/dsh-latex-workshop'
export const WS_PATH = `${ROUTE_PREFIX}/ws`

export const API_ROUTES = {
  project: `${ROUTE_PREFIX}/api/project`,
  fileRead: `${ROUTE_PREFIX}/api/file/read`,
  fileWrite: `${ROUTE_PREFIX}/api/file/write`,
  fileUpload: `${ROUTE_PREFIX}/api/file/upload`,
  fileCreate: `${ROUTE_PREFIX}/api/file/create`,
  fileRename: `${ROUTE_PREFIX}/api/file/rename`,
  fileMove: `${ROUTE_PREFIX}/api/file/move`,
  fileCopy: `${ROUTE_PREFIX}/api/file/copy`,
  fileDelete: `${ROUTE_PREFIX}/api/file/delete`,
  fileAsset: `${ROUTE_PREFIX}/api/file/asset`,
  fileReveal: `${ROUTE_PREFIX}/api/file/reveal`,
  rootSet: `${ROUTE_PREFIX}/api/root`,
  build: `${ROUTE_PREFIX}/api/build`,
  stop: `${ROUTE_PREFIX}/api/stop`,
  clean: `${ROUTE_PREFIX}/api/clean`,
  lint: `${ROUTE_PREFIX}/api/lint`,
  format: `${ROUTE_PREFIX}/api/format`,
  wordcount: `${ROUTE_PREFIX}/api/wordcount`,
  checkcites: `${ROUTE_PREFIX}/api/checkcites`,
  texdoc: `${ROUTE_PREFIX}/api/texdoc`,
  synctexForward: `${ROUTE_PREFIX}/api/synctex/forward`,
  synctexBackward: `${ROUTE_PREFIX}/api/synctex/backward`,
  syncHtmlToSource: `${ROUTE_PREFIX}/api/sync/html-to-source`,
  completions: `${ROUTE_PREFIX}/api/completions`,
  dictionaryStatus: `${ROUTE_PREFIX}/api/dictionary/status`,
  dictionaryDownload: `${ROUTE_PREFIX}/api/dictionary/download`,
  dictionaryDelete: `${ROUTE_PREFIX}/api/dictionary/delete`,
  dictionaryLookup: `${ROUTE_PREFIX}/api/dictionary/lookup`,
  dictionaryRecordUsage: `${ROUTE_PREFIX}/api/dictionary/record-usage`,
  dictionaryAiSuggest: `${ROUTE_PREFIX}/api/dictionary/ai-suggest`,
  aiComplete: `${ROUTE_PREFIX}/api/complete/ai`,
  dshModels: `${ROUTE_PREFIX}/api/models`,
  translate: `${ROUTE_PREFIX}/api/translate`,
  translateTest: `${ROUTE_PREFIX}/api/translate/test`,
  translatePdf: `${ROUTE_PREFIX}/api/translate/pdf`,
  config: `${ROUTE_PREFIX}/api/config`,
  configImport: `${ROUTE_PREFIX}/api/config/import`,
  envCheck: `${ROUTE_PREFIX}/api/env`,
  historyList: `${ROUTE_PREFIX}/api/history`,
  historyCheckpoint: `${ROUTE_PREFIX}/api/history/checkpoint`,
  historyLabel: `${ROUTE_PREFIX}/api/history/label`,
  historyDiff: `${ROUTE_PREFIX}/api/history/diff`,
  historyRestore: `${ROUTE_PREFIX}/api/history/restore`,
  historyPrune: `${ROUTE_PREFIX}/api/history/prune`,
  historyBlob: `${ROUTE_PREFIX}/api/history/blob`,
  annotations: `${ROUTE_PREFIX}/api/annotations`,
  annotationResolve: `${ROUTE_PREFIX}/api/annotations/resolve`,
  annotationDelete: `${ROUTE_PREFIX}/api/annotations/delete`,
  search: `${ROUTE_PREFIX}/api/search`,
  todos: `${ROUTE_PREFIX}/api/todos`,
  navigate: `${ROUTE_PREFIX}/api/navigate`,
  popout: `${ROUTE_PREFIX}/api/popout`,
  popoutBounds: `${ROUTE_PREFIX}/api/popout-bounds`,
  quoteRelay: `${ROUTE_PREFIX}/api/quote-relay`,
  focusDsh: `${ROUTE_PREFIX}/api/focus-dsh`,
  hostTheme: `${ROUTE_PREFIX}/api/host-theme`,
  hostCapabilities: `${ROUTE_PREFIX}/api/host-capabilities`,
  standaloneHtml: `${ROUTE_PREFIX}/standalone`,
  standaloneRuntimeJs: `${ROUTE_PREFIX}/standalone-runtime.js`,
  standaloneClientJs: `${ROUTE_PREFIX}/standalone-client.js`,
  viewerHtml: `${ROUTE_PREFIX}/viewer/viewer.html`,
  pdfStream: `${ROUTE_PREFIX}/pdf`,
  htmlPreview: `${ROUTE_PREFIX}/html`,
  htmlAsset: `${ROUTE_PREFIX}/html-asset`,
  viewerAssets: `${ROUTE_PREFIX}/viewer`,
  pdfjsAssets: `${ROUTE_PREFIX}/pdfjs`,
  katexAssets: `${ROUTE_PREFIX}/katex`,
} as const

export const TEX_FAMILY_EXTENSIONS = [
  '.tex', '.ltx', '.bib', '.cls', '.sty', '.dtx', '.ins', '.rnw', '.rtex', '.snw', '.bbx', '.cbx', '.bst',
] as const

export const MEDIA_VISIBLE_EXTENSIONS = [
  '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.tif', '.tiff', '.eps',
] as const

export const IMAGE_PREVIEW_EXTENSIONS = [
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp',
] as const

export const TEX_FAMILY_PATTERNS = TEX_FAMILY_EXTENSIONS.map(ext => `*${ext}`)

export function isTexFamilyPath(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return TEX_FAMILY_EXTENSIONS.some(ext => lower.endsWith(ext))
}

export function isMediaVisiblePath(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return MEDIA_VISIBLE_EXTENSIONS.some(ext => lower.endsWith(ext))
}

export function isImagePreviewPath(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return IMAGE_PREVIEW_EXTENSIONS.some(ext => lower.endsWith(ext))
}

export function isPdfPath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith('.pdf')
}

export function isPaperTreeVisiblePath(filePath: string): boolean {
  return isTexFamilyPath(filePath) || isMediaVisiblePath(filePath)
}

const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':')
}

function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[/\\]/.test(value) || value.startsWith('\\\\')
}

export function buildSessionFileAddress(
  sessionId: string,
  cwd: string | undefined,
  filePath: string,
  hostId?: string,
): string {
  const normalized = filePath.replace(/\\/g, '/')
  let target: string
  if (isAbsolutePath(normalized)) {
    target = normalized
  } else if (cwd && cwd.trim()) {
    const base = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
    const rel = normalized.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '')
    target = rel ? `${base}/${rel}` : base
  } else {
    target = normalized.replace(/^(?:\.\/)+/, '')
  }
  const query = hostId && hostId.length > 0 ? `?host=${encodeURIComponent(hostId)}` : ''
  return `${FILE_ADDRESS_PREFIX}session/${encodeSegment(sessionId)}/${target.split('/').map(encodeSegment).join('/')}${query}`
}

export interface ParsedDshFileAddress {
  scope: 'session' | 'absolute'
  sessionId?: string
  path: string
  hostId?: string
}

function parseHostQueryParam(address: string, suffixStart: number): string | undefined {
  if (suffixStart === -1 || address[suffixStart] !== '?') return undefined
  const hash = address.indexOf('#', suffixStart + 1)
  const query = address.slice(suffixStart + 1, hash === -1 ? undefined : hash)
  for (const part of query.split('&')) {
    if (!part.startsWith('host=')) continue
    const decoded = decodeURIComponent(part.slice(5))
    return decoded.length > 0 ? decoded : undefined
  }
  return undefined
}

export function parseDshFileAddress(address: string): ParsedDshFileAddress | undefined {
  try {
    if (!address.startsWith(FILE_ADDRESS_PREFIX)) return undefined
    const end = address.search(/[?#]/)
    const body = address.slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end)
    const [scope, ...rest] = body.split('/')
    if (scope === 'session') {
      const [id, ...segments] = rest
      if (!id || segments.length === 0) return undefined
      const hostId = parseHostQueryParam(address, end)
      return {
        scope: 'session',
        sessionId: decodeURIComponent(id),
        path: segments.map(decodeURIComponent).join('/'),
        ...(hostId !== undefined ? { hostId } : {}),
      }
    }
    if (scope === 'absolute') {
      const unc = rest[0] === '' && rest.length > 1
      const segments = (unc ? rest.slice(1) : rest).map(decodeURIComponent)
      if (segments.length === 0 || segments[0] === '') return undefined
      if (unc) return { scope: 'absolute', path: `//${segments.join('/')}` }
      const decoded = segments.join('/')
      return {
        scope: 'absolute',
        path: /^[A-Za-z]:\//.test(decoded) ? decoded : `/${decoded}`,
      }
    }
    return undefined
  } catch {
    return undefined
  }
}

/**
 * Returns true when `address` is a local-host DSH Session file address.
 * Remote execution host addresses (`?host=<hostId>` introduced in DSH 0.4) return false
 * so `dsh-latex-workshop` does not hijack remote files onto local filesystem APIs.
 */
export function isLocalSessionFileAddress(address: string): boolean {
  const parsed = parseDshFileAddress(address)
  return Boolean(parsed && parsed.scope === 'session' && !parsed.hostId)
}

export function resolveFileFromAddress(address: string, cwd: string | undefined): string | undefined {
  const parsed = parseDshFileAddress(address)
  if (!parsed) return undefined
  if (parsed.path.startsWith('/') || /^[A-Za-z]:\//.test(parsed.path)) {
    return parsed.path
  }
  if (!cwd) return undefined
  return `${cwd.replace(/\/+$/, '')}/${parsed.path.replace(/^\/+/, '')}`
}

export function basenameOfAddress(address: string): string {
  const clean = address.split(/[?#]/)[0] ?? address
  const idx = clean.lastIndexOf('/')
  const name = idx >= 0 ? clean.slice(idx + 1) : clean
  try {
    return decodeURIComponent(name) || address
  } catch {
    return name || address
  }
}

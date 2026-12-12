/**
 * Native DSH directory-tree SVG icons mirrored from `@deepseek-ai/dsh-client-ui-primitives`
 * (`FolderCloseArtwork`, `IconFolderOpenArtwork`, and 28x28 folded-corner `FileGlyph`)
 * so the LaTeX workbench file tree matches DSH's right-sidebar 「文件」 tree pixel-for-pixel
 * while keeping the client bundle zero-external beyond React.
 */
const FILE_BODY =
  'M8.48924 28H19.5108C21.6479 28 22.7165 28 23.5594 27.6509C24.6833 27.1853 25.5762 26.2924 26.0417 25.1685C26.3909 24.3256 26.3909 23.257 26.3909 21.1199V8.79443C26.3909 8.32877 26.3909 8.09593 26.3471 7.87507C26.2887 7.58058 26.173 7.30042 26.0067 7.05048C25.882 6.86303 25.7177 6.69799 25.3893 6.36792L20.0611 1.01354C19.7304 0.681235 19.5651 0.515081 19.3769 0.38885C19.126 0.220541 18.8443 0.103463 18.5481 0.0443412C18.3259 0 18.0915 0 17.6226 0H8.48924C6.35209 0 5.28351 0 4.4406 0.349145C3.31672 0.814671 2.4238 1.70759 1.95828 2.83147C1.60913 3.67438 1.60913 4.74296 1.60913 6.88011V21.1199C1.60913 23.257 1.60913 24.3256 1.95828 25.1685C2.4238 26.2924 3.31672 27.1853 4.4406 27.6509C5.28351 28 6.35209 28 8.48924 28Z'

const FILE_FOLD =
  'M26.3909 7.37445L19.0525 0V3.77445C19.0525 4.89271 19.0525 5.45184 19.2352 5.89289C19.4788 6.48096 19.946 6.94818 20.5341 7.19176C20.9751 7.37445 21.5342 7.37445 22.6525 7.37445H26.3909Z'

type DshFileCategory = 'tex' | 'bib' | 'pdf' | 'html' | 'image' | 'excel' | 'ppt' | 'code' | 'other'

function classifyExt(filePath: string): DshFileCategory {
  const base = filePath.slice(Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1).toLowerCase()
  const dot = base.lastIndexOf('.')
  const ext = dot < 0 ? '' : base.slice(dot + 1)
  if (ext === 'tex' || ext === 'ltx' || ext === 'dtx') return 'tex'
  if (ext === 'bib' || ext === 'bst' || ext === 'cls' || ext === 'sty') return 'bib'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'html' || ext === 'htm' || ext === 'md' || ext === 'mdx') return 'html'
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'eps', 'tif', 'tiff'].includes(ext)) return 'image'
  if (['csv', 'tsv', 'xls', 'xlsx'].includes(ext)) return 'excel'
  if (['ppt', 'pptx', 'key'].includes(ext)) return 'ppt'
  if (['py', 'ts', 'tsx', 'js', 'json', 'yml', 'yaml', 'sh', 'css'].includes(ext)) return 'code'
  return 'other'
}

const CATEGORY_COLOR: Record<DshFileCategory, string> = {
  tex: 'var(--dsw-static-deepseek-500, #4d6bfe)',
  bib: 'var(--dsw-static-amber-500, #f59e0b)',
  pdf: 'var(--dsw-static-red-600, #dc2626)',
  html: 'var(--dsw-static-deepseek-500, #4d6bfe)',
  image: 'rgb(139, 118, 246)',
  excel: 'var(--dsw-static-green-500, #22c55e)',
  ppt: 'var(--dsw-static-amber-500, #f59e0b)',
  code: 'var(--dsw-static-deepseek-500, #4d6bfe)',
  other: 'var(--dsw-static-neutral-bluish-300, #94a3b8)',
}

const FOLDER_BODY =
  'M2.80078 10.2112C2.80078 9.52802 2.80078 9.18642 2.85314 8.866C2.98648 8.05 3.36942 7.29538 3.94925 6.70595C4.17694 6.4745 4.45264 6.2728 5.00404 5.86939C5.29197 5.65874 5.43594 5.55342 5.58711 5.46632C5.97089 5.24521 6.39638 5.10618 6.83667 5.05803C7.01011 5.03906 7.18849 5.03906 7.54524 5.03906H11.6543C12.4669 5.03906 12.8732 5.03906 13.2599 5.13697C13.3882 5.16945 13.5143 5.20986 13.6375 5.25795C14.0091 5.40294 14.3398 5.63902 15.0012 6.1112L16.2632 7.01224C16.5526 7.21881 16.6972 7.3221 16.8598 7.38553C16.9137 7.40657 16.9689 7.42425 17.025 7.43846C17.1942 7.4813 17.372 7.4813 17.7275 7.4813H19.8008C22.0506 7.4813 23.1755 7.4813 23.9641 8.05425C24.2188 8.23928 24.4428 8.46326 24.6278 8.71794C25.2008 9.50654 25.2008 10.6315 25.2008 12.8813V18.7283C25.2008 20.9781 25.2008 22.1031 24.6278 22.8917C24.4428 23.1463 24.2188 23.3703 23.9641 23.5554C23.1755 24.1283 22.0506 24.1283 19.8008 24.1283H8.20077C5.95094 24.1283 4.82602 24.1283 4.03743 23.5554C3.78274 23.3703 3.55877 23.1463 3.37373 22.8917C2.80078 22.1031 2.80078 20.9781 2.80078 18.7283V10.2112Z'

const FOLDER_MARK_TRANSFORM = 'translate(14 13.0693) scale(1.12) translate(-14 -13.0693)'

export function DshFolderIcon({ open, size = 16 }: { open: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`dsh-lw-native-folder-icon ${open ? 'open' : ''}`}
      style={{ color: 'var(--dsw-static-amber-400, #f5b027)' }}
    >
      <path d={FOLDER_BODY} fill="currentColor" />
      <g color="var(--dsw-static-neutral-00, #ffffff)" transform={FOLDER_MARK_TRANSFORM}>
        <path d="M6.31445 13.0693H21.6893" stroke="currentColor" strokeWidth="2.38" />
      </g>
    </svg>
  )
}

export function DshFileTypeIcon({ path, size = 15 }: { path: string; size?: number }) {
  const cat = classifyExt(path)
  const color = CATEGORY_COLOR[cat]
  const muted = cat === 'other'

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="dsh-lw-native-file-icon"
      style={{ color }}
    >
      <path d={FILE_BODY} fill="currentColor" />
      {muted
        ? <path d={FILE_FOLD} fill="var(--dsw-static-neutral-400, #94a3b8)" />
        : <path d={FILE_FOLD} fill="var(--dsw-static-neutral-00, #ffffff)" fillOpacity="0.7" />}
      <g color="var(--dsw-static-neutral-00, #ffffff)" fill="currentColor" stroke="currentColor">
        {cat === 'tex' ? (
          <>
            <path d="M7.5 14.5h13M14 14.5v7.5" strokeWidth="2.1" strokeLinecap="round" fill="none" />
          </>
        ) : cat === 'pdf' ? (
          <path d="M9 19.5c2.2-4.2 5-8.2 5-8.2s2.2 4.4 5 6.8c-3.3-.6-6.9-.4-10 1.4Z" strokeWidth="1.7" strokeLinejoin="round" fill="none" />
        ) : cat === 'code' || cat === 'html' ? (
          <path d="M10.5 14.5L7.5 17.5L10.5 20.5M17.5 14.5L20.5 17.5L17.5 20.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        ) : cat === 'image' ? (
          <>
            <circle cx="10.5" cy="14" r="1.6" stroke="none" />
            <path d="M7.5 21l4-4.5 3 3 2.5-2.5 3.5 4" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        ) : (
          <path d="M8.5 15h11M8.5 19h8" strokeWidth="2" strokeLinecap="round" fill="none" />
        )}
      </g>
    </svg>
  )
}

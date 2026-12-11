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
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'eps', 'tif', 'tiff'].includes(ext)) return 'image'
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

export function DshFolderIcon({ open, size = 15 }: { open: boolean; size?: number }) {
  if (open) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="dsh-lw-native-folder-icon"
      >
        <path
          d="M2.55912 7.93683C2.67584 7.49906 3.0723 7.19446 3.52536 7.19446H13.6491C14.3061 7.19446 14.7846 7.81725 14.6153 8.45209L13.4411 12.856C13.3244 13.2938 12.9279 13.5984 12.4748 13.5984H2.35113C1.69411 13.5984 1.21562 12.9756 1.38489 12.3407L2.55912 7.93683Z"
          fill="currentColor"
          opacity="0.16"
        />
        <path
          d="M13.6491 6.69446C14.6346 6.69453 15.3522 7.62895 15.0983 8.58118L13.9245 12.9845C13.7494 13.6412 13.1539 14.0988 12.4743 14.0988H2.35126C1.36574 14.0988 0.648153 13.1643 0.902044 12.212L2.07587 7.80774C2.25102 7.15128 2.84567 6.69455 3.52509 6.69446H13.6491ZM3.52509 7.69446C3.29865 7.69455 3.10004 7.84674 3.04169 8.06555L1.86786 12.4698C1.78345 12.7872 2.02285 13.0988 2.35126 13.0988H12.4743C12.7007 13.0988 12.8992 12.9463 12.9577 12.7277L14.1325 8.32336C14.2171 8.00598 13.9776 7.69453 13.6491 7.69446H3.52509Z"
          fill="currentColor"
        />
        <path
          d="M4.7666 1.90137C5.13227 1.90144 5.48571 2.03525 5.75977 2.27734L7.27246 3.61328C7.36379 3.69382 7.48174 3.73828 7.60352 3.73828H12.3994C13.2276 3.73841 13.8993 4.41005 13.8994 5.23828V6.7168C13.8183 6.70327 13.735 6.69436 13.6494 6.69434H12.8994V5.23828C12.8993 4.96233 12.6754 4.73841 12.3994 4.73828H7.60352C7.23781 4.73828 6.88446 4.60438 6.61035 4.3623L5.09766 3.02637C5.00636 2.94576 4.88838 2.90144 4.7666 2.90137H2.0498C1.77366 2.90137 1.5498 3.12523 1.5498 3.40137V9.78223L0.902344 12.2119C0.648452 13.1642 1.36604 14.0986 2.35156 14.0986H2.0498C1.2214 14.0986 0.549838 13.427 0.549805 12.5986V3.40137C0.549805 2.57294 1.22138 1.90137 2.0498 1.90137H4.7666Z"
          fill="currentColor"
        />
      </svg>
    )
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      strokeWidth={1.15}
      className="dsh-lw-native-folder-icon"
    >
      <path
        d="M1.50439 3.11059C1.50439 2.55831 1.95211 2.1106 2.50439 2.1106H5.43389C5.67773 2.1106 5.91318 2.19969 6.09593 2.36113L7.71649 3.79265C7.89924 3.95409 8.1347 4.04319 8.3785 4.04319H13.4958C14.0481 4.04319 14.4958 4.4909 14.4958 5.04319V12.8894C14.4958 13.4417 14.0481 13.8894 13.4958 13.8894H2.50439C1.95211 13.8894 1.50439 13.4417 1.50439 12.8894V4.04319V3.11059Z"
        stroke="currentColor"
      />
      <path d="M3.63501 7.66614H12.3647" stroke="currentColor" />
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

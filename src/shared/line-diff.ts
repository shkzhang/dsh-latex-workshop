/**
 * Shared pure line-level LCS diff utility used by both host History diffing
 * and client-side external-file conflict comparison.
 */
import type { DiffLine, LatexHistoryDiff } from './types.js'

const MAX_DIFF_LINES_FOR_EXACT_LCS = 3000

/**
 * Compute line-level diff between two texts using prefix/suffix trimming + exact LCS DP
 * (with graceful fallback to hunk grouping for huge files).
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split(/\r?\n/)
  const b = after === '' ? [] : after.split(/\r?\n/)

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  const out: DiffLine[] = []
  for (let i = 0; i < prefix; i++) {
    out.push({ type: 'equal', oldLine: i + 1, newLine: i + 1, text: a[i]! })
  }

  const midA = a.slice(prefix, a.length - suffix)
  const midB = b.slice(prefix, b.length - suffix)

  if (midA.length === 0) {
    for (let j = 0; j < midB.length; j++) {
      out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
    }
  } else if (midB.length === 0) {
    for (let i = 0; i < midA.length; i++) {
      out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
    }
  } else if (midA.length + midB.length <= MAX_DIFF_LINES_FOR_EXACT_LCS && midA.length * midB.length <= 2_500_000) {
    const m = midA.length
    const n = midB.length
    const dp = new Uint32Array((m + 1) * (n + 1))
    const stride = n + 1
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)]! + 1
        } else {
          const down = dp[(i + 1) * stride + j]!
          const right = dp[i * stride + (j + 1)]!
          dp[i * stride + j] = down >= right ? down : right
        }
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ type: 'equal', oldLine: prefix + i + 1, newLine: prefix + j + 1, text: midA[i]! })
        i++
        j++
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
        out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
        i++
      } else {
        out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
        j++
      }
    }
    while (i < m) {
      out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
      i++
    }
    while (j < n) {
      out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
      j++
    }
  } else {
    for (let i = 0; i < midA.length; i++) {
      out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
    }
    for (let j = 0; j < midB.length; j++) {
      out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
    }
  }

  const tailOldStart = a.length - suffix
  const tailNewStart = b.length - suffix
  for (let k = 0; k < suffix; k++) {
    out.push({
      type: 'equal',
      oldLine: tailOldStart + k + 1,
      newLine: tailNewStart + k + 1,
      text: a[tailOldStart + k]!,
    })
  }
  return out
}

/**
 * Build a `LatexHistoryDiff` comparing the latest on-disk file (external / Agent edit)
 * as `base` (old/red) against the user's current unsaved editor buffer as `target` (new/green).
 */
export function buildExternalConflictDiff(opts: {
  file: string
  relativePath: string
  diskContent: string
  editorContent: string
  diskTimestamp?: number
  baseLabel?: string
  targetLabel?: string
}): LatexHistoryDiff {
  const lines = computeLineDiff(opts.diskContent, opts.editorContent)
  let added = 0
  let removed = 0
  for (const l of lines) {
    if (l.type === 'add') added++
    else if (l.type === 'del') removed++
  }
  const now = Date.now()
  return {
    file: opts.file,
    relativePath: opts.relativePath,
    baseId: 'disk-latest',
    targetId: 'editor-buffer',
    baseLabel: opts.baseLabel ?? '磁盘最新（外部/Agent）',
    targetLabel: opts.targetLabel ?? '我的未保存编辑',
    baseTimestamp: opts.diskTimestamp ?? now,
    targetTimestamp: now,
    added,
    removed,
    lines,
  }
}

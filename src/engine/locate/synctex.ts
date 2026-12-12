/**
 * SyncTeX forward (TeX line -> PDF page/coordinates) and backward (PDF page/coordinates -> TeX file/line).
 * Uses the `synctex` CLI from TeX Live / MiKTeX.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { SyncTexBackwardResult, SyncTexForwardResult } from '../../shared/types.js'
import { cleanChildEnv, NON_INTERACTIVE_STDIO } from '../proc-env.js'

export function synctexForward(
  texFile: string,
  line: number,
  column: number,
  pdfFile: string,
  synctexPath = 'synctex',
): SyncTexForwardResult | null {
  if (!fs.existsSync(pdfFile) || !fs.existsSync(texFile)) return null
  const inputArg = `${Math.max(1, Math.floor(line))}:${Math.max(0, Math.floor(column))}:${path.resolve(texFile)}`
  const res = spawnSync(synctexPath, ['view', '-i', inputArg, '-o', path.resolve(pdfFile)], {
    encoding: 'utf-8',
    timeout: 8000,
    cwd: path.dirname(pdfFile),
    env: cleanChildEnv(),
    stdio: NON_INTERACTIVE_STDIO,
  })
  if (res.status !== 0 || !res.stdout) return null
  return parseSyncTexViewOutput(res.stdout, path.resolve(pdfFile))
}

export function synctexBackward(
  pdfFile: string,
  page: number,
  x: number,
  y: number,
  synctexPath = 'synctex',
): SyncTexBackwardResult | null {
  if (!fs.existsSync(pdfFile)) return null
  const inputArg = `${Math.max(1, Math.floor(page))}:${x.toFixed(2)}:${y.toFixed(2)}:${path.resolve(pdfFile)}`
  const res = spawnSync(synctexPath, ['edit', '-o', inputArg], {
    encoding: 'utf-8',
    timeout: 8000,
    cwd: path.dirname(pdfFile),
    env: cleanChildEnv(),
    stdio: NON_INTERACTIVE_STDIO,
  })
  if (res.status !== 0 || !res.stdout) return null
  return parseSyncTexEditOutput(res.stdout, path.dirname(pdfFile))
}

export function parseSyncTexViewOutput(stdout: string, pdfFile: string): SyncTexForwardResult | null {
  const startIdx = stdout.indexOf('SyncTeX result begin')
  const endIdx = stdout.indexOf('SyncTeX result end', startIdx >= 0 ? startIdx : 0)
  const body = startIdx >= 0
    ? stdout.slice(startIdx, endIdx > startIdx ? endIdx : undefined)
    : stdout

  // SyncTeX emits one or more Page/x/y/h/v/W/H records per matching paragraph/line.
  const recordChunks = body.split(/(?=^Page:\d+)/m).filter(c => /^Page:\d+/m.test(c))
  if (recordChunks.length === 0) return null

  let primaryPage = 0
  let primaryX = 0
  let primaryY = 0
  const boxes: Array<{ page: number; h: number; v: number; width: number; height: number }> = []

  for (const chunk of recordChunks) {
    const pageMatch = /^Page:(\d+)/m.exec(chunk)
    if (!pageMatch) continue
    const page = Number(pageMatch[1])
    const xMatch = /^x:([-\d.]+)/m.exec(chunk)
    const yMatch = /^y:([-\d.]+)/m.exec(chunk)
    const hMatch = /^h:([-\d.]+)/m.exec(chunk)
    const vMatch = /^v:([-\d.]+)/m.exec(chunk)
    const wMatch = /^W:([-\d.]+)/m.exec(chunk)
    const htMatch = /^H:([-\d.]+)/m.exec(chunk)

    const h = hMatch ? Number(hMatch[1]) : undefined
    const v = vMatch ? Number(vMatch[1]) : undefined
    const width = wMatch ? Number(wMatch[1]) : undefined
    const height = htMatch ? Number(htMatch[1]) : undefined
    const x = xMatch ? Number(xMatch[1]) : (h ?? 0)
    const y = yMatch ? Number(yMatch[1]) : (v ?? 0)

    if (primaryPage === 0) {
      primaryPage = page
      primaryX = x
      primaryY = y
    }

    if (
      page === primaryPage &&
      h !== undefined &&
      v !== undefined &&
      Number.isFinite(h) &&
      Number.isFinite(v)
    ) {
      const w = width !== undefined && Number.isFinite(width) && width > 0 ? width : 0
      const ht = height !== undefined && Number.isFinite(height) && height > 0 ? height : 0
      if (w > 0 || ht > 0) {
        boxes.push({ page, h, v, width: w, height: ht })
      }
    }
  }

  if (primaryPage === 0) return null

  const firstBox = boxes[0]
  return {
    pdfFile,
    page: primaryPage,
    x: primaryX,
    y: primaryY,
    h: firstBox?.h,
    v: firstBox?.v,
    width: firstBox?.width,
    height: firstBox?.height,
    boxes: boxes.length > 0 ? boxes.slice(0, 64) : undefined,
  }
}

export function parseSyncTexEditOutput(stdout: string, fallbackDir: string): SyncTexBackwardResult | null {
  const startIdx = stdout.indexOf('SyncTeX result begin')
  const body = startIdx >= 0 ? stdout.slice(startIdx) : stdout
  const inputMatch = /^Input:(.+)$/m.exec(body)
  const lineMatch = /^Line:(\d+)/m.exec(body)
  const colMatch = /^Column:(-?\d+)/m.exec(body)
  if (!inputMatch || !lineMatch) return null

  let file = inputMatch[1]!.trim()
  // Normalize `/./` segments emitted by TeX Live synctex
  file = path.normalize(path.isAbsolute(file) ? file : path.resolve(fallbackDir, file))
  return {
    file,
    line: Math.max(1, Number(lineMatch[1])),
    column: colMatch ? Math.max(0, Number(colMatch[1])) : 0,
  }
}

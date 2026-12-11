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
  const body = startIdx >= 0 ? stdout.slice(startIdx) : stdout
  const pageMatch = /^Page:(\d+)/m.exec(body)
  const xMatch = /^x:([-\d.]+)/m.exec(body)
  const yMatch = /^y:([-\d.]+)/m.exec(body)
  const hMatch = /^h:([-\d.]+)/m.exec(body)
  const vMatch = /^v:([-\d.]+)/m.exec(body)
  const wMatch = /^W:([-\d.]+)/m.exec(body)
  const htMatch = /^H:([-\d.]+)/m.exec(body)
  if (!pageMatch) return null

  return {
    pdfFile,
    page: Number(pageMatch[1]),
    x: xMatch ? Number(xMatch[1]) : (hMatch ? Number(hMatch[1]) : 0),
    y: yMatch ? Number(yMatch[1]) : (vMatch ? Number(vMatch[1]) : 0),
    h: hMatch ? Number(hMatch[1]) : undefined,
    v: vMatch ? Number(vMatch[1]) : undefined,
    width: wMatch ? Number(wMatch[1]) : undefined,
    height: htMatch ? Number(htMatch[1]) : undefined,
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

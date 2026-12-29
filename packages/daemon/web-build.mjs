import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './config.mjs'

function listFiles(dir, prefix = '') {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...listFiles(full, rel))
    else if (entry.isFile()) files.push(rel)
  }
  return files
}

export function computeWebBuild(webDir) {
  const files = listFiles(webDir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const hash = createHash('sha256')
  for (const relPath of files) {
    const buf = readFileSync(join(webDir, relPath))
    hash.update(relPath, 'utf8')
    hash.update('\0')
    hash.update(String(buf.byteLength) + '\0')
    hash.update(buf)
    hash.update('\0')
  }
  return hash.digest('hex').slice(0, 12)
}

export const WEB_BUILD = computeWebBuild(join(root, 'packages/web'))

export function injectWebBuild(html, build = WEB_BUILD) {
  if (!build) return html
  return String(html)
    .replace(/<link\b[^>]*\brel=(["'])stylesheet\1[^>]*>/gi, tag =>
      tag.replace(/\bhref=(["'])(\/(?!\/)[^"'?#]+\.css)\1/i, (_, q, p) => `href=${q}${p}?v=${build}${q}`)
    )
    .replace(/<script\b[^>]*>/gi, tag =>
      tag.replace(/\bsrc=(["'])(\/(?!\/)[^"'?#]+\.js)\1/i, (_, q, p) => `src=${q}${p}?v=${build}${q}`)
    )
}

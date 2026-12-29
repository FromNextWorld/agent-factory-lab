import { closeSync, createReadStream, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { extname, join } from 'node:path'
import { safe, valid } from './files.mjs'

const folder = 'data/showcase/'
const sourceDir = folder + 'source/'
const indexPath = folder + 'index.json'
const demoManifestRel = 'examples/showcase.demo.json'
const MiB = 1024 ** 2
const digest = s => createHash('sha256').update(s).digest('hex')

const formats = {
  '.png': ['image/png', b => b.toString('hex', 0, 8) === '89504e470d0a1a0a'],
  '.jpg': ['image/jpeg', b => b.toString('hex', 0, 3) === 'ffd8ff'],
  '.webp': ['image/webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  '.wav': ['audio/wav', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE'],
  '.mp3': ['audio/mpeg', b => b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 224) === 224)],
  '.mp4': ['video/mp4', b => b.toString('latin1', 4, 8) === 'ftyp'],
  '.webm': ['video/webm', b => b.toString('hex', 0, 4) === '1a45dfa3']
}
formats['.jpeg'] = formats['.jpg']

function readJsonFile(path, maxBytes = 8 * MiB) {
  if (!existsSync(path)) return null
  const st = statSync(path)
  if (!st.isFile() || st.size > maxBytes) return null
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

function loadItems(base, repoRoot = base) {
  const localDoc = readJsonFile(join(base, indexPath))
  if (localDoc && Array.isArray(localDoc.items)) return localDoc.items
  const demoDoc = readJsonFile(join(repoRoot, demoManifestRel)) || readJsonFile(join(base, demoManifestRel))
  if (demoDoc && Array.isArray(demoDoc.items)) return demoDoc.items
  return []
}

function inspectFile(base, name, thumb, serve = false) {
  let fd
  try {
    if (typeof name !== 'string' || !valid(name)) return { error: '路径不安全或太长' }
    const format = formats[extname(name).toLowerCase()]
    if (!format || (thumb && !format[0].startsWith('image/'))) return { error: '格式不支持' }
    const path = safe(safe(base, sourceDir.slice(0, -1)), name)
    if (!statSync(path).isFile()) return { error: '不是普通文件' }
    fd = openSync(path, 'r')
    const st = fstatSync(fd)
    if (!st.isFile() || st.nlink !== 1) return { error: '文件不安全' }
    if (st.size > (thumb ? 2 : 512) * MiB) return { error: '文件太大' }
    const head = Buffer.alloc(12)
    if (readSync(fd, head, 0, 12, 0) < 12 || !format[1](head)) return { error: '文件格式不符' }
    const meta = { name, size: st.size, mtime: st.mtimeMs, ino: st.ino, mime: format[0] }
    if (serve) {
      meta.fd = fd
      fd = undefined
    }
    return meta
  } catch (e) {
    return { error: e.code === 'ENOENT' ? '文件缺失' : '无法读取' }
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export function showcase(base, repoRoot = base) {
  const items = loadItems(base, repoRoot)
  return items.map(item => {
    const key = digest(JSON.stringify(item))
    const files = Array.isArray(item.files) ? item.files : []
    return {
      id: item.id,
      kind: item.kind || 'case',
      title: item.title,
      platform: item.platform || '',
      missing: item.missing || '',
      note: item.note || '',
      assetId: item.assetId || undefined,
      key,
      image: files.findIndex(f => f?.mime?.startsWith('image/')),
      assetThumb: false,
      draft: item.kind === 'case' ? `参考爆款案例《${item.title}》，拆解前 3 秒钩子并生成一份 35 秒原创分镜提纲，保存为 outline.md` : undefined,
      files: files.map(f => (typeof f === 'string' ? '' : f?.error || '')),
      thumb: Boolean(item.thumb && !item.thumb.error),
      thumbError: item.thumb?.error || undefined
    }
  })
}

export function serveShowcase(base, repoRoot, token, slot, range, res, fail) {
  if (!/^[a-f0-9]{64}$/.test(token) || !/^(thumb|0|[1-9]\d?)$/.test(slot)) return fail()
  const items = loadItems(base, repoRoot)
  const item = items.find(it => digest(JSON.stringify(it)) === token)
  if (!item) return fail(404)
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; media-src 'self'; img-src 'self'")
  const thumb = slot === 'thumb'
  const m = thumb ? item.thumb : (Array.isArray(item.files) ? item.files[Number(slot)] : null)
  const name = typeof m === 'string' ? m : m?.name
  if (!name) return fail(404, '没有这份文件')
  const current = inspectFile(base, name, thumb, true)
  if (current.error) return fail(404, current.error)
  let start = 0
  let end = current.size - 1
  if (range) {
    const match = /^bytes=(\d{1,10})-(\d{0,10})$/.exec(range)
    if (match) {
      start = Number(match[1])
      if (match[2]) end = Math.min(end, Number(match[2]))
    }
    if (!match || start > end) {
      closeSync(current.fd)
      res.setHeader('Content-Range', 'bytes */' + current.size)
      return fail(416)
    }
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + current.size)
  }
  const stream = createReadStream(null, { fd: current.fd, start, end })
  res.on('close', () => stream.destroy())
  res.writeHead(range ? 206 : 200, {
    'Content-Type': current.mime,
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': 'inline'
  })
  stream.on('error', () => res.destroy()).pipe(res)
}

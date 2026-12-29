// Read-only view of library/. Every requested path must match a fresh walk that skips all links.
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

const MAX_ENTRIES = 2000, MAX_TEXT = 400_000, MAX_IMAGE = 10_000_000
const namePattern = /^[a-z0-9][a-z0-9._-]{0,79}$/i
const images = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
const texts = new Set(['md', 'txt', 'json', 'yaml', 'yml', 'js', 'cjs', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'ps1', 'sh', 'css', 'html', 'svg', 'csv', 'toml'])
const skipped = new Set(['__pycache__', 'node_modules', '.git', '.DS_Store'])
const extension = name => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || ''
export const kindOf = name => Object.hasOwn(images, extension(name)) ? 'image' : texts.has(extension(name)) || /^(license|notice|readme)$/i.test(name) ? 'text' : 'other'

function inside(base, path) {
  const rel = relative(realpathSync.native(base), realpathSync.native(path))
  return !!rel && !isAbsolute(rel) && rel.split(sep)[0] !== '..'
}
function folder(base, parts) {
  let path = base
  for (const part of parts) {
    path = join(path, part)
    const s = lstatSync(path, { throwIfNoEntry: false })
    if (!s?.isDirectory() || s.isSymbolicLink()) return null
  }
  return inside(base, path) ? path : null
}
const folders = path => path ? readdirSync(path, { withFileTypes: true }).filter(d => d.isDirectory() && namePattern.test(d.name)).map(d => d.name).sort() : []

function walk(dir) {
  const out = []
  const visit = prefix => {
    for (const d of readdirSync(join(dir, prefix), { withFileTypes: true })) {
      if (out.length >= MAX_ENTRIES) return
      const path = prefix ? prefix + '/' + d.name : d.name
      if (skipped.has(d.name) || /[\\\x00-\x1f]/.test(d.name)) continue
      if (d.isDirectory()) visit(path)
      else if (d.isFile()) {
        const s = lstatSync(join(dir, path))
        if (s.isFile() && s.nlink === 1) out.push({ path, size: s.size, kind: kindOf(d.name) })
      }
    }
  }
  visit('')
  return out.sort((a, b) => (b.path === 'SKILL.md') - (a.path === 'SKILL.md') || a.path.localeCompare(b.path, 'en'))
}

function read(base, path, max) {
  const original = lstatSync(path)
  if (!original.isFile() || original.isSymbolicLink() || !inside(base, path)) throw Error('越界')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const s = fstatSync(fd)
    if (!s.isFile() || s.dev !== original.dev || s.ino !== original.ino || s.nlink !== 1 || s.size > max) throw Error('不可读')
    return readFileSync(fd)
  } finally { closeSync(fd) }
}

function text(base, parts, max = MAX_TEXT) {
  const dir = folder(base, parts.slice(0, -1))
  if (!dir) return null
  try { return new TextDecoder('utf-8').decode(read(base, join(dir, parts.at(-1)), max)) } catch { return null }
}

export function splitSkill(source) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  if (!m) return { description: '', body: source.replace(/^\uFEFF/, '') }
  const lines = m[1].split(/\r?\n/), at = lines.findIndex(l => l.startsWith('description:'))
  let description = ''
  if (at >= 0) {
    const first = lines[at].slice(12).trim(), rest = []
    for (const l of lines.slice(at + 1)) { if (l.trim() && !/^\s/.test(l)) break; rest.push(l.trim()) }
    description = [/^[>|][+-]?$/.test(first) ? '' : first, ...rest].filter(Boolean).join(' ').replace(/^(["'])([\s\S]*)\1$/, '$2')
  }
  return { description, body: source.slice(m[0].length) }
}

const plain = s => s.replaceAll('`', '').trim()
function readme(base) {
  const source = text(base, ['library', 'README.md']) || '', rows = new Map()
  for (const l of source.split(/\r?\n/)) {
    const m = /^\|\s*`([^`]+)`\s*\|(.+)\|\s*$/.exec(l)
    const cells = m?.[2].split('|').map(s => s.trim())
    if (cells?.length === 3) rows.set(m[1], { purpose: plain(cells[0]), origin: plain(cells[1]), usage: cells[2] })
  }
  return { rows, as_of: /更新日期：(\d{4}-\d\d-\d\d)/.exec(source)?.[1] || '' }
}

function groups(base) {
  const names = new Map(), order = []
  try {
    for (const g of JSON.parse(text(base, ['library', 'skill-index.json'])).groups) {
      order.push(String(g.name))
      for (const [skill, title] of Object.entries(g.skills)) names.set(skill, { group: String(g.name), title: String(title) })
    }
  } catch {}
  return { names, order }
}

function locate(base, id) {
  const parts = String(id).split('/')
  if (!parts.every(p => namePattern.test(p)) || parts.length !== 1) return null
  const path = ['library', 'skills', parts[0]]
  const dir = folder(base, path)
  return dir && { dir, path, name: parts[0], bot: '' }
}

export const SKILL_USAGE_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const SKILL_USAGE_REL = 'data/skill-usage-sync.json'
const clampInt = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(1_000_000, Math.floor(Number(v))) : 0)
const clampEpoch = v => (Number.isFinite(Number(v)) && Number(v) >= 946684800000 && Number(v) <= 4102444800000 ? Math.round(Number(v)) : null)

export function sanitizeSkillUsageMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  let kept = 0
  for (const [k, v] of Object.entries(raw)) {
    if (kept >= 500) break
    const id = String(k).trim().toLowerCase()
    if (!SKILL_USAGE_KEY_RE.test(id) || !v || typeof v !== 'object' || Array.isArray(v)) continue
    const adopt = clampInt(v.adopt)
    const total = Math.max(clampInt(v.total), adopt)
    const recent_7d = Math.min(clampInt(v.recent_7d), total)
    const last_used = clampEpoch(v.last_used)
    if (total === 0 && recent_7d === 0 && adopt === 0) continue
    out[id] = { total, recent_7d, adopt, last_used }
    kept++
  }
  return out
}

export function saveSkillUsageSync(base, rawSkillUsage, nowMs = Date.now()) {
  if (!rawSkillUsage || typeof rawSkillUsage !== 'object' || Array.isArray(rawSkillUsage)) throw Error('skill_usage 格式无效')
  const cleaned = sanitizeSkillUsageMap(rawSkillUsage)
  const file = join(base, SKILL_USAGE_REL)
  mkdirSync(join(base, 'data'), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify({ version: 1, synced_at: nowMs, skills: cleaned }, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  } catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
  return { synced_at: nowMs, count: Object.keys(cleaned).length }
}

export function readSkillUsageSync(base) {
  try {
    const file = join(base, SKILL_USAGE_REL)
    if (!existsSync(file)) return { synced_at: null, skills: {} }
    const st = lstatSync(file)
    if (!st.isFile() || st.isSymbolicLink() || st.size > 2_000_000) return { synced_at: null, skills: {} }
    const doc = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return { synced_at: clampEpoch(doc?.synced_at), skills: sanitizeSkillUsageMap(doc?.skills) }
  } catch { return { synced_at: null, skills: {} } }
}

function describe(base, id, ctx) {
  const at = locate(base, id)
  if (!at) return null
  const files = walk(at.dir), main = files.some(f => f.path === 'SKILL.md') ? text(base, [...at.path, 'SKILL.md']) : null
  const { description, body } = splitSkill(main || ''), row = ctx.rows.get(id), known = ctx.names.get(at.name)
  const synced = ctx.syncedUsage?.skills?.[at.name.toLowerCase()] || { total: 0, recent_7d: 0, adopt: 0, last_used: null }
  return {
    card: {
      id, name: at.name, bot: '', title: known?.title || at.name, group: known?.group || '其他',
      purpose: row?.purpose || description.slice(0, 160) || '还没有写用途', description,
      used: { active: [], stopped: [] },
      usage: synced,
      files: files.length, images: files.filter(f => f.kind === 'image').length
    },
    origin: row?.origin || '', has_body: main !== null, body, files
  }
}

export function skillList(base, dataBase = base) {
  const root = folder(base, ['library', 'skills'])
  if (!root) return { ok: false, error: '没找到 library/skills 目录' }
  const syncedUsage = readSkillUsageSync(dataBase)
  const ctx = { ...readme(base), ...groups(base), syncedUsage }
  const skills = folders(root).map(id => describe(base, id, ctx)?.card).filter(Boolean)
  const order = [...ctx.order, '其他'], place = [...ctx.names.keys()]
  skills.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || place.indexOf(a.name) - place.indexOf(b.name) || a.id.localeCompare(b.id, 'en'))
  return {
    ok: true, as_of: ctx.as_of, usage_as_of: syncedUsage.synced_at,
    usage_total: skills.reduce((n, s) => n + (s.usage?.total || 0), 0),
    groups: order.filter(g => skills.some(s => s.group === g)),
    skills
  }
}

export function skillDetail(base, id, dataBase = base) {
  const syncedUsage = readSkillUsageSync(dataBase)
  const found = describe(base, id, { ...readme(base), ...groups(base), syncedUsage })
  if (!found) return null
  const { card, ...rest } = found
  return { ok: true, ...card, ...rest }
}

export function skillFile(base, id, path) {
  const at = locate(base, id), file = at && walk(at.dir).find(f => f.path === path)
  if (!file || file.kind === 'other') return null
  if (file.size > (file.kind === 'image' ? MAX_IMAGE : MAX_TEXT)) return { too_large: true }
  const bytes = read(base, join(at.dir, ...file.path.split('/')), MAX_IMAGE)
  return { bytes, type: file.kind === 'image' ? images[extension(path)] : 'text/plain' }
}

const str = (v, max) => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : ''
function address(value) {
  try {
    const u = new URL(value)
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return {}
    return /^(localhost|\[.*\]|127\..*|0\.0\.0\.0)$/i.test(u.hostname) ? { local_url: u.href } : { url: u.href }
  } catch { return {} }
}
const day = ms => Number.isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 10) : ''
const parse = source => JSON.parse(source.replace(/^\uFEFF/, ''))

export function assetList(base) {
  const source = text(base, ['library', 'assets', 'registry.json'], 5_000_000)
  if (source === null) return { ok: false, error: '没找到资产清单 library/assets/registry.json' }
  let rows
  try { rows = parse(source).assets } catch {}
  if (!Array.isArray(rows)) return { ok: false, error: '资产清单的格式不对，读不出来' }
  let snap = {}
  try { snap = parse(text(base, ['library', 'assets', 'snapshot.json'])) || {} } catch {}
  const same = snap.sha256 === createHash('sha256').update(source.replace(/^\uFEFF/, '').replaceAll('\r', '')).digest('hex')
  const items = rows.filter(r => r && typeof r === 'object' && str(r.id, 200) && str(r.name, 300)).map(r => ({
    id: str(r.id, 200), name: str(r.name, 300), category: str(r.category, 40), status: str(r.status, 40),
    path: str(r.local_path, 1000), ...address(r.remote_url), note: str(r.note, 5000),
    updated: day(Date.parse(r.updated_at)),
    tags: Array.isArray(r.tags) ? r.tags.map(t => str(t, 60)).filter(Boolean).slice(0, 40) : [],
    parts: (Array.isArray(r.sub_modules) ? r.sub_modules : []).filter(m => m && typeof m === 'object').slice(0, 50)
      .map(m => ({ label: str(m.label, 300) || str(m.key, 100), path: str(m.local_path, 1000), note: str(m.note, 2000) }))
  })).sort((a, b) => b.updated.localeCompare(a.updated))
  return {
    ok: true, pending: [], as_of: same ? str(snap.as_of, 10) : '', latest: items[0]?.updated || '',
    machine: str(snap.machine, 40) || '工作站', skipped: rows.length - items.length, items
  }
}

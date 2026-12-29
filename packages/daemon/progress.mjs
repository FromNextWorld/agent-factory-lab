import { existsSync, readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { root } from './config.mjs'
import { safe } from './files.mjs'
import { sanitizeText } from './sanitize.mjs'

export const progressFile = 'progress/roadmap.json'
export const progressOverrideFile = 'data/roadmap-progress.json'
const statuses = ['live', 'testing', 'building', 'planned']
const statusRank = { live: 3, testing: 2, building: 1, planned: 0 }
const trimName = value => String(value ?? '').trim()
const maxBytes = 200_000

class Invalid extends Error {}
const bad = message => { throw new Invalid(message) }
function object(value, allowed, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(where + '应为对象')
  const extra = Object.keys(value).find(k => !allowed.includes(k))
  if (extra !== undefined) bad(where + '有未知字段 ' + sanitizeText(extra, 30))
}
function line(value, max, where) {
  if (typeof value !== 'string' || !value.trim()) bad(where + '应为非空文字')
  if (value.length > max) bad(where + '超过 ' + max + ' 字')
  if (/[\x00-\x1f\x7f]/.test(value)) bad(where + '不能换行或含控制字符')
  return value
}
function time(value) {
  const m = typeof value === 'string' && /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/.exec(value)
  if (!m || new Date(Date.UTC(+m[1], m[2] - 1, +m[3])).toISOString().slice(0, 10) !== value.slice(0, 10)) {
    bad('as_of 应为带时区的时间，例如 2026-12-29T09:00:00+08:00')
  }
  return value
}
function link(value, where) {
  let url
  try { url = new URL(line(value, 300, where)) } catch (e) { if (e instanceof Invalid) throw e }
  if (url?.protocol !== 'https:' || url.username || url.password) bad(where + '应为不含账号密码的 https 网址')
  if (sanitizeText(value, 0) !== value) bad(where + '疑似含密钥或私人信息')
  return url.href
}

export function validateProgressData(data) {
  try {
    object(data, ['as_of', 'items'], '顶层')
    const as_of = time(data.as_of)
    if (!Array.isArray(data.items) || !data.items.length || data.items.length > 500) bad('items 应为 1 到 500 条的数组')
    const names = new Set()
    const items = data.items.map((item, i) => {
      const where = '第 ' + (i + 1) + ' 条'
      object(item, ['status', 'name', 'summary', 'link'], where)
      if (!statuses.includes(item.status)) bad(where + '的 status 应为 ' + statuses.join(' / '))
      const name = sanitizeText(line(item.name, 60, where + '的 name'), 0)
      if (names.has(name)) bad(where + '的 name 与前面重复')
      names.add(name)
      const out = { status: item.status, name, summary: sanitizeText(line(item.summary, 200, where + '的 summary'), 0) }
      if (item.link !== undefined) out.link = link(item.link, where + '的 link')
      return out
    })
    return { ok: true, as_of, items }
  } catch (e) {
    return { ok: false, error: e instanceof Invalid ? e.message : '数据格式错误' }
  }
}

function readProgressFile(base, relPath) {
  let bytes
  try {
    const path = safe(base, relPath)
    if (statSync(path).size > maxBytes) return { ok: false, error: '数据文件超过 200 KB' }
    bytes = readFileSync(path)
  } catch { return { ok: false, error: '数据文件读不到' } }
  let text, data
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return { ok: false, error: '数据文件不是 UTF-8 编码' } }
  try { data = JSON.parse(text) } catch { return { ok: false, error: '数据文件不是合法 JSON' } }
  return validateProgressData(data)
}

export function mergeProgressData(tracked, over) {
  const trackedMs = Date.parse(tracked.as_of), overMs = Date.parse(over.as_of)
  const trackedNewer = trackedMs > overMs
  const as_of = trackedMs >= overMs ? tracked.as_of : over.as_of
  const trackedByName = new Map(tracked.items.map(it => [trimName(it.name), it]))
  const seen = new Set(), items = []
  for (const overItem of over.items) {
    const key = trimName(overItem.name)
    seen.add(key)
    const gitItem = trackedByName.get(key)
    if (!gitItem) { items.push(overItem); continue }
    if (statusRank[gitItem.status] > statusRank[overItem.status]) {
      const next = { status: gitItem.status, name: overItem.name, summary: gitItem.summary }
      const lnk = gitItem.link ?? overItem.link
      if (lnk !== undefined) next.link = lnk
      items.push(next)
    } else if (overItem.status === 'planned' && gitItem.status === 'planned' && trackedNewer) {
      items.push({ ...overItem, summary: gitItem.summary })
    } else {
      items.push(overItem)
    }
  }
  for (const gitItem of tracked.items) {
    const key = trimName(gitItem.name)
    if (!seen.has(key)) { seen.add(key); items.push(gitItem) }
  }
  return { ok: true, as_of, items }
}

export function progressBoard(base) {
  const tracked = readProgressFile(base, progressFile)
  if (!tracked.ok) return tracked
  try {
    const overPath = safe(base, progressOverrideFile)
    if (existsSync(overPath)) {
      const over = readProgressFile(base, progressOverrideFile)
      if (over.ok) {
        const merged = mergeProgressData(tracked, over)
        if (merged.items.length <= 500) return merged
      }
    }
  } catch {}
  return tracked
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = progressBoard(root)
  console.log(result.ok ? '格式正确：' + result.items.length + ' 条，数据截至 ' + result.as_of : '未读到：' + result.error)
  process.exitCode = result.ok ? 0 : 1
}

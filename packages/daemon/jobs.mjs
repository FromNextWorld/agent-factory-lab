import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { safe, valid } from './files.mjs'
import { sanitizeText } from './sanitize.mjs'

export const machines = Object.freeze({ local: '本机节点', workstation: '工作站', remote: '远端节点' })
export const LIMITS = Object.freeze({ calls: 200, tokens: 2_000_000, timeout: 14400 })
export const idPattern = /^[a-z0-9][a-z0-9-]{0,39}$/
const OFFSET = 8 * 3600000, DAY = 86400000
const dayNames = ['一', '二', '三', '四', '五', '六', '日']

export const redact = (value, max) => sanitizeText(String(value ?? '')
  .replace(/\b(?:token|secret|password|passwd|pwd|cookie)\b["']?\s*[:=]\s*(?!\d+\b)[^\s;,]+/gi, '[已隐藏]'), max)

class Invalid extends Error {}
const bad = message => { throw new Invalid(message) }
function object(value, allowed, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(where + '应为对象')
  const extra = Object.keys(value).find(k => !allowed.includes(k))
  if (extra !== undefined) bad(where + '有未知字段 ' + sanitizeText(extra, 30))
}
const integer = (value, min, max, where) => {
  if (!Number.isInteger(value) || value < min || value > max) bad(where + ' 应为 ' + min + ' 到 ' + max + ' 的整数')
  return value
}
function minutes(value, where) {
  const m = typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!m) bad(where + ' 应为 HH:MM')
  return Number(m[1]) * 60 + Number(m[2])
}
function list(value, max, where) {
  if (!Array.isArray(value) || !value.length || value.length > max || new Set(value).size !== value.length) bad(where + ' 应为不重复的非空数组')
  return value
}
function parseSchedule(s) {
  object(s, ['times', 'every_minutes', 'from', 'to', 'days'], 'schedule')
  const days = s.days === undefined ? undefined : list(s.days, 7, 'schedule.days').map(d => integer(d, 1, 7, 'schedule.days')).sort()
  if ((s.times === undefined) === (s.every_minutes === undefined)) bad('schedule 要在 times 和 every_minutes 里选一个')
  if (s.times !== undefined) {
    if (s.from !== undefined || s.to !== undefined) bad('from 和 to 只配合 every_minutes 使用')
    const times = list(s.times, 48, 'schedule.times')
    for (const t of times) minutes(t, 'schedule.times')
    return { times: [...times].sort(), ...(days && { days }) }
  }
  const from = s.from ?? '00:00', to = s.to ?? '23:59'
  if (minutes(from, 'schedule.from') > minutes(to, 'schedule.to')) bad('schedule.from 不能晚于 to')
  return { every_minutes: integer(s.every_minutes, 1, 1440, 'schedule.every_minutes'), from, to, ...(days && { days }) }
}
function shortName(value) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || !value.trim() || [...value].length > 8) bad('short 应为 1 到 8 字')
  return sanitizeText(value, 8)
}

export function parseJob(id, data) {
  if (!idPattern.test(id)) bad('目录名只能用小写字母、数字和连字符，最长 40')
  object(data, ['name', 'short', 'schedule', 'machines', 'timeout_sec', 'enabled', 'internal', 'model'], 'job.json ')
  if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 60) bad('name 应为 1 到 60 字')
  const on = list(data.machines, 4, 'machines')
  if (!on.every(m => Object.hasOwn(machines, m))) bad('machines 只能是 ' + Object.keys(machines).join(' / '))
  if (typeof data.enabled !== 'boolean') bad('enabled 应为 true 或 false')
  if (data.internal !== undefined && typeof data.internal !== 'boolean') bad('internal 应为 true 或 false')
  let model = null
  if (data.model !== undefined) {
    object(data.model, ['max_calls', 'max_tokens'], 'model ')
    model = { max_calls: integer(data.model.max_calls, 1, LIMITS.calls, 'model.max_calls'), max_tokens: integer(data.model.max_tokens, 100, LIMITS.tokens, 'model.max_tokens') }
  }
  return {
    id, kind: 'script', name: sanitizeText(data.name, 60), short: shortName(data.short),
    schedule: parseSchedule(data.schedule), machines: [...on],
    timeout_sec: integer(data.timeout_sec, 1, LIMITS.timeout, 'timeout_sec'),
    enabled: data.enabled, internal: data.internal === true, model
  }
}

const OVERRIDES_REL = 'data/jobs-overrides.json'
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export function readJobOverrides(base) {
  try {
    const file = join(base, OVERRIDES_REL)
    if (!existsSync(file)) return {}
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (!isPlainObject(raw)) return {}
    const out = {}
    for (const [id, entry] of Object.entries(raw)) {
      if (!idPattern.test(id) || !isPlainObject(entry) || typeof entry.enabled !== 'boolean') continue
      out[id] = { enabled: entry.enabled, updated_at: Number.isFinite(entry.updated_at) ? entry.updated_at : 0 }
    }
    return out
  } catch { return {} }
}

export function writeJobOverride(base, jobId, enabled, now = Date.now()) {
  if (typeof jobId !== 'string' || !idPattern.test(jobId)) bad('任务编号无效')
  if (typeof enabled !== 'boolean') bad('enabled 应为 true 或 false')
  const file = join(base, OVERRIDES_REL)
  const next = { ...readJobOverrides(base), [jobId]: { enabled, updated_at: now } }
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  } catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
  return next[jobId]
}

export function loadJobs(base) {
  const jobs = [], errors = []
  const overrides = readJobOverrides(base)
  let names = []
  try {
    const dir = safe(base, 'jobs')
    if (existsSync(dir)) names = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() || d.isSymbolicLink()).map(d => d.name).sort()
  } catch { errors.push({ id: 'jobs', error: '任务目录读不到' }) }
  for (const id of names) {
    try {
      if (!valid(id) || !idPattern.test(id)) bad('目录名只能用小写字母、数字和连字符，最长 40')
      const file = safe(base, 'jobs/' + id + '/job.json')
      if (!existsSync(file)) bad('缺少 job.json')
      if (statSync(file).size > 10000) bad('job.json 超过 10 KB')
      let data
      try { data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { bad('job.json 不是合法 JSON') }
      if (!existsSync(safe(base, 'jobs/' + id + '/run.mjs'))) bad('缺少 run.mjs')
      const parsed = parseJob(id, data)
      const enabled = !parsed.internal && Object.hasOwn(overrides, id) ? overrides[id].enabled : parsed.enabled
      jobs.push({ ...parsed, default_enabled: parsed.enabled, enabled })
    } catch (e) { errors.push({ id: sanitizeText(id, 40), error: e instanceof Invalid ? e.message : '定义读取失败' }) }
  }
  return { jobs, errors }
}

const clock = text => Number(text.slice(0, 2)) * 60 + Number(text.slice(3))
export function daySlots(schedule, midnight) {
  const weekday = new Date(midnight + OFFSET).getUTCDay() || 7
  if (schedule.days && !schedule.days.includes(weekday)) return []
  if (schedule.times) return schedule.times.map(t => midnight + clock(t) * 60000)
  const out = []
  for (let m = clock(schedule.from); m <= clock(schedule.to); m += schedule.every_minutes) out.push(midnight + m * 60000)
  return out
}
export const midnightOf = now => Math.floor((now + OFFSET) / DAY) * DAY - OFFSET
export function latestSlot(schedule, now) {
  for (let i = 0; i <= 7; i++) {
    const slot = daySlots(schedule, midnightOf(now) - i * DAY).filter(t => t <= now).at(-1)
    if (slot !== undefined) return slot
  }
  return null
}
export function nextSlot(schedule, now) {
  for (let i = 0; i <= 7; i++) {
    const slot = daySlots(schedule, midnightOf(now) + i * DAY).find(t => t > now)
    if (slot !== undefined) return slot
  }
  return null
}
export function scheduleText(s) {
  const days = s.days && s.days.length < 7 ? '每周' + s.days.map(d => dayNames[d - 1]).join('、') : '每天'
  if (s.times) return days + ' ' + s.times.join('、')
  const span = s.from === '00:00' && s.to === '23:59' ? '' : ' ' + s.from + '–' + s.to
  return days + span + ' 每 ' + s.every_minutes + ' 分钟'
}
export function dueJobs(jobs, machine, now, windowMs, since = 0) {
  return jobs.filter(j => j.enabled && j.machines.includes(machine)).flatMap(job => {
    const slot = latestSlot(job.schedule, now)
    return slot !== null && now - slot < windowMs && slot >= since ? [{ job, slot }] : []
  })
}

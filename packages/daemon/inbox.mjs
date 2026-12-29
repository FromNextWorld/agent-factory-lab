// Server-synced unified approval, alert, and unread report inbox.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pickMetricFields } from './cost.mjs'
import { jobsBoard } from './job-board.mjs'
import { formatShanghaiShort } from './pace.mjs'
import { sanitizeText } from './sanitize.mjs'

export const INBOX_STATE_REL = 'data/inbox-state.json'
export const MAX_STATE_KEYS = 2000
export const MAX_ID_LENGTH = 160
export const MAX_IDS_PER_CALL = 200
export const REPORT_WINDOW_MS = 48 * 3600 * 1000
const SEVEN_DAYS_MS = 7 * 86400 * 1000
const RECENT_READ_LIMIT = 15
const SAFE_ID_RE = /^[^\x00-\x1f\x7f\s"'<>\\`]{1,160}$/

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const shortHash = s => createHash('sha256').update(String(s ?? '')).digest('hex').slice(0, 10)

export class InboxValidationError extends Error {
  constructor(message = '请求参数无效') {
    super(message)
    this.name = 'InboxValidationError'
    this.status = 400
  }
}

export function isValidInboxId(id) {
  return typeof id === 'string' && id.length >= 1 && id.length <= MAX_ID_LENGTH && !id.includes('..') && SAFE_ID_RE.test(id)
}

export function readInboxState(base) {
  const empty = { version: 1, updated_at: 0, read: {} }
  try {
    const file = join(base, INBOX_STATE_REL)
    if (!existsSync(file)) return empty
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (!isPlainObject(raw) || !isPlainObject(raw.read)) return empty
    const read = {}
    for (const [id, entry] of Object.entries(raw.read)) {
      if (!isValidInboxId(id)) continue
      if (typeof entry === 'number' && Number.isFinite(entry) && entry > 0) {
        read[id] = { read_at: Math.round(entry), source: '' }
      } else if (isPlainObject(entry) && Number.isFinite(Number(entry.read_at)) && Number(entry.read_at) > 0) {
        read[id] = {
          read_at: Math.round(Number(entry.read_at)),
          source: typeof entry.source === 'string' ? sanitizeText(entry.source, 40) : ''
        }
      }
    }
    return {
      version: 1,
      updated_at: Number.isFinite(Number(raw.updated_at)) ? Math.round(Number(raw.updated_at)) : 0,
      read
    }
  } catch {
    return empty
  }
}

export function writeInboxState(base, state, now = Date.now()) {
  const entries = Object.entries(state?.read || {})
    .filter(([id, v]) => isValidInboxId(id) && v && Number.isFinite(Number(v.read_at)))
    .sort((a, b) => Number(b[1].read_at) - Number(a[1].read_at))
    .slice(0, MAX_STATE_KEYS)
  const bounded = {
    version: 1,
    updated_at: Math.round(now),
    read: Object.fromEntries(entries)
  }
  const file = join(base, INBOX_STATE_REL)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(bounded, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  } catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
  return bounded
}

function collectItems(base, deps, now) {
  const { store, jobs, clean = String } = deps
  const cutoff = now - SEVEN_DAYS_MS
  const reportCutoff = now - REPORT_WINDOW_MS
  const alerts = []
  const reports = []
  const reviews = []

  if (jobs?.repo) {
    const jobsBase = deps.jobsBase || base
    const board = jobsBoard(jobsBase, jobs.repo, now, base)
    for (const err of board.errors || []) {
      const msg = sanitizeText(clean(err.error || '任务定义读取失败'), 140)
      alerts.push({
        id: `alert:job-def:${err.id}:${shortHash(msg)}`,
        category: 'alert',
        kind: 'job-error',
        kind_label: '排班配置异常',
        job_id: err.id,
        title: `排班配置错误 · ${sanitizeText(err.id, 40)}`,
        summary: msg,
        started_at: now,
        started_text: formatShanghaiShort(now),
        timestamp: now,
        target_tab: 'schedules',
        action: 'navigate'
      })
    }
    for (const job of board.jobs || []) {
      const label = job.short || job.name || job.id
      if (job.enabled && job.state === 'failed') {
        const ts = job.last?.started_at || now
        alerts.push({
          id: `alert:job:${job.id}:${job.last?.run_id || 'latest'}`,
          category: 'alert',
          kind: 'job-failed',
          kind_label: '定时任务失败',
          job_id: job.id,
          job_name: job.name,
          title: `${label} 执行失败`,
          summary: sanitizeText(clean(job.last?.reason || job.last?.summary || '定时任务执行失败'), 140),
          started_at: ts,
          started_text: job.last?.started_text || formatShanghaiShort(ts),
          timestamp: ts,
          ...(job.last ? pickMetricFields(job.last) : {}),
          target_tab: 'schedules',
          action: 'navigate'
        })
      }
      for (const r of job.runs || []) {
        if (r.status !== 'ok' || !r.has_deliverable || r.started_at < reportCutoff) continue
        reports.push({
          id: `report:${r.run_id}`,
          category: 'report',
          kind: 'report',
          kind_label: label,
          run_id: r.run_id,
          job_id: job.id,
          job_name: job.name,
          title: sanitizeText(clean(r.title || job.name), 120),
          started_at: r.started_at,
          started_text: r.started_text || formatShanghaiShort(r.started_at),
          summary: sanitizeText(clean(r.summary || ''), 160),
          timestamp: r.started_at,
          ...pickMetricFields(r),
          target_tab: 'floor',
          action: 'deliverable'
        })
      }
    }
  }

  if (store) {
    for (const t of store.list()) {
      const ts = t.ended_at || t.started_at || t.created_at || now
      if (t.status === 'needs_review') {
        reviews.push({
          id: `review:task:${t.id}`,
          category: 'review',
          kind: 'task-review',
          kind_label: '待验收成品',
          task_id: t.id,
          title: sanitizeText(clean(t.title || '待验收任务'), 120),
          summary: sanitizeText(clean(t.summary || `沙箱验收退出码 ${t.verify_exit_code ?? 0}，等待人工审批结单`), 160),
          started_at: ts,
          started_text: formatShanghaiShort(ts),
          timestamp: ts,
          ...pickMetricFields(t),
          target_tab: 'jobs',
          action: 'navigate'
        })
      } else if (t.status === 'failed' && ts >= cutoff) {
        alerts.push({
          id: `alert:task:${t.id}`,
          category: 'alert',
          kind: 'task-failed',
          kind_label: '工单失败',
          task_id: t.id,
          title: sanitizeText(clean(t.title || '工单执行失败'), 120),
          summary: sanitizeText(clean(t.summary || '任务未能通过沙箱验收'), 160),
          started_at: ts,
          started_text: formatShanghaiShort(ts),
          timestamp: ts,
          ...pickMetricFields(t),
          target_tab: 'jobs',
          action: 'navigate'
        })
      }
    }
  }

  const all = [...alerts, ...reports, ...reviews].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
  return all
}

export function buildInbox(base, deps, now = Date.now()) {
  const state = readInboxState(base)
  const items = collectItems(base, deps, now)
  const unread = []
  const readRecent = []
  for (const item of items) {
    const mark = state.read[item.id]
    if (mark && item.category !== 'review') {
      readRecent.push({ ...item, read_at: mark.read_at })
    } else if (mark && item.category === 'review' && mark.source === 'drawer') {
      readRecent.push({ ...item, read_at: mark.read_at })
    } else {
      unread.push(item)
    }
  }
  const counts = {
    total: unread.length,
    reports: unread.filter(x => x.category === 'report').length,
    reviews: unread.filter(x => x.category === 'review').length,
    alerts: unread.filter(x => x.category === 'alert').length
  }
  return {
    ok: true,
    updated_at: now,
    counts,
    unread,
    read_recent: readRecent.slice(0, RECENT_READ_LIMIT)
  }
}

export function markInboxRead(base, deps, body, now = Date.now()) {
  if (!isPlainObject(body)) throw new InboxValidationError('请求体必须为 JSON 对象')
  const state = readInboxState(base)
  const source = typeof body.source === 'string' ? sanitizeText(body.source, 32) : 'web'
  if (body.mark_all === true) {
    const current = buildInbox(base, deps, now)
    for (const item of current.unread) {
      state.read[item.id] = { read_at: now, source }
    }
    writeInboxState(base, state, now)
    return buildInbox(base, deps, now)
  }
  const ids = Array.isArray(body.ids) ? body.ids : []
  if (!ids.length || ids.length > MAX_IDS_PER_CALL) {
    throw new InboxValidationError('请提供 1–200 条有效的提醒 ID')
  }
  for (const id of ids) {
    if (!isValidInboxId(id)) throw new InboxValidationError('提醒 ID 格式无效')
    state.read[id] = { read_at: now, source }
  }
  writeInboxState(base, state, now)
  return buildInbox(base, deps, now)
}

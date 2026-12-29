import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000
const DAY_MS = 24 * 3600 * 1000
const LEDGER_REL = join('data', 'credits-ledger.json')
const ALLOWED_PATCH_KEYS = new Set(['id', 'balance', 'total', 'due_date', 'note'])

const FORBIDDEN_NOTE_PATTERNS = [
  /@/,
  /\bs[k]-/i,
  /AIza/i,
  /bearer/i,
  /cookie/i,
  /\b[0-9a-f]{6}-[0-9a-f]{6}-[0-9a-f]{6}\b/i,
  /https?:\/\/[^\s"'<>]*\?/i,
  /\b(?:gh[pousr]|github_pat)_/,
  /\bya29\./i,
  /\beyJ[A-Za-z0-9_-]{10,}\./
]

export class CreditValidationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'CreditValidationError'
  }
}

export const CREDIT_POOL_DEFS = Object.freeze([
  Object.freeze({
    id: 'factory_openai_grant',
    title: 'OpenAI API 月度预算（$200/月）',
    scope_tag: '常驻车间专用',
    provider: 'openai_api',
    unit: 'USD',
    total: 200,
    balance: null,
    cycle: 'monthly_anchor',
    anchor_day: 1,
    due_date: '',
    sub_note: '按自然月累计车间词元估算，支持手动校准账单余量',
    check_url: 'https://platform.openai.com/settings/organization/billing/credit-grants',
    editable: true
  }),
  Object.freeze({
    id: 'gemini_api_daily',
    title: 'Gemini API · 日预算护栏',
    scope_tag: '工作站只读同步',
    provider: 'gemini',
    unit: 'USD',
    total: 3,
    balance: null,
    cycle: 'daily',
    anchor_day: null,
    due_date: '',
    sub_note: '工作站只读同步 · 每日 00:00 重置',
    check_url: 'https://aistudio.google.com/apikey',
    editable: false
  }),
  Object.freeze({
    id: 'cloud_credits_pool',
    title: '云端 API 赠金池',
    scope_tag: '按需手动校准',
    provider: 'cloud',
    unit: 'USD',
    total: null,
    balance: null,
    cycle: 'fixed_expiry',
    anchor_day: null,
    due_date: '',
    sub_note: '可点「校准」记录当前余额与到期日，提醒避免过期浪费',
    check_url: '',
    editable: true
  })
])

const DEF_BY_ID = new Map(CREDIT_POOL_DEFS.map(d => [d.id, d]))
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const round4 = value => Number(Number(value).toFixed(4))
const pad2 = n => String(n).padStart(2, '0')
const formatYmd = (year, month, day) => `${year}-${pad2(month)}-${pad2(day)}`

export function isValidYmd(str) {
  if (typeof str !== 'string') return false
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str)
  if (!m) return false
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3])
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const dt = new Date(Date.UTC(year, month - 1, day))
  return dt.getUTCFullYear() === year && dt.getUTCMonth() + 1 === month && dt.getUTCDate() === day
}

export function ymdToDayIndex(ymd) {
  if (!isValidYmd(ymd)) return null
  const [y, m, d] = ymd.split('-').map(Number)
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS)
}

export function shanghaiTodayParts(nowMs = Date.now()) {
  const dt = new Date(nowMs + SHANGHAI_OFFSET_MS)
  const year = dt.getUTCFullYear(), month = dt.getUTCMonth() + 1, day = dt.getUTCDate()
  return {
    year, month, day,
    ymd: formatYmd(year, month, day),
    ym: `${year}-${pad2(month)}`,
    dayIndex: Math.floor(Date.UTC(year, month - 1, day) / DAY_MS)
  }
}

function clampDayForMonth(year, month, anchorDay) {
  return Math.min(anchorDay, new Date(Date.UTC(year, month, 0)).getUTCDate())
}

export function anchorCycleBounds(anchorDay, nowMs = Date.now()) {
  const today = shanghaiTodayParts(nowMs)
  let startYear = today.year, startMonth = today.month, resetYear = today.year, resetMonth = today.month
  if (today.day >= anchorDay) {
    resetMonth += 1
    if (resetMonth > 12) { resetMonth = 1; resetYear += 1 }
  } else {
    startMonth -= 1
    if (startMonth < 1) { startMonth = 12; startYear -= 1 }
  }
  const cycleStartYmd = formatYmd(startYear, startMonth, clampDayForMonth(startYear, startMonth, anchorDay))
  const nextResetYmd = formatYmd(resetYear, resetMonth, clampDayForMonth(resetYear, resetMonth, anchorDay))
  return { cycleStartYmd, nextResetYmd, daysLeft: ymdToDayIndex(nextResetYmd) - today.dayIndex }
}

export function sanitizeGeminiApiDaily(raw, nowMs = Date.now()) {
  if (!isPlainObject(raw) || !isValidYmd(raw.date)) return null
  const limit = Number(raw.limit_usd), spent = Number(raw.spent_usd), remaining = Number(raw.remaining_usd)
  if (!Number.isFinite(limit) || limit < 0.01 || limit > 100000) return null
  if (!Number.isFinite(spent) || spent < 0 || spent > 100000) return null
  if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100000) return null
  const obsRaw = Number(raw.observed_at)
  const observedAt = Number.isFinite(obsRaw) && obsRaw > 0
    ? (obsRaw < 1e12 ? Math.round(obsRaw * 1000) : Math.round(obsRaw))
    : nowMs
  return { date: raw.date, limit_usd: round4(limit), spent_usd: round4(spent), remaining_usd: round4(remaining), observed_at: observedAt }
}

function hasForbiddenNoteContent(note) {
  return /[\x00-\x1f\x7f]/.test(note) || FORBIDDEN_NOTE_PATTERNS.some(re => re.test(note))
}

function validateSavedEntry(entry) {
  if (!isPlainObject(entry)) return null
  const balance = entry.balance == null ? null : (typeof entry.balance === 'number' && Number.isFinite(entry.balance) && entry.balance >= 0 && entry.balance <= 10000000 ? round4(entry.balance) : null)
  const total = entry.total == null ? null : (typeof entry.total === 'number' && Number.isFinite(entry.total) && entry.total >= 0.01 && entry.total <= 10000000 ? round4(entry.total) : null)
  const dueDate = typeof entry.due_date === 'string' && (entry.due_date === '' || isValidYmd(entry.due_date)) ? entry.due_date : ''
  const note = typeof entry.note === 'string' && entry.note.length <= 120 && !hasForbiddenNoteContent(entry.note) ? entry.note : ''
  const updatedAt = Number.isFinite(entry.updated_at) && entry.updated_at > 0 ? Math.round(entry.updated_at) : 0
  const updatedYmd = isValidYmd(entry.updated_ymd) ? entry.updated_ymd : ''
  const updatedYm = typeof entry.updated_ym === 'string' && /^\d{4}-\d{2}$/.test(entry.updated_ym) ? entry.updated_ym : (updatedYmd ? updatedYmd.slice(0, 7) : '')
  return { balance, total, due_date: dueDate, has_due_date: Boolean(entry.has_due_date), note, updated_at: updatedAt, updated_ymd: updatedYmd, updated_ym: updatedYm }
}

export function readCreditsLedger(base) {
  try {
    const file = join(base, LEDGER_REL)
    if (!existsSync(file)) return {}
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (!isPlainObject(raw)) return {}
    const out = {}
    for (const [id, entry] of Object.entries(raw)) {
      const def = DEF_BY_ID.get(id)
      if (!def || !def.editable) continue
      const clean = validateSavedEntry(entry)
      if (clean) out[id] = clean
    }
    return out
  } catch { return {} }
}

function writeCreditsLedger(base, ledger) {
  const file = join(base, LEDGER_REL)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  } catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
}

export function updateCredit(base, patch, nowMs = Date.now()) {
  if (!isPlainObject(patch)) throw new CreditValidationError('请求内容无效')
  const extra = Object.keys(patch).find(k => !ALLOWED_PATCH_KEYS.has(k))
  if (extra !== undefined) throw new CreditValidationError('包含不支持的字段')
  const id = typeof patch.id === 'string' ? patch.id.trim() : ''
  const def = DEF_BY_ID.get(id)
  if (!def || !def.editable) throw new CreditValidationError('该额度池不支持手动校准')

  const ledger = readCreditsLedger(base)
  const prev = ledger[id] || { balance: null, total: null, due_date: '', has_due_date: false, note: '' }

  let balance = prev.balance
  if (Object.hasOwn(patch, 'balance')) {
    if (patch.balance === null) balance = null
    else if (typeof patch.balance === 'number' && Number.isFinite(patch.balance) && patch.balance >= 0 && patch.balance <= 10000000) balance = round4(patch.balance)
    else throw new CreditValidationError('剩余额度需为 0 到 10000000 之间的数字')
  }

  let total = prev.total
  if (Object.hasOwn(patch, 'total')) {
    if (patch.total === null) total = null
    else if (typeof patch.total === 'number' && Number.isFinite(patch.total) && patch.total >= 0.01 && patch.total <= 10000000) total = round4(patch.total)
    else throw new CreditValidationError('总额需为 0.01 到 10000000 之间的数字')
  }

  let dueDate = prev.due_date, hasDueDate = Boolean(prev.has_due_date)
  if (Object.hasOwn(patch, 'due_date')) {
    if (typeof patch.due_date !== 'string') throw new CreditValidationError('到期日格式应为 YYYY-MM-DD')
    const trimmed = patch.due_date.trim()
    if (trimmed !== '' && !isValidYmd(trimmed)) throw new CreditValidationError('到期日格式应为有效日期 YYYY-MM-DD')
    dueDate = trimmed; hasDueDate = true
  }

  let note = prev.note
  if (Object.hasOwn(patch, 'note')) {
    if (typeof patch.note !== 'string') throw new CreditValidationError('备注需为文本')
    const trimmed = patch.note.trim()
    if (trimmed.length > 120) throw new CreditValidationError('备注最长 120 字')
    if (hasForbiddenNoteContent(trimmed)) throw new CreditValidationError('备注不能包含邮箱、密钥、令牌、账单号或带参数链接')
    note = trimmed
  }

  const today = shanghaiTodayParts(nowMs)
  const record = { balance, total, due_date: dueDate, has_due_date: hasDueDate, note, updated_at: nowMs, updated_ymd: today.ymd, updated_ym: today.ym }
  ledger[id] = record
  writeCreditsLedger(base, ledger)
  return record
}

const formatDayCountdown = (daysLeft, verb) => daysLeft < 0 ? `已${verb} ${Math.abs(daysLeft)} 天` : daysLeft === 0 ? `今日${verb}` : `剩 ${daysLeft} 天`

export function buildCreditsView(base, { nowMs = Date.now(), autoSpentUsd = 0, geminiApiDaily = null } = {}) {
  const ledger = readCreditsLedger(base)
  const today = shanghaiTodayParts(nowMs)
  const cleanDaily = sanitizeGeminiApiDaily(geminiApiDaily, nowMs)
  const autoSpent = Math.max(0, round4(Number.isFinite(Number(autoSpentUsd)) ? Number(autoSpentUsd) : 0))

  return CREDIT_POOL_DEFS.map(def => {
    const saved = ledger[def.id] || null
    let status = 'ok', balance = null, spent = null, total = def.total, calibrated = false
    let dueDate = def.due_date, resetDate = '', daysLeft = null, cycleLabel = '', statusHint = '', autoSpentField = null
    let updatedAt = saved?.updated_at || null

    if (def.id === 'gemini_api_daily') {
      cycleLabel = '每日 00:00 重置'
      if (!cleanDaily) {
        status = 'waiting'; statusHint = '等待工作站同步'
      } else if (cleanDaily.date === today.ymd) {
        total = cleanDaily.limit_usd; spent = cleanDaily.spent_usd; balance = cleanDaily.remaining_usd
        statusHint = `今日已用 $${spent.toFixed(2)} / 上限 $${total.toFixed(2)}`
        updatedAt = cleanDaily.observed_at
      } else {
        total = cleanDaily.limit_usd; spent = 0; balance = cleanDaily.limit_usd
        statusHint = `新自然日已重置 · 上次同步 ${cleanDaily.date}`
        updatedAt = cleanDaily.observed_at
      }
    } else if (def.id === 'factory_openai_grant') {
      const bounds = anchorCycleBounds(def.anchor_day, nowMs)
      resetDate = bounds.nextResetYmd; daysLeft = bounds.daysLeft
      cycleLabel = `${resetDate} 重置 · ${formatDayCountdown(daysLeft, '重置')}`
      const sameMonth = Boolean(saved && saved.updated_ym === today.ym)
      total = sameMonth && saved.total != null ? saved.total : def.total
      autoSpentField = autoSpent
      if (sameMonth && saved.balance != null) {
        calibrated = true; balance = saved.balance; spent = round4(Math.max(0, total - balance))
        statusHint = `已手动校准 · 车间词元已计 $${autoSpent.toFixed(2)}`
      } else {
        spent = autoSpent; balance = round4(Math.max(0, total - autoSpent))
        statusHint = `车间词元已计 $${autoSpent.toFixed(2)}`
      }
      updatedAt = sameMonth ? (saved.updated_at || nowMs) : nowMs
    } else {
      total = saved?.total != null ? saved.total : def.total
      balance = saved?.balance != null ? saved.balance : null
      calibrated = balance != null
      dueDate = saved?.has_due_date ? saved.due_date : def.due_date
      if (dueDate) {
        daysLeft = ymdToDayIndex(dueDate) - today.dayIndex
        cycleLabel = `${dueDate} 到期 · ${formatDayCountdown(daysLeft, '过期')}`
      } else cycleLabel = '到期日待填'
      if (balance != null && total != null) spent = round4(Math.max(0, total - balance))
      status = balance != null ? 'ok' : 'uncalibrated'
    }

    const hasMeter = balance != null && total != null && total > 0
    const remainingPct = hasMeter ? Number(Math.max(0, Math.min(100, (balance / total) * 100)).toFixed(1)) : null
    const usedPct = hasMeter ? Number(Math.max(0, Math.min(100, (Math.max(0, total - balance) / total) * 100)).toFixed(1)) : null
    const lowBalance = hasMeter && balance / total < 0.15
    const expiringSoon = Boolean(dueDate) && daysLeft != null && daysLeft <= 7

    return {
      id: def.id, title: def.title, scope_tag: def.scope_tag, provider: def.provider, unit: def.unit,
      cycle: def.cycle, anchor_day: def.anchor_day, total, balance, spent, auto_spent_usd: autoSpentField,
      calibrated, status, status_hint: statusHint, due_date: dueDate, reset_date: resetDate, days_left: daysLeft,
      cycle_label: cycleLabel, remaining_pct: remainingPct, used_pct: usedPct, low_balance: lowBalance,
      expiring_soon: expiringSoon, pill_amber: daysLeft != null && daysLeft <= 7, sub_note: def.sub_note,
      user_note: saved?.note || '', check_url: def.check_url, editable: def.editable, updated_at: updatedAt
    }
  })
}

export function buildQuotaSummary(subscriptions = [], credits = []) {
  const issues = []
  for (const item of subscriptions) {
    for (const w of (Array.isArray(item?.windows) ? item.windows : [])) {
      if (w?.exhausted === true) issues.push(`${item.label} ${w.label}已用尽`)
      else if (w?.verdict === 'fast') issues.push(`${item.label} ${w.label}用快了`)
    }
  }
  let uncalibrated = 0
  for (const c of credits) {
    if (c?.balance == null && c?.status !== 'waiting') uncalibrated += 1
    if (c?.expiring_soon && c?.low_balance) {
      const when = c.days_left < 0 ? '已过期' : c.days_left === 0 ? '今日到期' : `${c.days_left} 天后到期`
      issues.push(`${c.title}${when}且余量偏低`)
    } else if (c?.expiring_soon) {
      const when = c.days_left < 0 ? '已过期' : c.days_left === 0 ? '今日到期' : `${c.days_left} 天后到期`
      issues.push(`${c.title}${when}`)
    } else if (c?.low_balance) {
      issues.push(`${c.title}余量不足 15%`)
    }
  }
  if (issues.length > 0) {
    const shown = issues.slice(0, 3).join('；')
    const tail = issues.length > 3 ? ` 等 ${issues.length} 项` : ''
    return { tone: 'warn', text: `需留意：${shown}${tail}。` }
  }
  return {
    tone: 'good',
    text: uncalibrated > 0
      ? `各节点对话限额与在途预算均平稳正常（另有 ${uncalibrated} 项额度池可按需校准余量）。`
      : '各节点对话限额与额度池余量均平稳充足。'
  }
}

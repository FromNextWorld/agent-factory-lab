import { computeCostMetrics, MODEL_PRICING } from './cost.mjs'

export const MODEL_RATES = MODEL_PRICING

const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000
const DAY_MS = 24 * 3600 * 1000
const HOUR_MS = 3600 * 1000

export function formatShanghaiShort(ms) {
  if (!Number.isFinite(ms)) return ''
  const iso = new Date(ms + SHANGHAI_OFFSET_MS).toISOString()
  return iso.slice(5, 10) + ' ' + iso.slice(11, 16)
}

export function shanghaiMonthBounds(nowMs = Date.now()) {
  const d = new Date(nowMs + SHANGHAI_OFFSET_MS)
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth() + 1
  const startMs = Date.UTC(year, month - 1, 1) - SHANGHAI_OFFSET_MS
  const endMs = Date.UTC(year, month, 1) - SHANGHAI_OFFSET_MS
  return {
    year,
    month,
    startMs,
    endMs,
    windowMinutes: Math.round((endMs - startMs) / 60000)
  }
}

export function estimateTaskCostUsd(task) {
  if (!task || typeof task !== 'object') return 0
  const m = computeCostMetrics(task)
  return typeof m.cost_usd === 'number' && Number.isFinite(m.cost_usd) ? m.cost_usd : 0
}

export function evaluateWindowPace(win, nowMs = Date.now()) {
  const base = {
    id: String(win?.id || 'window'),
    label: String(win?.label || '窗口'),
    windowMinutes: Number.isFinite(win?.windowMinutes) ? win.windowMinutes : null,
    resetAt: Number.isFinite(win?.resetAt) ? win.resetAt : null,
    windowStartAt: Number.isFinite(win?.windowStartAt) ? win.windowStartAt : null,
    observedAt: Number.isFinite(win?.observedAt) ? win.observedAt : null,
    detail: typeof win?.detail === 'string' ? win.detail : '',
    inherited: Boolean(win?.inherited)
  }

  const usedRaw = win?.usedPct
  const missing = usedRaw == null || !Number.isFinite(usedRaw)
  const expired = base.resetAt != null && base.resetAt <= nowMs
  if (missing || expired) {
    return {
      ...base,
      usedPct: null,
      resetAt: expired ? null : base.resetAt,
      elapsedPct: null,
      ratio: null,
      verdict: 'unavailable',
      badge: '未读到',
      tone: 'muted',
      exhausted: false,
      projectedDepletionAt: null,
      hint: expired ? '窗口已过重置时间，待重新采集' : '暂未读取到读数'
    }
  }

  const clampedUsed = Math.max(0, Number(usedRaw.toFixed(1)))
  const windowMs = base.windowStartAt != null && base.resetAt != null
    ? Math.max(0, base.resetAt - base.windowStartAt)
    : (base.windowMinutes && base.windowMinutes > 0 ? base.windowMinutes * 60000 : 0)

  let startAt = null
  let elapsedMs = null
  let elapsedPct = null
  if (base.resetAt != null && windowMs > 0) {
    startAt = base.windowStartAt != null ? base.windowStartAt : base.resetAt - windowMs
    elapsedMs = Math.max(0, Math.min(windowMs, nowMs - startAt))
    elapsedPct = Number(((elapsedMs / windowMs) * 100).toFixed(1))
  } else if (clampedUsed === 0) {
    startAt = nowMs
    elapsedMs = 0
    elapsedPct = 0
  }

  const resetSuffix = base.resetAt ? '重置 ' + formatShanghaiShort(base.resetAt) : ''

  if (clampedUsed >= 100) {
    return {
      ...base,
      usedPct: clampedUsed,
      elapsedPct,
      ratio: elapsedPct && elapsedPct > 0 ? Number((clampedUsed / elapsedPct).toFixed(3)) : null,
      verdict: 'fast',
      badge: '用快了',
      tone: 'warn',
      exhausted: true,
      projectedDepletionAt: null,
      hint: resetSuffix ? '已用尽 · ' + resetSuffix : '已用尽'
    }
  }

  const isMultiDay = windowMs >= DAY_MS
  const isStarting = elapsedMs == null ||
    elapsedMs <= 0 ||
    (isMultiDay ? elapsedMs < 12 * HOUR_MS : elapsedPct < 5)

  if (isStarting) {
    return {
      ...base,
      usedPct: clampedUsed,
      elapsedPct,
      ratio: null,
      verdict: 'starting',
      badge: '刚开始',
      tone: 'neutral',
      exhausted: false,
      projectedDepletionAt: null,
      hint: elapsedMs == null
        ? '等待重置时间读数'
        : (resetSuffix ? '窗口刚开启 · ' + resetSuffix : '窗口刚开启')
    }
  }

  const ratio = Number((clampedUsed / elapsedPct).toFixed(3))
  if (ratio < 0.75) {
    return { ...base, usedPct: clampedUsed, elapsedPct, ratio, verdict: 'slow', badge: '用慢了', tone: 'good', exhausted: false, projectedDepletionAt: null, hint: resetSuffix }
  }
  if (ratio <= 1.10) {
    return { ...base, usedPct: clampedUsed, elapsedPct, ratio, verdict: 'on_pace', badge: '差不多', tone: 'neutral', exhausted: false, projectedDepletionAt: null, hint: resetSuffix }
  }

  const projectedDepletionAt = startAt != null && elapsedMs > 0 && clampedUsed > 0
    ? Math.round(startAt + (100 / clampedUsed) * elapsedMs)
    : null
  const etaPart = projectedDepletionAt ? '预计 ' + formatShanghaiShort(projectedDepletionAt) + ' 用完' : '消耗偏快'
  return {
    ...base,
    usedPct: clampedUsed,
    elapsedPct,
    ratio,
    verdict: 'fast',
    badge: '用快了',
    tone: 'warn',
    exhausted: false,
    projectedDepletionAt,
    hint: resetSuffix ? etaPart + ' · ' + resetSuffix : etaPart
  }
}

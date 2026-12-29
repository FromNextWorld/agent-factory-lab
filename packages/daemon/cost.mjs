import { allModels } from './models.mjs'
import { sanitizeText } from './sanitize.mjs'

export const USD_TO_CNY = 7.2

export const MODEL_PRICING = Object.freeze({
  'gpt-5.4': Object.freeze({ input: 2.5, output: 15, cacheRead: 0.25 }),
  'gpt-5.4-mini': Object.freeze({ input: 0.75, output: 4.5, cacheRead: 0.075 }),
  'gpt-5.4-pro': Object.freeze({ input: 10, output: 40, cacheRead: 1.0 }),
  ...Object.fromEntries(allModels.map(m => [m.id.toLowerCase(), Object.freeze({ ...m.cost })]))
})

export const MODEL_LABELS = Object.freeze({
  'gpt-5.4': 'GPT-5.4',
  'gpt-5.4-mini': 'GPT-5.4 Mini',
  'gpt-5.4-pro': 'GPT-5.4 Pro',
  ...Object.fromEntries(allModels.map(m => [m.id.toLowerCase(), m.label]))
})

const nonNegInt = v => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

const finiteMs = v => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

export const roundUsd = v => Number(Number(v).toFixed(8))

export function parseModelRef(raw) {
  if (typeof raw !== 'string') return { provider: '', model: '' }
  const s = raw.trim()
  if (!s) return { provider: '', model: '' }
  const slash = s.indexOf('/')
  if (slash > 0 && slash < s.length - 1) {
    return { provider: s.slice(0, slash).trim(), model: s.slice(slash + 1).trim() }
  }
  return { provider: '', model: s }
}

export function lookupModelPrice(modelUsed) {
  const { model } = parseModelRef(modelUsed)
  if (!model) return null
  const key = model.toLowerCase()
  return Object.hasOwn(MODEL_PRICING, key) ? MODEL_PRICING[key] : null
}

export function formatModelLabel(modelUsed, { kind = '', tokens = 0, calls = 0, hasModel = undefined } = {}) {
  const { model } = parseModelRef(modelUsed)
  const isScript = kind === 'script' || kind === 'ui'
  if (isScript && tokens === 0 && calls === 0 && hasModel !== true) return '纯脚本'
  if (model) {
    const key = model.toLowerCase()
    if (Object.hasOwn(MODEL_LABELS, key)) return MODEL_LABELS[key]
    return sanitizeText(model, 40)
  }
  if (isScript || (tokens === 0 && calls === 0)) return '纯脚本'
  return '未知模型'
}

export function formatCny(usd) {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return ''
  const n = usd * USD_TO_CNY
  if (n > 0 && n < 0.001) return '< ¥0.01'
  return '¥' + (n + 1e-12).toFixed(n > 0 && n < 0.1 ? 3 : 2)
}

export function formatCnyRef(usd) {
  if (usd == null || !Number.isFinite(Number(usd))) return ''
  const n = Number(usd)
  if (n <= 0) return ''
  const cny = n * USD_TO_CNY
  if (cny < 0.01) return '≈ <¥0.01'
  return '≈ ¥' + cny.toFixed(2)
}

export function formatDurationText(ms, status = '') {
  if (status === 'queued') return '未开始'
  if (status === 'skipped') return '未运行'
  if (ms == null || !Number.isFinite(Number(ms)) || Number(ms) < 0) return '未记录'
  const n = Number(ms)
  if (n < 1000) return '不到 1 秒'
  const s = Math.round(n / 1000)
  if (s < 60) return s + ' 秒'
  if (s < 3600) {
    const m = Math.floor(s / 60)
    const rem = s % 60
    return rem ? `${m} 分 ${rem} 秒` : `${m} 分`
  }
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return m ? `${h} 时 ${m} 分` : `${h} 时`
}

export function computeDurationMs(entry, now = Date.now()) {
  if (!entry || typeof entry !== 'object') return null
  const status = String(entry.status || '')
  if (status === 'skipped' || status === 'queued') return null
  if (typeof entry.duration_ms === 'number' && Number.isFinite(entry.duration_ms) && entry.duration_ms >= 0) {
    return Math.round(entry.duration_ms)
  }
  const started = finiteMs(entry.started_at)
  if (started == null) return null
  const ended = finiteMs(entry.ended_at)
  if (ended != null && ended >= started) return Math.round(ended - started)
  if (status === 'running') return Math.max(0, Math.round(now - started))
  return null
}

export function computeCostMetrics(entry, opts = {}) {
  const src = entry && typeof entry === 'object' ? entry : {}
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const job = opts.job && typeof opts.job === 'object' ? opts.job : null
  const kind = String(opts.kind || job?.kind || src.kind || '')
  const status = String(opts.status || src.status || '')
  const isScript = kind === 'script' || kind === 'ui'
  const jobHasModel = opts.hasModel !== undefined ? Boolean(opts.hasModel) : (job ? Boolean(job.model) : undefined)

  const input_tokens = nonNegInt(src.input_tokens)
  const output_tokens = nonNegInt(src.output_tokens)
  const cache_read_tokens = nonNegInt(src.cache_read_tokens)
  const cache_write_tokens = nonNegInt(src.cache_write_tokens)
  const breakdownTotal = input_tokens + output_tokens + cache_read_tokens + cache_write_tokens
  const tokens = Math.max(nonNegInt(src.tokens), breakdownTotal)
  const calls = nonNegInt(src.calls)
  const rawCost = typeof src.cost_usd === 'number' && Number.isFinite(src.cost_usd) && src.cost_usd > 0 ? src.cost_usd : null
  const rawModel = typeof src.model_used === 'string' ? src.model_used.trim() : ''
  const rawProvider = typeof src.provider_used === 'string' ? src.provider_used.trim() : ''

  let model_used = ''
  let provider_used = ''
  if (!(isScript && tokens === 0 && calls === 0 && jobHasModel !== true)) {
    const parsed = parseModelRef(rawModel)
    model_used = parsed.model
    provider_used = rawProvider || parsed.provider || (model_used && lookupModelPrice(model_used) ? 'openai' : '')
  }

  const model_label = formatModelLabel(model_used, { kind, tokens, calls, hasModel: jobHasModel })
  const rate = lookupModelPrice(model_used)

  let cost_usd = null
  let cost_source = 'unknown'
  let cost_text = '未计价'
  let cost_note = ''

  if (rawCost !== null) {
    cost_usd = roundUsd(rawCost)
    cost_source = 'recorded'
    cost_text = formatCny(rawCost)
    cost_note = '已记录实际花费'
  } else if (breakdownTotal > 0 && rate !== null) {
    const exact = (
      input_tokens * rate.input +
      output_tokens * rate.output +
      cache_read_tokens * rate.cacheRead +
      cache_write_tokens * (rate.cacheWrite || 0)
    ) / 1e6
    cost_usd = roundUsd(exact)
    cost_source = 'exact'
    cost_text = formatCny(exact)
    cost_note = '按精确 token 分项计算'
  } else if (tokens === 0 && (isScript || calls === 0)) {
    cost_usd = 0
    cost_source = 'free'
    if (status === 'queued') {
      cost_text = '待执行'
      cost_note = '任务排队中'
    } else if (status === 'running') {
      cost_text = '进行中'
      cost_note = '执行中，暂未产生计费'
    } else {
      cost_text = '免费'
      cost_note = isScript ? '纯脚本，未调用模型' : '未消耗 token'
    }
  } else if (tokens > 0 && rate !== null) {
    const est = (tokens * (rate.input * 0.75 + rate.output * 0.25)) / 1e6
    cost_usd = roundUsd(est)
    cost_source = 'estimated'
    cost_text = '估 ' + formatCny(est)
    cost_note = '缺少输入/输出分项，按 75% 输入 + 25% 输出估算'
  } else {
    cost_usd = null
    cost_source = 'unknown'
    cost_text = '未计价'
    cost_note = model_used
      ? `模型 ${model_used} 未配置单价`
      : (calls > 0 && tokens === 0 ? '有模型调用但未记录 token' : '缺少模型记录，无法计价')
  }

  const duration_ms = computeDurationMs({ ...src, status }, now)
  const duration_text = formatDurationText(duration_ms, status)
  const cost_cny_text = formatCnyRef(cost_usd)

  return {
    cost_usd,
    cost_source,
    cost_text,
    cost_note,
    cost_cny_text,
    model_used,
    model_label,
    provider_used,
    duration_ms,
    duration_text,
    tokens,
    calls,
    input_tokens,
    output_tokens,
    cache_read_tokens
  }
}

export function pickMetricFields(m) {
  if (!m || typeof m !== 'object') return {}
  return {
    cost_usd: m.cost_usd ?? null,
    cost_source: m.cost_source || 'unknown',
    cost_text: m.cost_text || '未计价',
    cost_note: m.cost_note || '',
    cost_cny_text: m.cost_cny_text || '',
    model_used: m.model_used || '',
    model_label: m.model_label || '未知模型',
    provider_used: m.provider_used || '',
    duration_ms: m.duration_ms ?? null,
    duration_text: m.duration_text || '未记录',
    tokens: nonNegInt(m.tokens),
    calls: nonNegInt(m.calls),
    input_tokens: nonNegInt(m.input_tokens),
    output_tokens: nonNegInt(m.output_tokens),
    cache_read_tokens: nonNegInt(m.cache_read_tokens)
  }
}

export function summarizeCostList(items, { emptyAsZero = false } = {}) {
  const list = Array.isArray(items) ? items : []
  if (!list.length) {
    return {
      cost_usd: 0,
      cost_source: 'free',
      cost_text: emptyAsZero ? '¥0.00' : '免费',
      cost_note: '今日暂无消耗',
      cost_cny_text: ''
    }
  }
  let total = 0
  let hasUnknown = false
  let hasEstimated = false
  let hasPriced = false
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    if (item.cost_source === 'unknown' || item.cost_usd === null) {
      hasUnknown = true
      continue
    }
    const n = Number(item.cost_usd)
    if (Number.isFinite(n) && n >= 0) {
      total += n
      if (n > 0) hasPriced = true
    }
    if (item.cost_source === 'estimated' || item.cost_source === 'partial') {
      hasEstimated = true
    }
  }
  const rounded = roundUsd(total)
  if (hasUnknown && !hasPriced) {
    return { cost_usd: null, cost_source: 'unknown', cost_text: '未计价', cost_note: '存在未配置单价的运行记录', cost_cny_text: '' }
  }
  if (hasUnknown && hasPriced) {
    return {
      cost_usd: rounded,
      cost_source: 'partial',
      cost_text: (hasEstimated ? '估 ' : '') + formatCny(total) + '+',
      cost_note: '已汇总可计价运行，另有未计价记录未计入',
      cost_cny_text: formatCnyRef(rounded)
    }
  }
  if (hasEstimated) {
    return { cost_usd: rounded, cost_source: 'estimated', cost_text: '估 ' + formatCny(total), cost_note: '含按总 token 估算的运行', cost_cny_text: formatCnyRef(rounded) }
  }
  if (hasPriced) {
    return { cost_usd: rounded, cost_source: 'recorded', cost_text: formatCny(total), cost_note: '按实际/精确分项汇总', cost_cny_text: formatCnyRef(rounded) }
  }
  return { cost_usd: 0, cost_source: 'free', cost_text: emptyAsZero ? '¥0.00' : '免费', cost_note: '全部为免费或纯脚本运行', cost_cny_text: '' }
}

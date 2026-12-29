import { basename } from 'node:path'
import { fetch as transport } from 'undici'
import { cleaner, proxyOK } from './config.mjs'
import { computeCostMetrics } from './cost.mjs'
import { openaiBaseUrl, routeFor } from './models.mjs'
import { sanitizeText } from './sanitize.mjs'

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_IMAGES = 4
const MAX_JSON_ITEMS = 50
const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const METRIC_KEYS = ['views', 'completion_rate', 'likes', 'comments', 'favorites', 'shares', 'net_followers', 'coins']
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/

export class MobileIngestValidationError extends Error {
  constructor(message, code = 'mobile_ingest_invalid') {
    super(message)
    this.name = 'MobileIngestValidationError'
    this.code = code
    this.status = 400
  }
}

export class MobileIngestUpstreamError extends Error {
  constructor(message, code = 'upstream_failed', status = 502) {
    super(message)
    this.name = 'MobileIngestUpstreamError'
    this.code = code
    this.status = status
  }
}

function normalizePlatform(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (s === 'weixin' || s === 'wechat' || s === 'channels' || s === '视频号' || s === '微信视频号') return 'channels'
  if (s === 'douyin' || s === 'dy' || s === '抖音') return 'douyin'
  if (s === 'xiaohongshu' || s === 'xhs' || s === '小红书') return 'xiaohongshu'
  if (s === 'bilibili' || s === 'bili' || s === 'b站' || s === '哔哩哔哩') return 'bilibili'
  return ''
}

function parseOptionalMetric(value, key) {
  if (value === null || value === undefined || value === '') return undefined
  if (typeof value === 'boolean') return undefined
  if (typeof value === 'string') {
    const cleaned = value.trim().replaceAll('％', '%').replaceAll(',', '')
    if (!cleaned || cleaned === '—' || cleaned === '-') return undefined
    if (key === 'completion_rate') {
      const m = /^(\d+(?:\.\d+)?)%?$/.exec(cleaned)
      if (!m) return undefined
      const n = Number(m[1])
      return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined
    }
    const wm = /^([-+]?\d+(?:\.\d+)?)\s*(万|w|W)$/.exec(cleaned)
    if (wm) {
      const n = Math.round(Number(wm[1]) * 10000)
      return Number.isSafeInteger(n) && (n >= 0 || key === 'net_followers') ? n : undefined
    }
    const n = Number(cleaned)
    return Number.isFinite(n) && (n >= 0 || key === 'net_followers') && Number.isInteger(n) ? n : undefined
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (key === 'completion_rate') return value >= 0 && value <= 100 ? Number(value.toFixed(2)) : undefined
    if (!Number.isInteger(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return undefined
    if (value < 0 && key !== 'net_followers') return undefined
    return value
  }
  return undefined
}

function decodeBase64Image(raw, idx) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MobileIngestValidationError(`images[${idx}] 格式无效`)
  }
  let b64 = typeof raw.data_base64 === 'string' ? raw.data_base64.trim() : ''
  let inputMime = typeof raw.mime === 'string' ? raw.mime.trim().toLowerCase() : ''
  const dataUrl = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(b64)
  if (dataUrl) {
    inputMime = inputMime || dataUrl[1].toLowerCase()
    b64 = dataUrl[2]
  }
  b64 = b64.replace(/\s+/g, '')
  if (!b64 || b64.length % 4 !== 0 || !BASE64_RE.test(b64)) {
    throw new MobileIngestValidationError(`images[${idx}] 不是有效 Base64 图片`)
  }
  const buf = Buffer.from(b64, 'base64')
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) {
    throw new MobileIngestValidationError(`images[${idx}] 大小超出限制（1 B - 10 MB）`)
  }
  let mimeType = ''
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_MAGIC)) mimeType = 'image/png'
  else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) mimeType = 'image/jpeg'
  else if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') mimeType = 'image/webp'
  else if (ALLOWED_MIMES.has(inputMime)) mimeType = inputMime
  if (!mimeType) {
    throw new MobileIngestValidationError(`images[${idx}] 仅支持 PNG / JPEG / WEBP 格式截图`)
  }
  return {
    mimeType,
    bytes: buf.byteLength,
    base64: b64,
    name: basename(String(raw.name || `shot_${idx + 1}.png`)).slice(0, 80)
  }
}

export function normalizeStructuredMobileItems(rawItems, defaults = {}) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new MobileIngestValidationError('items 必须为非空数组')
  }
  if (rawItems.length > MAX_JSON_ITEMS) {
    throw new MobileIngestValidationError(`单次最多导入 ${MAX_JSON_ITEMS} 条作品指标`)
  }
  const fallbackPlat = normalizePlatform(defaults.platform_hint || '')
  const fallbackAccount = sanitizeText(defaults.account_hint || 'Studio-Bot', 40) || 'Studio-Bot'
  const fallbackWindow = defaults.window_hint === '7d' ? '7d' : defaults.window_hint === '48h' ? '48h' : ''

  const out = []
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new MobileIngestValidationError(`items[${i}] 必须为对象`)
    }
    const platform = normalizePlatform(item.platform) || fallbackPlat
    if (!platform) {
      throw new MobileIngestValidationError(`items[${i}].platform 无效（支持 douyin / xiaohongshu / channels / bilibili）`)
    }
    const title = sanitizeText(item.title || '', 100)
    if (!title) {
      throw new MobileIngestValidationError(`items[${i}].title 不能为空`)
    }
    const rawWindow = item.window_tag || item.window || fallbackWindow
    if (rawWindow !== '48h' && rawWindow !== '7d') {
      throw new MobileIngestValidationError(`items[${i}].window_tag 仅支持 "48h" 或 "7d"`)
    }
    const srcMetrics = item.metrics && typeof item.metrics === 'object' ? item.metrics : item
    const metrics = {}
    for (const k of METRIC_KEYS) {
      const parsed = parseOptionalMetric(srcMetrics[k], k)
      if (parsed !== undefined) metrics[k] = parsed
    }
    if (!Object.keys(metrics).length) {
      throw new MobileIngestValidationError(`items[${i}] 至少需要一项有效数值指标`)
    }
    out.push({
      platform,
      account_name: sanitizeText(item.account_name || fallbackAccount, 40) || 'Studio-Bot',
      title,
      published_hint: sanitizeText(item.published_hint || '', 40),
      window_tag: rawWindow,
      ...(typeof item.work_id === 'string' && item.work_id.trim() ? { work_id: item.work_id.trim() } : {}),
      metrics
    })
  }
  return out
}

export function buildMobileAnalyticsSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['items', 'notes'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'platform', 'account_name', 'title', 'published_hint', 'window_tag',
            'views', 'completion_rate', 'likes', 'comments', 'favorites', 'shares', 'net_followers'
          ],
          properties: {
            platform: { type: 'string', enum: ['douyin', 'xiaohongshu', 'channels', 'bilibili'] },
            account_name: { type: 'string' },
            title: { type: 'string' },
            published_hint: { type: 'string' },
            window_tag: { type: 'string', enum: ['48h', '7d'] },
            views: { type: ['integer', 'null'] },
            completion_rate: { type: ['number', 'null'] },
            likes: { type: ['integer', 'null'] },
            comments: { type: ['integer', 'null'] },
            favorites: { type: ['integer', 'null'] },
            shares: { type: ['integer', 'null'] },
            net_followers: { type: ['integer', 'null'] }
          }
        }
      },
      notes: { type: 'string' }
    }
  }
}

async function callVisionExtractor({ images, platformHint, accountHint, windowHint, cfg, upstream }) {
  const model = routeFor('main')[0].id
  const baseUrl = (cfg.baseUrl || openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const reqFetch = upstream || transport
  const content = [
    {
      type: 'input_text',
      text: `请识别截图中的创作者数据指标，输出严格 JSON。默认账号=${accountHint}，窗口=${windowHint}，平台提示=${platformHint || '自动识别'}。看不清的数值必须填 null，禁止编造。`
    },
    ...images.map(img => ({
      type: 'input_image',
      image_url: `data:${img.mimeType};base64,${img.base64}`
    }))
  ]
  const res = await reqFetch(`${baseUrl}/responses`, {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + cfg.keys.openai
    },
    body: JSON.stringify({
      model,
      store: false,
      max_output_tokens: 1800,
      input: [{ role: 'user', content }],
      text: {
        format: {
          type: 'json_schema',
          name: 'mobile_analytics_extract',
          strict: true,
          schema: buildMobileAnalyticsSchema()
        }
      }
    })
  })
  if (!res.ok) {
    throw new MobileIngestUpstreamError(`视觉接口返回 HTTP ${res.status}`, 'vision_http_error', 502)
  }
  const doc = await res.json()
  const rawText = (doc.output || []).flatMap(x => x.content || []).find(c => c.type === 'output_text')?.text || ''
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new MobileIngestUpstreamError('视觉模型未返回合法 JSON', 'vision_bad_json', 502)
  }
  const u = doc.usage || {}
  const totalIn = Number(u.input_tokens || 0)
  const cacheRead = Number(u.input_tokens_details?.cached_tokens || 0)
  const inputTokens = Math.max(0, totalIn - cacheRead)
  const outputTokens = Number(u.output_tokens || 0)
  const tokens = Number(u.total_tokens || totalIn + outputTokens)
  const m = computeCostMetrics({
    model_used: model,
    provider_used: 'openai',
    calls: 1,
    tokens,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cache_read_tokens: cacheRead,
    cost_usd: 0
  })
  return {
    parsed,
    model,
    tokens,
    input_tokens: inputTokens,
    cache_read_tokens: cacheRead,
    output_tokens: outputTokens,
    cost_usd: typeof m.cost_usd === 'number' ? m.cost_usd : 0
  }
}

function mockExtractFromImages({ images, platformHint, accountHint, windowHint }) {
  const plat = platformHint || 'douyin'
  return {
    parsed: {
      items: images.map((img, idx) => ({
        platform: plat,
        account_name: accountHint,
        title: `截图录入示范作品 #${idx + 1} (${img.name.replace(/\.[^.]+$/, '').slice(0, 24)})`,
        published_hint: windowHint === '7d' ? '7天前' : '2天前',
        window_tag: windowHint,
        views: 1180 + idx * 240,
        completion_rate: 31.5 + idx * 2.1,
        likes: 94 + idx * 18,
        comments: 19 + idx * 4,
        favorites: 34 + idx * 7,
        shares: 12 + idx * 3,
        net_followers: 9 + idx * 2
      })),
      notes: '离线模拟模式已根据截图元数据生成结构化指标；配置 OPENAI_API_KEY 后将自动调用视觉识别端点。'
    },
    model: 'offline-mock-vision',
    tokens: 0,
    input_tokens: 0,
    cache_read_tokens: 0,
    output_tokens: 0,
    cost_usd: 0
  }
}

export async function ingestMobileAnalytics(body, {
  repo,
  cfg = { keys: {}, proxy: '' },
  upstream,
  visionCaller = null,
  now = Date.now()
} = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new MobileIngestValidationError('请求体必须为 JSON 对象')
  }
  if (!repo) throw new Error('analytics repo required')
  const clean = cleaner(cfg)

  const hasImages = Array.isArray(body.images) && body.images.length > 0
  const hasItems = Array.isArray(body.items) && body.items.length > 0
  if (!hasImages && !hasItems) {
    throw new MobileIngestValidationError('请提供 1-4 张数据截图（images）或结构化指标（items）')
  }

  const defaults = {
    platform_hint: body.platform_hint || body.platform || '',
    account_hint: body.account_hint || body.account_name || 'Studio-Bot',
    window_hint: body.window_hint || body.window_tag || ''
  }

  if (!hasImages && hasItems) {
    const normalized = normalizeStructuredMobileItems(body.items, defaults)
    const upserted = repo.upsertMobileWorks(normalized, { now })
    return {
      ok: true,
      mode: 'json',
      provider_used: null,
      model_used: null,
      tokens: 0,
      input_tokens: 0,
      cache_read_tokens: 0,
      output_tokens: 0,
      cost_usd: 0,
      ...upserted
    }
  }

  if (body.images.length > MAX_IMAGES) {
    throw new MobileIngestValidationError(`单次最多上传 ${MAX_IMAGES} 张数据截图`)
  }
  const images = body.images.map((raw, idx) => decodeBase64Image(raw, idx))
  const windowHint = defaults.window_hint === '7d' ? '7d' : '48h'
  const platformHint = normalizePlatform(defaults.platform_hint)
  const accountHint = sanitizeText(defaults.account_hint || 'Studio-Bot', 40) || 'Studio-Bot'

  let extracted
  if (typeof visionCaller === 'function') {
    extracted = await visionCaller({ images, platformHint, accountHint, windowHint, cfg })
  } else if (!cfg.keys?.openai || body.offline_mock === true || process.env.FACTORY_MOBILE_VISION_MOCK === '1') {
    extracted = mockExtractFromImages({ images, platformHint, accountHint, windowHint })
  } else {
    if (cfg.proxy && !(await proxyOK(cfg.proxy))) {
      throw new MobileIngestUpstreamError('代理不可达，无法访问视觉识别接口', 'proxy_unreachable', 502)
    }
    extracted = await callVisionExtractor({ images, platformHint, accountHint, windowHint, cfg, upstream })
  }

  const rawItems = Array.isArray(extracted?.parsed?.items) ? extracted.parsed.items : []
  if (!rawItems.length) {
    throw new MobileIngestValidationError('未从截图中识别出可入库的作品指标', 'no_items_extracted')
  }
  const normalized = normalizeStructuredMobileItems(rawItems, {
    platform_hint: platformHint,
    account_hint: accountHint,
    window_hint: windowHint
  })
  const upserted = repo.upsertMobileWorks(normalized, { now })
  return {
    ok: true,
    mode: extracted.model === 'offline-mock-vision' ? 'offline_mock_vision' : 'vision',
    provider_used: extracted.model === 'offline-mock-vision' ? 'offline' : 'openai',
    model_used: extracted.model || routeFor('main')[0].id,
    tokens: Number(extracted.tokens || 0),
    input_tokens: Number(extracted.input_tokens || 0),
    cache_read_tokens: Number(extracted.cache_read_tokens || 0),
    output_tokens: Number(extracted.output_tokens || 0),
    cost_usd: Number(extracted.cost_usd || 0),
    notes: clean(String(extracted?.parsed?.notes || '')).slice(0, 200),
    ...upserted
  }
}

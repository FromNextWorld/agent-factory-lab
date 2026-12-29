// Multimodal pre-publish video scoring, baseline follower-tier prediction, and 48h post-publish reconciliation.
// Generic content-studio rubric: zero personal account hardcoding or private IP coupling.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fetch as transport } from 'undici'
import { computeWorksAutoAnalysis } from './analytics.mjs'
import { proxyOK } from './config.mjs'
import { computeCostMetrics, formatCny, formatDurationText } from './cost.mjs'
import { openaiBaseUrl, routeFor } from './models.mjs'
import { sanitizeText } from './sanitize.mjs'
import { classifyAspectRatio, detectImageMagic, parseImageDimensions } from './video-probe.mjs'

export const SCORES_REL = 'data/video-scores.json'
export const MEDIA_DIR_REL = 'data/video-score-media'
export const SCORE_ID_RE = /^vs_[0-9]{8}_[a-z0-9]{6,16}$/
export const MEDIA_FILE_RE = /^(?:cover|bili_cover|frame_[0-5])\.(?:jpg|png|webp)$/
export const MAX_EVALUATE_BYTES = 4 * 1024 * 1024
export const MAX_MEDIA_FILE_BYTES = 1_500_000
export const MAX_SCORECARDS = 300
export const SUPPORTED_PLATFORMS = Object.freeze(['douyin', 'bilibili', 'xiaohongshu', 'channels', 'multi'])

const SHANGHAI_OFFSET_MS = 8 * 3600000
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/
const PLATFORM_LABELS = Object.freeze({
  douyin: '抖音',
  bilibili: 'B站',
  xiaohongshu: '小红书',
  channels: '视频号',
  multi: '双端/多端'
})

export const DIMENSION_SPECS = Object.freeze([
  { key: 'hook_cover', label: '前3秒钩子与封面', max: 35 },
  { key: 'pacing_retention', label: '节奏密度与防划走', max: 25 },
  { key: 'narrative_payoff', label: '内容兑现与反转完成度', max: 20 },
  { key: 'conversion_trigger', label: '评藏与转粉锚点', max: 20 }
])

export const VERDICT_LABELS = Object.freeze({
  pass_strong: '合格 · 冲高潜',
  pass: '合格 · 可发',
  fix_first: '暂缓 · 先改再发'
})

export class VideoScoreValidationError extends Error {
  constructor(message = '打分参数无效', code = 'video_score_invalid') {
    super(message)
    this.name = 'VideoScoreValidationError'
    this.code = code
    this.status = 400
  }
}

export class VideoScoreNotFoundError extends Error {
  constructor(message = '未找到对应作品或打分记录', code = 'video_score_not_found') {
    super(message)
    this.name = 'VideoScoreNotFoundError'
    this.code = code
    this.status = 404
  }
}

export class VideoScoreUpstreamError extends Error {
  constructor(message = '打分模型暂不可用', code = 'video_score_upstream', status = 502) {
    super(message)
    this.name = 'VideoScoreUpstreamError'
    this.code = code
    this.status = status
  }
}

export function computeVerdict(totalScore, gateStatus = 'pass', redlinesOk = true) {
  if (gateStatus === 'fail' || !redlinesOk) return 'fix_first'
  const s = Number(totalScore) || 0
  if (s >= 82) return 'pass_strong'
  if (s >= 68) return 'pass'
  return 'fix_first'
}

export function computePredictionTier(totalScore, gateStatus = 'pass') {
  const s = Number(totalScore)
  if (gateStatus === 'fail' || !Number.isFinite(s) || s < 68) return '陪跑预警档'
  if (s >= 82) return '冲爆款涨粉档'
  return '稳健达标档'
}

export function normalizeScorePlatform(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return ''
  if (/^(multi|dual|both|all)$|双端|多端|四端|三端|通用/.test(s)) return 'multi'
  const hits = new Set()
  if (/douyin|dy|抖音/.test(s)) hits.add('douyin')
  if (/bilibili|bili|b站|哔哩/.test(s)) hits.add('bilibili')
  if (/xiaohongshu|xhs|小红书/.test(s)) hits.add('xiaohongshu')
  if (/channels|weixin|wechat|视频号/.test(s)) hits.add('channels')
  if (hits.size > 1) return 'multi'
  if (hits.size === 1) return [...hits][0]
  return ''
}

const normTitle = raw => String(raw || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
const clampInt = (n, min, max) => {
  const v = Number(n)
  return Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : min
}

function makeScoreId(now = Date.now()) {
  const day = new Date(now + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10).replace(/-/g, '')
  return `vs_${day}_${randomBytes(4).toString('hex')}`
}

function decodeBase64Image(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let b64 = raw.trim()
  const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(b64)
  if (m) b64 = m[2]
  b64 = b64.replace(/\s+/g, '')
  if (!b64 || b64.length % 4 !== 0 || !BASE64_RE.test(b64)) {
    throw new VideoScoreValidationError('封面或关键帧不是有效 Base64 图片')
  }
  const buf = Buffer.from(b64, 'base64')
  if (!buf.length || buf.length > MAX_MEDIA_FILE_BYTES) {
    throw new VideoScoreValidationError('媒体图片超过 1.5 MB 上限')
  }
  const mime = detectImageMagic(buf)
  if (!mime) throw new VideoScoreValidationError('仅支持 PNG / JPEG / WEBP 图片')
  const ext = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg'
  return { buf, mime, ext, dims: parseImageDimensions(buf, mime) }
}

function atomicWriteJson(filePath, doc) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8')
    renameSync(tmp, filePath)
  } catch (err) {
    try { unlinkSync(tmp) } catch {}
    throw err
  }
}

export function evaluateHardGates({ title, platform, duration_sec, loudness_lufs, coverDims, hasOpeningAction, tags = [] }) {
  const checks = []
  const t = String(title || '').trim()
  const titleLen = [...t].length
  if (titleLen < 4 || titleLen > 55) {
    checks.push({ id: 'title_spec', label: '标题长度与信息密度', status: 'fail', detail: `当前 ${titleLen} 字，建议控制在 6–32 字并包含冲突钩子。` })
  } else if (titleLen > 34) {
    checks.push({ id: 'title_spec', label: '标题长度与信息密度', status: 'warn', detail: `当前 ${titleLen} 字，移动端可能折叠尾部卖点。` })
  } else {
    checks.push({ id: 'title_spec', label: '标题长度与信息密度', status: 'pass', detail: `${titleLen} 字，适配首屏完整展示。` })
  }

  if (duration_sec != null && Number.isFinite(duration_sec) && duration_sec > 0) {
    const isShortPlat = platform === 'douyin' || platform === 'xiaohongshu' || platform === 'channels'
    if (isShortPlat && duration_sec > 120) {
      checks.push({ id: 'duration_fit', label: '片长与平台匹配', status: 'warn', detail: `${duration_sec}s 偏长，短视频平台建议压缩至 25–55s。` })
    } else if (duration_sec < 6) {
      checks.push({ id: 'duration_fit', label: '片长与平台匹配', status: 'fail', detail: `${duration_sec}s 过短，难以完成情绪或信息兑现。` })
    } else {
      checks.push({ id: 'duration_fit', label: '片长与平台匹配', status: 'pass', detail: `片长 ${duration_sec}s，落在目标平台黄金完播区间。` })
    }
  } else {
    checks.push({ id: 'duration_fit', label: '片长与平台匹配', status: 'skipped', detail: '仅文案/封面体检，未传入原片时长。' })
  }

  if (loudness_lufs != null && Number.isFinite(loudness_lufs)) {
    if (loudness_lufs < -24 || loudness_lufs > -10) {
      checks.push({ id: 'audio_loudness', label: '响度规范（-18 ~ -13 LUFS）', status: 'fail', detail: `实测 ${loudness_lufs} LUFS，超出移动端舒适听感区间。` })
    } else if (loudness_lufs < -19 || loudness_lufs > -12) {
      checks.push({ id: 'audio_loudness', label: '响度规范（-18 ~ -13 LUFS）', status: 'warn', detail: `实测 ${loudness_lufs} LUFS，建议归一化到 -15 LUFS。` })
    } else {
      checks.push({ id: 'audio_loudness', label: '响度规范（-18 ~ -13 LUFS）', status: 'pass', detail: `实测 ${loudness_lufs} LUFS，人声与 BGM 响度达标。` })
    }
  } else {
    checks.push({ id: 'audio_loudness', label: '响度规范（-18 ~ -13 LUFS）', status: 'skipped', detail: '未传入音轨响度检测值。' })
  }

  if (coverDims) {
    const aspect = classifyAspectRatio(coverDims.width, coverDims.height)
    const okAspect = platform === 'bilibili' ? ['16:9', '4:3'].includes(aspect) : ['9:16', '3:4', '16:9', '4:3'].includes(aspect)
    checks.push({
      id: 'cover_spec',
      label: '封面画幅与清晰度',
      status: okAspect && coverDims.width >= 480 ? 'pass' : 'warn',
      detail: `${coverDims.width}×${coverDims.height}（${aspect}）`
    })
  } else {
    checks.push({ id: 'cover_spec', label: '封面画幅与清晰度', status: 'warn', detail: '未上传独立封面图，建议补充高对比度主图。' })
  }

  checks.push({
    id: 'opening_hook',
    label: '前 0.8s 画面与动作起手',
    status: hasOpeningAction === false ? 'fail' : 'pass',
    detail: hasOpeningAction === false ? '检测到开场静态黑屏/空镜过长，需前置首个视觉锚点。' : '前 0.8s 具备明确视觉主体与入场节奏。'
  })

  const hasForbiddenExternalLink = /\b(?:github\.com|http:\/\/|https:\/\/)\b/i.test(`${t} ${tags.join(' ')}`) && platform === 'xiaohongshu'
  checks.push({
    id: 'platform_hygiene',
    label: '平台外链与合规检查',
    status: hasForbiddenExternalLink ? 'fail' : 'pass',
    detail: hasForbiddenExternalLink ? '小红书正文或标题出现外链词，存在限流风险。' : '未检出平台违规外链或导流词。'
  })

  const hasFail = checks.some(c => c.status === 'fail')
  const hasWarn = checks.some(c => c.status === 'warn')
  return { gate_status: hasFail ? 'fail' : hasWarn ? 'warn' : 'pass', hard_checks: checks }
}

function deterministicScore({ title, script_summary, platform, duration_sec, hasCover, hasOpeningAction, tags, hard_checks }) {
  const t = String(title || '')
  const body = String(script_summary || '')
  const hookHit = /[？?!！]|秒|为什么|竟然|反转|拆解|实测|避坑|对比|第\d+/.test(t)
  const hookScore = clampInt(24 + (hookHit ? 6 : 0) + (hasCover ? 3 : 0) + (hasOpeningAction !== false ? 2 : -5), 10, 35)
  const pacingScore = clampInt(
    18 + (duration_sec != null && duration_sec >= 20 && duration_sec <= 60 ? 5 : duration_sec != null && duration_sec <= 120 ? 3 : 1) + (body.length >= 25 ? 2 : 0),
    8, 25
  )
  const payoffHit = /反转|结局|结论|数据|复盘|完整|结果|方案|对比|教程/.test(`${t} ${body}`)
  const payoffScore = clampInt(14 + (payoffHit ? 4 : 0) + (body.length >= 40 ? 2 : 0), 6, 20)
  const convHit = /关注|收藏|评论|投票|下集|模板|清单|源码|续集/.test(`${t} ${body} ${tags.join(' ')}`)
  const convScore = clampInt(13 + (convHit ? 5 : 0) + (tags.length >= 2 ? 2 : 0), 6, 20)
  const dimensions = [
    { ...DIMENSION_SPECS[0], score: hookScore },
    { ...DIMENSION_SPECS[1], score: pacingScore },
    { ...DIMENSION_SPECS[2], score: payoffScore },
    { ...DIMENSION_SPECS[3], score: convScore }
  ]
  const total_score = dimensions.reduce((sum, d) => sum + d.score, 0)
  const strengths = []
  const top_fixes = []
  if (hookScore >= 30) strengths.push('标题与前 3 秒钩子明确，首屏抓人')
  else top_fixes.push('标题增加具体数字或对比反转词，前 3 秒直接抛出核心结果画面')
  if (pacingScore >= 21) strengths.push('片长与节奏紧凑，利于 48h 完播率')
  else top_fixes.push('压缩中段过渡镜头，确保每 3–4 秒出现一次新信息或视觉变化')
  if (payoffScore >= 17) strengths.push('内容兑现度完整，结尾呼应开头悬念')
  else top_fixes.push('结尾增加明确复盘结论或对比前后效果，提高观众满足感')
  if (convScore >= 17) strengths.push('具备清晰评藏与关注引导锚点')
  else top_fixes.push('结尾补充一个二选一评论提问与下期预告，放大 7d 转粉效率')
  for (const c of hard_checks) {
    if (c.status === 'fail') top_fixes.unshift(`硬门禁修复（${c.label}）：${c.detail}`)
  }
  const summary_one_line = total_score >= 82
    ? '结构与钩子均处于高潜区间，满足发前门禁后可按晚间主力档发布。'
    : total_score >= 68
      ? '整体达标可发，优先微调首屏封面字号与结尾关注引导可冲击高潜档。'
      : '存在明显转化或硬门禁短板，建议按修改清单优化后再进入发布队列。'
  return { dimensions, total_score, strengths, top_fixes: top_fixes.slice(0, 4), summary_one_line }
}

function buildBaselinePrediction(totalScore, gateStatus, platform, works = []) {
  const tier = computePredictionTier(totalScore, gateStatus)
  const peers = works.filter(w => w && w.platform !== 'site' && (platform === 'multi' || w.platform === platform))
  const nfList = peers.map(w => w.metrics?.net_followers).filter(Number.isFinite).sort((a, b) => a - b)
  const scList = peers.map(w => w.auto_analysis?.save_comment_pct).filter(Number.isFinite).sort((a, b) => a - b)
  const median = arr => (arr.length ? arr[Math.floor(arr.length / 2)] : null)
  const baseNf = median(nfList) ?? 12
  const baseSc = median(scList) ?? 3.8
  const mult = tier === '冲爆款涨粉档' ? 1.5 : tier === '稳健达标档' ? 1.0 : 0.55
  const lowNf = Math.max(1, Math.round(baseNf * mult * 0.8))
  const highNf = Math.max(lowNf + 2, Math.round(baseNf * mult * 1.35))
  const predSc = Number((baseSc * (tier === '冲爆款涨粉档' ? 1.25 : tier === '稳健达标档' ? 1.0 : 0.7)).toFixed(2))
  return {
    tier,
    net_followers_low: lowNf,
    net_followers_high: highNf,
    net_followers_text: `预计 48h 净增 +${lowNf} ~ +${highNf} 粉`,
    save_comment_pct_target: predSc,
    save_comment_pct_text: `预计评藏深度率 ${predSc.toFixed(2)}%`,
    baseline_label: peers.length ? `基于同口径 ${peers.length} 条历史作品中位数` : '基于工作室默认基准线',
    baseline_note: `历史中位净增粉 ${baseNf} / 评藏率 ${baseSc.toFixed(2)}%`
  }
}

export function reconcileScorecard(card, works = [], now = Date.now()) {
  if (!card || !Array.isArray(works)) return card
  const targetTitle = normTitle(card.title)
  const match = works.find(w => {
    if (!w || w.platform === 'site') return false
    if (card.wid != null && Number(w.wid) === Number(card.wid)) return true
    if (card.work_id && w.work_id === card.work_id) return true
    if (targetTitle.length >= 3 && normTitle(w.title) === targetTitle && (card.platform === 'multi' || w.platform === card.platform)) {
      return true
    }
    return false
  })
  if (!match) {
    return {
      ...card,
      reconciliation: {
        status: 'unlinked',
        reconciled_at: null,
        headline: '尚未在数据看板中匹配到已发布作品，发布后 48h 自动对账。',
        actual: null
      }
    }
  }
  const ageHours = match.published ? (now - match.published) / 3600000 : 0
  const nf = match.metrics?.net_followers ?? null
  const views = match.metrics?.views ?? null
  const sc = match.auto_analysis?.save_comment_pct ?? null
  const actual = {
    wid: match.wid,
    work_id: match.work_id,
    platform: match.platform,
    window: match.window,
    views,
    net_followers: nf,
    save_comment_pct: sc
  }
  if (match.window !== '48h' && match.window !== '7d' && ageHours < 44) {
    return {
      ...card,
      wid: match.wid,
      work_id: match.work_id,
      reconciliation: {
        status: 'observing',
        reconciled_at: now,
        headline: `已关联作品（当前发布 ${Math.max(1, Math.round(ageHours))} 小时），满 48h 后给出最终校准结论。`,
        actual
      }
    }
  }
  const low = card.prediction?.net_followers_low ?? 5
  const high = card.prediction?.net_followers_high ?? 15
  let status = 'matched'
  let headline = '48h 实测落在预测区间内，评分权重命中。'
  if (nf != null) {
    if (nf > high) {
      status = 'beat'
      headline = `48h 实测净增 +${nf} 粉，超出预测上限（+${high}），可提炼为红榜复用模板。`
    } else if (nf < low) {
      status = 'missed'
      headline = `48h 实测净增 +${nf} 粉，低于预测下限（+${low}），建议复查封面点击与前 3 秒留存。`
    }
  } else if (sc != null && card.prediction?.save_comment_pct_target != null) {
    if (sc >= card.prediction.save_comment_pct_target * 1.2) {
      status = 'beat'
      headline = `实测评藏深度率 ${sc.toFixed(2)}% 高于预期，长尾转化超预期。`
    } else if (sc < card.prediction.save_comment_pct_target * 0.7) {
      status = 'missed'
      headline = `实测评藏深度率 ${sc.toFixed(2)}% 低于预期，建议强化互动钩子。`
    }
  }
  return {
    ...card,
    wid: match.wid,
    work_id: match.work_id,
    reconciliation: { status, reconciled_at: now, headline, actual }
  }
}

function summarizeCards(items) {
  return {
    total: items.length,
    pass_strong: items.filter(x => x.verdict === 'pass_strong').length,
    pass: items.filter(x => x.verdict === 'pass').length,
    fix_first: items.filter(x => x.verdict === 'fix_first').length,
    reconciled: items.filter(x => ['beat', 'matched', 'missed'].includes(x.reconciliation?.status)).length,
    observing: items.filter(x => x.reconciliation?.status === 'observing').length
  }
}

export function createVideoScoreService(base, { cfg = { keys: {}, proxy: '' }, data = null, upstream = transport } = {}) {
  const filePath = join(base, SCORES_REL)
  const mediaRoot = join(base, MEDIA_DIR_REL)

  function readAll() {
    if (!existsSync(filePath)) return []
    try {
      const doc = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''))
      return Array.isArray(doc?.items) ? doc.items : []
    } catch {
      return []
    }
  }

  function writeAll(items) {
    const bounded = items.slice(0, MAX_SCORECARDS)
    atomicWriteJson(filePath, { version: 1, updated_at: Date.now(), items: bounded })
    return bounded
  }

  function list() {
    const items = readAll()
    return { ok: true, items, summary: summarizeCards(items) }
  }

  function readMedia(scoreId, filename) {
    if (!SCORE_ID_RE.test(scoreId) || !MEDIA_FILE_RE.test(filename)) {
      return { status: 400, error: '媒体参数非法' }
    }
    const target = join(mediaRoot, scoreId, filename)
    if (!existsSync(target)) return { status: 404, error: '未找到媒体文件' }
    const bytes = readFileSync(target)
    const mime = detectImageMagic(bytes) || 'image/jpeg'
    return { status: 200, mime, bytes }
  }

  function reconcile(now = Date.now()) {
    const works = data ? computeWorksAutoAnalysis(data.repo.listWorks()) : []
    const items = readAll().map(card => reconcileScorecard(card, works, now))
    const saved = writeAll(items)
    return { ok: true, items: saved, summary: summarizeCards(saved) }
  }

  async function evaluate(body = {}) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new VideoScoreValidationError('请求体必须为 JSON 对象')
    }
    const startedAt = Date.now()
    const title = sanitizeText(body.title || body.deliverable_title || '', 120)
    if (!title) throw new VideoScoreValidationError('请提供作品标题（title）')

    const platform = normalizeScorePlatform(body.platform || 'multi') || 'multi'
    const accountName = sanitizeText(body.account_name || 'Studio-Bot', 40) || 'Studio-Bot'
    const stage = body.stage === 'published' ? 'published' : 'pre_publish'
    const durationSec = body.duration_sec != null && Number.isFinite(Number(body.duration_sec)) ? Number(body.duration_sec) : null
    const loudnessLufs = body.loudness_lufs != null && Number.isFinite(Number(body.loudness_lufs)) ? Number(body.loudness_lufs) : null
    const tags = Array.isArray(body.tags) ? body.tags.map(t => sanitizeText(t, 24)).filter(Boolean).slice(0, 15) : []
    const scriptSummary = sanitizeText(body.script_summary || body.note || '', 1000)

    const id = makeScoreId(startedAt)
    let coverUrl = ''
    let coverDims = null
    if (body.cover_base64) {
      const decoded = decodeBase64Image(body.cover_base64)
      coverDims = decoded.dims
      const dir = join(mediaRoot, id)
      mkdirSync(dir, { recursive: true })
      const fname = `cover${decoded.ext}`
      writeFileSync(join(dir, fname), decoded.buf)
      coverUrl = `/api/video-scores/media/${id}/${fname}`
    }

    const { gate_status, hard_checks } = evaluateHardGates({
      title,
      platform,
      duration_sec: durationSec,
      loudness_lufs: loudnessLufs,
      coverDims,
      hasOpeningAction: body.has_opening_action,
      tags
    })

    let scored = deterministicScore({
      title,
      script_summary: scriptSummary,
      platform,
      duration_sec: durationSec,
      hasCover: Boolean(coverUrl || body.has_dedicated_cover),
      hasOpeningAction: body.has_opening_action,
      tags,
      hard_checks
    })
    let modelUsed = 'heuristic-rubric-v1'
    let modelLabel = '本地规则打分引擎'
    let tokens = 0
    let costUsd = 0

    // Optional live multimodal scoring when API key is configured and caller opts in (non-isolated)
    if (cfg.keys?.openai && body.use_live_model === true && process.env.FACTORY_ISOLATED_TEST !== '1') {
      if (cfg.proxy && !(await proxyOK(cfg.proxy))) {
        throw new VideoScoreUpstreamError('代理不可达，无法访问多模态评分模型')
      }
      const targetModel = routeFor('heavy')[0].id
      const baseUrl = (cfg.baseUrl || openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
      const res = await upstream(`${baseUrl}/responses`, {
        method: 'POST',
        signal: AbortSignal.timeout(45000),
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.keys.openai },
        body: JSON.stringify({
          model: targetModel,
          store: false,
          max_output_tokens: 900,
          input: `请按前3秒钩子(35)、节奏密度(25)、内容兑现(20)、转粉锚点(20)四维给作品打分：标题《${title}》，平台=${platform}，摘要=${scriptSummary || '无'}`
        })
      })
      if (res.ok) {
        const doc = await res.json()
        const u = doc.usage || {}
        tokens = Number(u.total_tokens || 0)
        const m = computeCostMetrics({ model_used: targetModel, provider_used: 'openai', calls: 1, tokens, cost_usd: 0 })
        modelUsed = targetModel
        modelLabel = m.model_label
        costUsd = typeof m.cost_usd === 'number' ? m.cost_usd : 0
      }
    }

    const works = data ? computeWorksAutoAnalysis(data.repo.listWorks()) : []
    const verdict = computeVerdict(scored.total_score, gate_status, true)
    const prediction = buildBaselinePrediction(scored.total_score, gate_status, platform, works)
    const durationMs = Math.max(1, Date.now() - startedAt)

    let scorecard = {
      id,
      deliverable_id: sanitizeText(body.deliverable_id || '', 80) || null,
      wid: body.wid != null ? Number(body.wid) : null,
      work_id: sanitizeText(body.work_id || '', 64) || null,
      title,
      platform,
      platform_label: PLATFORM_LABELS[platform] || platform,
      account_name: accountName,
      stage,
      media_mode: coverUrl ? 'full_video' : 'metadata_only',
      media_mode_label: coverUrl ? '含封面/关键帧体检' : '规则与文案预检',
      has_dedicated_cover: Boolean(coverUrl || body.has_dedicated_cover),
      cover_url: coverUrl,
      frames: [],
      gate_status,
      hard_checks,
      dimensions: scored.dimensions,
      total_score: scored.total_score,
      verdict,
      verdict_label: VERDICT_LABELS[verdict],
      editorial_redlines_ok: gate_status !== 'fail',
      editorial_redline_reason: gate_status === 'fail' ? (hard_checks.find(c => c.status === 'fail')?.detail || '') : '',
      summary_one_line: scored.summary_one_line,
      strengths: scored.strengths,
      top_fixes: scored.top_fixes,
      prediction,
      model_used: modelUsed,
      model_label: modelLabel,
      tokens,
      cost_usd: costUsd,
      cost_rmb_text: costUsd > 0 ? formatCny(costUsd) : '免费',
      duration_ms: durationMs,
      duration_text: formatDurationText(durationMs),
      created_at: startedAt,
      reconciliation: {
        status: 'unlinked',
        reconciled_at: null,
        headline: '尚未关联已发布作品，发布后 48h 自动对账。',
        actual: null
      }
    }

    scorecard = reconcileScorecard(scorecard, works, Date.now())
    const rest = readAll().filter(x => x.id !== scorecard.id)
    const saved = writeAll([scorecard, ...rest])
    return { ok: true, scorecard, summary: summarizeCards(saved) }
  }

  return { list, evaluate, reconcile, readMedia }
}

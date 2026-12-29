import { fetch as transport } from 'undici'
import { cleaner } from './config.mjs'
import { computeCostMetrics } from './cost.mjs'
import { restrictedFetch } from './guard.mjs'
import { evidence, labels, optionsFor, pct, stages } from './metrics.mjs'
import { ingestMobileAnalytics } from './mobile-analytics.mjs'
import { openaiBaseUrl, routeFor } from './models.mjs'
import { classify } from './pi.mjs'
import { formatRedblackMarkdown, getRedblackView, mutateRedblack as applyRedblackMutation } from './redblack.mjs'
import { platforms, siteData } from './sources.mjs'
import { analyticsStore } from './analytics-store.mjs'

const mainModel = routeFor('main')[0].id
const mainKey = 'openai/' + mainModel

async function diagnose(cfg, stats, window, upstream, onCall) {
  const choices = optionsFor(stats)
  const request = restrictedFetch(upstream, 'openai', mainModel, cfg.proxy, onCall, 'main')
  const baseUrl = (cfg.baseUrl || openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const body = {
    model: mainModel,
    store: false,
    tools: [],
    max_output_tokens: 500,
    instructions: '只用提供的数字。从现有数据选一个最有信息的实测指标。只从候选中选一个合理的下条建议。不得推断因果。',
    input: JSON.stringify({ window, stats, choices }),
    text: {
      format: {
        type: 'json_schema',
        name: 'review',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            advice: { type: 'string', enum: choices },
            focus: { type: 'string', enum: Object.keys(stats) }
          },
          required: ['advice', 'focus'],
          additionalProperties: false
        }
      }
    }
  }
  const r = await request(`${baseUrl}/responses`, {
    method: 'POST',
    signal: AbortSignal.timeout(60000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.keys.openai },
    body: JSON.stringify(body)
  })
  if (!r.ok) {
    await r.body?.cancel()
    throw Error(classify(String(r.status)))
  }
  const result = await r.json()
  const { advice, focus } = JSON.parse(result.output.flatMap(x => x.content || []).find(x => x.type === 'output_text').text)
  if (!choices.includes(advice) || !Object.hasOwn(stats, focus)) throw Error('诊断输出不合规范')
  const u = result.usage || {}
  const totalIn = Number(u.input_tokens || 0)
  const cache_read_tokens = Number(u.input_tokens_details?.cached_tokens || 0)
  const input_tokens = Math.max(0, totalIn - cache_read_tokens)
  const output_tokens = Number(u.output_tokens || 0)
  const tokens = Number(u.total_tokens || totalIn + output_tokens)
  const m = computeCostMetrics({
    model_used: mainModel,
    provider_used: 'openai',
    calls: 1,
    tokens,
    input_tokens,
    output_tokens,
    cache_read_tokens,
    cost_usd: 0
  })
  return {
    tokens,
    input_tokens,
    output_tokens,
    cache_read_tokens,
    cost_usd: typeof m.cost_usd === 'number' ? m.cost_usd : 0,
    cost_source: m.cost_source,
    summary: '重点实测 · ' + labels[focus] + stats[focus].value + (pct.includes(focus) ? '%' : '') + '。' + advice
  }
}

const AUTO_KEYS = ['net_followers', 'followers_per_1k', 'save_comment_pct', 'views', 'likes', 'comments', 'favorites', 'shares', 'engagement_pct']
const AUTO_LABELS = {
  net_followers: '净增粉',
  followers_per_1k: '千播涨粉',
  save_comment_pct: '评藏转粉率',
  views: '播放',
  likes: '点赞',
  comments: '评论',
  favorites: '收藏',
  shares: '分享',
  engagement_pct: '互动率'
}
const PCT_AUTO_KEYS = new Set(['engagement_pct', 'save_comment_pct'])

const medianOf = arr => {
  if (arr.length < 2) return null
  const mid = arr.length >> 1
  const raw = arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2
  return Number(raw.toFixed(2))
}
const fmtVal = (k, v) => v == null ? '—' : PCT_AUTO_KEYS.has(k) ? v.toFixed(k === 'save_comment_pct' ? 2 : 1) + '%' : k === 'followers_per_1k' ? v.toFixed(2) : Number.isInteger(v) ? String(v) : v.toFixed(1)
const fmtDiff = (k, d) => d == null ? '' : (d > 0 ? '+' : '') + d.toFixed(PCT_AUTO_KEYS.has(k) ? 1 : k === 'followers_per_1k' ? 2 : 0) + (PCT_AUTO_KEYS.has(k) ? ' 个百分点' : '')

export function computeWorksAutoAnalysis(works) {
  if (!Array.isArray(works) || !works.length) return []
  const enriched = works.map(w => {
    const m = w?.metrics || {}
    if (!w || w.platform === 'site') return { w, eng: null, saveComment: null, fp1k: null, groupKey: '' }
    const views = Number.isFinite(m.views) ? m.views : null
    const hasInt = ['likes', 'comments', 'favorites', 'shares'].some(k => Number.isFinite(m[k]))
    const intSum = ['likes', 'comments', 'favorites', 'shares'].reduce((s, k) => s + (Number.isFinite(m[k]) ? m[k] : 0), 0)
    const eng = views != null && views > 0 && hasInt ? Number(((intSum / views) * 100).toFixed(1)) : null
    const hasSc = Number.isFinite(m.comments) || Number.isFinite(m.favorites)
    const scSum = (Number.isFinite(m.comments) ? m.comments : 0) + (Number.isFinite(m.favorites) ? m.favorites : 0)
    const saveComment = views != null && views > 0 && hasSc ? Number(((scSum / views) * 100).toFixed(2)) : null
    const fp1k = views != null && views > 0 && Number.isFinite(m.net_followers) ? Number(((m.net_followers / views) * 1000).toFixed(2)) : null
    return { w, eng, saveComment, fp1k, groupKey: `${w.platform}|${w.account_key || ''}|${w.source_tier || ''}|${w.window || ''}` }
  })
  const groups = new Map()
  for (const item of enriched) {
    if (!item.groupKey) continue
    if (!groups.has(item.groupKey)) groups.set(item.groupKey, [])
    groups.get(item.groupKey).push(item)
  }
  return enriched.map(({ w, eng, saveComment, fp1k, groupKey }) => {
    if (!groupKey) return { ...w, auto_analysis: null }
    const peers = groups.get(groupKey) || []
    const m = w.metrics || {}
    const values = {
      net_followers: Number.isFinite(m.net_followers) ? m.net_followers : null,
      followers_per_1k: fp1k,
      save_comment_pct: saveComment,
      views: Number.isFinite(m.views) ? m.views : null,
      likes: Number.isFinite(m.likes) ? m.likes : null,
      comments: Number.isFinite(m.comments) ? m.comments : null,
      favorites: Number.isFinite(m.favorites) ? m.favorites : null,
      shares: Number.isFinite(m.shares) ? m.shares : null,
      engagement_pct: eng
    }
    const medians = {}
    const metrics = {}
    for (const k of AUTO_KEYS) {
      const sample = peers
        .map(p => k === 'engagement_pct' ? p.eng : k === 'save_comment_pct' ? p.saveComment : k === 'followers_per_1k' ? p.fp1k : (Number.isFinite(p.w.metrics?.[k]) ? p.w.metrics[k] : null))
        .filter(Number.isFinite)
        .sort((a, b) => a - b)
      const n = sample.length
      const median = medianOf(sample)
      medians[k] = median
      const value = values[k]
      const delta = value != null && median != null ? Number((value - median).toFixed(PCT_AUTO_KEYS.has(k) || k === 'followers_per_1k' ? 2 : 4)) : null
      const relative_pct = value != null && median != null && median > 0 ? Number((((value - median) * 100) / median).toFixed(1)) : null
      metrics[k] = { value, n, median, delta, relative_pct }
    }
    const views = values.views
    const vStat = metrics.views
    const eStat = metrics.engagement_pct
    const scStat = metrics.save_comment_pct
    const nfStat = metrics.net_followers
    const fpStat = metrics.followers_per_1k
    const hasPeerViews = vStat.median != null && vStat.n >= 2
    const hasPeerEng = eStat.median != null && eStat.n >= 2
    const hasPeerSc = scStat.median != null && scStat.n >= 2
    const hasPeerNf = nfStat.value != null && nfStat.median != null && nfStat.n >= 2

    let tier = 'average'
    let headline = ''
    let highlights = []
    let weaknesses = []
    let suggestion = ''

    if (views == null) {
      headline = '缺少播放量实测值，暂无法评估涨粉与转粉效率。'
      suggestion = '等待下一次有效采集后再评估转粉表现。'
    } else if (views === 0) {
      headline = '当前播放量为 0，暂无法计算互动率与转粉效率。'
      suggestion = '先核对作品是否仍在冷启动或刚发布，待有播放量后再评估转粉表现。'
    } else if (peers.length < 2 || !hasPeerViews) {
      const baseText = nfStat.value != null
        ? `净增粉 ${nfStat.value}（千播涨粉 ${fmtVal('followers_per_1k', fp1k)}）`
        : `评藏转粉率 ${fmtVal('save_comment_pct', saveComment)}（互动率 ${fmtVal('engagement_pct', eng)}）`
      headline = `同平台有效样本不足 2 条，暂展示${baseText}，待更多作品入库后对比中位数。`
      suggestion = nfStat.value != null ? '继续积累同平台同口径作品后，可自动识别高转粉选题规律。' : '通过截图或结构化接口录入单条净增粉后，可精准定位高涨粉作品。'
    } else {
      const vRel = vStat.relative_pct
      const eDelta = eStat.delta
      const scDelta = scStat.delta
      const nfRel = nfStat.relative_pct
      if (hasPeerNf) {
        if ((nfRel != null && nfRel >= 25) || (fpStat.relative_pct != null && fpStat.relative_pct >= 25)) tier = 'strong'
        else if ((nfRel != null && nfRel <= -25) || (fpStat.relative_pct != null && fpStat.relative_pct <= -25)) tier = 'low'
      } else if ((scDelta != null && scDelta >= 1.5) || (vRel != null && vRel >= 25 && (scDelta == null || scDelta >= -0.5)) || (vRel != null && vRel >= 50) || (eDelta != null && eDelta >= 3 && (vRel == null || vRel >= -10))) {
        tier = 'strong'
      } else if ((scDelta != null && scDelta <= -1.5 && (vRel == null || vRel <= 10)) || (vRel != null && vRel <= -25 && (scDelta == null || scDelta <= 0.5)) || (vRel != null && vRel <= -40)) {
        tier = 'low'
      }
      const scored = AUTO_KEYS.map(k => {
        const s = metrics[k]
        if (s.value == null || s.median == null) return null
        const strength = PCT_AUTO_KEYS.has(k) ? (s.delta != null ? s.delta * 10 : 0) : k === 'followers_per_1k' ? (s.relative_pct ?? (s.delta != null ? s.delta * 15 : 0)) : (s.relative_pct ?? 0)
        return { k, s, strength }
      }).filter(Boolean)
      highlights = scored
        .filter(x => PCT_AUTO_KEYS.has(x.k) ? (x.s.delta != null && x.s.delta >= 0.8) : (x.s.relative_pct != null && x.s.relative_pct >= 15))
        .sort((a, b) => b.strength - a.strength)
        .slice(0, 2)
        .map(({ k, s }) => PCT_AUTO_KEYS.has(k) ? `${AUTO_LABELS[k]} ${fmtVal(k, s.value)}（高于中位 ${fmtDiff(k, s.delta)}）` : `${AUTO_LABELS[k]} ${fmtVal(k, s.value)}（高于中位 ${Math.round(s.relative_pct)}%）`)
      weaknesses = scored
        .filter(x => PCT_AUTO_KEYS.has(x.k) ? (x.s.delta != null && x.s.delta <= -0.8) : (x.s.relative_pct != null && x.s.relative_pct <= -15))
        .sort((a, b) => a.strength - b.strength)
        .slice(0, 2)
        .map(({ k, s }) => PCT_AUTO_KEYS.has(k) ? `${AUTO_LABELS[k]} ${fmtVal(k, s.value)}（低于中位 ${Math.abs(s.delta).toFixed(1)} 个百分点）` : `${AUTO_LABELS[k]} ${fmtVal(k, s.value)}（低于中位 ${Math.abs(Math.round(s.relative_pct))}%）`)
      if (hasPeerNf) {
        const nfText = nfRel == null ? `净增粉 ${nfStat.value}` : nfRel > 5 ? `净增粉高于中位 ${Math.round(nfRel)}%` : nfRel < -5 ? `净增粉低于中位 ${Math.abs(Math.round(nfRel))}%` : `净增粉接近中位（${nfStat.value}）`
        const fpText = fp1k == null ? '' : `千播涨粉 ${fp1k.toFixed(2)}`
        headline = `${nfText}${fpText ? '，' + fpText : ''}，${tier === 'strong' ? '是高效率涨粉样本' : tier === 'low' ? '转粉效率偏弱，需优化关注钩子' : '涨粉效率接近账号中位'}。`
        suggestion = tier === 'strong'
          ? '涨粉与转粉效率突出，建议复刻该条的核心选题与片尾关注引导作为下一批模板。'
          : tier === 'low'
            ? '净增粉与千播涨粉均偏低，建议优化前 3 秒开场冲突与结尾关注动机。'
            : '转粉效率接近同号中位，建议围绕结尾关注口播或置顶引导做单变量微调。'
      } else {
        const scText = saveComment == null ? '评藏转粉率暂缺' : !hasPeerSc ? `评藏转粉率 ${saveComment.toFixed(2)}%` : scDelta > 0.3 ? `评藏转粉率 ${saveComment.toFixed(2)}% 高于中位 ${scStat.median.toFixed(2)}%` : scDelta < -0.3 ? `评藏转粉率 ${saveComment.toFixed(2)}% 低于中位 ${scStat.median.toFixed(2)}%` : `评藏转粉率 ${saveComment.toFixed(2)}% 接近中位 ${scStat.median.toFixed(2)}%`
        const vText = vRel == null ? `播放 ${views}` : vRel > 5 ? `播放高于中位 ${Math.round(vRel)}%` : vRel < -5 ? `播放低于中位 ${Math.abs(Math.round(vRel))}%` : `播放接近中位（${views}）`
        const eText = eng == null ? '' : hasPeerEng ? `（总互动 ${eng.toFixed(1)}%）` : ''
        headline = `${scText}，${vText}${eText}，${tier === 'strong' ? '转粉信号较强，可优先跟进' : tier === 'low' ? '转粉信号偏弱，建议强化钩子' : '转粉信号相对平稳'}。`
        suggestion = tier === 'strong'
          ? '综合转粉信号领先同号中位，建议拆解标题与内容钩子复用。'
          : tier === 'low'
            ? '播放与评藏转粉信号均偏弱，建议优先更换更明确的冲突开头与关注理由。'
            : '当前转粉信号接近账号中位，建议围绕收藏价值或评论互动做单变量微调。'
      }
    }
    return {
      ...w,
      auto_analysis: {
        engagement_pct: eng,
        save_comment_pct: saveComment,
        followers_per_1k: fp1k,
        peer_count: peers.length,
        medians,
        metrics,
        tier,
        headline,
        highlights,
        weaknesses,
        suggestion
      }
    }
  })
}

export function analytics(root, store, cfg, options = {}) {
  const clean = cleaner(cfg)
  const repo = analyticsStore(store, clean)
  const upstream = options.upstream || transport
  const env = options.env || process.env
  const syncListeners = []
  let runningSync = false

  function onSync(fn) {
    if (typeof fn === 'function') syncListeners.push(fn)
  }

  function view() {
    const sources = Object.keys(platforms).map(p => {
      const row = repo.source(p)
      return {
        platform: p,
        name: platforms[p][0],
        status: row?.status || 'unconfigured',
        source_tier: row?.source_tier || 'creator_studio',
        studio_status: row?.studio_status || 'unconfigured',
        last_sync: row?.last_sync || null,
        last_attempt: row?.last_attempt || null,
        hint: row?.hint || ''
      }
    })
    const accounts = repo.listAccounts()
    const works = computeWorksAutoAnalysis(repo.listWorks())
    const redblack = getRedblackView(store, works)
    return {
      ok: true,
      busy: runningSync,
      stages,
      labels,
      pct,
      sources,
      accounts,
      works,
      redblack
    }
  }

  async function sync() {
    if (runningSync) return { ok: true, busy: true }
    runningSync = true
    try {
      const siteRes = await siteData(root, env).catch(() => ({ status: 'error', works: [] }))
      if (siteRes.status === 'ready') {
        repo.save('site', 'first_party', siteRes)
      }
      for (const fn of syncListeners) {
        try { fn() } catch {}
      }
      return { ok: true, sources: view().sources }
    } finally {
      runningSync = false
    }
  }

  async function ingestMobile(body, extraOpts = {}) {
    const res = await ingestMobileAnalytics(body, {
      store,
      repo,
      cfg,
      upstream,
      visionCaller: extraOpts.visionCaller || options.visionCaller || null,
      now: extraOpts.now || Date.now()
    })
    for (const fn of syncListeners) {
      try { fn() } catch {}
    }
    return res
  }

  async function report(snapshotId) {
    const info = repo.statsFor(snapshotId)
    if (!info) return null
    const { row, stats } = info
    const taskId = store.create(
      { title: `作品漏斗诊断 #${row.wid} (${row.window})`, prompt: evidence(stats).join('\n'), cwd: 'analytics', tier: 'main', verify_cmd: '' },
      'analytics'
    )
    repo.run(
      'INSERT OR REPLACE INTO analytics_reports(wid,window,snapshot_id,task_id,state,stats,summary,created) VALUES(?,?,?,?,?,?,?,?)',
      row.wid, row.window, snapshotId, taskId, 'pending', JSON.stringify(stats), '', Date.now()
    )
    try {
      const diag = await diagnose(cfg, stats, row.window, upstream, () => {})
      store.change(taskId, {
        status: 'needs_review',
        provider_used: 'openai',
        model_used: mainModel,
        tokens: diag.tokens,
        input_tokens: diag.input_tokens,
        output_tokens: diag.output_tokens,
        cache_read_tokens: diag.cache_read_tokens,
        cost_usd: diag.cost_usd,
        cost_source: diag.cost_source,
        summary: diag.summary,
        ended_at: Date.now()
      })
      repo.run('UPDATE analytics_reports SET state=?,summary=? WHERE task_id=?', 'ready', diag.summary, taskId)
      return { task_id: taskId, summary: diag.summary }
    } catch (err) {
      store.change(taskId, { status: 'failed', summary: clean(err?.message || '诊断失败'), ended_at: Date.now() })
      repo.run('UPDATE analytics_reports SET state=? WHERE task_id=?', 'failed', taskId)
      throw err
    }
  }

  function redblackView() {
    return getRedblackView(store, computeWorksAutoAnalysis(repo.listWorks()))
  }

  function redblackMarkdown() {
    return formatRedblackMarkdown(redblackView())
  }

  function mutateRedblack(body) {
    return applyRedblackMutation(store, computeWorksAutoAnalysis(repo.listWorks()), body, clean)
  }

  return {
    repo,
    view,
    sync,
    ingestMobile,
    report,
    redblackView,
    redblackMarkdown,
    mutateRedblack,
    busy: () => runningSync,
    onSync,
    start: () => {}
  }
}

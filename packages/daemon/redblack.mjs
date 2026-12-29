import { randomUUID } from 'node:crypto'
import { platforms } from './sources.mjs'

export class RedblackValidationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'RedblackValidationError'
    this.status = 400
  }
}

export const REDBLACK_RULES = Object.freeze({
  line_48h: '48h 生死线：播放/浏览 vs 同号中位数 + 完播率（判封面、前 3 秒与片长）',
  line_7d: '7d 资产线：收藏/点赞比 + 单条净增粉/千播涨粉（判看完划走还是真关注账号）'
})

export const BASELINE_REDBLACK_SEEDS = Object.freeze([
  Object.freeze({
    id: 'seed-evening-cadence',
    verdict: 'red',
    tag: '晚间档+隔日发酵',
    line_type: 'both',
    title: '30秒拆解关卡节奏反转',
    evidence: '19:30 发布 42 秒短片（后两天未连发）：抖音 1,420 播、小红书 680 浏览 / 74 赞（10.9% 高赞率），第 4 天仍在长尾增长',
    action_rule: '主力短片统一排傍晚 18:30–20:30，保持 48 小时发酵间隔。',
    conclusion: '【红榜·晚间档+隔日发酵】19:30 发布 42 秒《30秒拆解关卡节奏反转》（后两天未连发）：抖音 1,420 播、小红书 680 浏览 / 74 赞（10.9% 高赞率），第 4 天仍在长尾增长 → 动作：主力短片统一排傍晚 18:30–20:30，保持 48 小时发酵间隔。',
    sort_order: 1
  }),
  Object.freeze({
    id: 'seed-morning-longvideo',
    verdict: 'black',
    tag: '清晨冷发+超2分钟长片',
    line_type: '48h',
    title: '完整实况无剪辑试玩录屏',
    evidence: '06:15 发布 2 分 45 秒未裁切长片：发后 48h 抖音仅 98 播、小红书 64 浏览，而 B 站完整版 410 播正常',
    action_rule: '避免清晨冷启动抢发；超 2 分钟实况 B 站发完整版，抖音与小红书裁成 25–45 秒高能精华。',
    conclusion: '【黑榜·清晨冷发+超2分钟长片】06:15 发布 2 分 45 秒《完整实况无剪辑试玩录屏》：发后 48h 抖音仅 98 播、小红书 64 浏览，而 B 站完整版 410 播正常 → 动作：避免清晨冷启动抢发；超 2 分钟实况 B 站发完整版，抖音与小红书裁成 25–45 秒高能精华。',
    sort_order: 2
  }),
  Object.freeze({
    id: 'seed-sameday-split',
    verdict: 'black',
    tag: '同日连发分流',
    line_type: '48h',
    title: '角色动作演示 / 同日番外篇',
    evidence: '视频号午间首条拿 960 播，当晚 19:20 连发第 2 条跌至 415 播且完播率掉 11 个百分点',
    action_rule: '单号单日封顶 1 条主作品，避免同日连发互相分流。',
    conclusion: '【黑榜·同日连发分流】视频号午间首条拿 960 播，当晚 19:20 连发第 2 条跌至 415 播且完播率掉 11 个百分点 → 动作：单号单日封顶 1 条主作品，避免同日连发互相分流。',
    sort_order: 3
  })
])

function safeText(clean, raw, maxLen = 280) {
  const base = typeof clean === 'function' ? clean(String(raw ?? '')) : String(raw ?? '')
  return base
    .replace(/https?:\/\/\S+|\S+@\S+/gi, '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

function normTitle(str) {
  return String(str || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

export function ensureRedblackSeeded(store, nowMs = Date.now()) {
  const { db, run } = store
  const row = db.prepare('SELECT count(*) n FROM analytics_redblack').get()
  if (row && Number(row.n) > 0) return false
  db.exec('BEGIN IMMEDIATE')
  try {
    const again = db.prepare('SELECT count(*) n FROM analytics_redblack').get()
    if (again && Number(again.n) > 0) {
      db.exec('COMMIT')
      return false
    }
    for (const s of BASELINE_REDBLACK_SEEDS) {
      run(
        'INSERT OR IGNORE INTO analytics_redblack(id,verdict,tag,line_type,title,evidence,action_rule,conclusion,status,source_kind,work_key,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        s.id, s.verdict, s.tag, s.line_type, s.title, s.evidence, s.action_rule, s.conclusion,
        'confirmed', 'seed', '', s.sort_order, nowMs, nowMs
      )
    }
    db.exec('COMMIT')
    return true
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function generateRedblackCandidates(works, existingRows = []) {
  if (!Array.isArray(works) || !works.length) return []
  const usedKeys = new Set()
  const usedTitles = new Set()
  for (const r of existingRows) {
    if (r?.work_key) usedKeys.add(r.work_key)
    const nt = normTitle(r?.title)
    if (nt) usedTitles.add(nt)
  }
  const cands = []
  for (const w of works) {
    if (!w || w.platform === 'site') continue
    const candidateKey = `cand:${w.platform}:${w.work_id}`
    const nt = normTitle(w.title)
    if (usedKeys.has(candidateKey) || (nt && usedTitles.has(nt))) continue

    const m = w.metrics || {}
    const views = Number.isFinite(m.views) ? m.views : null
    if (views == null || views <= 0) continue

    const medViews = Number.isFinite(w.auto_analysis?.medians?.views) ? w.auto_analysis.medians.views : null
    const relViewsPct = medViews != null && medViews > 0 ? Math.round(((views - medViews) * 100) / medViews) : null
    const comp = Number.isFinite(m.completion_rate) ? m.completion_rate : null
    const likes = Number.isFinite(m.likes) ? m.likes : null
    const favs = Number.isFinite(m.favorites) ? m.favorites : null
    const favLikePct = likes != null && likes > 0 && favs != null ? Number(((favs / likes) * 100).toFixed(1)) : null
    const nf = Number.isFinite(m.net_followers) ? m.net_followers : null
    const fp1k = nf != null ? Number(((nf / views) * 1000).toFixed(2)) : null
    const platName = platforms[w.platform]?.[0] || w.platform
    const acctTag = w.account_name ? `·${w.account_name}` : ''
    const shortTitle = String(w.title || '').slice(0, 28)

    let verdict = null
    let tag = ''
    let lineType = '48h'
    let evidence = ''
    let actionRule = ''
    let score = 0

    if (nf != null && (fp1k >= 6 || (nf >= 5 && (relViewsPct ?? 0) >= 20))) {
      verdict = 'red'
      tag = '高转粉资产'
      lineType = '7d'
      evidence = `${platName}${acctTag}《${shortTitle}》播放 ${views}，净增 ${nf} 粉（千播涨粉 ${fp1k.toFixed(2)}）${favLikePct != null ? `，藏赞比 ${favLikePct}%` : ''}`
      actionRule = '保留同类开场结构与片尾关注钩子，排进下一周续拍池。'
      score = 90 + fp1k
    } else if (favLikePct != null && favLikePct >= 25 && views >= (medViews ?? 50)) {
      verdict = 'red'
      tag = '可续拍'
      lineType = '7d'
      evidence = `${platName}${acctTag}《${shortTitle}》播放 ${views}，收藏/点赞比 ${favLikePct}%${relViewsPct != null ? `（高于同号中位 ${relViewsPct >= 0 ? '+' : ''}${relViewsPct}%）` : ''}`
      actionRule = '具备长尾回看价值，可拆系列续拍并在置顶区强化关注引导。'
      score = 75 + favLikePct / 2
    } else if (relViewsPct != null && relViewsPct >= 30) {
      verdict = 'red'
      tag = '可续拍'
      lineType = '48h'
      evidence = `${platName}${acctTag}《${shortTitle}》播放 ${views}（较同号中位 ${medViews} 高 +${relViewsPct}%）${comp != null ? `，完播 ${comp}%` : ''}`
      actionRule = '复用该条封面构图、前 3 秒钩子与相近发布时段。'
      score = 60 + Math.min(40, relViewsPct / 2)
    } else if (relViewsPct != null && relViewsPct >= 25 && ((fp1k != null && fp1k < 1) || (favLikePct != null && favLikePct < 5))) {
      verdict = 'black'
      tag = '只看不粉'
      lineType = '7d'
      evidence = `${platName}${acctTag}《${shortTitle}》播放 ${views}（高 +${relViewsPct}%），但${fp1k != null ? `千播涨粉仅 ${fp1k.toFixed(2)}` : `藏赞比仅 ${favLikePct}%`}`
      actionRule = '有流量无留存，下次片尾必加系列记忆点与下集预告。'
      score = 55 + Math.min(30, relViewsPct / 3)
    } else if (relViewsPct != null && relViewsPct <= -30) {
      verdict = 'black'
      tag = '下次避坑'
      lineType = '48h'
      evidence = `${platName}${acctTag}《${shortTitle}》播放 ${views}（较同号中位 ${medViews} 低 ${Math.abs(relViewsPct)}%）${comp != null ? `，完播 ${comp}%` : ''}`
      actionRule = '检查发布时段、前 3 秒开场冲突与片长，切忌原样复拍。'
      score = 58 + Math.min(40, Math.abs(relViewsPct) / 2)
    } else if (comp != null && comp < 15) {
      verdict = 'black'
      tag = '前3秒/片长待改'
      lineType = '48h'
      evidence = `${platName}${acctTag}《${shortTitle}》完播率仅 ${comp}%（播放 ${views}）`
      actionRule = '压缩前 3 秒铺垫，短视频主平台控制在 25–45 秒。'
      score = 50 + (15 - comp)
    }

    if (!verdict) continue
    const prefix = verdict === 'red' ? `【红榜·${tag}】` : `【黑榜·${tag}】`
    cands.push({
      candidate_key: candidateKey,
      work_id: w.work_id,
      platform: w.platform,
      account_name: w.account_name || '',
      verdict,
      tag,
      line_type: lineType,
      title: shortTitle,
      evidence,
      action_rule: actionRule,
      conclusion: `${prefix}${evidence} → 动作：${actionRule}`,
      ratios: {
        views,
        median_views: medViews,
        views_vs_median_pct: relViewsPct,
        completion_rate: comp,
        fav_like_pct: favLikePct,
        net_followers: nf,
        followers_per_1k: fp1k
      },
      _score: score
    })
  }
  return cands
    .sort((a, b) => b._score - a._score)
    .slice(0, 6)
    .map(({ _score, ...rest }) => rest)
}

export function getRedblackView(store, works = [], nowMs = Date.now()) {
  ensureRedblackSeeded(store, nowMs)
  const rows = store.db.prepare(
    'SELECT * FROM analytics_redblack ORDER BY CASE WHEN sort_order>0 THEN sort_order ELSE 9999 END ASC, updated_at DESC'
  ).all()
  const confirmed = rows.filter(r => r.status === 'confirmed')
  const red = confirmed.filter(r => r.verdict === 'red')
  const black = confirmed.filter(r => r.verdict === 'black')
  const candidates = generateRedblackCandidates(works, rows)
  return {
    ok: true,
    updated_at: nowMs,
    rules: { ...REDBLACK_RULES },
    confirmed,
    red,
    black,
    candidates
  }
}

export function formatRedblackMarkdown(view) {
  const lines = [
    '# 选题红黑榜（48h 生死线 · 7d 资产线）',
    '',
    `- ${view.rules.line_48h}`,
    `- ${view.rules.line_7d}`,
    '',
    '## 红榜（已确认 · 可续拍放大）'
  ]
  if (!view.red.length) lines.push('- 暂无')
  else for (const r of view.red) lines.push(`- ${r.conclusion}`)
  lines.push('', '## 黑榜（已确认 · 下次必避坑）')
  if (!view.black.length) lines.push('- 暂无')
  else for (const r of view.black) lines.push(`- ${r.conclusion}`)
  if (view.candidates?.length) {
    lines.push('', '## 自动候选（待确认入榜）')
    for (const c of view.candidates) lines.push(`- ${c.conclusion}`)
  }
  return lines.join('\n') + '\n'
}

export function mutateRedblack(store, works, body, clean, nowMs = Date.now()) {
  ensureRedblackSeeded(store, nowMs)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new RedblackValidationError('请求体无效')
  }
  const action = String(body.action || '').trim()
  const { db, run } = store
  if (action === 'add') {
    const verdict = body.verdict === 'red' ? 'red' : body.verdict === 'black' ? 'black' : ''
    const lineType = ['48h', '7d', 'both'].includes(body.line_type) ? body.line_type : 'both'
    const tag = safeText(clean, body.tag || (verdict === 'red' ? '可续拍' : '避坑'), 32)
    const conclusion = safeText(clean, body.conclusion || '', 280)
    if (!verdict || conclusion.length < 4) throw new RedblackValidationError('请填写红/黑榜与至少 4 字结论')
    const id = 'rb_' + randomUUID().slice(0, 8)
    run(
      'INSERT INTO analytics_redblack(id,verdict,tag,line_type,title,evidence,action_rule,conclusion,status,source_kind,work_key,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, verdict, tag, lineType, safeText(clean, body.title || '', 60), '', '', conclusion, 'confirmed', 'manual', '', 0, nowMs, nowMs
    )
    return getRedblackView(store, works, nowMs)
  }
  if (action === 'confirm' || action === 'dismiss') {
    const candidateKey = safeText(clean, body.candidate_key || '', 120)
    if (!candidateKey) throw new RedblackValidationError('缺少 candidate_key')
    const view = getRedblackView(store, works, nowMs)
    const cand = view.candidates.find(c => c.candidate_key === candidateKey)
    if (!cand) throw new RedblackValidationError('候选条目不存在或已处理')
    const id = 'rb_' + randomUUID().slice(0, 8)
    const conclusion = action === 'confirm' && typeof body.conclusion === 'string' && body.conclusion.trim()
      ? safeText(clean, body.conclusion, 280)
      : cand.conclusion
    run(
      'INSERT INTO analytics_redblack(id,verdict,tag,line_type,title,evidence,action_rule,conclusion,status,source_kind,work_key,sort_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, cand.verdict, cand.tag, cand.line_type, cand.title, cand.evidence, cand.action_rule, conclusion,
      action === 'confirm' ? 'confirmed' : 'dismissed', 'auto', candidateKey, 0, nowMs, nowMs
    )
    return getRedblackView(store, works, nowMs)
  }
  if (action === 'edit') {
    const id = safeText(clean, body.id || '', 80)
    const conclusion = safeText(clean, body.conclusion || '', 280)
    if (!id || conclusion.length < 4) throw new RedblackValidationError('缺少条目 ID 或结论太短')
    const existing = db.prepare('SELECT id FROM analytics_redblack WHERE id=?').get(id)
    if (!existing) throw new RedblackValidationError('未找到该红黑榜条目')
    run('UPDATE analytics_redblack SET conclusion=?,updated_at=? WHERE id=?', conclusion, nowMs, id)
    return getRedblackView(store, works, nowMs)
  }
  if (action === 'delete') {
    const id = safeText(clean, body.id || '', 80)
    if (!id) throw new RedblackValidationError('缺少条目 ID')
    run('DELETE FROM analytics_redblack WHERE id=?', id)
    return getRedblackView(store, works, nowMs)
  }
  throw new RedblackValidationError('不支持的操作类型')
}

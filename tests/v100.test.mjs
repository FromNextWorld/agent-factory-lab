import './isolate.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { cpSync } from 'node:fs'
import { evaluateWindowPace, shanghaiMonthBounds } from '../packages/daemon/pace.mjs'
import { sanitizeText, isAllowedHubIp } from '../packages/daemon/sanitize.mjs'
import { quotaService, parseAgyUsageJson, parseCodexRateLimits } from '../packages/daemon/quota.mjs'
import { recentWorkService } from '../packages/daemon/recent.mjs'
import { handler } from '../packages/daemon/server.mjs'
import { skillList, skillDetail, skillFile, assetList } from '../packages/daemon/library.mjs'
import { progressBoard } from '../packages/daemon/progress.mjs'
import { root } from '../packages/daemon/config.mjs'
import { catalog } from '../packages/daemon/models.mjs'
import { harness } from './harness.mjs'

const [MAIN] = catalog.map(m => m.id)
// 1x1 valid PNG pixel in base64
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test('用量快慢判定边界：未读到 / 用尽 / 刚开始 / 用慢了 / 差不多 / 用快了', () => {
  const now = Date.parse('2026-12-23T12:00:00+08:00')
  const weekMs = 7 * 24 * 3600 * 1000
  const fiveHMs = 5 * 3600 * 1000

  assert.equal(evaluateWindowPace({ id: 'weekly', label: '周额度', windowMinutes: 10080, usedPct: null }, now).badge, '未读到')
  assert.equal(evaluateWindowPace({ id: 'weekly', label: '周额度', windowMinutes: 10080, usedPct: 30, resetAt: now - 1000 }, now).badge, '未读到')
  const full = evaluateWindowPace({ id: 'weekly', label: '周额度', windowMinutes: 10080, usedPct: 100, resetAt: now + 3 * 86400000 }, now)
  assert.equal(full.badge, '用快了')
  assert.equal(full.exhausted, true)

  assert.equal(evaluateWindowPace({ id: 'weekly', label: '周额度', windowMinutes: 10080, usedPct: 15, resetAt: now + weekMs - 6 * 3600 * 1000 }, now).badge, '刚开始')
  assert.equal(evaluateWindowPace({ id: '5h', label: '5h 窗口', windowMinutes: 300, usedPct: 10, resetAt: now + fiveHMs - 10 * 60 * 1000 }, now).badge, '刚开始')

  const halfReset = now + weekMs / 2
  assert.equal(evaluateWindowPace({ id: 'weekly', label: '周额度', windowMinutes: 10080, usedPct: 37, resetAt: halfReset }, now).badge, '用慢了')
  assert.equal(evaluateWindowPace({ id: 'weekly', label: '周额度', windowMinutes: 10080, usedPct: 45, resetAt: halfReset }, now).badge, '差不多')
  const fast = evaluateWindowPace({ id: 'weekly', label: '周额度', windowMinutes: 10080, usedPct: 70, resetAt: halfReset }, now)
  assert.equal(fast.badge, '用快了')
  assert.match(fast.hint, /预计 .* 用完/)
})

test('自然月 API 预算统计与 0-Token 解析器', async t => {
  const h = await harness()
  t.after(h.close)
  const now = Date.parse('2026-12-16T12:00:00+08:00')
  assert.equal(shanghaiMonthBounds(now).month, 12)

  const inId = h.store.create({ title: '本月任务', prompt: 'x', cwd: 'work', tier: 'main', verify_cmd: '' })
  h.store.change(inId, { model_used: MAIN, created_at: Date.parse('2026-12-05T10:00:00+08:00'), input_tokens: 1_000_000, output_tokens: 1_000_000, tokens: 2_000_000, cost_usd: 12 })

  const grant = h.hub.view(now).items.find(i => i.source_id === 'factory_api_grant')
  assert.equal(grant.spent_usd, 12)
  assert.equal(grant.windows[0].usedPct, 6)

  const parsedAgy = parseAgyUsageJson({ command: { data: { groups: [{ buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.59, reset_time: '2026-12-16T15:10:30Z' }] }] } } }, now)
  assert.equal(parsedAgy[0].usedPct, 41)

  const parsedCodex = parseCodexRateLimits({ rateLimits: { primary: { usedPercent: 50, windowDurationMins: 10080, resetsAt: Math.floor(now / 1000) + 86400 } } }, now)
  assert.equal(parsedCodex[0].usedPct, 50)
})

test('远端休眠沿用未过期读数、过 resetAt 自动清除且保留远端最近任务', async t => {
  const h = await harness()
  t.after(h.close)
  const t0 = Date.parse('2026-12-23T10:00:00+08:00')
  const r5h = t0 + 2 * 3600 * 1000
  const rWeek = t0 + 3 * 24 * 3600 * 1000

  h.hub.applyHubSync({
    remote_state: 'online',
    quotas: {
      gemini_workstation: { windows: [{ id: '5h', usedPct: 22, resetAt: r5h }, { id: 'weekly', usedPct: 40, resetAt: rWeek }] },
      claude_remote: { windows: [{ id: '5h', usedPct: 35, resetAt: r5h }, { id: 'weekly', usedPct: 48, resetAt: rWeek }] }
    },
    tasks: {
      workstation: [{ task_key: 'w1', title: '工作站任务', bot_name: 'Studio-Bot', status: 'working', summary: 'x'.repeat(180), updated_at: t0 }],
      remote: [{ task_key: 'r1', title: '远端任务', bot_name: 'Analytics-Bot', status: 'done', summary: '完成检查', updated_at: t0 - 1000 }]
    }
  }, t0)

  const t1 = t0 + 3600 * 1000
  h.hub.applyHubSync({ remote_state: 'sleeping', quotas: {}, tasks: { workstation: [] } }, t1)
  const c1 = h.hub.view(t1).items.find(i => i.source_id === 'claude_remote')
  assert.equal(c1.note, '远端节点休眠中 · 沿用上次读数')
  assert.equal(c1.windows.find(w => w.id === '5h').usedPct, 35)
  assert.equal(h.recent.list({ source: 'remote' }).items.length, 1)

  const c2 = h.hub.view(r5h + 60000).items.find(i => i.source_id === 'claude_remote')
  assert.equal(c2.windows.find(w => w.id === '5h').usedPct, null)
  assert.equal(c2.windows.find(w => w.id === 'weekly').usedPct, 48)
})

test('脱敏截断与 POST /api/hub-sync IP 白名单（回环 + RFC 6598 100.64.0.0/10）', async t => {
  const fakeKey = 's' + 'k-1234567890abcdef'
  const clean = sanitizeText(`${fakeKey} authorization: Bearer tok_xyz user@example.com ` + '中'.repeat(150), 120)
  assert.ok(clean.length <= 120)
  assert.doesNotMatch(clean, /1234567890abcdef|tok_xyz|user@example\.com/)

  for (const allowed of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '100.64.0.1', '100.127.255.254']) {
    assert.equal(isAllowedHubIp(allowed), true)
  }
  for (const denied of ['100.63.255.255', '100.128.0.1', '192.168.1.5', '8.8.8.8', '']) {
    assert.equal(isAllowedHubIp(denied), false)
  }

  const h = await harness()
  t.after(h.close)
  const serve = handler(h.dir, h.store, h.q, h.cfg, 8790, h.hub, h.recent, h.jobs, h.data, h.videoScores, ['127.0.0.1', '100.64.0.1'])
  async function mockPost(remoteAddress, payload) {
    const req = Readable.from([JSON.stringify(payload)])
    req.method = 'POST'; req.url = '/api/hub-sync'
    req.headers = { host: '100.64.0.1:8790', 'content-type': 'application/json', 'x-factory': '1' }
    req.socket = { remoteAddress }
    let status = 0
    const res = { headersSent: false, setHeader() {}, writeHead(code) { status = code; this.headersSent = true }, end() {}, destroy() {} }
    await serve(req, res)
    return status
  }
  assert.equal(await mockPost('192.168.1.5', { remote_state: 'sleeping' }), 403)
  assert.equal(await mockPost('100.64.0.1', { remote_state: 'sleeping' }), 200)
  assert.equal(await mockPost('127.0.0.1', { remote_state: 'sleeping' }), 200)
})

test('多平台作品 6 指标转化漏斗、48h/7d 红黑榜与离线手机截图导入', async t => {
  const h = await harness()
  t.after(h.close)
  const post = (path, body) => fetch(h.base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Factory': '1' },
    body: JSON.stringify(body)
  })

  // 1. Structured JSON mobile ingest
  const r1 = await post('/api/analytics/mobile-snapshot', {
    account_hint: 'Studio-Bot',
    items: [
      { platform: 'douyin', work_id: 'demo-work-01', title: '高转粉反转测试作品', window_tag: '48h', views: 2400, completion_rate: 42.0, likes: 210, comments: 45, favorites: 88, shares: 24, net_followers: 28 },
      { platform: 'douyin', work_id: 'demo-work-02', title: '低完播对照组长片', window_tag: '48h', views: 520, completion_rate: 12.5, likes: 24, comments: 3, favorites: 6, shares: 1, net_followers: 1 }
    ]
  })
  assert.equal(r1.status, 200)
  const j1 = await r1.json()
  assert.equal(j1.works_upserted, 2)

  // 2. Offline mock screenshot vision ingest (zero API keys)
  const r2 = await post('/api/analytics/mobile-snapshot', {
    platform_hint: 'xiaohongshu',
    window_hint: '7d',
    account_hint: 'Studio-Bot',
    offline_mock: true,
    images: [{ name: 'studio-shot.png', mime: 'image/png', data_base64: TINY_PNG_B64 }]
  })
  assert.equal(r2.status, 200)
  const j2 = await r2.json()
  assert.equal(j2.mode, 'offline_mock_vision')
  assert.equal(j2.works_upserted, 1)

  // 3. Verify 6-metric funnel diagnosis & red/black board CRUD + Markdown export
  const view = await (await fetch(h.base + '/api/analytics')).json()
  assert.equal(view.ok, true)
  assert.equal(view.works.length, 3)
  const best = view.works.find(w => w.work_id === 'demo-work-01')
  assert.equal(best.auto_analysis.tier, 'strong')
  assert.ok(view.redblack.red.length >= 1)
  assert.ok(view.redblack.black.length >= 2)
  assert.ok(view.redblack.candidates.length >= 1)

  const addRb = await post('/api/analytics/redblack', { action: 'add', verdict: 'red', line_type: '48h', tag: '开场对比', conclusion: '前 1 秒放新旧同屏对比，完播率高出中位数 14%。' })
  assert.equal(addRb.status, 200)
  const mdRes = await fetch(h.base + '/api/analytics/redblack?format=md')
  assert.match(await mdRes.text(), /选题红黑榜/)
})

test('发布前多模态打分（video-score）与 48h 实测自动对账校准闭环', async t => {
  const h = await harness()
  t.after(h.close)
  const post = (path, body) => fetch(h.base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Factory': '1' },
    body: JSON.stringify(body)
  })

  // 1. Pre-publish evaluate with base64 cover
  const evalRes = await post('/api/video-scores/evaluate', {
    deliverable_id: 'demo-work-01',
    work_id: 'demo-work-01',
    title: '30秒拆解关卡节奏反转：为什么玩家会忍不住重玩？',
    platform: 'douyin',
    account_name: 'Studio-Bot',
    duration_sec: 35,
    loudness_lufs: -15.0,
    cover_base64: TINY_PNG_B64,
    tags: ['反转', '收藏', '关注下集'],
    script_summary: '前 3 秒抛出核心结果对比，中段 4 秒一次节奏反转，结尾给复盘结论并引导评论投票与关注。'
  })
  assert.equal(evalRes.status, 200)
  const evalDoc = await evalRes.json()
  assert.equal(evalDoc.ok, true)
  assert.equal(evalDoc.scorecard.dimensions.length, 4)
  assert.ok(evalDoc.scorecard.total_score >= 68)
  assert.equal(evalDoc.scorecard.reconciliation.status, 'unlinked')

  // Cover media endpoint serves sandboxed image
  const mediaRes = await fetch(h.base + evalDoc.scorecard.cover_url)
  assert.equal(mediaRes.status, 200)
  assert.equal(mediaRes.headers.get('content-type'), 'image/png')

  // 2. Post-publish 48h metrics arrive -> auto-reconciles scorecard!
  await post('/api/analytics/mobile-snapshot', {
    account_hint: 'Studio-Bot',
    items: [
      { platform: 'douyin', work_id: 'demo-work-01', title: '30秒拆解关卡节奏反转：为什么玩家会忍不住重玩？', window_tag: '48h', views: 3200, completion_rate: 44.5, likes: 310, comments: 68, favorites: 145, net_followers: 55 }
    ]
  })
  const listDoc = await (await fetch(h.base + '/api/video-scores')).json()
  assert.equal(listDoc.items[0].reconciliation.status, 'beat')
  assert.equal(listDoc.summary.reconciled, 1)
})

test('爆款案例库、审批收件箱、Skill/资产指针与定时产线交付清单', async t => {
  const h = await harness()
  t.after(h.close)
  cpSync(join(root, 'jobs'), join(h.dir, 'jobs'), { recursive: true })

  // Showcase demo items
  const sc = await (await fetch(h.base + '/api/showcase')).json()
  assert.ok(Array.isArray(sc.items) && sc.items.length >= 4)

  // Inbox collects needs_review task and marks read
  await h.doTask()
  const inbox1 = await (await fetch(h.base + '/api/inbox')).json()
  assert.equal(inbox1.ok, true)
  assert.equal(inbox1.counts.reviews, 1)
  const readRes = await fetch(h.base + '/api/inbox/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Factory': '1' },
    body: JSON.stringify({ mark_all: true, source: 'drawer' })
  })
  assert.equal(readRes.status, 200)
  assert.equal((await readRes.json()).counts.total, 0)

  // Jobs board returns stations & timeline structure
  const jobsRes = await (await fetch(h.base + '/api/jobs')).json()
  assert.equal(jobsRes.ok, true)
  assert.ok(jobsRes.jobs.some(j => j.id === 'daily-briefing-demo' && Array.isArray(j.stations) && j.stations.length >= 3))

  // Library & Progress read-only checks
  const skills = skillList(root, root)
  assert.equal(skills.ok, true)
  assert.ok(skills.skills.some(s => s.id === 'prepublish-video-rubric'))
  assert.equal(skillFile(root, 'narrow-screen-check', '../browser-auto-mute/SKILL.md'), null)
  assert.ok(assetList(root).items.some(a => a.id === 'Demo-Asset-01'))
  assert.equal(progressBoard(root).ok, true)
})

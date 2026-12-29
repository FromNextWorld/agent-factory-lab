// Seeds a 100% synthetic generic demo factory workspace (no API keys, no private data).
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { config, root } from '../packages/daemon/config.mjs'
import { database } from '../packages/daemon/store.mjs'
import { analytics } from '../packages/daemon/analytics.mjs'
import { quotaService } from '../packages/daemon/quota.mjs'
import { jobStore } from '../packages/daemon/job-store.mjs'
import { writeDeliverableManifest } from '../packages/daemon/job-deliverables.mjs'
import { createVideoScoreService } from '../packages/daemon/video-score.mjs'

export async function seedDemoWorkspace(baseDir = process.env.FACTORY_DATA_BASE || root) {
  const cfg = config()
  const store = database(baseDir)
  const data = analytics(baseDir, store, cfg)
  const hub = quotaService(baseDir, store, cfg, { isolated: true })
  const jobsRepo = jobStore(store)
  const videoScores = createVideoScoreService(baseDir, { cfg, data })
  const now = Date.now()
  const DAY = 86400000

  // 1. Seed synthetic scheduled job runs + deliverables for isometric workshop floor
  const demoRuns = [
    {
      job_id: 'daily-briefing-demo',
      title: '12月30日 每日行业简报 · 双反转短片完播率领先 14%',
      summary: '已整理 3 条通用短剧与互动游戏观察要点，形成可执行选题建议并写入成品清单。',
      body: [
        '# 通用短剧/游戏工作室 · 每日选题观察简报',
        '',
        '## 核心结论',
        '- 35–45 秒双反转短片在抖音与小红书的 48h 完播率中位数提升 14.2%。',
        '- 前 0.8s 放新旧画面直接对比的封面点击率高于纯文字标题 1.7 倍。',
        '',
        '## 今日行动清单',
        '1. 晚间 19:00 档排发 `demo-pending-01`（先过视频打分硬门禁）。',
        '2. 将 `demo-work-01` 的高转粉片尾话术沉淀为团队通用脚本模板。'
      ].join('\n'),
      offsetMs: 2 * 3600000,
      tokens: 4820,
      calls: 2,
      cost_usd: 0.014
    },
    {
      job_id: 'content-qa-demo',
      title: '成品与 Skill 资产质量巡检 · 全部 4 项指针通过',
      summary: '已完成 3 项复用 Skill 与 4 项定稿资产指针核验，0 项路径越界或脱敏异常。',
      body: [
        '# 成品与 Skill 质量巡检报告',
        '',
        '- `prepublish-video-rubric`、`narrow-screen-check`、`browser-auto-mute` 全部通过格式校验。',
        '- `Demo-Asset-01` ~ `Demo-Asset-04` 均已登记为已定稿状态。'
      ].join('\n'),
      offsetMs: 5 * 3600000,
      tokens: 2150,
      calls: 1,
      cost_usd: 0.006
    },
    {
      job_id: 'example-selfcheck',
      title: '主工位环境与数据库健康巡检',
      summary: 'Node 24 + SQLite WAL + 沙箱命令白名单巡检通过，队列状态空闲。',
      body: '# 主工位健康巡检\n\n- SQLite WAL 正常\n- 磁盘与临时目录正常\n- 沙箱门禁规则已启用',
      offsetMs: 7 * 3600000,
      tokens: 0,
      calls: 0,
      cost_usd: 0
    }
  ]

  for (const r of demoRuns) {
    const runId = randomUUID()
    const started = now - r.offsetMs
    const ended = started + 18000
    jobsRepo.insert({
      run_id: runId,
      job_id: r.job_id,
      machine: 'local',
      trigger: 'schedule',
      slot: started,
      status: 'ok',
      started_at: started,
      ended_at: ended,
      calls: r.calls,
      input_tokens: Math.round(r.tokens * 0.7),
      output_tokens: Math.round(r.tokens * 0.3),
      cache_read_tokens: 0,
      tokens: r.tokens,
      cost_usd: r.cost_usd,
      summary: r.summary,
      reason: '',
      sent: 1,
      model_used: r.calls ? 'gpt-5.4-mini' : '',
      provider_used: r.calls ? 'openai' : '',
      cost_source: r.calls ? 'exact' : 'free'
    })
    writeDeliverableManifest({
      dataDir: join(baseDir, 'data', 'job-state', r.job_id),
      jobId: r.job_id,
      runId,
      title: r.title,
      body: r.body,
      dryRun: false,
      factoryReport: true
    })
  }

  // 2. Seed synthetic factory tasks (1 needs_review + 1 done)
  const reviewTaskId = store.create({
    title: '拆解 demo-work-01 前 3 秒钩子并输出分镜脚本',
    prompt: '根据 demo-work-01 的 48h 转化数据，拆解前 3 秒画面钩子并输出一份 35 秒原创分镜，保存为 storyboard.md',
    cwd: 'work/storyboard',
    tier: 'main',
    verify_cmd: 'test -s storyboard.md'
  })
  store.change(reviewTaskId, {
    status: 'needs_review',
    provider_used: 'openai',
    model_used: 'gpt-5.4',
    verify_exit_code: 0,
    tokens: 3420,
    input_tokens: 2300,
    output_tokens: 1120,
    cost_usd: 0.0225,
    cost_source: 'exact',
    started_at: now - 3600000,
    ended_at: now - 3572000,
    summary: '已生成 35 秒双反转分镜 storyboard.md，verify_cmd 退出码 0，等待审批结单。'
  })

  const doneTaskId = store.create({
    title: '校验多端封面安全区与字号层级清单',
    prompt: '检查 Demo-Asset-01 的 16:9 与 3:4 安全区规范并生成验收摘要 report.md',
    cwd: 'work/cover-qa',
    tier: 'light',
    verify_cmd: 'test -s report.md'
  })
  store.change(doneTaskId, {
    status: 'done',
    provider_used: 'openai',
    model_used: 'gpt-5.4-mini',
    verify_exit_code: 0,
    tokens: 1680,
    input_tokens: 1200,
    output_tokens: 480,
    cost_usd: 0.0031,
    cost_source: 'exact',
    started_at: now - 7200000,
    ended_at: now - 7181000,
    summary: '已通过沙箱门禁并审批结单，安全区规范已归档。'
  })

  // 3. Seed synthetic quota-pace & remote tasks via hub-sync
  hub.applyHubSync({
    remote_state: 'online',
    quotas: {
      gemini_workstation: {
        windows: [
          { id: '5h', usedPct: 24.5, resetAt: now + 3 * 3600000, observedAt: now },
          { id: 'weekly', usedPct: 41.2, resetAt: now + 4 * DAY, observedAt: now }
        ]
      },
      codex_workstation: {
        windows: [
          { id: '5h', usedPct: 18.0, resetAt: now + 3.5 * 3600000, observedAt: now },
          { id: 'weekly', usedPct: 33.6, resetAt: now + 4 * DAY, observedAt: now }
        ]
      },
      claude_remote: {
        windows: [
          { id: '5h', usedPct: 15.0, resetAt: now + 4 * 3600000, observedAt: now },
          { id: 'weekly', usedPct: 29.0, resetAt: now + 5 * DAY, observedAt: now }
        ]
      }
    },
    tasks: {
      workstation: [
        { id: 'ws-1', title: '批量渲染 Demo-Asset-01 双端封面缩略图', bot_name: 'Studio-Bot', status: 'done', summary: '输出 16:9 与 3:4 封面示范图各 2 张', updated_at: now - 1800000 }
      ],
      remote: [
        { id: 'rm-1', title: '汇总本周多平台 48h 完播率中位数', bot_name: 'Analytics-Bot', status: 'working', summary: '正在聚合抖音、B站、小红书 3 端基线', updated_at: now - 900000 }
      ]
    }
  }, now)

  // 4. Seed synthetic multi-platform followers + 6-metric works
  const acctDouyin = 'studio_bot_douyin'
  const acctBili = 'studio_bot_bilibili'
  const acctXhs = 'studio_bot_xhs'
  for (let d = 6; d >= 0; d--) {
    const ts = now - d * DAY
    data.repo.saveFollowers('douyin', acctDouyin, 'Studio-Bot', { followers: 1820 + (6 - d) * 19, following: 42, source_tier: 'creator_studio', observed: ts })
    data.repo.saveFollowers('bilibili', acctBili, 'Studio-Bot', { followers: 1240 + (6 - d) * 14, following: 35, source_tier: 'creator_studio', observed: ts })
    data.repo.saveFollowers('xiaohongshu', acctXhs, 'Studio-Bot', { followers: 910 + (6 - d) * 11, following: 28, source_tier: 'creator_studio', observed: ts })
  }

  await data.ingestMobile({
    account_hint: 'Studio-Bot',
    items: [
      {
        platform: 'douyin',
        work_id: 'demo-work-01',
        title: '30秒拆解关卡节奏反转：为什么玩家会忍不住重玩？',
        published_hint: '3天前',
        window_tag: '48h',
        views: 2480,
        completion_rate: 41.6,
        likes: 214,
        comments: 46,
        favorites: 89,
        shares: 31,
        net_followers: 26
      },
      {
        platform: 'douyin',
        work_id: 'demo-work-02',
        title: '40秒实测：把开场废话删掉后留存率涨了多少？',
        published_hint: '5天前',
        window_tag: '48h',
        views: 1520,
        completion_rate: 34.2,
        likes: 118,
        comments: 21,
        favorites: 44,
        shares: 15,
        net_followers: 13
      },
      {
        platform: 'douyin',
        work_id: 'demo-work-03',
        title: '未裁切 2分40秒完整试玩实况（对照组）',
        published_hint: '7天前',
        window_tag: '48h',
        views: 490,
        completion_rate: 13.8,
        likes: 22,
        comments: 4,
        favorites: 7,
        shares: 2,
        net_followers: 1
      },
      {
        platform: 'bilibili',
        work_id: 'demo-work-04',
        title: '从 0 搭一套多 Agent 可视化生产工厂：架构与沙箱门禁全拆解',
        published_hint: '4天前',
        window_tag: '7d',
        views: 3860,
        completion_rate: 46.5,
        likes: 342,
        comments: 78,
        favorites: 265,
        shares: 64,
        net_followers: 48
      },
      {
        platform: 'xiaohongshu',
        work_id: 'demo-work-05',
        title: '3 步搞定高对比极简封面模板（附安全区参数）',
        published_hint: '3天前',
        window_tag: '48h',
        views: 1290,
        completion_rate: 39.0,
        likes: 146,
        comments: 28,
        favorites: 108,
        shares: 19,
        net_followers: 19
      }
    ]
  })

  // 5. Seed 2 synthetic pre-publish video scorecards + run 48h reconciliation
  await videoScores.evaluate({
    deliverable_id: 'demo-work-01',
    work_id: 'demo-work-01',
    title: '30秒拆解关卡节奏反转：为什么玩家会忍不住重玩？',
    platform: 'douyin',
    account_name: 'Studio-Bot',
    stage: 'published',
    duration_sec: 32,
    loudness_lufs: -15.1,
    has_dedicated_cover: true,
    tags: ['关卡拆解', '反转', '关注下集'],
    script_summary: '前 3 秒抛出玩家反复重玩的高能对比画面，中段每 4 秒切换关卡节奏曲线，结尾给出复盘结论并引导评论投票与关注下集。'
  })

  await videoScores.evaluate({
    deliverable_id: 'demo-pending-01',
    title: '35秒实测：用双反转结构把完播率拉高到42%！',
    platform: 'multi',
    account_name: 'Studio-Bot',
    stage: 'pre_publish',
    duration_sec: 35,
    loudness_lufs: -14.8,
    has_dedicated_cover: true,
    tags: ['双反转', '实测数据', '模板收藏'],
    script_summary: '开头 0.8s 直接亮出改版前后完播率对比，中段拆解 2 处节奏反转点，结尾提供可复用脚本模板并引导收藏关注。'
  })

  videoScores.reconcile(now)
  return { ok: true, baseDir }
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1].replace(/\\/g, '/')).href) {
  const res = await seedDemoWorkspace()
  console.log('合成示范数据写入完成:', res.baseDir)
}

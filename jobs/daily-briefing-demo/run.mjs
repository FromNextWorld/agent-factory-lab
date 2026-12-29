import { writeDeliverableManifest } from '../../packages/daemon/job-deliverables.mjs'

export default async function run(ctx) {
  const title = '通用短剧/游戏工作室 · 每日选题与竞品观察简报'
  const body = [
    '# 每日行业观察简报（示范数据）',
    '',
    '## 一句话结论',
    '今日重点监测 3 条短视频与互动玩法动态：强反转前 3 秒开场在 48h 完播率上仍显著领先纯铺垫脚本。',
    '',
    '## 核心看点',
    '- **短片结构**：35–45 秒双反转结构在抖音与小红书的收藏/点赞比中位数达到 28.4%。',
    '- **互动玩法**：轻博弈机制结合明确胜负反馈，评论区讨论率提升约 1.8 倍。',
    '- **发前质检**：响度归一化至 -15 LUFS 并补齐 16:9 / 3:4 双端封面可显著降低冷启动折损。',
    '',
    '## 下一步建议',
    '1. 优先将 `demo-work-01` 的前 3 秒冲突镜头拆解成通用模板写入 Skill 库。',
    '2. 傍晚 19:00 档排发 1 条 40 秒高密短片，避免同日连发分流。'
  ].join('\n')

  if (ctx?.dataDir && ctx?.runId) {
    writeDeliverableManifest({
      dataDir: ctx.dataDir,
      jobId: 'daily-briefing-demo',
      runId: ctx.runId,
      title,
      body,
      dryRun: false,
      factoryReport: true
    })
  }
  return {
    summary: '已汇总 3 条通用短剧与互动游戏观察要点并写入成品清单（离线示范模式）。',
    calls: 0,
    tokens: 0
  }
}

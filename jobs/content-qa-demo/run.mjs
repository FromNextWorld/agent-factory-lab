import { writeDeliverableManifest } from '../../packages/daemon/job-deliverables.mjs'

export default async function run(ctx) {
  const title = '工作室成品与 Skill 资产质量巡检报告'
  const body = [
    '# 成品与资产质量巡检（示范数据）',
    '',
    '- 已核对 `library/assets/registry.json` 与 3 项复用 Skill，全部条目格式完整、无悬空引用。',
    '- `Demo-Asset-01`（主视觉封面规范）与 `demo-work-01` 48h 数据快照已通过脱敏校验。',
    '- 建议：继续保持单日 1 条主力短片节奏，发前统一跑 `video-score` 四维门禁体检。'
  ].join('\n')

  if (ctx?.dataDir && ctx?.runId) {
    writeDeliverableManifest({
      dataDir: ctx.dataDir,
      jobId: 'content-qa-demo',
      runId: ctx.runId,
      title,
      body,
      dryRun: false,
      factoryReport: true
    })
  }
  return {
    summary: '已完成 3 项 Skill 与合成示范资产指针巡检，0 项异常。',
    calls: 0,
    tokens: 0
  }
}

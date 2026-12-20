import { requireThat } from './model'
import { localDay } from './weekly'

export type Sample = {
  name: string
  minutes: 300 | 10080
  used: number
  sampledAt: number
  resetAt: number
}

export function quotaPace(sample: Sample, now: number) {
  const { minutes, used, sampledAt, resetAt } = sample
  const duration = minutes * 60_000
  const start = resetAt - duration
  requireThat((minutes === 300 || minutes === 10080) && Number.isFinite(used) && used >= 0 && used <= 100 &&
    Number.isSafeInteger(resetAt) && Number.isSafeInteger(sampledAt) && sampledAt > 0 &&
    sampledAt <= now && start <= sampledAt && sampledAt < resetAt, '请核对用量、采样时间与重置时间。')
  if (resetAt <= now) return { reason: '已重置' } as const
  if (localDay(sampledAt) !== localDay(now)) return { reason: '非今日采样' } as const

  const passed = sampledAt - start
  const elapsed = 100 * passed / duration
  const projected = passed > 0 ? used * duration / passed : null
  const depleted = used === 100
  const risk = depleted || (projected !== null && projected > 100 + 1e-10)
  const band = depleted ? '已用尽' : projected === null ? '待观察'
    : projected < 75 - 1e-10 ? '偏慢' : projected > 110 + 1e-10 ? '偏快' : '平稳'
  const runsOutAt = risk && !depleted ? Math.round(start + passed * 100 / used) : null
  return { elapsed, projected, band, risk, runsOutAt, short: passed < 30 * 60_000 } as const
}

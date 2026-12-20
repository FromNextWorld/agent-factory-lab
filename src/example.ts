import { practiceTeam } from './team'
import { factory } from './factory'
import { lab } from './lab'
import { empty, type Proposal } from './model'

// Fictional data from examples/last-stop.md. The same transitions run in both desks.
export const bus: Proposal = {
  observation: '观众反复核对一块路牌，很少追问故事结局。',
  claim: '喜欢找线索的观众会为路线矛盾主动讨论下一站。',
  probe: '末班车驶过终点，报站器多亮一格。路线图上没有那一站。',
  account: '夜班线路',
  medium: '十秒短片',
  material: '虚构地图 A1 和音效 A2',
  variable: '观众能否发现额外的一站',
  window: '发布后 48 小时',
  metric: '同号原创，排除作者和表情，按外部账号去重，计追问或解释路线者。',
  lift: '2',
  criteria: '横屏和窄屏都能看清路线图与报站器。'
}

export const second: Proposal = {
  ...bus,
  medium: '微型网页',
  material: '重绘的站台和两种结局',
  variable: '亲自选择会不会引出路线推理',
  probe: '让乘客选择下车或坐过终点。'
}

export function example() {
  const board = empty(true)
  board.team = practiceTeam(Date.now())
  const id = lab(board, { kind: 'study', plan: bus })
  const version = 'H1 / T1 / v1'
  const by = '虚构评审'
  lab(board, { kind: 'approve', id, version, by })
  const job = lab(board, { kind: 'produce', id, version })
  factory(board, { kind: 'claim', id: job, owner: '示例制作人' })
  factory(board, {
    kind: 'submit',
    id: job,
    version: 'B1',
    pointer: '示例/短片/B1',
    checks: '横屏通过，窄屏待核。'
  })
  factory(board, { kind: 'rework', id: job, note: '窄屏裁掉末站，路线图移入安全区。' })
  factory(board, {
    kind: 'submit',
    id: job,
    version: 'B2',
    pointer: '示例/短片/B2',
    checks: '横屏和窄屏各核对两帧。'
  })
  factory(board, { kind: 'accept', id: job, note: '两种画幅均可读。' })
  factory(board, {
    kind: 'deliver',
    id: job,
    rights: '仅供演练',
    skill: 'S1 构图检查',
    lesson: '在最窄画幅复查路牌与终点同框。'
  })
  lab(board, { kind: 'review', id, by, contents: '《末班车》· 封面 C2、文案及标签 V1、短片 B2' })
  lab(board, { kind: 'authorize', id, by, package: 'W1-B2-R1' })
  lab(board, {
    kind: 'receipt',
    id,
    account: bus.account,
    work: '虚构短片 01',
    proof: '练习回执 01',
    package: 'W1-B2-R1'
  })
  lab(board, {
    kind: 'measure',
    id,
    evidence: {
      baseline: '3182403251'.split(''),
      current: '4',
      source: '虚构 · 《末班车》第三幕',
      complete: true
    }
  })
  return board
}

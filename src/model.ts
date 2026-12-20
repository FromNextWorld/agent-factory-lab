import type { Team } from './team'

/** All facts for one local desk. The demo uses a separate storage key. */
export type Board = {
  schema: 1
  demo: boolean
  revision: number
  team?: Team
  site?: string
  orderSeq: number
  orders: Order[]
  studies: Study[]
}

export type Brief = {
  goal: string
  scope: string
  criteria: string
  prerequisite: string
}

export type Asset = {
  version: string
  pointer: string
  rights: string
  skill: string
  lesson: string
}

export type Order = Brief & {
  id: string
  origin: string
  stage: '待认领' | '待核执行' | '制作中' | '返工中' | '待验收' | '已验收' | '已交付'
  owner: string
  blocked: string
  progress: number
  update: string
  events: { at: number; text: string }[]
  uses: { from: string; purpose: string }[]
  attempts: { version: string; pointer: string; checks: string; failure?: string; accepted?: string }[]
  final?: Asset
  // A reservation outlives a worker restart, even if no launch result came back.
  dispatch?: { agent: string; workspace: string; terminal?: string }
}

export type Proposal = {
  observation: string
  claim: string
  probe: string
  account: string
  medium: string
  material: string
  variable: string
  window: string
  metric: string
  lift: string
  criteria: string
}

export type Decision = { by: string; at: number }
export type Revision = Proposal & { approval?: Decision }
export type Release = {
  package: string
  contents: string
  review: Decision
  authorization?: Decision
}
export type Evidence = {
  baseline: string[]
  current: string
  source: string
  complete: boolean
}
export type Round = {
  revisions: Revision[]
  job?: string
  releases: Release[]
  receipt?: { work: string; proof: string; account: string; package: string }
  evidence?: Evidence & { at: number }
  previous?: (Evidence & { at: number })[]
}
export type Study = {
  id: string
  rounds: Round[]
  archive?: { at: number; finding: string; limits: string }
}

export function empty(demo = false): Board {
  return { schema: 1, demo, revision: 0, orderSeq: 0, orders: [], studies: [] }
}

export function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export function field(input: string, label: string, max = 320, optional = false) {
  requireThat(typeof input === 'string', `请检查${label}。`)
  const value = input.trim()
  requireThat(optional || value, `请填写${label}。`)
  requireThat(
    value.length <= max && !/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value),
    `${label}最多 ${max} 字，请去掉控制符。`
  )
  return value
}

export function last<T>(array: T[]) {
  return array[array.length - 1]
}

export function byId<T extends { id: string }>(items: T[], id: string) {
  const item = items.find((row) => row.id === id)
  requireThat(item, '找不到记录，请刷新工作台。')
  return item
}

export function mark(order: Order, text: string) {
  order.events.push({ at: Date.now(), text })
}

export function signature(study: Study, index = study.rounds.length - 1) {
  return `${study.id} / T${index + 1} / v${study.rounds[index].revisions.length}`
}

export function proposal(study: Study) {
  return last(last(study.rounds).revisions)
}

export function studyOf(board: Board, job: Order) {
  return board.studies.find((s) => s.rounds.some((r) => r.job === job.id))
}

import { addOrder } from './factory'
import {
  byId,
  field,
  last,
  proposal,
  requireThat,
  signature,
  type Board,
  type Evidence,
  type Proposal,
  type Round,
  type Study
} from './model'

export type LabAction =
  | { kind: 'study'; plan: Proposal }
  | { kind: 'revise' | 'retry'; id: string; plan: Proposal }
  | { kind: 'approve'; id: string; version: string; by: string }
  | { kind: 'produce'; id: string; version: string }
  | { kind: 'review'; id: string; contents: string; by: string }
  | { kind: 'authorize'; id: string; package: string; by: string }
  | { kind: 'receipt'; id: string; package: string; account: string; work: string; proof: string }
  | { kind: 'measure'; id: string; evidence: Evidence }
  | { kind: 'archive'; id: string; finding: string; limits: string }

function normalize(s: string) {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]/gu, '')
}

function readPlan(p: Proposal): Proposal {
  return {
    observation: field(p.observation, '现实异常'),
    claim: field(p.claim, '反共识猜想', 160),
    probe: field(p.probe, '十秒最小探针', 220),
    account: field(p.account, '目标账号', 64, true),
    medium: field(p.medium, '载体', 48, true),
    material: field(p.material, '素材', 96, true),
    variable: field(p.variable, '检验变量', 120, true),
    window: field(p.window, '观察窗口', 80, true),
    metric: field(p.metric, '计数口径', 240, true),
    lift: field(p.lift, '最小增量', 9, true),
    criteria: field(p.criteria, '交付验收', 320, true)
  }
}

function checkRetry(study: Study, p: Proposal, prior: Round[]) {
  const first = last(study.rounds[0].revisions)
  requireThat(p.claim === first.claim && p.account === first.account, '补测必须保持核心猜想和账号一致。')
  for (const r of prior) {
    const prev = last(r.revisions)
    for (const key of ['medium', 'material', 'variable'] as const) {
      requireThat(
        normalize(p[key]) && normalize(p[key]) !== normalize(prev[key]),
        '请为补测更换载体、素材和检验变量。'
      )
    }
  }
}

export function missing(p: Proposal) {
  if (!p.account || !p.medium || !p.material || !p.variable || !p.window || !p.metric || !p.criteria)
    return '请补齐本轮约定，包括账号、载体、素材、变量、窗口、口径和验收条件。'
  if (!/^[1-9]\d{0,8}$/.test(p.lift)) return '请预设正整数增量。'
  return ''
}

function readCount(s: string) {
  const value = field(s, '人数', 9, true)
  requireThat(!value || /^\d+$/.test(value), '人数请填非负整数，缺数请留空。')
  return value
}

function readEvidence(input: Evidence): Evidence {
  requireThat(Array.isArray(input.baseline) && input.baseline.length === 10, '需要十个基线位置。')
  return {
    baseline: Array.from(input.baseline, readCount),
    current: readCount(input.current),
    source: field(input.source, '证据来源', 320, true),
    complete: input.complete === true
  }
}

type Verdict =
  | { status: '待核'; reason: string }
  | { status: '达标' | '未达标'; current: number; median: number; delta: number; minimum: number }

export function evaluate(round: Round): Verdict {
  const p = last(round.revisions)
  const rec = round.receipt
  const release = last(round.releases)
  if (
    !p.approval ||
    !release?.authorization ||
    !rec ||
    rec.account !== p.account ||
    rec.package !== release.package
  )
    return { status: '待核', reason: '请核对批准版本、作品包、账号和发布回执。' }
  const e = round.evidence
  if (
    !e ||
    e.baseline.length !== 10 ||
    e.baseline.some((n) => !/^\d+$/.test(n)) ||
    !/^\d+$/.test(e.current)
  )
    return { status: '待核', reason: '请填齐十条同号基线和本次人数。缺数保留空白。' }
  if (!e.source || !e.complete)
    return { status: '待核', reason: '请补齐来源，核对窗口、样本和去重情况。' }
  const sorted = e.baseline.map(Number).sort((a, b) => a - b)
  const median = (sorted[4] + sorted[5]) / 2
  const current = Number(e.current)
  const delta = current - median
  return {
    status: delta >= Number(p.lift) ? '达标' : '未达标',
    current,
    median,
    delta,
    minimum: Math.ceil(median + Number(p.lift))
  }
}

export function decision(study: Study) {
  const verdicts = study.rounds.map(evaluate)
  if (verdicts.some((v) => v.status === '待核')) return '待核'
  if (verdicts.some((v) => v.status === '达标')) return '达标即止'
  if (verdicts.length < 3) return '未达标，可补测'
  return verdicts.every((v) => v.status === '未达标' && v.current === 0)
    ? '三轮为零，止损'
    : '三轮已满，有反馈但未达标'
}

export function phase(study: Study, board: Board) {
  const r = last(study.rounds)
  if (study.archive) return '已归档'
  if (!proposal(study).approval) return '待批准'
  if (!r.job) return '待建单'
  const job = byId(board.orders, r.job)
  if (!job.final) return '制作中'
  if (!r.releases.length) return '待终审'
  if (!last(r.releases).authorization) return '待授权'
  if (!r.receipt) return '待回执'
  if (decision(study) === '待核') return '待核'
  return '待复盘'
}

function uniqueClaim(board: Board, p: Proposal, except?: Study) {
  const key = normalize(p.claim)
  requireThat(key, '请输入可识别的猜想。')
  const existing = board.studies.find((s) => s !== except && normalize(proposal(s).claim) === key)
  requireThat(!existing, `已有同核心猜想 ${existing?.id}，请回原卡查看。`)
}

export function lab(board: Board, a: LabAction): string {
  if (a.kind === 'study') {
    const plan = readPlan(a.plan)
    uniqueClaim(board, plan)
    const study = { id: `H${board.studies.length + 1}`, rounds: [{ revisions: [plan], releases: [] }] }
    board.studies.push(study)
    return study.id
  }
  const study = byId(board.studies, a.id)
  requireThat(!study.archive, '已归档，记录只读。')
  const round = last(study.rounds)
  const p = proposal(study)
  const version = signature(study)
  const release = last(round.releases)
  const decide = (by: string) => ({ by: field(by, '确认人', 64), at: Date.now() })
  switch (a.kind) {
    case 'revise': {
      requireThat(!round.job, '已建单，提案已锁定。')
      const plan = readPlan(a.plan)
      uniqueClaim(board, plan, study)
      if (study.rounds.length > 1) checkRetry(study, plan, study.rounds.slice(0, -1))
      round.revisions.push(plan)
      break
    }
    case 'approve': {
      requireThat(!p.approval && a.version === version, '请确认当前提案版本。')
      requireThat(!missing(p), missing(p))
      p.approval = decide(a.by)
      break
    }
    case 'produce': {
      requireThat(a.version === version && p.approval, '本版尚未批准。')
      if (!round.job) {
        round.job = addOrder(
          board,
          {
            goal: `${p.medium} · ${p.probe}\n仅检验 ${p.variable}`,
            scope: `只做 ${version} 的 ${p.material}，不得发布或付费。`,
            criteria: p.criteria,
            prerequisite: ''
          },
          version
        )
      }
      return round.job
    }
    case 'review': {
      const asset = round.job && byId(board.orders, round.job).final
      requireThat(asset && !round.receipt, '请核对交付与发布状态。')
      round.releases.push({
        package: `${round.job}-${asset.version}-R${round.releases.length + 1}`,
        contents: field(a.contents, '完整作品包说明', 500),
        review: decide(a.by)
      })
      break
    }
    case 'authorize':
      requireThat(release && release.package === a.package && !release.authorization, '请先终审当前包。')
      release.authorization = decide(a.by)
      break
    case 'receipt': {
      requireThat(
        release?.authorization &&
          release.package === a.package &&
          a.account === p.account &&
          !round.receipt,
        '回执必须匹配最新获授权的包和账号。'
      )
      const work = field(a.work, '平台作品标识', 120)
      requireThat(
        !board.studies.some((s) =>
          s.rounds.some((r) => r.receipt?.work === work && r.receipt.account === p.account)
        ),
        '该账号的作品已登记。'
      )
      round.receipt = {
        work,
        account: p.account,
        package: release.package,
        proof: field(a.proof, '回执指针')
      }
      break
    }
    case 'measure': {
      requireThat(round.receipt, '请先登记匹配的发布回执。')
      const observed = readEvidence(a.evidence)
      if (round.evidence) {
        const { at, ...prior } = round.evidence
        if (JSON.stringify(prior) === JSON.stringify(observed)) return study.id
        ;(round.previous ??= []).push({ ...prior, at })
      }
      round.evidence = { ...observed, at: Date.now() }
      break
    }
    case 'retry': {
      requireThat(decision(study) === '未达标，可补测', '只允许完整未达标且不足三轮的猜想补测。')
      const plan = readPlan(a.plan)
      checkRetry(study, plan, study.rounds)
      study.rounds.push({ revisions: [plan], releases: [] })
      break
    }
    case 'archive': {
      requireThat(decision(study) !== '待核', '证据待核，不能归档。')
      study.archive = {
        finding: field(a.finding, '观察与解释'),
        limits: field(a.limits, '适用范围和其他解释'),
        at: Date.now()
      }
      break
    }
    default:
      throw new Error('未知实验操作。')
  }
  return study.id
}

import { assert, test } from 'orca/testing'
import { bus, example, second } from './example'
import { blocker, factory, handoff } from './factory'
import { decision, evaluate, lab } from './lab'
import { empty, last, proposal, signature, type Board, type Proposal } from './model'

const brief = { goal: '检查安全区', scope: '仅当前项目', criteria: '窄屏可读', prerequisite: '' }
const actor = '人工评审'
const id = 'H1'
const baseline = '3182403251'.split('')

function deliver(b: Board, id: string) {
  factory(b, { kind: 'claim', id, owner: '手工' })
  factory(b, { kind: 'submit', id, version: 'B', pointer: 'example/B', checks: '横竖屏' })
  factory(b, { kind: 'accept', id, note: '人工核对通过' })
  factory(b, { kind: 'deliver', id, rights: '演练', skill: '', lesson: '' })
}
function measure(b: Board, current: string, history = baseline, complete = true, source = 'sample') {
  lab(b, { kind: 'measure', id, evidence: { baseline: history, current, source, complete } })
}
function retry(b: Board, plan: Proposal, current: string) {
  lab(b, { kind: 'retry', id, plan })
  const s = b.studies[0]
  const version = signature(s)
  lab(b, { kind: 'approve', id, version, by: actor })
  const job = lab(b, { kind: 'produce', id, version })
  deliver(b, job)
  lab(b, { kind: 'review', id, contents: '短片与封面', by: actor })
  const pack = last(last(s.rounds).releases).package
  lab(b, { kind: 'authorize', id, package: pack, by: actor })
  lab(b, { kind: 'receipt', id, package: pack, account: bus.account, work: job, proof: '练习回执' })
  measure(b, current, '1824032514'.split(''))
}
const third = { ...second, medium: '静态漫画', material: '重绘角色', variable: '是否主动解释' }

test('independent work stays independent, gated by earlier delivery, with explicit and deduplicated reuse', () => {
  const b = empty()
  const from = factory(b, { kind: 'new', brief })
  const id = factory(b, { kind: 'new', brief: { ...brief, prerequisite: from } })
  assert.ok(blocker(b, b.orders[1]))
  assert.throws(() => factory(b, { kind: 'claim', id, owner: '甲' }))
  assert.throws(() => factory(b, { kind: 'edit', id: from, brief: { ...brief, prerequisite: id } }))
  assert.throws(() => factory(b, { kind: 'remove', id: from }))
  deliver(b, from)
  const job = b.orders[1]
  assert.equal(blocker(b, job), '')
  assert.ok(!handoff(b, job).includes('example/B'))
  for (const purpose of ['A', 'B']) factory(b, { kind: 'reuse', from, id, purpose })
  assert.deepEqual(job.uses, [{ from, purpose: 'B' }])
  assert.ok(handoff(b, job).includes('example/B'))
  assert.equal(b.studies.length, 0)
})

test('the first failed gate survives a repair and never becomes a final asset', () => {
  const b = empty()
  const id = factory(b, { kind: 'new', brief })
  const job = b.orders[0]
  factory(b, { kind: 'claim', id, owner: '甲' })
  factory(b, { kind: 'submit', id, version: 'B1', pointer: 'sample/B1', checks: '验收 A' })
  factory(b, { kind: 'rework', id, note: '末站消失' })
  assert.throws(() => factory(b, { kind: 'accept', id, note: '手动' }))
  assert.throws(() => factory(b, { kind: 'deliver', id, rights: '演练', skill: '', lesson: '' }))
  assert.throws(() =>
    factory(b, { kind: 'submit', id, version: 'B1', pointer: 'sample/B2', checks: 'A' })
  )
  assert.equal(job.final, undefined)
  assert.equal(job.attempts[0].failure, '末站消失')
  assert.equal(example().orders[0].final?.version, 'B2')
})

test('old approval cannot create a job, approvals lock revisions, children cannot be detached', () => {
  const b = empty()
  lab(b, { kind: 'study', plan: bus })
  const s = b.studies[0]
  const old = signature(s)
  lab(b, { kind: 'approve', id, version: old, by: actor })
  lab(b, { kind: 'revise', id, plan: { ...bus, variable: '变化' } })
  assert.equal(proposal(s).approval, undefined)
  assert.ok(s.rounds[0].revisions[0].approval)
  assert.throws(() => lab(b, { kind: 'approve', id, version: old, by: actor }))
  assert.throws(() => lab(b, { kind: 'produce', id, version: old }))
  assert.throws(() => lab(b, { kind: 'produce', id, version: signature(s) }))
  const version = signature(s)
  lab(b, { kind: 'approve', id, version, by: actor })
  const job = lab(b, { kind: 'produce', id, version })
  assert.equal(lab(b, { kind: 'produce', id, version }), job)
  assert.equal(b.orders.length, 1)
  assert.throws(() => lab(b, { kind: 'revise', id, plan: second }))
  assert.throws(() => factory(b, { kind: 'remove', id: job }))
  assert.throws(() => factory(b, { kind: 'edit', id: job, brief }))
  assert.throws(() => lab(b, { kind: 'review', id, by: actor, contents: '提前终审' }))
})

test('review binds the exact package. Replacing a cover needs fresh consent, then a matching receipt', () => {
  const b = empty()
  lab(b, { kind: 'study', plan: bus })
  const s = b.studies[0],
    r = s.rounds[0],
    version = signature(s)
  lab(b, { kind: 'approve', id, version, by: actor })
  deliver(b, lab(b, { kind: 'produce', id, version }))
  assert.equal(r.releases.length, 0)
  assert.throws(() => measure(b, '5'))
  for (const cover of ['C1', 'C2']) {
    lab(b, { kind: 'review', id, by: actor, contents: cover })
    assert.ok(!last(r.releases).authorization)
    if (cover === 'C2')
      assert.throws(() => lab(b, { kind: 'authorize', id, by: actor, package: 'W1-B-R1' }))
    lab(b, { kind: 'authorize', id, by: actor, package: last(r.releases).package })
  }
  const receipt = {
    kind: 'receipt' as const,
    id,
    account: bus.account,
    work: '作品 A',
    proof: '手工回执',
    package: 'W1-B-R2'
  }
  assert.throws(() => lab(b, { ...receipt, account: 'other' }))
  assert.throws(() => lab(b, { ...receipt, package: 'W1-B-R1' }))
  lab(b, receipt)
  assert.throws(() => lab(b, receipt))
  assert.throws(() => lab(b, { kind: 'review', id, by: actor, contents: 'C3' }))
  assert.equal(evaluate(r).status, '待核')
})

test('strict decimal counts, exactly ten, missing slots and partial exports remain pending', () => {
  const b = example(),
    s = b.studies[0]
  assert.throws(() => measure(b, '5', baseline.slice(1)))
  for (const text of ['-1', '0.5', '5e2', 'Infinity', '0x02']) assert.throws(() => measure(b, text))
  measure(b, '5', ['', ...baseline.slice(1)])
  assert.equal(decision(s), '待核')
  measure(b, '')
  assert.equal(decision(s), '待核')
  measure(b, '5', baseline, true, ' ')
  assert.equal(decision(s), '待核')
  measure(b, '5', baseline, false)
  assert.equal(decision(s), '待核')
  assert.throws(() => lab(b, { kind: 'retry', id, plan: second }))
  assert.throws(() => lab(b, { kind: 'archive', id, finding: '达标', limits: '未核' }))
})

test('absolute delta uses both middle values, a zero baseline works and passing stops further rounds', () => {
  const b = example(),
    s = b.studies[0],
    r = s.rounds[0]
  assert.deepEqual(evaluate(r), { status: '未达标', current: 4, median: 2.5, minimum: 5, delta: 1.5 })
  measure(b, '5')
  assert.deepEqual(evaluate(r), { status: '达标', current: 5, median: 2.5, minimum: 5, delta: 2.5 })
  assert.throws(() => lab(b, { kind: 'retry', id, plan: second }))
  measure(b, '2', Array(10).fill('0'))
  assert.equal(decision(s), '达标即止')
  lab(b, { kind: 'archive', id, finding: '观察 A', limits: '仅此窗口' })
  assert.throws(() => measure(b, '0'))
  assert.throws(() => lab(b, { kind: 'archive', id, finding: 'B', limits: 'C' }))
  assert.throws(() => lab(b, { kind: 'study', plan: { ...bus, claim: bus.claim + '！' } }))
})

test('the same audience hypothesis and account need new material, variable and medium, not a new title', () => {
  const b = example()
  for (const key of ['variable', 'material', 'medium'] as const)
    assert.throws(() => lab(b, { kind: 'retry', id, plan: { ...second, [key]: bus[key] } }))
  for (const key of ['account', 'claim'] as const)
    assert.throws(() => lab(b, { kind: 'retry', id, plan: { ...second, [key]: 'different' } }))
  retry(b, second, '6')
  assert.equal(decision(b.studies[0]), '达标即止')
  assert.deepEqual(evaluate(b.studies[0].rounds[1]), {
    status: '达标',
    current: 6,
    median: 2.5,
    minimum: 5,
    delta: 3.5
  })
  assert.throws(() => lab(b, { kind: 'retry', id, plan: third }))
})

test('three zeroes, some feedback and missing evidence have different outcomes. No round four', () => {
  const b = example(),
    s = b.studies[0]
  measure(b, '0')
  retry(b, second, '0')
  retry(b, third, '0')
  assert.equal(decision(s), '三轮为零，止损')
  measure(b, '0', baseline, false)
  assert.equal(decision(s), '待核')
  measure(b, '1')
  assert.equal(decision(s), '三轮已满，有反馈但未达标')
  assert.throws(() =>
    lab(b, { kind: 'retry', id, plan: { ...third, medium: '绘本', material: 'A', variable: 'B' } })
  )
  assert.equal(s.rounds.length, 3)
})

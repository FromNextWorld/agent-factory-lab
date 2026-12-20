import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { apply, blank, ordered, reconcile } from './groups'
import { change, initial } from './layout-store'
import { directoryFor, editPeer } from './peers'
import { day, localDay, weekAt, weekly, type Arrival } from './weekly'
import { membershipStore, nextMonth, status, type Details } from './memberships'
import { quotaPace, type Sample } from './quota-pace'
import { emptyTeam, practiceTeam, updateTeam } from './team'
import { empty } from './model'
import * as main from './worker'

const monday = Date.parse('2028-02-28T00:00:00+08:00')
const now = monday + day
const demo = practiceTeam(now)
const peers = demo.peers
const details: Details = { name: '练习卡', due: '2028-02-29', lead: 3, balance: 12, unit: '格' }
const book = () => membershipStore([], { kind: 'add', data: details }, now)
const sample: Sample = { name: '沙漏', minutes: 300, used: 60, sampledAt: now, resetAt: now + 150 * 60_000 }

test('synthetic desk is separate, contains two groups and five incoming events', () => {
  const team = emptyTeam()
  assert.equal(team.peers.length, 0)
  assert.equal(demo.state.layout.groups.length, 2)
  assert.equal(demo.memberships.length, 1)
  assert.deepEqual(demo.state.layout.parents, { p2: 'p1' })
  const { counts } = weekly(peers, demo.arrivals, now)
  assert.deepEqual(counts.p1, {
    total: 3, human: 2, robot: 1, partial: false, breakdown: { dispatch: 1, question: 0, handoff: 0 }
  })
  assert.equal(counts.p2.robot, 2)
  assert.equal(counts.p3.total, 0)
})

test('reject duplicate names after normalization and malformed peer identities', () => {
  const rows = editPeer([], { kind: 'add', name: 'Square' })
  assert.throws(() => editPeer(rows, { kind: 'add', name: ' ＳQUARE ' }))
  assert.throws(() => directoryFor([...rows, ...rows]))
  assert.throws(() => directoryFor([{ ...rows[0], id: 'invalid' }]))
  assert.equal(editPeer(rows, { kind: 'rename', id: 'p1', name: 'Circle' })[0].id, 'p1')
})

test('paused peers keep their place and counts but cannot receive new events', () => {
  const pause = { kind: 'pause', id: 'p1', paused: true } as const
  const next = updateTeam(demo, { kind: 'peer', edit: pause }, now)
  assert.equal(directoryFor(next.peers).paused.length, 1)
  assert.throws(() => updateTeam(next, { kind: 'arrive', id: 'z', recipient: 'p1', category: 'human' }, now))
  const back = updateTeam(next, { kind: 'peer', edit: { ...pause, paused: false } }, now)
  assert.deepEqual(back, demo)
})

test('reconcile fills missing members and drops stale, repeated and cyclic references', () => {
  const layout = blank()
  layout.groups[0].ids = ['p1', 'p1', 'p4', 'p2']
  layout.parents = { p1: 'p2', p2: 'p1', p3: 'p4' }
  layout.pins = ['p4', 'p2', 'p2']
  layout.aliases = { p4: 'Y' }
  const clean = reconcile(layout, peers)
  assert.deepEqual(clean.groups[0].ids, ['p1', 'p2', 'p3'])
  assert.deepEqual(clean.parents, { p1: 'p2' })
  assert.deepEqual(clean.aliases, {})
  assert.deepEqual(clean.pins, ['p2'])
})

test('moving the lead carries children, moving a child detaches it, inbox survives deletion', () => {
  const move = (id: string) => apply(demo.state.layout, { kind: 'move', id, group: 'inbox' }, peers, 5)
  const next = move('p1')
  assert.deepEqual(next.groups[1].ids, ['p3', 'p1', 'p2'])
  assert.deepEqual(move('p2').parents, {})
  const pinned = apply(next, { kind: 'pin', id: 'p1' }, peers, 6)
  assert.deepEqual(ordered(pinned.groups[1], pinned), ['p1', 'p2', 'p3'])
  assert.throws(() => apply(next, { kind: 'pair', id: 'p1', parent: 'p2' }, peers, 6))
  assert.throws(() => apply(next, { kind: 'pin', id: 'p2' }, peers, 6))
  assert.throws(() => apply(next, { kind: 'delete', group: 'inbox' }, peers, 6))
  const removed = apply(demo.state.layout, { kind: 'delete', group: 'g1' }, peers, 6)
  assert.equal(removed.groups[0].ids.length, 3)
  assert.deepEqual(demo.state.layout.groups[0].ids, ['p1', 'p2'])
})

test('layout revisions reject stale writes, bound history and preserve new peers on undo', () => {
  let state = initial(peers.slice(0, 2))
  assert.throws(() => change(state, 0, { kind: 'undo' }, peers))
  for (let i = 0; i < 15; i++) state = change(state, i, { kind: 'fold', group: 'inbox' }, peers.slice(0, 2))
  assert.equal(state.history.length, 12)
  assert.throws(() => change(state, 1, { kind: 'undo' }, peers))
  const back = change(state, 15, { kind: 'undo' }, peers)
  assert.equal(back.revision, 16)
  assert.equal(back.layout.groups[0].closed, false)
  assert.equal(back.layout.groups[0].ids.length, 3)
})

test('Monday at UTC+8, half-open week, future date, duplicate and unknown recipient', () => {
  const { start, end } = weekAt(now)
  assert.equal(start, monday)
  assert.equal(end, start + day * 7)
  assert.equal(weekAt(monday - 1).end, monday)
  const event: Arrival = { id: 'a', recipient: 'p1', at: start, kind: 'human' }
  const events = [event, event, { ...event, recipient: 'p2' }, { ...event, id: 'b', at: start - 1 },
    { ...event, recipient: 'p4' }, { ...event, id: 'c', at: end }, { ...event, id: 'd', at: now + 1 }]
  const { counts } = weekly(peers, events, now)
  assert.equal(counts.p1.human, 1)
  assert.equal(counts.p2.human, 1)
  assert.equal(weekly(peers, events, end).counts.p1.total, 1)
  assert.throws(() => weekly(peers, [event, { ...event, kind: 'question' }], now))
})

test('missing coverage stays unknown and a partial count is explicit', () => {
  const unknown = { human: false, robot: true }
  const { counts } = weekly(peers, demo.arrivals, now, { p1: unknown, p3: unknown })
  assert.equal(counts.p1.human, null)
  assert.equal(counts.p1.total, 1)
  assert.equal(counts.p1.partial, true)
  assert.equal(counts.p3.total, null)
})

test('idempotent arrival, conflicting kinds, correction and retention across weeks', () => {
  const first = { kind: 'arrive', id: 'card0', recipient: 'p1', category: 'human' } as const
  assert.equal(updateTeam(demo, first, now), demo)
  assert.throws(() => updateTeam(demo, { ...first, category: 'question' }, now))
  assert.equal(updateTeam(demo, { ...first, kind: 'retract' }, now).arrivals.length, 4)
  assert.equal(updateTeam(demo, first, now + 7 * day).arrivals.length, 1)
})

test('month-end anchor survives leap February and year boundaries', () => {
  const jan = membershipStore([], { kind: 'add', data: { ...details, due: '2028-01-31' } }, monday)
  const renew = { kind: 'renew', id: 'm1' } as const
  const feb = membershipStore(jan, renew, monday)
  assert.equal(feb[0].due, '2028-02-29')
  assert.equal(membershipStore(feb, renew, now)[0].due, '2028-03-31')
  assert.equal(nextMonth('2029-01-31', 31), '2029-02-28')
  assert.equal(nextMonth('2028-12-31', 31), '2029-01-31')
})

test('membership validation rejects rollover dates, invalid lead or missing balance units', () => {
  for (const patch of [{ due: '2028-02-30' }, { due: '2029-02-29' }, { balance: -1 }, { unit: '' },
    { lead: 366 }, { lead: NaN }, { lead: 1.5 }]) {
    assert.throws(() => membershipStore([], { kind: 'add', data: { ...details, ...patch } }, now))
  }
})

test('local midnight, reminder threshold, stage acknowledgment, snooze and archive', () => {
  const rows = book()
  assert.equal(localDay(now - 1), '2028-02-28')
  assert.equal(status(rows[0], now - 3 * day - 1).pending, false)
  assert.equal(status(rows[0], now - 3 * day).pending, true)
  const handled = membershipStore(rows, { kind: 'ack', id: 'm1' }, monday)
  assert.equal(status(handled[0], monday).pending, false)
  assert.equal(status(handled[0], now).pending, true)
  const quiet = membershipStore(rows, { kind: 'snooze', id: 'm1' }, now)
  assert.equal(status(quiet[0], now + day - 1).pending, false)
  assert.equal(status(quiet[0], now + day).pending, true)
  const archived = membershipStore(rows, { kind: 'archive', id: 'm1' }, now)
  assert.equal(status(archived[0], now).pending, false)
  assert.throws(() => membershipStore(archived, { kind: 'renew', id: 'm1' }, now))
  assert.equal(membershipStore(archived, { kind: 'restore', id: 'm1' }, now)[0].archived, false)
})

test('linear pace projects against sample time and separates risk from band boundaries', () => {
  const pace = (used: number) => quotaPace({ ...sample, used }, now)
  assert.equal(pace(60).projected, 120)
  assert.equal(pace(60).runsOutAt, now + 100 * 60_000)
  assert.equal(pace(100).band, '已用尽')
  assert.equal(pace(55).band, '平稳')
  assert.equal(pace(55).risk, true)
  assert.equal(pace(50).risk, false)
  assert.equal(pace(37.5).band, '平稳')
  assert.equal(pace(37).band, '偏慢')
  assert.equal(quotaPace(sample, now + 5000).projected, 120)
})

test('just opened, expired, yesterday, future and invalid quota inputs', () => {
  const week = { ...sample, minutes: 10080, resetAt: now + 7 * day } as const
  assert.equal(quotaPace(week, now).projected, null)
  assert.equal(quotaPace(week, now).short, true)
  assert.equal(quotaPace(week, now + day).reason, '非今日采样')
  assert.equal(quotaPace(sample, sample.resetAt).reason, '已重置')
  assert.throws(() => quotaPace(sample, now - 1))
  for (const used of [-1, 101, Infinity, NaN]) assert.throws(() => quotaPace({ ...sample, used }, now))
  assert.throws(() => quotaPace({ ...sample, resetAt: week.resetAt }, now))
})

test('only the latest manual sample survives for each name and window', () => {
  const action = { kind: 'sample', name: '沙漏', minutes: 300, used: 10, remaining: 200 } as const
  const first = updateTeam(emptyTeam(), action, now)
  const second = updateTeam(first, { ...action, used: 20 }, now)
  assert.equal(second.samples.length, 1)
  assert.equal(second.samples[0].used, 20)
  assert.equal(updateTeam(second, { ...action, kind: 'forget' }, now).samples.length, 0)
  assert.throws(() => updateTeam(first, { ...action, remaining: 301 }, now))
})

test('worker upgrades an old desk on write, isolates practice and rejects competing edits', async () => {
  const host = mockHost({ capabilities: ['storage:own'], storage: { 'desk.v1': JSON.parse(JSON.stringify(empty())) } })
  const w = await mountWorker(main, { host })
  try {
    const save = () => w.request('desk.write', { demo: false, revision: 0, change: {
      area: 'team', action: { kind: 'peer', edit: { kind: 'add', name: 'Circle' } }
    } })
    const race = await Promise.allSettled([save(), save()])
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal((await w.request('desk.read', { demo: false })).team?.peers.length, 1)
    assert.equal((await w.request('desk.read', { demo: true })).team?.peers.length, 3)
    assert.equal(host.callsOf('agent.launch').length, 0)
  } finally {
    await w.deactivate()
  }
})

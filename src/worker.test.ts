import { assert, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import * as main from './worker'
import { bus, example } from './example'
import type { Board } from './model'
import type { Change } from './protocol'

// Explicit grants exercise optional host integration in a test double only.
const grants = () => ['storage:own', 'workspace:read', 'agent:launch']
const workspace = {
  id: 'one',
  kind: 'worktree',
  hostId: 'local',
  name: 'One',
  path: '/one',
  branch: 'feature'
}
const list = {
  workspaces: [workspace, { ...workspace, id: 'ssh', hostId: 'ssh:remote' }],
  truncated: false
}
const results = { 'workspace.list': list, 'agent.launch': { terminalId: 'simulated' } }
const brief = { goal: '演练', scope: '不改文件', criteria: '可读', prerequisite: '' }
const create: Change = { area: 'factory', action: { kind: 'new', brief } }
const proposal: Change = { area: 'lab', action: { kind: 'study', plan: bus } }
const approval: Change = {
  area: 'lab',
  action: { kind: 'approve', id: 'H1', version: 'H1 / T1 / v1', by: '示例' }
}
const produce: Change = { area: 'lab', action: { kind: 'produce', id: 'H1', version: 'H1 / T1 / v1' } }
const claim: Change = { area: 'factory', action: { kind: 'claim', id: 'W1', owner: '制作' } }
const target = { demo: false, id: 'W1', revision: 1, agent: 'codex', workspaceId: 'one' }
const write = (w: TestWorker, revision: number, change: Change) =>
  w.request('desk.write', { demo: false, revision, change })
const read = (w: TestWorker) => w.request('desk.read', { demo: false })
function storage(board: Board) {
  return { 'desk.v1': JSON.parse(JSON.stringify(board)) }
}

test('competing requests see one revision at a time. A restart preserves the only child and owner', async () => {
  const host = mockHost()
  const w = await mountWorker(main, { host })
  await write(w, 0, proposal)
  await write(w, 1, approval)
  const race = await Promise.allSettled([write(w, 2, produce), write(w, 2, produce)])
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
  const claims = await Promise.allSettled([write(w, 3, claim), write(w, 3, claim)])
  assert.equal(claims.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(host.callsOf('agent.launch').length, 0)
  await w.deactivate()
  const reopened = await mountWorker(main, { host })
  const saved = await read(reopened)
  assert.equal(saved.revision, 4)
  assert.equal(saved.studies[0].rounds[0].job, 'W1')
  assert.equal(saved.orders.length, 1)
  assert.equal(saved.orders[0].owner, '制作')
  await reopened.deactivate()
})

test('writes fail closed on unreadable or unsupported storage', async () => {
  const host = mockHost({ storage: { 'desk.v1': { schema: 2 } } })
  const w = await mountWorker(main, { host })
  await assert.rejects(write(w, 0, create))
  assert.equal(host.callsOf('storage.set').length, 0)
  await w.deactivate()
})

test('archive commit with a lost readback is recovered by stable id without a second archive', async () => {
  const b = example()
  b.demo = false
  let calls = 0
  let persisted: Board = b
  const host = mockHost({
    results: {
      'storage.get': () => {
        if (++calls === 2) throw hostError('timeout')
        return { value: persisted }
      },
      'storage.set': ({ value }: { value: Board }) => {
        persisted = value
        return { ok: true }
      }
    }
  })
  const w = await mountWorker(main, { host })
  const archive: Change = {
    area: 'lab',
    action: { kind: 'archive', id: 'H1', finding: '观察', limits: '本轮' }
  }
  await assert.rejects(write(w, 0, archive))
  assert.ok((await read(w)).studies[0].archive)
  await assert.rejects(write(w, 0, archive))
  await assert.rejects(write(w, 1, archive))
  assert.equal(host.callsOf('storage.set').length, 1)
  assert.equal(host.callsOf('agent.launch').length, 0)
  await w.deactivate()
})

test('manual desk still works without workspace and launch capabilities', async () => {
  const host = mockHost({ capabilities: ['storage:own'] })
  const w = await mountWorker(main, { host })
  await write(w, 0, create)
  await assert.rejects(w.request('dispatch.targets'))
  await assert.rejects(w.request('dispatch.preview', target))
  assert.equal((await write(w, 1, claim)).board.orders[0].owner, '制作')
  assert.deepEqual(host.callsOf('agent.launch'), [])
  await w.deactivate()
})

test('preview rejects remote targets and unknown agents. Changing target, stale card or absent consent prevents launch', async () => {
  const host = mockHost({ results, capabilities: grants() })
  const w = await mountWorker(main, { host })
  await write(w, 0, create)
  assert.equal((await w.request('dispatch.targets')).targets.length, 1)
  await assert.rejects(w.request('dispatch.preview', { ...target, demo: true }))
  await assert.rejects(w.request('dispatch.preview', { ...target, workspaceId: 'ssh' }))
  await assert.rejects(w.request('dispatch.preview', { ...target, agent: 'unknown' }))
  const { token } = await w.request('dispatch.preview', target)
  await assert.rejects(w.request('dispatch.confirm', { token, confirmed: false }))
  await assert.rejects(w.request('dispatch.confirm', { token: 'invalid', confirmed: true }))
  host.respond('workspace.list', { ...list, workspaces: [{ ...workspace, branch: 'another' }] })
  await assert.rejects(w.request('dispatch.confirm', { token, confirmed: true }))
  const other = await w.request('dispatch.preview', target)
  await write(w, 1, claim)
  await assert.rejects(w.request('dispatch.confirm', { token: other.token, confirmed: true }))
  assert.equal(host.callsOf('agent.launch').length, 0)
  await w.deactivate()
})

test('even parallel confirmations can only dispatch once and after a durable reservation', async () => {
  const host = mockHost({ results, capabilities: grants() })
  const w = await mountWorker(main, { host })
  await write(w, 0, create)
  const { token } = await w.request('dispatch.preview', target)
  const submit = () => w.request('dispatch.confirm', { token, confirmed: true })
  const pair = await Promise.allSettled([submit(), submit()])
  assert.equal(pair.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(host.callsOf('agent.launch').length, 1)
  const writes = host.calls.filter((c) => ['agent.launch', 'storage.set'].includes(c.method))
  assert.deepEqual(
    writes.map((w) => w.method),
    ['storage.set', 'storage.set', 'agent.launch', 'storage.set']
  )
  const reserved = (writes[1].params as { value: Board }).value
  assert.equal(reserved.orders[0].dispatch?.agent, 'codex')
  assert.equal(reserved.orders[0].owner, '')
  await w.deactivate()
  const restored = await mountWorker(main, { host: mockHost({ storage: storage(reserved), results, capabilities: grants() }) })
  await assert.rejects(restored.request('dispatch.preview', { ...target, revision: reserved.revision }))
  await assert.rejects(write(restored, reserved.revision, claim))
  assert.deepEqual(restored.host.callsOf('agent.launch'), [])
  await restored.deactivate()
})

test('no fake owner or automatic retry on a lost launch receipt', async () => {
  const host = mockHost({
    capabilities: grants(),
    results: {
      ...results,
      'agent.launch': () => {
        throw hostError('timeout')
      }
    }
  })
  const w = await mountWorker(main, { host })
  await write(w, 0, create)
  const { token } = await w.request('dispatch.preview', target)
  const { board } = await w.request('dispatch.confirm', { token, confirmed: true })
  assert.equal(board.orders[0].owner, '')
  assert.equal(board.orders[0].dispatch?.terminal, undefined)
  await assert.rejects(w.request('dispatch.confirm', { token, confirmed: true }))
  await assert.rejects(write(w, board.revision, claim))
  await write(w, board.revision, { area: 'factory', action: { kind: 'release', id: 'W1' } })
  await write(w, board.revision + 1, claim)
  assert.equal(host.callsOf('agent.launch').length, 1)
  await w.deactivate()
})

test('default manifest exposes no dispatch and rejects invalid site settings without writes', async () => {
  const host = mockHost()
  const w = await mountWorker(main, { host })
  try {
    assert.equal((await w.request('desk.features')).dispatch, false)
    for (const site of ['invalid', 'https://example.invalid?view=1', 'https://example.invalid#part']) {
      await assert.rejects(write(w, 0, { area: 'settings', site }))
    }
    await assert.rejects(w.request('desk.write', {
      demo: true, revision: 0, change: { area: 'settings', site: 'https://example.invalid' }
    }))
    await assert.rejects(w.request('dispatch.targets'))
    assert.equal(host.callsOf('storage.set').length, 0)
    assert.equal(host.callsOf('workspace.list').length, 0)
    assert.equal(host.callsOf('agent.launch').length, 0)
  } finally {
    await w.deactivate()
  }
})

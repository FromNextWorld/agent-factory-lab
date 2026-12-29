import './isolate.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { linkSync, writeFileSync, symlinkSync, mkdirSync } from 'node:fs'
import { harness, task } from './harness.mjs'
import { database } from '../packages/daemon/store.mjs'
import { queue } from '../packages/daemon/queue.mjs'
import { parseCommand, download, safe } from '../packages/daemon/files.mjs'
import { cleaner, hosts, parseBindHosts } from '../packages/daemon/config.mjs'
import { buildCatalog, catalog } from '../packages/daemon/models.mjs'
import { probe } from '../packages/daemon/probe.mjs'

const [MAIN, LIGHT, HEAVY] = catalog.map(m => m.id)
const setup = async (t, ...args) => { const h = await harness(...args); t.after(h.close); return h }

test('默认仅监听 127.0.0.1，并可通过 FACTORY_BIND_HOSTS 扩展', () => {
  assert.deepEqual(hosts, ['127.0.0.1'])
  assert.deepEqual(parseBindHosts(''), ['127.0.0.1'])
  assert.deepEqual(parseBindHosts('127.0.0.1, 100.64.0.1'), ['127.0.0.1', '100.64.0.1'])
  assert.throws(() => parseBindHosts('127.0.0.1,not-an-ip'))
})

test('三档模型支持通过环境变量自定义 ID', () => {
  const custom = buildCatalog({
    FACTORY_MODEL_MAIN: 'custom-main-1',
    FACTORY_MODEL_LIGHT: 'custom-light-1',
    FACTORY_MODEL_HEAVY: 'custom-heavy-1',
    FACTORY_OPENAI_BASE_URL: 'https://api.example.invalid/v1/'
  }, {})
  assert.equal(custom.baseUrl, 'https://api.example.invalid/v1')
  assert.deepEqual(custom.catalog.map(m => m.id), ['custom-main-1', 'custom-light-1', 'custom-heavy-1'])
})

test('精确列表匹配、缺凭据和列表限流均不触发推理', async t => {
  const h = await setup(t)
  let n = 0
  const result = await probe(h.cfg, async (url, opts) => {
    assert.equal(url, 'https://api.openai.com/v1/models')
    assert.equal(opts.method, 'GET')
    assert.equal(opts.body, undefined)
    n++
    return Response.json({ data: [{ id: MAIN }, { id: LIGHT + '-other' }, { id: HEAVY }] })
  })
  assert.deepEqual(result.listed, [true, false, true])
  assert.equal((await probe(h.cfg, async () => new Response('', { status: 429 }))).status, 'list_limited')
  h.cfg.keys.openai = ''
  assert.equal((await probe(h.cfg, () => n++)).status, 'missing_key')
  assert.equal(n, 1)
  assert.equal(h.hits.length, 0)
})

test('主仓命中、SQLite 事件、验收门禁、下载与审批闭环', async t => {
  const h = await setup(t), x = await h.doTask()
  assert.deepEqual(h.hits, ['openai/' + MAIN])
  assert.equal(x.status, 'needs_review')
  assert.equal(x.verify_exit_code, 0)
  assert.equal(x.tokens, 7)
  assert.equal(download(h.dir, h.store, x.id, 'result.txt').toString(), '本地模拟成品')
  assert.ok(h.store.events(x.id, 2).every(e => e.seq > 2))
  assert.ok(h.q.action(x.id, 'approve'))
  assert.equal(h.store.get(x.id).status, 'done')
  assert.equal(h.q.action(x.id, 'reject'), false)
})

test('429 自动降级轻量并持久保存 5 小时冷却', async t => {
  const h = await setup(t, [429, 200])
  assert.equal((await h.doTask()).model_used, LIGHT)
  const s = database(h.dir)
  try {
    assert.ok(s.health(h.hits[0]).cooldown_until > Date.now())
    const id = s.create(task)
    await queue(h.dir, s, h.cfg, h.launch).kick()
    assert.equal(s.get(id).model_used, LIGHT)
    assert.equal(h.hits.length, 3)
    assert.equal(s.health('openai/' + LIGHT).today, 2)
  } finally { s.db.close() }
})

test('自动降级与显式档位隔离（heavy 仅限手动）', async t => {
  const h = await setup(t, [503, 200, 404, 429, 200])
  assert.equal((await h.doTask()).model_used, LIGHT)
  assert.equal((await h.doTask({ tier: 'main' })).status, 'failed')
  assert.equal((await h.doTask({ tier: 'light' })).status, 'failed')
  assert.equal((await h.doTask({ tier: 'heavy' })).model_used, HEAVY)
  assert.deepEqual(h.hits, ['openai/' + MAIN, 'openai/' + LIGHT, 'openai/' + MAIN, 'openai/' + LIGHT, 'openai/' + HEAVY])
})

test('未知档位拒绝消费，旧版 openai-first 兼容主力', async t => {
  const h = await setup(t)
  const old = await h.doTask({ tier: 'retired' })
  assert.equal(old.status, 'failed')
  assert.equal(h.hits.length, 0)
  assert.equal((await h.doTask({ tier: 'openai-first' })).model_used, MAIN)
})

test('缺凭据拦截且不触发调用', async t => {
  const h = await setup(t, [], {})
  assert.equal((await h.doTask()).status, 'failed')
  assert.ok((await h.q.granary()).pools.every(p => p.status === 'missing_key'))
  assert.equal(h.hits.length, 0)
})

test('非零验收退出码直接失败且不可批准，打回转失败', async t => {
  const h = await setup(t)
  const x = await h.doTask({ verify_cmd: 'exit 7' })
  assert.equal(x.verify_exit_code, 7)
  assert.equal(x.status, 'failed')
  assert.ok(!h.q.action(x.id, 'approve'))
  const y = await h.doTask()
  assert.ok(h.q.action(y.id, 'reject'))
  assert.equal(h.store.get(y.id).status, 'failed')
})

test('排队取消、运行取消与崩溃中断恢复', async t => {
  const h = await setup(t)
  const a = h.store.create(task), b = h.store.create(task), c = h.store.create(task)
  h.store.change(a, { status: 'running' })
  h.store.recover()
  assert.equal(h.store.get(a).status, 'failed')
  const run = h.q.kick()
  assert.ok(h.q.action(c, 'cancel'))
  assert.ok(h.q.action(b, 'cancel'))
  await run
  assert.equal(h.store.get(b).status, 'cancelled')
  assert.equal(h.store.get(c).status, 'cancelled')
})

test('拒绝路径穿越、硬链接、目录联接与命令注入', async t => {
  const h = await setup(t)
  for (const s of ['../a', 'C:/Windows', 'a:b', 'a\\b', 'CON', 'a/.pi']) assert.throws(() => safe(h.dir, s))
  for (const s of ['cat ../a', 'ls; echo', 'echo $HOME', 'test -s $(whoami)', 'node --eval 1']) assert.throws(() => parseCommand(s, h.dir))
  writeFileSync(join(h.dir, 'a'), 'test')
  linkSync(join(h.dir, 'a'), join(h.dir, 'b'))
  assert.throws(() => safe(h.dir, 'b'))
  mkdirSync(join(h.dir, 'folder'))
  symlinkSync(join(h.dir, 'folder'), join(h.dir, 'j'), 'junction')
  assert.throws(() => safe(h.dir, 'j/file'))
})

test('独立同源策略：拒绝跨站 Origin、非法 Host 与缺失提交头', async t => {
  const h = await setup(t)
  const post = headers => fetch(h.base + '/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(task) })
  assert.equal((await post({})).status, 403)
  assert.equal((await post({ 'X-Factory': '1', Origin: 'https://untrusted.invalid' })).status, 403)
  assert.equal((await fetch(h.base + '/api/health', { headers: { Origin: 'null' } })).status, 403)
  const { get } = await import('node:http')
  const code = await new Promise(resolve => get(h.base + '/api/tasks', { headers: { Host: 'untrusted.invalid' } }, r => { r.resume(); resolve(r.statusCode) }))
  assert.equal(code, 403)
})

test('仅登记产物可下载且篡改校验失效', async t => {
  const h = await setup(t), x = await h.doTask()
  const u = h.base + '/api/tasks/' + x.id + '/artifacts/'
  assert.equal((await fetch(u + '..%2Fresult.txt')).status, 404)
  assert.equal((await fetch(u + 'other.txt')).status, 404)
  const r = await fetch(u + 'result.txt')
  assert.match(r.headers.get('content-disposition'), /attachment/)
  assert.match(r.headers.get('content-security-policy'), /sandbox/)
  writeFileSync(join(h.dir, 'artifacts', x.id, 'result.txt'), 'changed')
  assert.equal((await fetch(u + 'result.txt')).status, 404)
})

test('凭据脱敏且密钥存在不冒充模型就绪', async t => {
  const h = await setup(t)
  assert.equal(cleaner(h.cfg)('local-one'), '[已隐藏]')
  assert.ok((await h.q.granary()).pools.every(p => p.status !== 'ready'))
})

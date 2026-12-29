// Isolated test harness: temp SQLite DB + random loopback port + mock Pi RPC + mock upstream API.
import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { database } from '../packages/daemon/store.mjs'
import { queue } from '../packages/daemon/queue.mjs'
import { handler } from '../packages/daemon/server.mjs'
import { catalog, modelNames } from '../packages/daemon/models.mjs'
import { quotaService } from '../packages/daemon/quota.mjs'
import { recentWorkService } from '../packages/daemon/recent.mjs'
import { jobService } from '../packages/daemon/job-runner.mjs'
import { analytics } from '../packages/daemon/analytics.mjs'
import { createVideoScoreService } from '../packages/daemon/video-score.mjs'

const mock = fileURLToPath(new URL('./mock-rpc.mjs', import.meta.url))
export const task = { title: '测试任务', prompt: '生成本地模拟成品', cwd: 'work', tier: 'auto', verify_cmd: 'test -s result.txt' }

export async function harness(statuses = [200], keys = { openai: 'local-one' }) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-factory-'))
  const store = database(dir)
  const hits = []
  let idx = 0

  const mockApi = http.createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    let body = {}
    try { body = JSON.parse(raw || '{}') } catch {}
    if (body.provider && body.id) hits.push(body.provider + '/' + body.id)
    const code = statuses[Math.min(idx++, statuses.length - 1)] ?? 200
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end(code === 429 ? 'rate limit' : code === 200 ? 'ok' : 'error')
  })
  await new Promise(ok => mockApi.listen(0, '127.0.0.1', ok))
  const mockBase = `http://127.0.0.1:${mockApi.address().port}`

  const cfg = {
    keys,
    models: { openai: modelNames },
    proxy: '',
    listFetch: async () => Response.json({ data: catalog.map(m => ({ id: m.id })) })
  }

  const launch = ({ provider, model, cwd }) => spawn(process.execPath, [mock, mockBase, provider, model], {
    cwd,
    windowsHide: true
  })

  const q = queue(dir, store, cfg, launch)
  const hub = quotaService(dir, store, cfg, { isolated: true })
  const recent = recentWorkService(store, cfg, { isolated: true })
  const jobs = jobService(dir, store, cfg, { isolated: true })
  const data = analytics(dir, store, cfg)
  const videoScores = createVideoScoreService(dir, { cfg, data })

  let listenPort = 0
  let serveFn = null
  const server = http.createServer((req, res) => serveFn(req, res))
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  listenPort = server.address().port
  serveFn = handler(dir, store, q, cfg, listenPort, hub, recent, jobs, data, videoScores, ['127.0.0.1'])
  const base = `http://127.0.0.1:${listenPort}`

  async function doTask(overrides = {}) {
    const id = store.create({ ...task, ...overrides })
    await q.kick()
    return store.detail(id)
  }

  async function close() {
    await Promise.all([
      new Promise(ok => server.close(ok)),
      new Promise(ok => mockApi.close(ok))
    ])
    try { store.db.close() } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }

  return { dir, store, cfg, q, hub, recent, jobs, data, videoScores, hits, launch, base, port: listenPort, doTask, close }
}

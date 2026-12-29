import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { config, hosts, port, root, proxyOK } from '../packages/daemon/config.mjs'
import { rpc } from '../packages/daemon/pi.mjs'
import { catalog } from '../packages/daemon/models.mjs'
import { probe } from '../packages/daemon/probe.mjs'

const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 24 || (major === 24 && minor < 11)) {
  throw Error('需要 Node >= 24.11.0，当前为 ' + process.version)
}

const dataBase = process.env.FACTORY_DATA_BASE || root
const cfg = config()
console.log('Node', process.version, 'SQLite', typeof DatabaseSync === 'function')
console.log('代理', cfg.proxy ? (await proxyOK(cfg.proxy) ? '可连接' : '不可达') : '直连')

const dir = join(dataBase, 'data', 'doctor')
mkdirSync(dir, { recursive: true })

const list = await probe(cfg)
console.log('模型列表 GET', list.status)

for (const [i, { id: model, tier }] of catalog.entries()) {
  const check = await rpc({
    provider: 'openai',
    tier,
    model,
    cfg: { keys: {}, proxy: cfg.proxy },
    cwd: dir,
    home: join(dir, model),
    checkOnly: true
  })
  console.log(tier, model, list.listed[i] === true ? 'listed' : list.listed[i] === false ? 'not_listed' : 'unknown', 'Pi RPC', check.status)
  if (check.status !== 'configured') process.exitCode = 1
}

if (!process.argv.includes('--no-health')) {
  for (const host of hosts) {
    try {
      const r = await fetch('http://' + host + ':' + port + '/api/health', { signal: AbortSignal.timeout(4000) })
      const data = await r.json()
      if (!data.ok) throw Error('health not ok')
      console.log(host, port, r.status, 'v' + data.version, ...data.pools.map(p => p.status))
    } catch {
      console.log(host, port, '未连接')
      process.exitCode = 1
    }
  }
}

import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { computeCostMetrics } from './cost.mjs'

export function database(root) {
  mkdirSync(join(root, 'data'), { recursive: true })
  const db = new DatabaseSync(join(root, 'data', 'factory.db'))
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; ' +
    'CREATE TABLE IF NOT EXISTS tasks(' +
      'id TEXT PRIMARY KEY,title TEXT,prompt TEXT,cwd TEXT,tier TEXT,status TEXT,provider_used TEXT,model_used TEXT,' +
      'verify_cmd TEXT,verify_exit_code INTEGER,tokens INTEGER DEFAULT 0,created_at INTEGER,started_at INTEGER,ended_at INTEGER,' +
      "summary TEXT DEFAULT '',kind TEXT DEFAULT 'task');" +
    'CREATE TABLE IF NOT EXISTS task_events(task_id TEXT,seq INTEGER,ts INTEGER,type TEXT,message TEXT,PRIMARY KEY(task_id,seq));' +
    'CREATE TABLE IF NOT EXISTS artifacts(task_id TEXT,filename TEXT,size INTEGER,sha256 TEXT,PRIMARY KEY(task_id,filename));' +
    'CREATE TABLE IF NOT EXISTS quota_health(model TEXT PRIMARY KEY,status TEXT,calls INTEGER,day TEXT,today INTEGER,cooldown_until INTEGER,checked_at INTEGER)'
  )
  const cols = new Set(db.prepare('PRAGMA table_info(tasks)').all().map(c => c.name))
  for (const [name, def] of [
    ['input_tokens', 'INTEGER DEFAULT 0'],
    ['output_tokens', 'INTEGER DEFAULT 0'],
    ['cache_read_tokens', 'INTEGER DEFAULT 0'],
    ['cost_usd', 'REAL DEFAULT 0'],
    ['cost_source', "TEXT DEFAULT ''"]
  ]) {
    if (!cols.has(name)) db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${def}`)
  }
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const get = id => db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
  const files = id => all('SELECT filename,size,sha256 FROM artifacts WHERE task_id=?', id)
  const events = (id, after = 0) => all('SELECT seq,ts,type,message FROM task_events WHERE task_id=? AND seq>? ORDER BY seq LIMIT 200', id, after)

  function event(id, type, message) {
    run('INSERT INTO task_events SELECT ?,coalesce(max(seq),0)+1,?,?,? FROM task_events WHERE task_id=?', id, Date.now(), type, String(message).slice(0, 4096), id)
  }

  function change(id, fields) {
    run('UPDATE tasks SET ' + Object.keys(fields).map(k => k + '=?').join(',') + ' WHERE id=?', ...Object.values(fields), id)
    if (fields.status) event(id, 'status', fields.status)
  }

  function create({ title, prompt, cwd, tier, verify_cmd }, kind = 'task') {
    const id = randomUUID()
    const status = kind === 'task' ? 'queued' : 'done'
    run(
      'INSERT INTO tasks(id,title,prompt,cwd,tier,verify_cmd,status,kind,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      id, title, prompt, cwd, tier, verify_cmd, status, kind, Date.now()
    )
    event(id, 'status', status)
    return id
  }

  const detail = id => {
    const row = get(id)
    if (!row) return undefined
    return {
      ...row,
      ...computeCostMetrics(row),
      artifacts: files(id),
      route: all("SELECT ts,message FROM task_events WHERE task_id=? AND type='route' ORDER BY seq", id)
    }
  }

  const list = () => all('SELECT id FROM tasks ORDER BY created_at DESC,rowid DESC').map(({ id }) => detail(id))
  const next = () => db.prepare("SELECT * FROM tasks WHERE status='queued' ORDER BY rowid LIMIT 1").get()

  function recover() {
    for (const { id } of all("SELECT id FROM tasks WHERE status='running'")) {
      change(id, { status: 'failed', summary: '服务中断，未自动重复执行', ended_at: Date.now() })
    }
  }

  const day = () => new Date(Date.now() + 28800000).toISOString().slice(0, 10)

  function health(model) {
    const row = db.prepare('SELECT * FROM quota_health WHERE model=?').get(model)
    return { model, status: 'unchecked', calls: 0, cooldown_until: 0, ...row, today: row?.day === day() ? row.today : 0 }
  }

  function record(model, status, delta = 0, until = 0, today = delta) {
    const h = health(model)
    run('INSERT OR REPLACE INTO quota_health VALUES(?,?,?,?,?,?,?)', model, status, h.calls + delta, day(), h.today + today, until, Date.now())
  }

  return { db, run, get, files, events, event, change, create, detail, list, next, recover, health, record }
}

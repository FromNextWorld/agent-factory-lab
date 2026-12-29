import { randomUUID } from 'node:crypto'

const DAY = 86400000
const alive = pid => {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

export function jobStore(store) {
  const { db } = store
  db.exec(
    'CREATE TABLE IF NOT EXISTS job_runs(run_id TEXT PRIMARY KEY,job_id TEXT,machine TEXT,trigger TEXT,slot INTEGER,status TEXT,' +
      'started_at INTEGER,ended_at INTEGER,calls INTEGER DEFAULT 0,input_tokens INTEGER DEFAULT 0,output_tokens INTEGER DEFAULT 0,' +
      "cache_read_tokens INTEGER DEFAULT 0,tokens INTEGER DEFAULT 0,cost_usd REAL DEFAULT 0,summary TEXT DEFAULT '',reason TEXT DEFAULT '',sent INTEGER DEFAULT 1,model_used TEXT DEFAULT '',provider_used TEXT DEFAULT '',cost_source TEXT DEFAULT '');" +
    'CREATE INDEX IF NOT EXISTS job_runs_recent ON job_runs(job_id,machine,started_at);' +
    'CREATE TABLE IF NOT EXISTS job_slots(job_id TEXT,machine TEXT,slot INTEGER,PRIMARY KEY(job_id,machine,slot));' +
    'CREATE TABLE IF NOT EXISTS job_locks(job_id TEXT,machine TEXT,run_id TEXT,pid INTEGER,expires INTEGER,PRIMARY KEY(job_id,machine))'
  )
  const run = (sql, ...p) => db.prepare(sql).run(...p)
  const one = (sql, ...p) => db.prepare(sql).get(...p)
  const all = (sql, ...p) => db.prepare(sql).all(...p)

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try { const value = fn(); db.exec('COMMIT'); return value }
    catch (e) { db.exec('ROLLBACK'); throw e }
  }

  const sent = machine => machine === 'local' ? 1 : 0
  function insert(row) {
    const keys = Object.keys(row)
    return run('INSERT OR IGNORE INTO job_runs(' + keys.join(',') + ') VALUES(' + keys.map(() => '?').join(',') + ')', ...Object.values(row)).changes === 1
  }
  function release(lock, now) {
    run("UPDATE job_runs SET status='failed',reason='运行器中断，未拿到结果',ended_at=? WHERE run_id=? AND status='running'", now, lock.run_id)
    run('DELETE FROM job_locks WHERE run_id=?', lock.run_id)
  }
  const stale = (lock, now) => lock.expires <= now || !alive(lock.pid)
  function reap(now = Date.now()) {
    transaction(() => {
      for (const lock of all('SELECT * FROM job_locks')) if (stale(lock, now)) release(lock, now)
      run('DELETE FROM job_slots WHERE slot<?', now - 30 * DAY)
      run("DELETE FROM job_runs WHERE started_at<? AND sent=1 AND status<>'running'", now - 90 * DAY)
    })
  }
  const claimed = (job, machine, slot) => !!one('SELECT 1 FROM job_slots WHERE job_id=? AND machine=? AND slot=?', job, machine, slot)
  const busy = machine => !!one('SELECT 1 FROM job_locks WHERE machine=?', machine)
  function claim({ job, machine, slot = null, trigger, timeout_sec, now = Date.now(), pid = process.pid }) {
    return transaction(() => {
      const lock = one('SELECT * FROM job_locks WHERE job_id=? AND machine=?', job, machine)
      if (lock && stale(lock, now)) release(lock, now)
      if (slot !== null && !run('INSERT OR IGNORE INTO job_slots VALUES(?,?,?)', job, machine, slot).changes) return { skipped: 'done' }
      const row = { run_id: randomUUID(), job_id: job, machine, trigger, slot, started_at: now }
      if (lock && !stale(lock, now)) {
        if (slot !== null) insert({ ...row, status: 'skipped', ended_at: now, reason: '上一次还在运行，本次跳过', sent: sent(machine) })
        return { skipped: 'busy' }
      }
      insert({ ...row, status: 'running', sent: sent(machine) })
      run('INSERT INTO job_locks VALUES(?,?,?,?,?)', job, machine, row.run_id, pid, now + timeout_sec * 1000 + 120000)
      return { run_id: row.run_id }
    })
  }
  function update(run_id, fields) {
    const keys = Object.keys(fields)
    run('UPDATE job_runs SET ' + keys.map(k => k + '=?').join(',') + ' WHERE run_id=?', ...Object.values(fields), run_id)
  }
  function finish(run_id, fields) {
    transaction(() => {
      update(run_id, fields)
      run('DELETE FROM job_locks WHERE run_id=?', run_id)
    })
  }
  const get = run_id => one('SELECT * FROM job_runs WHERE run_id=?', run_id)
  const recent = (job, machine, limit = 10) => all('SELECT * FROM job_runs WHERE job_id=? AND machine=? ORDER BY started_at DESC,rowid DESC LIMIT ?', job, machine, limit)
  const latest = (job, machine) => one("SELECT * FROM job_runs WHERE job_id=? AND machine=? AND status<>'skipped' ORDER BY started_at DESC,rowid DESC LIMIT 1", job, machine)
  const lastActivity = (job, machine) => one('SELECT max(max(started_at,coalesce(slot,0))) AS at FROM job_runs WHERE job_id=? AND machine=?', job, machine).at
  const spent = (start, end) => one('SELECT coalesce(sum(cost_usd),0) AS usd FROM job_runs WHERE started_at>=? AND started_at<?', start, end).usd
  return { reap, claim, claimed, busy, update, finish, insert, get, recent, latest, lastActivity, spent }
}

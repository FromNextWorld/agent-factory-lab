import { execFile, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { estimateTaskCostUsd, evaluateWindowPace, shanghaiMonthBounds } from './pace.mjs'
import { jobStore } from './job-store.mjs'
import { sanitizeText } from './sanitize.mjs'
import { buildCreditsView, buildQuotaSummary, sanitizeGeminiApiDaily, updateCredit as updateCreditLedger } from './credits.mjs'

const execFileAsync = promisify(execFile)
const API_GRANT_USD = 200
const REFRESH_INTERVAL_MS = 30 * 60 * 1000
const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000
const HOLD_TTL_MS = 24 * 3600 * 1000
const HOLD_NOTE = '已暂停自动探测（受限保护，24 小时后复查）'

const ALLOWED_TASK_STATUSES = new Set([
  'planned', 'working', 'waiting', 'needs_you', 'needs_review',
  'queued', 'running', 'done', 'failed', 'canceled', 'cancelled'
])

function toEpochMs(value) {
  if (value == null) return null
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function emptyWindow(id, label, windowMinutes) {
  return { id, label, windowMinutes, usedPct: null, resetAt: null, windowStartAt: null, observedAt: null, detail: '', inherited: false }
}

function normalizeWindowInput(raw, fallbackId, fallbackLabel, fallbackMinutes, nowMs = Date.now()) {
  if (!raw || typeof raw !== 'object') return emptyWindow(fallbackId, fallbackLabel, fallbackMinutes)
  const id = fallbackId || sanitizeText(raw.id || 'window', 24)
  const label = fallbackLabel || sanitizeText(raw.label || id, 32)
  const windowMinutes = Number.isFinite(raw.windowMinutes) && raw.windowMinutes > 0 ? Math.round(raw.windowMinutes) : fallbackMinutes
  const resetAt = toEpochMs(raw.resetAt)
  const windowStartAt = toEpochMs(raw.windowStartAt)
  const observedAt = toEpochMs(raw.observedAt)
  const usedRaw = raw.usedPct
  const expired = resetAt != null && resetAt <= nowMs
  const usedPct = !expired && usedRaw != null && Number.isFinite(Number(usedRaw))
    ? Math.max(0, Number(Number(usedRaw).toFixed(1)))
    : null
  return {
    id, label, windowMinutes, usedPct,
    resetAt: expired ? null : resetAt,
    windowStartAt: expired ? null : windowStartAt,
    observedAt,
    detail: sanitizeText(raw.detail || '', 80),
    inherited: Boolean(raw.inherited)
  }
}

function windowIdFromMinutes(mins) {
  if (Number.isFinite(mins) && mins <= 360) return { id: '5h', label: '5h 窗口', windowMinutes: Math.round(mins) }
  return { id: 'weekly', label: '周额度', windowMinutes: Number.isFinite(mins) && mins > 0 ? Math.round(mins) : 10080 }
}

function parseSeriesPoint(entry, id, label, defaultMinutes, nowMs) {
  const windowMinutes = Number.isFinite(entry?.windowMinutes) && entry.windowMinutes > 0 ? Math.round(entry.windowMinutes) : defaultMinutes
  const points = Array.isArray(entry?.points) ? entry.points : []
  if (!points.length) return emptyWindow(id, label, windowMinutes)
  let latest = null
  for (const pt of points) {
    if (!Array.isArray(pt) || pt.length < 2) continue
    const ts = toEpochMs(pt[0]), used = Number(pt[1])
    if (!Number.isFinite(used)) continue
    const resetAt = pt.length >= 3 ? toEpochMs(pt[2]) : null
    if (!latest || (ts || 0) >= (latest.observedAt || 0)) latest = { observedAt: ts, usedPct: used, resetAt }
  }
  if (!latest) return emptyWindow(id, label, windowMinutes)
  if (latest.resetAt != null && latest.resetAt <= nowMs) return { ...emptyWindow(id, label, windowMinutes), observedAt: latest.observedAt }
  return {
    id, label, windowMinutes,
    usedPct: Math.max(0, Number(latest.usedPct.toFixed(1))),
    resetAt: latest.resetAt, windowStartAt: null, observedAt: latest.observedAt, detail: '', inherited: false
  }
}

export function parseOrcaUsageReadings(data, nowMs = Date.now()) {
  const series = data && typeof data === 'object' && data.series && typeof data.series === 'object' ? data.series : {}
  const gemini = []
  if (series['local|antigravity|default|gemini-5h']) gemini.push(parseSeriesPoint(series['local|antigravity|default|gemini-5h'], '5h', '5h 窗口', 300, nowMs))
  if (series['local|antigravity|default|gemini-weekly']) gemini.push(parseSeriesPoint(series['local|antigravity|default|gemini-weekly'], 'weekly', '周额度', 10080, nowMs))

  const codexMap = new Map()
  for (const [key, entry] of Object.entries(series)) {
    const m = /^local\|codex\|[^|]+\|(5h|weekly)$/i.exec(key)
    if (!m) continue
    const id = m[1].toLowerCase() === '5h' ? '5h' : 'weekly'
    const parsed = parseSeriesPoint(entry, id, id === '5h' ? '5h 窗口' : '周额度', id === '5h' ? 300 : 10080, nowMs)
    const prev = codexMap.get(id)
    if (!prev || (parsed.observedAt || 0) >= (prev.observedAt || 0)) codexMap.set(id, parsed)
  }
  const codex = ['5h', 'weekly'].filter(id => codexMap.has(id)).map(id => codexMap.get(id))
  return { gemini, codex }
}

export function parseAgyUsageJson(data, nowMs = Date.now()) {
  const groups = data?.command?.data?.groups
  if (!Array.isArray(groups)) return []
  const byId = new Map()
  for (const g of groups) {
    for (const b of (Array.isArray(g?.buckets) ? g.buckets : [])) {
      if (b?.id !== 'gemini-5h' && b?.id !== 'gemini-weekly') continue
      const rem = Number(b.remaining_fraction)
      if (!Number.isFinite(rem)) continue
      const is5h = b.id === 'gemini-5h' || b.window === '5h'
      const id = is5h ? '5h' : 'weekly', label = is5h ? '5h 窗口' : '周额度', windowMinutes = is5h ? 300 : 10080
      const resetAt = toEpochMs(b.reset_time)
      if (resetAt != null && resetAt <= nowMs) { byId.set(id, emptyWindow(id, label, windowMinutes)); continue }
      byId.set(id, { id, label, windowMinutes, usedPct: Math.max(0, Number(((1 - rem) * 100).toFixed(1))), resetAt, windowStartAt: null, observedAt: nowMs, detail: '', inherited: false })
    }
  }
  return ['5h', 'weekly'].filter(id => byId.has(id)).map(id => byId.get(id))
}

export function parseCodexRateLimits(result, nowMs = Date.now()) {
  const limits = result?.rateLimits || result?.rateLimitsByLimitId?.codex
  if (!limits || typeof limits !== 'object') return []
  const byId = new Map()
  for (const slot of [limits.primary, limits.secondary]) {
    if (!slot || typeof slot !== 'object') continue
    const used = Number(slot.usedPercent)
    if (!Number.isFinite(used)) continue
    const meta = windowIdFromMinutes(Number(slot.windowDurationMins))
    const resetAt = toEpochMs(slot.resetsAt)
    if (resetAt != null && resetAt <= nowMs) { byId.set(meta.id, emptyWindow(meta.id, meta.label, meta.windowMinutes)); continue }
    byId.set(meta.id, { id: meta.id, label: meta.label, windowMinutes: meta.windowMinutes, usedPct: Math.max(0, Number(used.toFixed(1))), resetAt, windowStartAt: null, observedAt: nowMs, detail: '', inherited: false })
  }
  return ['5h', 'weekly'].filter(id => byId.has(id)).map(id => byId.get(id))
}

export function findCodexBinary(env = process.env) {
  if (env.FACTORY_CODEX_BIN && existsSync(env.FACTORY_CODEX_BIN)) return env.FACTORY_CODEX_BIN
  const pathDirs = String(env.PATH || '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean)
  const exeNames = process.platform === 'win32' ? ['codex.exe', 'codex.cmd'] : ['codex']
  for (const dir of pathDirs) {
    for (const name of exeNames) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) return candidate
    }
  }
  if (process.platform === 'win32' && env.LOCALAPPDATA) {
    const binRoot = join(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin')
    if (existsSync(binRoot)) {
      const candidates = []
      try {
        for (const entry of readdirSync(binRoot)) {
          const p = join(binRoot, entry, 'codex.exe')
          if (existsSync(p)) candidates.push({ path: p, mtime: statSync(p).mtimeMs })
        }
      } catch {}
      candidates.sort((a, b) => b.mtime - a.mtime)
      if (candidates.length) return candidates[0].path
    }
  }
  if (process.platform === 'win32' && env.APPDATA) {
    const npmCodex = join(env.APPDATA, 'npm', 'codex.cmd')
    if (existsSync(npmCodex)) return npmCodex
  }
  return null
}

export function readCodexRateLimits({ bin = findCodexBinary(), timeoutMs = 20000, proxy = '' } = {}) {
  if (!bin) return Promise.resolve([])
  return new Promise(resolve => {
    let settled = false, child, rl
    const env = { ...process.env }
    if (proxy && proxy !== 'invalid') {
      env.HTTP_PROXY = env.HTTP_PROXY || proxy
      env.HTTPS_PROXY = env.HTTPS_PROXY || proxy
    }
    const done = windows => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { rl?.close() } catch {}
      try { child?.stdin?.end() } catch {}
      try { child?.kill() } catch {}
      resolve(windows)
    }
    const timer = setTimeout(() => done([]), timeoutMs)
    try {
      child = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, shell: process.platform === 'win32' && /\.cmd$/i.test(bin), env })
    } catch { return done([]) }
    child.on('error', () => done([]))
    child.on('close', () => done([]))
    child.stdin.on('error', () => done([]))
    rl = createInterface({ input: child.stdout })
    rl.on('line', line => {
      if (settled) return
      let msg
      try { msg = JSON.parse(line) } catch { return }
      if (msg.id === 1 && msg.result) {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }) + '\n')
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read', params: {} }) + '\n')
      } else if (msg.id === 2) {
        done(msg.result ? parseCodexRateLimits(msg.result, Date.now()) : [])
      }
    })
    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { clientInfo: { name: 'agent-factory-lab', version: '1.0.0' } }
    }) + '\n')
  })
}

export async function readAgyUsage({ timeoutMs = 15000 } = {}) {
  try {
    const { stdout } = await execFileAsync('agy', ['usage', '--json'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 })
    return parseAgyUsageJson(JSON.parse(stdout), Date.now())
  } catch { return [] }
}

export function ensureHubTables(store) {
  store.db.exec(
    'CREATE TABLE IF NOT EXISTS hub_quota_snapshots(' +
      'source_id TEXT PRIMARY KEY,machine TEXT NOT NULL,provider TEXT NOT NULL,label TEXT NOT NULL,' +
      "status TEXT NOT NULL,note TEXT DEFAULT '',windows_json TEXT NOT NULL,updated_at INTEGER NOT NULL,last_sync_at INTEGER NOT NULL);" +
    'CREATE TABLE IF NOT EXISTS hub_remote_tasks(' +
      'source TEXT NOT NULL,task_key TEXT NOT NULL,title TEXT NOT NULL,actor TEXT NOT NULL,bot_name TEXT NOT NULL,' +
      "status TEXT NOT NULL,summary TEXT DEFAULT '',updated_at INTEGER NOT NULL,synced_at INTEGER NOT NULL,PRIMARY KEY(source,task_key));" +
    'CREATE TABLE IF NOT EXISTS hub_meta(' +
      'key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)'
  )
}

const hasUsableWindow = windows => Array.isArray(windows) && windows.some(w => w && w.usedPct != null && Number.isFinite(w.usedPct))

function mergeWindowsById(preferred, fallback, defaults) {
  return defaults.map(def => {
    const a = preferred?.find(w => w?.id === def.id)
    if (a && a.usedPct != null && Number.isFinite(a.usedPct)) return a
    const b = fallback?.find(w => w?.id === def.id)
    if (b && b.usedPct != null && Number.isFinite(b.usedPct)) return b
    return a || b || emptyWindow(def.id, def.label, def.windowMinutes)
  })
}

function shanghaiDayKey(nowMs) {
  const iso = new Date(nowMs + SHANGHAI_OFFSET_MS).toISOString()
  return { day: iso.slice(0, 10), hhmm: iso.slice(11, 16) }
}

function readUsageFileJson(filePath) {
  if (!filePath || !existsSync(filePath)) return null
  try { return JSON.parse(readFileSync(filePath, 'utf8')) } catch { return null }
}

export function quotaService(root, store, cfg = {}, options = {}) {
  ensureHubTables(store)
  const { db, run } = store
  const jobs = jobStore(store)
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const isolated = options.isolated ?? (process.env.FACTORY_ISOLATED_TEST === '1')
  const env = options.env || process.env
  const usageFilePath = options.usageFilePath ?? (env.APPDATA ? join(env.APPDATA, 'orca', 'orca-usage-readings.json') : '')
  const readCodex = options.readCodex ?? (isolated ? async () => [] : () => readCodexRateLimits({ proxy: cfg.proxy || '' }))
  const readAgy = options.readAgy ?? (isolated ? async () => [] : () => readAgyUsage())
  const readUsageFile = options.readUsageFile ?? (() => (isolated && !options.usageFilePath ? null : readUsageFileJson(usageFilePath)))

  let inFlight = null

  function setMeta(key, value, nowMs = Date.now()) {
    run('INSERT INTO hub_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at', key, String(value), nowMs)
  }
  const getMeta = key => one('SELECT value,updated_at FROM hub_meta WHERE key=?', key) || null
  function getSnapshot(sourceId) {
    const row = one('SELECT * FROM hub_quota_snapshots WHERE source_id=?', sourceId)
    if (!row) return null
    let windows = []
    try { windows = JSON.parse(row.windows_json) } catch { windows = [] }
    return { ...row, windows: Array.isArray(windows) ? windows : [] }
  }
  function saveSnapshot(sourceId, machine, provider, label, status, note, windows, nowMs, updatedAt = nowMs) {
    run(
      'INSERT INTO hub_quota_snapshots(source_id,machine,provider,label,status,note,windows_json,updated_at,last_sync_at) VALUES(?,?,?,?,?,?,?,?,?) ' +
      'ON CONFLICT(source_id) DO UPDATE SET machine=excluded.machine,provider=excluded.provider,label=excluded.label,' +
      'status=excluded.status,note=excluded.note,windows_json=excluded.windows_json,updated_at=excluded.updated_at,last_sync_at=excluded.last_sync_at',
      sourceId, machine, provider, label, status, sanitizeText(note, 100), JSON.stringify(windows), updatedAt, nowMs
    )
  }

  async function refreshLocal(nowMs = Date.now()) {
    if (inFlight) return inFlight
    inFlight = (async () => {
      const orcaRaw = readUsageFile()
      const orcaParsed = orcaRaw ? parseOrcaUsageReadings(orcaRaw, nowMs) : { gemini: [], codex: [] }
      const geminiDefaults = [
        { id: '5h', label: '5h 窗口', windowMinutes: 300 },
        { id: 'weekly', label: '周额度', windowMinutes: 10080 }
      ]
      let geminiWindows = mergeWindowsById(orcaParsed.gemini, [], geminiDefaults)
      if (geminiWindows.some(w => w.usedPct == null)) {
        geminiWindows = mergeWindowsById(geminiWindows, await readAgy(), geminiDefaults)
      }
      saveSnapshot('gemini_local', 'local', 'gemini', 'Gemini · 本机节点', hasUsableWindow(geminiWindows) ? 'ok' : 'unavailable', hasUsableWindow(geminiWindows) ? '' : '未读到本机配额', geminiWindows, nowMs)

      const codexDefaults = [{ id: 'weekly', label: '周额度', windowMinutes: 10080 }]
      let codexLive = []
      try { codexLive = await readCodex() } catch { codexLive = [] }
      const combined = hasUsableWindow(codexLive) ? codexLive : orcaParsed.codex
      const codexDefs = combined.some(w => w?.id === '5h' && w.usedPct != null)
        ? [{ id: '5h', label: '5h 窗口', windowMinutes: 300 }, ...codexDefaults]
        : codexDefaults
      const codexWindows = mergeWindowsById(codexLive, orcaParsed.codex, codexDefs)
      saveSnapshot('codex_local', 'local', 'codex', 'Codex · 本机节点', hasUsableWindow(codexWindows) ? 'ok' : 'unavailable', hasUsableWindow(codexWindows) ? '' : '未读到本机 Codex 配额', codexWindows, nowMs)

      setMeta('local_last_refresh_at', String(nowMs), nowMs)
      return view(nowMs)
    })().finally(() => { inFlight = null })
    return inFlight
  }

  function sanitizeIncomingWindows(rawWindows, defaults, nowMs) {
    const arr = Array.isArray(rawWindows) ? rawWindows : []
    const parsed = arr.slice(0, 4).map(w => {
      if (!w || typeof w !== 'object') return null
      const id = w.id === '5h' ? '5h' : w.id === 'weekly' ? 'weekly' : ''
      if (!id) return null
      const def = defaults.find(d => d.id === id) || (id === '5h' ? { id: '5h', label: '5h 窗口', windowMinutes: 300 } : { id: 'weekly', label: '周额度', windowMinutes: 10080 })
      return normalizeWindowInput(w, def.id, def.label, def.windowMinutes, nowMs)
    }).filter(Boolean)
    return mergeWindowsById(parsed, [], defaults)
  }

  function sanitizeTaskList(items, source, machineLabel, maxCount, nowMs) {
    if (!Array.isArray(items)) return []
    const out = []
    for (let i = 0; i < items.length && out.length < maxCount; i++) {
      const t = items[i]
      if (!t || typeof t !== 'object') continue
      const title = sanitizeText(t.title || '', 80)
      if (!title) continue
      const taskKey = sanitizeText(t.task_key || t.id || (source + '-' + i), 80).replace(/\s+/g, '_')
      const botName = sanitizeText(t.bot_name || t.botName || '未命名', 32) || '未命名'
      const rawStatus = String(t.status || 'waiting').toLowerCase()
      const status = ALLOWED_TASK_STATUSES.has(rawStatus) ? rawStatus : 'waiting'
      const summary = sanitizeText(t.summary || '', 120)
      const updatedAt = toEpochMs(t.updated_at ?? t.updatedAt ?? t.last_activity_at) || nowMs
      out.push({ source, taskKey, title, actor: machineLabel + ' · ' + botName, botName, status, summary, updatedAt })
    }
    return out
  }

  function applyHubSync(body, nowMs = Date.now()) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('同步负载无效')
    const rawState = body.remote_state ?? body.node_state
    const remoteState = rawState === 'online' ? 'online' : rawState === 'sleeping' ? 'sleeping' : 'unknown'
    const quotas = body.quotas && typeof body.quotas === 'object' && !Array.isArray(body.quotas) ? body.quotas : {}
    const tasks = body.tasks && typeof body.tasks === 'object' && !Array.isArray(body.tasks) ? body.tasks : {}
    const stdDefaults = [
      { id: '5h', label: '5h 窗口', windowMinutes: 300 },
      { id: 'weekly', label: '周额度', windowMinutes: 10080 }
    ]

    let workstationTasksSaved = 0, remoteTasksSaved = 0, claudeKept = 0
    db.exec('BEGIN IMMEDIATE')
    try {
      if (quotas.gemini_workstation && typeof quotas.gemini_workstation === 'object') {
        const w = sanitizeIncomingWindows(quotas.gemini_workstation.windows, stdDefaults, nowMs)
        saveSnapshot('gemini_workstation', 'workstation', 'gemini', 'Gemini · 工作站', hasUsableWindow(w) ? 'ok' : 'unavailable', hasUsableWindow(w) ? '' : '未读到工作站配额', w, nowMs)
      }
      if (quotas.codex_workstation && typeof quotas.codex_workstation === 'object') {
        const rawArr = Array.isArray(quotas.codex_workstation.windows) ? quotas.codex_workstation.windows : []
        const codexDefs = rawArr.some(x => x?.id === '5h' && x.usedPct != null && Number.isFinite(Number(x.usedPct))) ? stdDefaults : [{ id: 'weekly', label: '周额度', windowMinutes: 10080 }]
        const w = sanitizeIncomingWindows(rawArr, codexDefs, nowMs)
        saveSnapshot('codex_workstation', 'workstation', 'codex', 'Codex · 工作站', hasUsableWindow(w) ? 'ok' : 'unavailable', hasUsableWindow(w) ? '' : '未读到工作站 Codex 配额', w, nowMs)
      }
      if (quotas.claude_remote && quotas.claude_remote.status === 'on_hold') {
        saveSnapshot('claude_remote', 'remote', 'claude', 'Claude · 远端节点', 'on_hold', HOLD_NOTE, [], nowMs, nowMs)
        if (remoteState === 'online') setMeta('remote_last_online_at', String(nowMs), nowMs)
      } else if (remoteState === 'sleeping') {
        const prev = getSnapshot('claude_remote')
        if (prev?.status === 'on_hold' && nowMs - Number(prev.updated_at || 0) < HOLD_TTL_MS) {
          saveSnapshot('claude_remote', 'remote', 'claude', 'Claude · 远端节点', 'on_hold', HOLD_NOTE, [], nowMs, prev.updated_at || nowMs)
        } else {
          const keptWindows = stdDefaults.map(def => {
            const old = prev?.windows?.find(x => x?.id === def.id)
            if (old && old.usedPct != null && Number.isFinite(Number(old.usedPct)) && old.resetAt != null && nowMs < Number(old.resetAt)) {
              claudeKept++
              return { ...emptyWindow(def.id, def.label, old.windowMinutes || def.windowMinutes), usedPct: Number(Number(old.usedPct).toFixed(1)), resetAt: Number(old.resetAt), windowStartAt: old.windowStartAt ?? null, observedAt: old.observedAt ?? null, inherited: true }
            }
            return emptyWindow(def.id, def.label, def.windowMinutes)
          })
          const note = claudeKept > 0 ? '远端节点休眠中 · 沿用上次读数' : '远端节点休眠中 · 窗口已过重置时间'
          saveSnapshot('claude_remote', 'remote', 'claude', 'Claude · 远端节点', 'sleeping', note, keptWindows, nowMs, prev?.updated_at || nowMs)
        }
      } else if (remoteState === 'online' && quotas.claude_remote && typeof quotas.claude_remote === 'object') {
        const w = sanitizeIncomingWindows(quotas.claude_remote.windows, stdDefaults, nowMs)
        claudeKept = w.filter(x => x.usedPct != null).length
        saveSnapshot('claude_remote', 'remote', 'claude', 'Claude · 远端节点', hasUsableWindow(w) ? 'ok' : 'unavailable', hasUsableWindow(w) ? '' : '未读到远端 Claude 配额', w, nowMs)
        setMeta('remote_last_online_at', String(nowMs), nowMs)
      }

      if (Array.isArray(tasks.workstation)) {
        const cleaned = sanitizeTaskList(tasks.workstation, 'workstation', '工作站', 40, nowMs)
        run("DELETE FROM hub_remote_tasks WHERE source='workstation'")
        for (const item of cleaned) {
          run('INSERT OR REPLACE INTO hub_remote_tasks(source,task_key,title,actor,bot_name,status,summary,updated_at,synced_at) VALUES(?,?,?,?,?,?,?,?,?)',
            item.source, item.taskKey, item.title, item.actor, item.botName, item.status, item.summary, item.updatedAt, nowMs)
        }
        workstationTasksSaved = cleaned.length
      }

      if (remoteState === 'online' && Array.isArray(tasks.remote)) {
        const cleaned = sanitizeTaskList(tasks.remote, 'remote', '远端节点', 30, nowMs)
        run("DELETE FROM hub_remote_tasks WHERE source='remote'")
        for (const item of cleaned) {
          run('INSERT OR REPLACE INTO hub_remote_tasks(source,task_key,title,actor,bot_name,status,summary,updated_at,synced_at) VALUES(?,?,?,?,?,?,?,?,?)',
            item.source, item.taskKey, item.title, item.actor, item.botName, item.status, item.summary, item.updatedAt, nowMs)
        }
        remoteTasksSaved = cleaned.length
        setMeta('remote_last_sync_at', String(nowMs), nowMs)
      }

      if (body.gemini_api_daily !== undefined) {
        const cleanDaily = sanitizeGeminiApiDaily(body.gemini_api_daily, nowMs)
        if (cleanDaily) setMeta('gemini_api_daily', JSON.stringify(cleanDaily), nowMs)
      }

      setMeta('workstation_last_sync_at', String(nowMs), nowMs)
      setMeta('remote_state', remoteState, nowMs)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }

    return {
      ok: true,
      remote_state: remoteState,
      workstation_tasks: workstationTasksSaved,
      remote_tasks: remoteTasksSaved,
      claude_windows: claudeKept,
      synced_at: nowMs
    }
  }

  function buildApiGrantItem(nowMs) {
    const bounds = shanghaiMonthBounds(nowMs)
    const rows = db.prepare('SELECT model_used,tokens,input_tokens,output_tokens,cache_read_tokens,cost_usd,created_at FROM tasks WHERE created_at>=? AND created_at<?').all(bounds.startMs, bounds.endMs)
    let spentUsd = 0
    for (const r of rows) spentUsd += estimateTaskCostUsd(r)
    spentUsd += jobs.spent(bounds.startMs, bounds.endMs)
    const spentRounded = Number(spentUsd.toFixed(4))
    const usedPct = Number(((spentUsd / API_GRANT_USD) * 100).toFixed(2))
    const win = evaluateWindowPace({
      id: 'monthly', label: bounds.month + ' 月额度', windowMinutes: bounds.windowMinutes,
      usedPct, windowStartAt: bounds.startMs, resetAt: bounds.endMs, observedAt: nowMs,
      detail: '$' + spentRounded.toFixed(2) + ' / $' + API_GRANT_USD
    }, nowMs)
    return {
      source_id: 'factory_api_grant', machine: 'local', provider: 'openai_api', label: '车间 API 预算（$200/月）',
      status: 'ok', note: '按自然月词元估算', spent_usd: spentRounded, limit_usd: API_GRANT_USD,
      updated_at: nowMs, last_sync_at: nowMs, windows: [win]
    }
  }

  function formatStoredItem(sourceId, machine, provider, label, defaultWindows, pendingNote, nowMs) {
    const snap = getSnapshot(sourceId)
    if (!snap) {
      return {
        source_id: sourceId, machine, provider, label, status: 'unavailable', note: pendingNote,
        updated_at: null, last_sync_at: null,
        windows: defaultWindows.map(w => evaluateWindowPace(emptyWindow(w.id, w.label, w.windowMinutes), nowMs))
      }
    }
    let status = snap.status, note = snap.note || '', rawWindows = snap.windows
    if (sourceId === 'claude_remote' && status === 'on_hold') {
      return { source_id: sourceId, machine, provider, label, status: 'on_hold', note: note || HOLD_NOTE, updated_at: snap.updated_at, last_sync_at: snap.last_sync_at, windows: [] }
    }
    if (sourceId === 'claude_remote' && status === 'sleeping') {
      rawWindows = rawWindows.map(w => (w && w.usedPct != null && w.resetAt != null && nowMs < w.resetAt) ? { ...w, inherited: true } : emptyWindow(w?.id || 'weekly', w?.label || '周额度', w?.windowMinutes || 10080))
      note = hasUsableWindow(rawWindows) ? '远端节点休眠中 · 沿用上次读数' : '远端节点休眠中 · 窗口已过重置时间'
    }
    const evaluated = (rawWindows.length ? rawWindows : defaultWindows.map(w => emptyWindow(w.id, w.label, w.windowMinutes))).map(w => evaluateWindowPace(w, nowMs))
    return { source_id: sourceId, machine, provider, label, status, note, updated_at: snap.updated_at, last_sync_at: snap.last_sync_at, windows: evaluated }
  }

  function readStoredGeminiDaily(nowMs) {
    const raw = getMeta('gemini_api_daily')?.value
    if (!raw) return null
    try { return sanitizeGeminiApiDaily(JSON.parse(raw), nowMs) } catch { return null }
  }

  function view(nowMs = Date.now()) {
    const std = [{ id: '5h', label: '5h 窗口', windowMinutes: 300 }, { id: 'weekly', label: '周额度', windowMinutes: 10080 }]
    const apiGrant = buildApiGrantItem(nowMs)
    const subscriptions = [
      formatStoredItem('gemini_local', 'local', 'gemini', 'Gemini · 本机节点', std, '待本机自采', nowMs),
      formatStoredItem('codex_local', 'local', 'codex', 'Codex · 本机节点', [{ id: 'weekly', label: '周额度', windowMinutes: 10080 }], '待本机自采', nowMs),
      formatStoredItem('gemini_workstation', 'workstation', 'gemini', 'Gemini · 工作站', std, '待工作站同步', nowMs),
      formatStoredItem('codex_workstation', 'workstation', 'codex', 'Codex · 工作站', [{ id: 'weekly', label: '周额度', windowMinutes: 10080 }], '待工作站同步', nowMs),
      formatStoredItem('claude_remote', 'remote', 'claude', 'Claude · 远端节点', std, '待远端同步', nowMs)
    ]
    const items = [...subscriptions, apiGrant]
    const credits = buildCreditsView(root, { nowMs, autoSpentUsd: apiGrant.spent_usd, geminiApiDaily: readStoredGeminiDaily(nowMs) })
    let summary = buildQuotaSummary(subscriptions, credits)
    const holdSubs = subscriptions.filter(s => s?.status === 'on_hold')
    if (holdSubs.length > 0) {
      const holdMsgs = holdSubs.map(s => `${s.label} 账号受限 (on hold)，已暂停探测`)
      summary = summary?.tone === 'warn' && summary.text?.startsWith('需留意：')
        ? { tone: 'warn', text: '需留意：' + holdMsgs.join('；') + '；' + summary.text.slice('需留意：'.length) }
        : { tone: 'warn', text: '需留意：' + holdMsgs.join('；') + '。' }
    }
    return {
      updated_at: nowMs,
      refreshing: Boolean(inFlight),
      local_last_refresh_at: Number(getMeta('local_last_refresh_at')?.value) || null,
      workstation_last_sync_at: Number(getMeta('workstation_last_sync_at')?.value) || null,
      remote_last_sync_at: Number(getMeta('remote_last_sync_at')?.value) || null,
      remote_state: getMeta('remote_state')?.value || 'unknown',
      schedule: '每 30 分钟 / 每天 10:00 (UTC+8)',
      items,
      subscriptions,
      credits,
      summary
    }
  }

  function updateCredit(patch, nowMs = Date.now()) {
    updateCreditLedger(root, patch, nowMs)
    const v = view(nowMs)
    return { ok: true, credits: v.credits, summary: v.summary }
  }

  function tick(nowMs = Date.now()) {
    if (isolated) return
    const { day, hhmm } = shanghaiDayKey(nowMs)
    if (hhmm !== '10:00' || getMeta('last_local_10am_day')?.value === day) return
    setMeta('last_local_10am_day', day, nowMs)
    void refreshLocal(nowMs).catch(() => {})
  }

  function start() {
    if (isolated) return
    void refreshLocal().catch(() => {})
    setInterval(() => { void refreshLocal().catch(() => {}) }, REFRESH_INTERVAL_MS).unref()
    setInterval(() => { tick() }, 60000).unref()
  }

  return { view, refreshLocal, applyHubSync, updateCredit, start, tick }
}

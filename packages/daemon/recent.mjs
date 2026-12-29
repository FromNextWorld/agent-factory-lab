import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { computeCostMetrics, MODEL_LABELS, pickMetricFields } from './cost.mjs'
import { ensureHubTables } from './quota.mjs'
import { sanitizeText } from './sanitize.mjs'

const SOURCE_ALIAS = Object.freeze({
  all: 'all', '全部': 'all',
  factory: 'factory', '工厂车间': 'factory',
  local: 'local', '本机节点': 'local',
  workstation: 'workstation', '工作站': 'workstation',
  remote: 'remote', '远端节点': 'remote'
})

const STATUS_ALIAS = Object.freeze({
  all: 'all', '全部': 'all',
  active: 'active', '进行中': 'active',
  done: 'done', '已完成': 'done'
})

export function factoryActorLabel(task) {
  if (!task || typeof task !== 'object') return '工厂车间'
  if (task.model_used) {
    const key = String(task.model_used).toLowerCase()
    const label = MODEL_LABELS[key] || sanitizeText(task.model_used, 32)
    return '工厂车间 · ' + label
  }
  if (task.kind === 'ui') return '工厂车间 · 界面验收'
  return '工厂车间'
}

export function normalizeStatus(raw) {
  const s = String(raw || '').toLowerCase()
  if (s === 'working' || s === 'running') return { status: 'working', status_label: '进行中', status_group: 'active' }
  if (s === 'needs_you' || s === 'needs_review') return { status: 'needs_you', status_label: '待拍板', status_group: 'active' }
  if (s === 'waiting' || s === 'planned' || s === 'queued') return { status: 'waiting', status_label: '等待中', status_group: 'active' }
  if (s === 'done') return { status: 'done', status_label: '已完成', status_group: 'done' }
  if (s === 'failed') return { status: 'failed', status_label: '失败', status_group: 'done' }
  if (s === 'canceled' || s === 'cancelled') return { status: 'canceled', status_label: '已取消', status_group: 'done' }
  return { status: 'waiting', status_label: '等待中', status_group: 'active' }
}

export function readBotNames(botsDir) {
  const map = new Map()
  if (!botsDir || !existsSync(botsDir)) return map
  try {
    for (const dir of readdirSync(botsDir)) {
      const f = join(botsDir, dir, 'bot.json')
      if (!existsSync(f)) continue
      try {
        const j = JSON.parse(readFileSync(f, 'utf8'))
        if (j?.id && j?.name) map.set(String(j.id), sanitizeText(j.name, 32))
      } catch {}
    }
  } catch {}
  return map
}

export function readLocalOrcaBotItems({ dbPath, botsDir, limit = 60, machinePrefix = '本机节点' } = {}) {
  if (!dbPath || !existsSync(dbPath)) return []
  const botNames = readBotNames(botsDir)
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db.prepare(
      'SELECT uid, number, owner_bot_id, title, status, close_note, done_means, last_activity_at, updated_at, created_at ' +
      'FROM items ORDER BY COALESCE(last_activity_at, updated_at, created_at) DESC LIMIT ?'
    ).all(limit)
    return rows.map(row => {
      const botName = botNames.get(String(row.owner_bot_id)) || '工位'
      const st = normalizeStatus(row.status)
      const updatedAt = Number(row.last_activity_at || row.updated_at || row.created_at) || 0
      return {
        id: 'local:' + (row.number != null ? row.number : row.uid),
        source: 'local',
        source_label: machinePrefix,
        title: sanitizeText(row.title || '未命名任务', 80),
        actor: machinePrefix + ' · ' + botName,
        bot_name: botName,
        ...st,
        summary: sanitizeText(row.close_note || row.done_means || '', 120),
        updated_at: updatedAt
      }
    })
  } catch {
    return []
  } finally {
    try { db?.close() } catch {}
  }
}

export function recentWorkService(store, _cfg = {}, options = {}) {
  ensureHubTables(store)
  const { db } = store
  const isolated = options.isolated ?? (process.env.FACTORY_ISOLATED_TEST === '1')
  const env = options.env || process.env
  const hasCustomOrcaDb = Object.prototype.hasOwnProperty.call(options, 'orcaDbPath')
  const orcaDbPath = hasCustomOrcaDb
    ? options.orcaDbPath
    : (isolated ? '' : (env.APPDATA ? join(env.APPDATA, 'orca', 'bot-items.sqlite') : ''))
  const botsDir = options.botsDir ?? (env.USERPROFILE ? join(env.USERPROFILE, '.orca', 'bots') : '')

  function list({ status = 'all', source = 'all', limit = 50 } = {}) {
    const statusFilter = STATUS_ALIAS[String(status || 'all')] || 'all'
    const sourceFilter = SOURCE_ALIAS[String(source || 'all')] || 'all'
    const maxItems = Math.min(200, Math.max(1, Number(limit) || 50))

    const factoryRows = db.prepare(
      'SELECT id, title, status, provider_used, model_used, kind, summary, tokens, input_tokens, output_tokens, cache_read_tokens, cost_usd, cost_source, created_at, started_at, ended_at ' +
      'FROM tasks ORDER BY COALESCE(ended_at, started_at, created_at) DESC LIMIT 60'
    ).all()
    const factoryItems = factoryRows.map(row => {
      const st = normalizeStatus(row.status)
      const metrics = pickMetricFields(computeCostMetrics(row))
      return {
        id: 'factory:' + row.id,
        source: 'factory',
        source_label: '工厂车间',
        title: sanitizeText(row.title || '未命名车间任务', 80),
        actor: factoryActorLabel(row),
        bot_name: row.model_used || row.kind || '车间',
        ...st,
        ...metrics,
        summary: sanitizeText(row.summary || '', 120),
        updated_at: Number(row.ended_at || row.started_at || row.created_at) || 0
      }
    })

    const localItems = orcaDbPath ? readLocalOrcaBotItems({ dbPath: orcaDbPath, botsDir, limit: 60, machinePrefix: '本机节点' }) : []

    const wsRows = db.prepare("SELECT task_key, title, actor, bot_name, status, summary, updated_at FROM hub_remote_tasks WHERE source='workstation' ORDER BY updated_at DESC LIMIT 40").all()
    const workstationItems = wsRows.map(row => ({
      id: 'workstation:' + row.task_key,
      source: 'workstation',
      source_label: '工作站',
      title: sanitizeText(row.title || '未命名任务', 80),
      actor: sanitizeText(row.actor || ('工作站 · ' + (row.bot_name || '工位')), 48),
      bot_name: sanitizeText(row.bot_name || '工位', 32),
      ...normalizeStatus(row.status),
      summary: sanitizeText(row.summary || '', 120),
      updated_at: Number(row.updated_at) || 0
    }))

    const remoteRows = db.prepare("SELECT task_key, title, actor, bot_name, status, summary, updated_at FROM hub_remote_tasks WHERE source='remote' ORDER BY updated_at DESC LIMIT 30").all()
    const remoteItems = remoteRows.map(row => ({
      id: 'remote:' + row.task_key,
      source: 'remote',
      source_label: '远端节点',
      title: sanitizeText(row.title || '未命名任务', 80),
      actor: sanitizeText(row.actor || ('远端节点 · ' + (row.bot_name || '工位')), 48),
      bot_name: sanitizeText(row.bot_name || '工位', 32),
      ...normalizeStatus(row.status),
      summary: sanitizeText(row.summary || '', 120),
      updated_at: Number(row.updated_at) || 0
    }))

    const merged = [...factoryItems, ...localItems, ...workstationItems, ...remoteItems]
      .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0))

    const counts = {
      total: merged.length,
      by_source: {
        factory: factoryItems.length,
        local: localItems.length,
        workstation: workstationItems.length,
        remote: remoteItems.length
      },
      by_status: {
        active: merged.filter(x => x.status_group === 'active').length,
        done: merged.filter(x => x.status_group === 'done').length
      }
    }

    const filtered = merged.filter(item => {
      if (sourceFilter !== 'all' && item.source !== sourceFilter) return false
      if (statusFilter !== 'all' && item.status_group !== statusFilter) return false
      return true
    })

    return {
      updated_at: Date.now(),
      filters: { status: statusFilter, source: sourceFilter, limit: maxItems },
      counts,
      items: filtered.slice(0, maxItems)
    }
  }

  return { list }
}

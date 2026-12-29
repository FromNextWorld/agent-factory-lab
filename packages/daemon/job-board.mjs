import { formatShanghaiShort } from './pace.mjs'
import { computeCostMetrics, summarizeCostList } from './cost.mjs'
import { LIMITS, redact, machines, loadJobs, latestSlot, nextSlot, daySlots, midnightOf, scheduleText, idPattern } from './jobs.mjs'
import { deliverableSummary } from './job-deliverables.mjs'
import { routeFor } from './models.mjs'

const lightModel = routeFor('light')[0].id
const statusText = { running: '运行中', ok: '成功', failed: '失败', skipped: '跳过' }
const stateText = { failed: '失败', missed: '漏跑', running: '运行中', ok: '正常', never: '尚无记录', disabled: '已停用' }
const order = Object.keys(stateText)

function shape(base, job, row, now) {
  const m = computeCostMetrics(row, { job, now })
  const deliverable = deliverableSummary(base, job.id, row.run_id)
  return {
    run_id: row.run_id,
    has_deliverable: Boolean(deliverable),
    ...(deliverable?.factory_report ? { factory_report: true } : {}),
    title: deliverable?.title || '',
    cover: deliverable?.cover || '',
    status: row.status,
    status_text: statusText[row.status] || row.status,
    trigger: row.trigger,
    started_at: row.started_at,
    started_text: formatShanghaiShort(row.started_at),
    ...m,
    summary: row.summary,
    reason: row.reason
  }
}

export function stationsFor(job, run) {
  const calls = run ? (run.calls ?? 0) : null
  const errCount = run?.status === 'failed' ? 1 : 0
  const okCount = run ? 1 : null
  if (!job.model) {
    return [
      { key: 'script', kind: 'script', label: '脚本巡检', count: okCount, errors: errCount, detail: '离线本地检查' },
      { key: 'ship', kind: 'ship', label: '归档记录', count: okCount, errors: 0, detail: 'SQLite 账本' }
    ]
  }
  return [
    { key: 'input', kind: 'input', label: '投料采集', count: okCount, errors: 0, detail: '读取数据与上下文' },
    { key: 'model', kind: 'model', label: 'AI 加工', count: calls, errors: errCount, detail: 'Pi RPC 推理' },
    { key: 'check', kind: 'check', label: '沙箱门禁', count: okCount, errors: 0, detail: '格式与脱敏复核' },
    { key: 'ship', kind: 'ship', label: '成品交付', count: okCount, errors: 0, detail: '写入成品清单' }
  ]
}

export function jobsBoard(base, repo, now = Date.now(), dataBase = base) {
  const { jobs, errors } = loadJobs(base)
  const visibleJobs = jobs.filter(job => !job.internal)
  const allTodayMetrics = []
  const rows = visibleJobs.flatMap(job => job.machines.map(machine => {
    const latest = repo.latest(job.id, machine)
    const history = repo.recent(job.id, machine, 50)
    const dayStart = midnightOf(now)
    const today = history.filter(r => r.started_at >= dayStart && r.status !== 'skipped')
    const todayMetrics = today.map(r => computeCostMetrics(r, { job, now }))
    allTodayMetrics.push(...todayMetrics)
    const todayCost = summarizeCostList(todayMetrics)
    const slot = latestSlot(job.schedule, now)
    const activity = repo.lastActivity(job.id, machine)
    const grace = machine === 'local' ? 120000 : 900000 + job.timeout_sec * 1000
    const missed = job.enabled && slot !== null && now - slot > grace && activity != null && activity < slot
    const state = latest?.status === 'running'
      ? 'running'
      : !job.enabled
        ? 'disabled'
        : latest?.status === 'failed'
          ? 'failed'
          : missed
            ? 'missed'
            : latest
              ? 'ok'
              : 'never'
    const next = job.enabled ? nextSlot(job.schedule, now) : null
    const modelTier = job.model ? 'light' : null
    const modelSpec = modelTier ? routeFor(modelTier)[0] : null
    const tools = job.model ? ['read_job_file', 'write_job_file', 'deliver_owner'] : ['run_command']
    return {
      id: job.id,
      name: job.name,
      short: job.short,
      machine,
      machine_label: machines[machine],
      enabled: job.enabled,
      default_enabled: job.default_enabled ?? job.enabled,
      kind: job.model ? 'workflow' : 'script',
      kind_label: job.model ? '多工位产线' : '脚本巡检',
      model_tier: modelTier,
      model_id: modelSpec?.id || null,
      model_label: modelSpec?.label || '纯脚本 · 不调模型',
      allow_write: Boolean(job.model),
      allow_platform_write: false,
      tools,
      skill_scripts: [],
      schedule_text: scheduleText(job.schedule),
      next_run: next,
      next_run_text: next === null ? '—' : formatShanghaiShort(next),
      timeout_sec: job.timeout_sec,
      limits: job.model,
      state,
      state_text: stateText[state],
      missed_text: state === 'missed' ? formatShanghaiShort(slot) + ' 应运行，没有记录' : '',
      last: latest ? shape(dataBase, job, latest, now) : null,
      runs: history.slice(0, 10).map(r => shape(dataBase, job, r, now)),
      stations: stationsFor(job, latest),
      today: {
        runs: today.length,
        failed: today.filter(r => r.status === 'failed').length,
        tokens: today.reduce((n, r) => n + (r.tokens || 0), 0),
        cost_usd: todayCost.cost_usd,
        cost_source: todayCost.cost_source,
        cost_text: todayCost.cost_text,
        cost_note: todayCost.cost_note,
        slots: job.enabled ? daySlots(job.schedule, dayStart).slice(0, 200) : [],
        bars: today.slice(0, 50).map(r => ({ status: r.status, started_at: r.started_at, ended_at: r.ended_at ?? now }))
      }
    }
  })).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))
  const count = state => rows.filter(r => r.state === state).length
  const floorTodayCost = summarizeCostList(allTodayMetrics, { emptyAsZero: true })
  return {
    ok: true,
    now,
    day_start: midnightOf(now),
    timezone: 'Asia/Shanghai',
    summary: {
      total: rows.length,
      failed: count('failed'),
      missed: count('missed'),
      running: count('running'),
      disabled: count('disabled'),
      attention: count('failed') + count('missed') + errors.length,
      today_cost_usd: floorTodayCost.cost_usd,
      today_cost_source: floorTodayCost.cost_source,
      today_cost_text: floorTodayCost.cost_text,
      today_cost_cny_text: floorTodayCost.cost_cny_text,
      today_cost_note: floorTodayCost.cost_note
    },
    jobs: rows,
    errors
  }
}

const counts = ['calls', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'tokens']
const fields = ['run_id', 'job_id', 'machine', 'trigger', 'slot', 'status', 'started_at', 'ended_at', ...counts, 'summary', 'reason']
const SKEW = 600000
const DAY = 86400000

function validReport(b, now) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !fields.includes(k)) || fields.some(k => b[k] === undefined)) return false
  const time = v => Number.isSafeInteger(v) && v > now - 30 * DAY && v <= now + SKEW
  return typeof b.run_id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(b.run_id) &&
    typeof b.job_id === 'string' && idPattern.test(b.job_id) &&
    typeof b.machine === 'string' && Object.hasOwn(machines, b.machine) && b.machine !== 'local' &&
    ['schedule', 'manual'].includes(b.trigger) && ['ok', 'failed', 'skipped'].includes(b.status) &&
    time(b.started_at) && time(b.ended_at) && b.ended_at >= b.started_at && b.ended_at - b.started_at <= LIMITS.timeout * 1000 + SKEW &&
    (b.slot === null || (Number.isSafeInteger(b.slot) && b.slot <= b.started_at + SKEW && b.slot > b.started_at - DAY)) &&
    counts.every(k => Number.isSafeInteger(b[k]) && b[k] >= 0 && b[k] <= (k === 'calls' ? LIMITS.calls : LIMITS.tokens * 2)) &&
    typeof b.summary === 'string' && b.summary.length <= 2000 && typeof b.reason === 'string' && b.reason.length <= 500
}

export function applyReport(base, store, repo, body, clean = String, now = Date.now()) {
  if (!validReport(body, now)) return { status: 400, body: { error: '上报数据无效' } }
  const job = loadJobs(base).jobs.find(j => j.id === body.job_id)
  if (!job?.machines.includes(body.machine)) return { status: 409, body: { error: '未登记该节点上的这个任务' } }
  if (repo.get(body.run_id)) return { status: 200, body: { ok: true, duplicate: true } }
  const reportModel = (job.model || body.calls > 0 || body.tokens > 0) ? lightModel : ''
  const m = computeCostMetrics({ ...body, cost_usd: 0, model_used: reportModel, provider_used: reportModel ? 'openai' : '' }, { job })
  const row = {
    ...body,
    summary: redact(clean(body.summary), 500),
    reason: redact(clean(body.reason), 200),
    model_used: m.model_used,
    provider_used: m.provider_used,
    cost_usd: typeof m.cost_usd === 'number' ? m.cost_usd : 0,
    cost_source: m.cost_source,
    sent: 1
  }
  const added = repo.insert(row)
  if (added && body.calls && m.model_used) {
    const key = 'openai/' + m.model_used
    const health = store.health(key)
    const today = Math.floor((body.started_at + 28800000) / DAY) === Math.floor((now + 28800000) / DAY)
    store.record(key, health.status, body.calls, health.cooldown_until, today ? body.calls : 0)
  }
  return { status: 200, body: { ok: true, duplicate: !added } }
}

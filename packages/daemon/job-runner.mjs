import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { cleaner } from './config.mjs'
import { safe } from './files.mjs'
import { loadJobs, dueJobs, idPattern, redact, writeJobOverride } from './jobs.mjs'
import { jobStore } from './job-store.mjs'

export async function runJob(base, job, { store, cfg, machine = 'local', trigger = 'manual', slot = null }) {
  const repo = jobStore(store)
  const clean = cleaner(cfg)
  const claimed = repo.claim({ job: job.id, machine, slot, trigger, timeout_sec: job.timeout_sec })
  if (claimed.skipped) return { skipped: claimed.skipped }
  const runId = claimed.run_id
  const dataDir = safe(base, 'data/job-state/' + job.id)
  mkdirSync(dataDir, { recursive: true })
  try {
    const entry = safe(base, 'jobs/' + job.id + '/run.mjs')
    const mod = await import(pathToFileURL(entry).href + '?t=' + Date.now())
    if (typeof mod.default !== 'function') throw Error('run.mjs 缺少默认导出函数')
    const timeout = new Promise((_, reject) => setTimeout(() => reject(Error('任务运行超时')), job.timeout_sec * 1000))
    const out = await Promise.race([mod.default({ root: base, dataDir, job, runId, machine, trigger, loadJobs }), timeout])
    const rawSummary = typeof out === 'string' ? out : (typeof out?.summary === 'string' ? out.summary : JSON.stringify(out ?? '完成'))
    const summary = redact(clean(rawSummary), 500)
    const calls = Number.isSafeInteger(out?.calls) && out.calls >= 0 ? out.calls : 0
    const tokens = Number.isSafeInteger(out?.tokens) && out.tokens >= 0 ? out.tokens : 0
    repo.finish(runId, { status: 'ok', ended_at: Date.now(), calls, tokens, summary, reason: '' })
    return { ok: true, run_id: runId, summary }
  } catch (err) {
    const reason = redact(clean(err?.message || '脚本执行失败'), 200)
    repo.finish(runId, { status: 'failed', ended_at: Date.now(), summary: '', reason })
    return { ok: false, run_id: runId, reason }
  }
}

export function jobService(base, store, cfg, options = {}) {
  const repo = jobStore(store)
  const isolated = options.isolated ?? (process.env.FACTORY_ISOLATED_TEST === '1')
  const startedAt = Date.now()
  let timer = null

  function runNow(jobId) {
    if (!idPattern.test(jobId)) return { ok: false, status: 400, error: '任务编号无效' }
    const job = loadJobs(base).jobs.find(j => j.id === jobId)
    if (!job || job.internal) return { ok: false, status: 404, error: '未找到该任务' }
    if (!job.machines.includes('local')) return { ok: false, status: 409, error: '该任务不在本机节点运行' }
    if (repo.busy('local')) {
      const latest = repo.latest(job.id, 'local')
      if (latest?.status === 'running') return { ok: false, status: 409, error: '任务正在运行' }
    }
    void runJob(base, job, { store, cfg, machine: 'local', trigger: 'manual' }).catch(() => {})
    return { ok: true, status: 202, job_id: job.id }
  }

  function setEnabled(jobId, enabled) {
    if (!idPattern.test(jobId)) return { ok: false, status: 400, error: '任务编号无效' }
    const job = loadJobs(base).jobs.find(j => j.id === jobId)
    if (!job || job.internal) return { ok: false, status: 404, error: '未找到该任务' }
    writeJobOverride(base, jobId, enabled)
    return { ok: true, status: 200, job_id: jobId, enabled }
  }

  async function tick(now = Date.now()) {
    repo.reap(now)
    const { jobs } = loadJobs(base)
    for (const { job, slot } of dueJobs(jobs, 'local', now, 120000, startedAt)) {
      if (!repo.claimed(job.id, 'local', slot)) {
        await runJob(base, job, { store, cfg, machine: 'local', trigger: 'schedule', slot })
      }
    }
  }

  function start() {
    repo.reap()
    if (isolated) return
    timer = setInterval(() => { void tick().catch(() => {}) }, 30000)
    timer.unref()
  }

  return { repo, runNow, setEnabled, tick, start, busy: () => repo.busy('local') }
}

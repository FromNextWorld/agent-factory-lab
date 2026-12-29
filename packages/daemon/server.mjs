import http from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { config, root, port, hosts, cleaner } from './config.mjs'
import { database } from './store.mjs'
import { queue } from './queue.mjs'
import { valid, download, parseCommand } from './files.mjs'
import { isAllowedHubIp, isLoopbackIp } from './sanitize.mjs'
import { quotaService } from './quota.mjs'
import { CreditValidationError } from './credits.mjs'
import { recentWorkService } from './recent.mjs'
import { progressBoard } from './progress.mjs'
import { assetList, saveSkillUsageSync, skillDetail, skillFile, skillList } from './library.mjs'
import { jobService } from './job-runner.mjs'
import { jobsBoard, applyReport } from './job-board.mjs'
import { idPattern, loadJobs } from './jobs.mjs'
import { computeCostMetrics } from './cost.mjs'
import { DeliverableForbiddenError, readDeliverable, readDeliverablePicture } from './job-deliverables.mjs'
import { analytics } from './analytics.mjs'
import { MobileIngestUpstreamError, MobileIngestValidationError } from './mobile-analytics.mjs'
import { RedblackValidationError } from './redblack.mjs'
import { showcase, serveShowcase } from './showcase.mjs'
import { buildInbox, markInboxRead, InboxValidationError } from './inbox.mjs'
import {
  createVideoScoreService,
  MAX_EVALUATE_BYTES,
  VideoScoreNotFoundError,
  VideoScoreUpstreamError,
  VideoScoreValidationError
} from './video-score.mjs'
import { WEB_BUILD, injectWebBuild } from './web-build.mjs'
import { catalog, routeFor } from './models.mjs'

const assets = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/floor.css': ['floor.css', 'text/css'],
  '/library.css': ['library.css', 'text/css'],
  '/report.css': ['report.css', 'text/css'],
  '/video-score.css': ['video-score.css', 'text/css'],
  '/metrics.js': ['metrics.js', 'text/javascript'],
  '/glyphs.js': ['glyphs.js', 'text/javascript'],
  '/scene.js': ['scene.js', 'text/javascript'],
  '/markdown.js': ['markdown.js', 'text/javascript'],
  '/report.js': ['report.js', 'text/javascript'],
  '/inbox.js': ['inbox.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/floor.js': ['floor.js', 'text/javascript'],
  '/overview.js': ['overview.js', 'text/javascript'],
  '/video-score.js': ['video-score.js', 'text/javascript'],
  '/analytics.js': ['analytics.js', 'text/javascript'],
  '/showcase.js': ['showcase.js', 'text/javascript'],
  '/schedules.js': ['schedules.js', 'text/javascript'],
  '/progress.js': ['progress.js', 'text/javascript'],
  '/skills.js': ['skills.js', 'text/javascript'],
  '/assets.js': ['assets.js', 'text/javascript'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/sw.js': ['sw.js', 'text/javascript']
}

async function readJsonBody(req, maxBytes = 24000) {
  const chunks = []
  let total = 0
  for await (const part of req) {
    const buf = Buffer.isBuffer(part) ? part : Buffer.from(part)
    total += buf.byteLength
    if (total > maxBytes) throw Object.assign(Error('请求体过大'), { status: 413 })
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {}
  try { return JSON.parse(text) } catch { throw Object.assign(Error('JSON 无效'), { status: 400 }) }
}

export function handler(
  base,
  store,
  q,
  cfg,
  listenPort = port,
  hub = quotaService(base, store, cfg),
  recent = recentWorkService(store, cfg),
  jobs = jobService(base, store, cfg),
  data = analytics(base, store, cfg),
  videoScores = createVideoScoreService(base, { cfg, data }),
  allowedHosts = hosts
) {
  const clean = cleaner(cfg)
  data.onSync?.(() => { try { videoScores.reconcile() } catch {} })

  return async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' })
      res.end(type === 'application/json' ? JSON.stringify(body) : body)
    }
    const fail = (status = 400, error = '请求无效') => send(status, { error })
    try {
      const { origin, host } = req.headers
      const method = req.method
      const api = req.url.startsWith('/api/')
      const isFile = api && req.url.includes('/artifacts/')
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' blob:; script-src 'self'; style-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
      )

      if (!allowedHosts.some(h => host === h + ':' + listenPort)) return fail(403)
      const own = 'http://' + host
      if (origin !== undefined && origin !== own) return fail(403)
      if (
        !origin &&
        req.headers['sec-fetch-site'] &&
        !['same-origin', 'none'].includes(req.headers['sec-fetch-site']) &&
        !(req.headers['sec-fetch-mode'] === 'navigate' && (!api || isFile))
      ) return fail(403)

      const url = new URL(req.url, own)
      if (url.origin !== own || req.url.split('?')[0] !== url.pathname) return fail(403)
      const path = url.pathname

      if (method === 'GET' && Object.hasOwn(assets, path)) {
        const [file, mime] = assets[path]
        if (path === '/' || path === '/index.html' || path.endsWith('.js') || path.endsWith('.css')) {
          res.setHeader('Cache-Control', 'no-cache')
        }
        const content = readFileSync(join(root, 'packages/web', file))
        if (file === 'index.html') {
          let html = injectWebBuild(content.toString('utf8'), WEB_BUILD)
          html = html
            .replaceAll('__MODEL_MAIN__', catalog[0].id)
            .replaceAll('__MODEL_LIGHT__', catalog[1].id)
            .replaceAll('__MODEL_HEAVY__', catalog[2].id)
          return send(200, html, mime)
        }
        return send(200, content, mime)
      }
      if (!api) return fail(404)

      const requireWrite = () => {
        if (!origin && !isLoopbackIp(req.socket?.remoteAddress)) return false
        if (req.headers['x-factory'] !== '1') return false
        if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return false
        return true
      }

      if (method === 'GET' && ['/api/health', '/api/granary'].includes(path)) {
        return send(200, {
          ok: true,
          version: '1.0.0',
          analytics_busy: data.busy(),
          jobs_busy: jobs.busy(),
          ...await q.granary(),
          ...(path === '/api/health' ? { web_build: WEB_BUILD } : {})
        })
      }

      // Inbox API
      const jobsBase = existsSync(join(base, 'jobs')) ? base : root
      if (path === '/api/inbox') {
        if (method !== 'GET') return fail(405)
        return send(200, buildInbox(base, { store, jobs, clean, jobsBase }))
      }
      if (path === '/api/inbox/read') {
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        const body = await readJsonBody(req, 65536)
        try { return send(200, markInboxRead(base, { store, jobs, clean, jobsBase }, body)) }
        catch (err) { return err instanceof InboxValidationError ? fail(400, err.message) : fail(500, '标记已读失败') }
      }

      // Video Score API
      if (path === '/api/video-scores' || path.startsWith('/api/video-scores/')) {
        if (path === '/api/video-scores') {
          if (method !== 'GET') return fail(405)
          return send(200, videoScores.list())
        }
        const mediaMatch = /^\/api\/video-scores\/media\/([^/]+)\/([^/]+)$/.exec(path)
        if (mediaMatch) {
          if (method !== 'GET') return fail(405)
          const rawPath = req.url.split('?')[0]
          if (url.searchParams.size > 0 || /(?:%2e|%2f|%5c|\.\.)/i.test(rawPath)) return fail(400, '媒体参数非法')
          const media = videoScores.readMedia(mediaMatch[1], mediaMatch[2])
          if (!media || media.status !== 200) return fail(media?.status || 404, media?.error || '未找到媒体缩略图')
          res.setHeader('Cache-Control', 'public, max-age=86400, immutable')
          res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
          res.writeHead(200, { 'Content-Type': media.mime, 'Content-Length': String(media.bytes.byteLength) })
          res.end(media.bytes)
          return
        }
        if (path === '/api/video-scores/evaluate' || path === '/api/video-scores/reconcile') {
          if (method !== 'POST') return fail(405)
          if (!requireWrite()) return fail(403)
          const body = await readJsonBody(req, path.endsWith('/evaluate') ? MAX_EVALUATE_BYTES : 4096)
          try {
            if (path.endsWith('/reconcile')) return send(200, videoScores.reconcile())
            return send(200, await videoScores.evaluate(body))
          } catch (err) {
            if (err instanceof VideoScoreValidationError) return send(err.status, { ok: false, error: err.message, code: err.code })
            if (err instanceof VideoScoreNotFoundError) return send(err.status, { ok: false, error: err.message, code: err.code })
            if (err instanceof VideoScoreUpstreamError) return send(err.status, { ok: false, error: clean(err.message), code: err.code })
            return fail(500, clean(err?.message || '视频打分执行失败'))
          }
        }
        return fail(404)
      }

      // Showcase API
      if (path === '/api/showcase' || path.startsWith('/api/showcase/')) {
        if (method !== 'GET') return fail(405)
        if (path === '/api/showcase') return send(200, { items: showcase(base, root) })
        const parts = path.split('/')
        if (parts.length !== 5) return fail()
        return serveShowcase(base, root, parts[3], parts[4], req.headers.range, res, fail)
      }

      // Analytics API
      if (path === '/api/analytics' && method === 'GET') return send(200, data.view())
      if (path === '/api/analytics/redblack') {
        if (method === 'GET') {
          const fmt = url.searchParams.get('format') || 'json'
          if (fmt === 'md') return send(200, data.redblackMarkdown(), 'text/markdown')
          if (fmt === 'json') return send(200, data.redblackView())
          return fail(400, 'format 仅支持 json 或 md')
        }
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        const body = await readJsonBody(req, 16384)
        try { return send(200, data.mutateRedblack(body)) }
        catch (err) { return err instanceof RedblackValidationError ? fail(400, err.message) : fail(500, '红黑榜更新失败') }
      }
      if (path === '/api/analytics/mobile-snapshot') {
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        const body = await readJsonBody(req, 24 * 1024 * 1024)
        try {
          const ingestRes = await data.ingestMobile(body)
          try { videoScores.reconcile() } catch {}
          return send(200, ingestRes)
        } catch (err) {
          if (err instanceof MobileIngestValidationError) return fail(400, err.message)
          if (err instanceof MobileIngestUpstreamError) return fail(err.status, err.message)
          return fail(500, clean(err?.message || '手机数据导入失败'))
        }
      }
      if (path === '/api/analytics/sync') {
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        await readJsonBody(req, 2048)
        void data.sync().catch(() => {})
        return send(202, { ok: true })
      }
      if (path === '/api/analytics/report') {
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        const body = await readJsonBody(req, 2048)
        if (!Number.isSafeInteger(body.snapshot_id)) return fail(400, 'snapshot_id 无效')
        if (!cfg.keys.openai || store.health('openai/' + routeFor('main')[0].id).cooldown_until > Date.now()) {
          return fail(409, '主力模型暂不可用，请配置 OPENAI_API_KEY')
        }
        const pending = data.report(body.snapshot_id)
        pending.catch(() => {})
        return send(202, { ok: true })
      }

      // Quota Pace & Recent Work API
      if (path === '/api/quota-pace' && method === 'GET') return send(200, hub.view())
      if (path === '/api/quota-pace/refresh') {
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        if (url.searchParams.get('wait') === '1') {
          const snapshot = await hub.refreshLocal()
          return send(200, { ok: true, data: snapshot })
        }
        void hub.refreshLocal().catch(() => {})
        return send(202, { ok: true, refreshing: true })
      }
      if (path === '/api/quota-pace/credits') {
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        const body = await readJsonBody(req, 4096)
        try { return send(200, hub.updateCredit(body)) }
        catch (err) { return err instanceof CreditValidationError ? fail(400, err.message) : fail(500, '保存校准失败') }
      }
      if (path === '/api/recent-work' && method === 'GET') {
        return send(200, recent.list({
          status: url.searchParams.get('status') || 'all',
          source: url.searchParams.get('source') || 'all',
          limit: url.searchParams.get('limit') || 50
        }))
      }

      // Roadmap Progress API
      if (path === '/api/progress') {
        const progBase = existsSync(join(base, 'progress')) ? base : root
        return method === 'GET' ? send(200, progressBoard(progBase)) : fail(405)
      }

      // Factory Hub Library API
      if (path.startsWith('/api/library/')) {
        if (method !== 'GET') return fail(405)
        const libBase = existsSync(join(base, 'library')) ? base : root
        if (path === '/api/library/skills') return send(200, { ...skillList(libBase, base), editable: false })
        if (path === '/api/library/assets') return send(200, assetList(libBase))
        const id = url.searchParams.get('id') || ''
        if (path === '/api/library/skill') {
          const doc = skillDetail(libBase, id, base)
          return doc ? send(200, doc) : fail(404, '没有这个 Skill')
        }
        if (path === '/api/library/file') {
          const file = skillFile(libBase, id, url.searchParams.get('path') || '')
          if (!file) return fail(404, '没有这个文件')
          if (file.too_large) return fail(413, '文件太大，不在这里显示')
          res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
          return send(200, file.bytes, file.type)
        }
        return fail(404)
      }

      // Scheduled Jobs & Deliverables API
      if (path === '/api/jobs') return method === 'GET' ? send(200, jobsBoard(jobsBase, jobs.repo, Date.now(), base)) : fail(405)
      const jobActMatch = /^\/api\/jobs\/([^/]+)\/(run|toggle)$/.exec(path)
      if (jobActMatch) {
        if (method !== 'POST') return fail(405)
        if (!requireWrite()) return fail(403)
        const [, rawJobId, action] = jobActMatch
        if (!idPattern.test(rawJobId)) return fail(400, '任务编号无效')
        const body = await readJsonBody(req, 4096)
        const result = action === 'run'
          ? (Object.keys(body).length === 0 ? jobs.runNow(rawJobId) : { ok: false, status: 400, error: '请求无效' })
          : (Object.keys(body).length === 1 && typeof body.enabled === 'boolean' ? jobs.setEnabled(rawJobId, body.enabled) : { ok: false, status: 400, error: '参数无效' })
        return result.ok ? send(result.status, result) : fail(result.status, result.error)
      }
      const delivMatch = /^\/api\/jobs\/([a-z0-9][a-z0-9-]{0,39})\/runs\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})\/deliverable(?:\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,31}))?$/.exec(path)
      if (delivMatch) {
        if (method !== 'GET') return fail(405)
        if (url.searchParams.size > 0) return fail(403, '不支持额外参数')
        const [, jobId, runId, picture] = delivMatch
        const job = loadJobs(jobsBase).jobs.find(j => j.id === jobId)
        if (!job) return fail(404, '任务不存在')
        const runRow = jobs.repo.get(runId)
        if (!runRow || runRow.job_id !== jobId) return fail(404, '仅支持读取已登记运行的成品清单')
        try {
          if (picture) {
            const file = readDeliverablePicture(base, jobId, runId, picture)
            if (!file) return fail(404, '没有这张图')
            if (file.too_large) return fail(413, '图片太大，不在这里显示')
            res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
            return send(200, file.bytes, file.type)
          }
          const doc = readDeliverable(base, jobId, runId, { jobName: job.name, clean, secrets: Object.values(cfg.keys || {}).filter(Boolean) })
          if (!doc) return fail(404, '本次运行没有登记成品清单')
          const runMetrics = computeCostMetrics(runRow, { job, base })
          return send(200, {
            ...doc,
            ...runMetrics,
            started_at: runRow.started_at ?? null,
            ended_at: runRow.ended_at ?? null,
            run_status: runRow.status || ''
          })
        } catch (err) {
          if (err instanceof DeliverableForbiddenError) return fail(403, err.message)
          return fail(404, '成品清单读取失败')
        }
      }

      // Cross-node hub-sync / job-report
      if (path === '/api/hub-sync' || path === '/api/job-report') {
        if (method !== 'POST') return fail(405)
        if (!isAllowedHubIp(req.socket?.remoteAddress)) return fail(403, '来源地址未授权')
        if (req.headers['x-factory'] !== '1' || req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return fail(403)
        const body = await readJsonBody(req, path === '/api/job-report' ? 1024 * 1024 : 128000)
        if (path === '/api/job-report') {
          const result = applyReport(base, store, jobs.repo, body, clean, Date.now())
          return send(result.status, result.body)
        }
        try {
          if (body && typeof body === 'object' && !Array.isArray(body) && body.skill_usage !== undefined) {
            if (!body.skill_usage || typeof body.skill_usage !== 'object' || Array.isArray(body.skill_usage)) return fail(400, '同步数据无效')
          }
          const result = hub.applyHubSync(body)
          if (body.skill_usage !== undefined) saveSkillUsageSync(base, body.skill_usage)
          return send(200, result)
        } catch { return fail(400, '同步数据无效') }
      }

      // Tasks Queue API (/api/tasks*)
      const match = /^\/api\/tasks(?:\/([0-9a-f-]{36})(?:\/(approve|reject|cancel|events|artifacts)(?:\/([^/]+))?)?)?$/.exec(path)
      if (!match) return fail(404)
      const [, id, op, file] = match
      if (id && !store.get(id)) return fail(404)
      if (method === 'GET') {
        if (!id) return send(200, store.list())
        if (!op) return send(200, store.detail(id))
        if (op === 'events' && !file) return send(200, store.events(id, Math.max(0, Number(url.searchParams.get('after')) || 0)))
        if (op === 'artifacts' && file) {
          const filename = decodeURIComponent(file)
          let b
          try { b = download(base, store, id, filename) } catch { return fail(404) }
          res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
          res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(filename))
          return send(200, b, 'application/octet-stream')
        }
        return fail(404)
      }
      if (!requireWrite()) return fail(403)
      const body = await readJsonBody(req, 24000)
      if (id) {
        if (file || !q.action(id, op)) return fail(409, '任务状态已变化')
        return send(200, store.detail(id))
      }
      if (!body || typeof body !== 'object' || Object.keys(body).some(k => !['prompt', 'cwd', 'tier', 'verify_cmd', 'title'].includes(k))) {
        return fail(400, '仅可使用指定档位')
      }
      const { prompt, cwd = 'work', tier = 'auto', verify_cmd = '', title } = body
      if (
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000 || !valid(cwd) ||
        !['auto', 'main', 'light', 'heavy', 'openai-first'].includes(tier) ||
        typeof verify_cmd !== 'string' || (title !== undefined && typeof title !== 'string')
      ) {
        return fail(400, '请检查任务内容和相对目录')
      }
      if (clean([prompt, verify_cmd, cwd, title].join('\n')) !== [prompt, verify_cmd, cwd, title].join('\n')) {
        return fail(400, '请移除敏感信息')
      }
      try { if (verify_cmd) parseCommand(verify_cmd, join(base, 'data', 'empty')) } catch {
        return fail(400, '仅支持安全命令，例如 test -s result.txt')
      }
      const task = store.create({ prompt, cwd, tier, verify_cmd, title: (title?.trim() || prompt.trim().split('\n')[0]).slice(0, 60) })
      send(201, store.detail(task))
      setImmediate(q.kick)
    } catch (err) {
      if (err?.status) return fail(err.status, err.message)
      if (!res.headersSent) fail()
      else res.destroy()
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const baseDir = process.env.FACTORY_DATA_BASE || root
  const cfg = config()
  const store = database(baseDir)
  const q = queue(baseDir, store, cfg)
  const jobs = jobService(existsSync(join(baseDir, 'jobs')) ? baseDir : root, store, cfg)
  const hub = quotaService(baseDir, store, cfg)
  const recent = recentWorkService(store, cfg)
  const data = analytics(baseDir, store, cfg)
  const videoScores = createVideoScoreService(baseDir, { cfg, data })
  const serve = handler(baseDir, store, q, cfg, port, hub, recent, jobs, data, videoScores, hosts)
  try {
    for (const host of hosts) {
      const server = http.createServer({ requestTimeout: 15000 }, serve)
      await new Promise((ok, no) => server.once('error', no).listen(port, host, ok))
    }
    void q.granary()
    store.recover()
    hub.start()
    jobs.start()
    q.kick()
    console.log('Agent Factory v1.0.0 服务已启动:', hosts.map(h => `http://${h}:${port}`).join(', '))
  } catch {
    console.error('服务启动失败，请检查绑定地址与端口')
    process.exit(1)
  }
}

import { cleaner, proxyOK } from './config.mjs'
import { computeCostMetrics } from './cost.mjs'
import { catalog, routeFor } from './models.mjs'
import { cachedProbe } from './probe.mjs'
import { rpc } from './pi.mjs'
import { workspace, collect, shell, safe } from './files.mjs'

export function queue(root, store, cfg, launch) {
  const clean = cleaner(cfg)
  let active, loop

  function models(tier) {
    return routeFor(tier).map(({ id: model }) => ({ provider: 'openai', model, key: 'openai/' + model }))
  }

  // In isolated tests a missing probe transport fails closed rather than touching the network.
  const lookup = cachedProbe(cfg, launch ? (cfg.listFetch || (() => { throw Error() })) : undefined)
  let list = { status: 'checking', listed: [] }

  async function granary() {
    const reachable = await proxyOK(cfg.proxy)
    if (reachable) lookup().then(value => { list = value })
    const entries = catalog.map(({ tier, id, label, contextWindow, cost }, i) => {
      const h = store.health('openai/' + id)
      const listed = list.listed[i] ?? null
      const inference = h.status === 'cooldown' && h.cooldown_until <= Date.now() ? 'unchecked' : h.status
      let status = inference
      if (!cfg.keys.openai) status = 'missing_key'
      else if (h.cooldown_until > Date.now()) status = 'cooldown'
      else if (!reachable) status = 'proxy_unreachable'
      else if (list.status === 'invalid_key') status = 'invalid_key'
      else if (listed === false) status = 'not_listed'
      else if (inference === 'unchecked') status = listed ? 'listed' : list.status
      return { ...h, tier, id, label, contextWindow, cost, listed, inference, status }
    })
    const primary = entries.slice(0, 2)
    const status = ['missing_key', 'ready', 'listed', 'checking', 'proxy_unreachable', 'invalid_key', 'unavailable', 'model_unavailable', 'cooldown']
      .find(s => primary.some(h => h.status === s)) || primary[0].status
    return {
      proxy: !cfg.proxy ? 'direct' : reachable ? 'reachable' : 'proxy_unreachable',
      list_status: list.status,
      list_checked_at: list.at,
      pools: [{ provider: 'openai', status, today: entries.reduce((sum, h) => sum + h.today, 0), models: entries }]
    }
  }

  async function run(t, signal) {
    const id = t.id
    const update = fields => store.change(id, fields)
    const log = message => store.event(id, 'log', clean(message))
    const route = message => store.event(id, 'route', message)
    const end = (status, summary) => update({ status, summary: clean(summary).slice(0, 2000), ended_at: Date.now() })
    update({ status: 'running', started_at: Date.now() })
    try {
      if (!models(t.tier).length) return end('failed', '旧任务的模型档位不可用，请重新选择')
      const cwd = workspace(root, t)
      let tokens = 0, inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, costUsd = 0, attempts = 0
      const reachable = await proxyOK(cfg.proxy)
      for (const { provider, model, key } of models(t.tier)) {
        if (signal.aborted) return
        if (!cfg.keys[provider]) { route(key + ' · missing_key'); continue }
        if (store.health(key).cooldown_until > Date.now()) { route(key + ' · 冷却中，跳过'); continue }
        if (!reachable) { route(key + ' · proxy_unreachable'); continue }
        route(key + ' · 启动')
        update({ provider_used: provider, model_used: model })
        store.record(key, 'checking')
        attempts++
        const result = await rpc({
          provider, model, tier: t.tier, cfg, cwd,
          onCall: () => store.record(key, 'checking', 1),
          home: safe(root, 'data/pi/' + id + '/' + model),
          prompt: t.prompt, signal, log
        }, launch)
        const { status } = result
        store.record(key, status === 'cancelled' ? 'unchecked' : status, 0, status === 'cooldown' ? Date.now() + 5 * 3600000 : 0)
        if (signal.aborted) return
        tokens += result.tokens || 0
        inputTokens += result.input_tokens || 0
        outputTokens += result.output_tokens || 0
        cacheReadTokens += result.cache_read_tokens || 0
        const turnMetrics = computeCostMetrics({
          model_used: model, provider_used: provider,
          calls: result.calls || 0, tokens: result.tokens || 0,
          input_tokens: result.input_tokens || 0, output_tokens: result.output_tokens || 0,
          cache_read_tokens: result.cache_read_tokens || 0, cost_usd: result.cost_usd || 0
        })
        if (typeof turnMetrics.cost_usd === 'number' && Number.isFinite(turnMetrics.cost_usd)) costUsd += turnMetrics.cost_usd
        update({ tokens, input_tokens: inputTokens, output_tokens: outputTokens, cache_read_tokens: cacheReadTokens, cost_usd: costUsd, cost_source: turnMetrics.cost_source })
        route(key + ' · ' + status)
        if (status === 'unverified' || status === 'invalid_key' || status === 'proxy_unreachable') break
        if (status !== 'ready') continue
        if (t.verify_cmd) {
          log('正在验收')
          const { code, out } = await shell(t.verify_cmd, cwd, signal)
          if (signal.aborted) return
          update({ verify_exit_code: code })
          log('验收退出码 ' + code + ' ' + out)
          if (code !== 0) return end('failed', '验收未通过，退出码 ' + code + ' ' + out)
        }
        collect(root, store, id, cwd, clean)
        return end('needs_review', result.summary || '执行完成，请验收')
      }
      end('failed', attempts ? '模型均未完成，查看轮换记录' : '没有可用模型，请检查凭据、代理或冷却状态')
    } catch {
      if (!signal.aborted) end('failed', '任务执行或产物安全检查失败')
    }
  }

  function kick() {
    if (!loop) {
      loop = (async () => {
        let task
        while ((task = store.next())) {
          active = { id: task.id, abort: new AbortController() }
          await run(task, active.abort.signal)
          active = null
        }
      })().finally(() => { loop = null; if (store.next()) kick() })
    }
    return loop
  }

  function action(id, name) {
    const t = store.get(id)
    if (!t) return false
    if (name === 'cancel' && ['running', 'queued'].includes(t.status)) {
      if (active?.id === id) active.abort.abort()
      store.change(id, { status: 'cancelled', ended_at: Date.now(), summary: '已取消' })
    } else if (t.status === 'needs_review' && ['approve', 'reject'].includes(name)) {
      store.change(id, name === 'approve' ? { status: 'done' } : { status: 'failed', summary: '已打回 · ' + t.summary })
    } else return false
    return true
  }

  return { kick, action, granary }
}

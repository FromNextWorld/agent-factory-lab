import { fetch, ProxyAgent } from 'undici'
import { modelNames, openaiBaseUrl } from './models.mjs'

// Read-only visibility probe via GET /v1/models. Never triggers inference.
export async function probe(cfg, upstream = fetch) {
  const result = (status, ids) => ({ status, at: Date.now(), listed: modelNames.map(id => ids ? ids.has(id) : null) })
  if (!cfg.keys.openai) return result('missing_key')
  let dispatcher
  try {
    if (cfg.proxy) dispatcher = new ProxyAgent(cfg.proxy)
    const base = cfg.baseUrl || openaiBaseUrl
    const res = await upstream(base + '/models', {
      method: 'GET',
      redirect: 'error',
      dispatcher,
      signal: AbortSignal.timeout(12000),
      headers: { authorization: 'Bearer ' + cfg.keys.openai }
    })
    if (!res.ok) {
      await res.body?.cancel()
      return result([401, 403].includes(res.status) ? 'invalid_key' : res.status === 429 ? 'list_limited' : 'list_error')
    }
    const { data } = await res.json()
    if (!Array.isArray(data)) return result('list_error')
    return result('ok', new Set(data.map(m => m.id)))
  } catch {
    return result(cfg.proxy ? 'proxy_unreachable' : 'list_error')
  } finally {
    await dispatcher?.close().catch(() => {})
  }
}

export function cachedProbe(cfg, upstream) {
  let last, pending
  return async () => {
    if (last && Date.now() - last.at < (last.status === 'ok' ? 300000 : 30000)) return last
    if (!pending) pending = probe(cfg, upstream).then(value => last = value).finally(() => { pending = null })
    return pending
  }
}

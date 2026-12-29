import { ProxyAgent, Request, fetch as transport } from 'undici'
import { openaiBaseUrl, permitted } from './models.mjs'

const expectedEndpoint = openaiBaseUrl + '/responses'

// Install before Pi, pinning one fixed inference destination and disabling redirects.
export function restrictedFetch(upstream, provider, model, proxy, report = () => {}, tier = 'auto', options = {}) {
  if (!permitted(provider, tier, model)) throw Error('未知模型')
  const maxCalls = Number(options?.maxCalls || 0)
  const onLimit = typeof options?.onLimit === 'function' ? options.onLimit : () => {}
  let calls = 0
  const dispatcher = proxy ? new ProxyAgent(proxy) : undefined
  return async (input, init) => {
    const req = new Request(input, init)
    if (req.method !== 'POST' || req.url !== expectedEndpoint || JSON.parse(await req.clone().text()).model !== model) {
      throw Error('模型路由被拒绝')
    }
    if (maxCalls > 0 && calls >= maxCalls) {
      onLimit('calls')
      throw Error('超出调用次数上限')
    }
    calls++
    const res = await upstream(req, { dispatcher, redirect: 'error' })
    report(res.status)
    return res
  }
}

if (process.env.FACTORY_MODEL && process.env.FACTORY_PROVIDER) {
  await import('../../node_modules/@earendil-works/pi-coding-agent/dist/core/http-dispatcher.js')
  const maxCalls = Number(process.env.FACTORY_MAX_CALLS || 0)
  const guarded = restrictedFetch(
    transport,
    process.env.FACTORY_PROVIDER,
    process.env.FACTORY_MODEL,
    process.env.HTTPS_PROXY,
    code => process.stderr.write('factory-status ' + code + '\n'),
    process.env.FACTORY_TIER || 'invalid',
    { maxCalls, onLimit: kind => process.stderr.write('factory-limit ' + kind + '\n') }
  )
  Object.defineProperty(globalThis, 'fetch', {
    get: () => process.env.FACTORY_CHECK === '1' ? async () => { throw Error('只检查本地配置') } : guarded,
    configurable: false
  })
}

import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import net from 'node:net'
import { modelNames, openaiBaseUrl } from './models.mjs'

export const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
export { modelNames, openaiBaseUrl }

export function parseBindHosts(raw = process.env.FACTORY_BIND_HOSTS) {
  if (!raw || typeof raw !== 'string' || !raw.trim()) return ['127.0.0.1']
  const list = []
  const seen = new Set()
  for (const part of raw.split(',')) {
    const h = part.trim()
    if (!h) continue
    if (net.isIP(h) === 0) throw Error('绑定地址无效: ' + h)
    if (!seen.has(h)) {
      seen.add(h)
      list.push(h)
    }
  }
  return list.length ? list : ['127.0.0.1']
}

export const hosts = Object.freeze(parseBindHosts())
export const port = Number(process.env.FACTORY_PORT || 8790)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('端口配置错误')

export function userKey() {
  if (process.platform !== 'win32' || process.env.FACTORY_ISOLATED_TEST === '1') return ''
  try {
    const data = execFileSync(
      join(process.env.SystemRoot, 'System32', 'reg.exe'),
      ['query', 'HKCU\\Environment', '/v', 'OPENAI_API_KEY'],
      { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    )
    return data.match(/OPENAI_API_KEY\s+REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i)?.[1].trim() || ''
  } catch {
    return ''
  }
}

export function proxyAddress() {
  if (process.env.FACTORY_ISOLATED_TEST === '1') return ''
  let raw = process.env.HTTPS_PROXY || process.env.HTTP_PROXY
  if (!raw && process.platform === 'win32') {
    for (const name of ['HTTPS_PROXY', 'HTTP_PROXY']) {
      if (raw) break
      try {
        const data = execFileSync(
          join(process.env.SystemRoot, 'System32', 'reg.exe'),
          ['query', 'HKCU\\Environment', '/v', name],
          { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
        )
        raw = data.match(new RegExp(name + String.raw`\s+REG_(?:EXPAND_)?SZ\s+([^\r\n]+)`, 'i'))?.[1].trim() || ''
      } catch {}
    }
  }
  if (!raw && process.platform === 'win32') {
    try {
      const r = execFileSync(
        join(process.env.SystemRoot, 'System32', 'reg.exe'),
        ['query', String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`],
        { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      )
      if (/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(r)) {
        const value = r.match(/ProxyServer\s+REG_SZ\s+(.+)/i)?.[1].trim()
        raw = value?.match(/(?:^|;)https=([^;]+)/i)?.[1] || value?.match(/(?:^|;)http=([^;]+)/i)?.[1] || value
      }
    } catch {}
  }
  if (!raw) return ''
  try {
    const u = new URL(raw.includes('://') ? raw : 'http://' + raw)
    if (['http:', 'https:'].includes(u.protocol)) return u.href
  } catch {}
  return 'invalid'
}

export async function proxyOK(proxy) {
  if (!proxy) return true
  if (proxy === 'invalid') return false
  const url = new URL(proxy)
  return new Promise(resolve => {
    const socket = net.connect(Number(url.port) || (url.protocol === 'https:' ? 443 : 80), url.hostname)
    const finish = ok => {
      socket.destroy()
      resolve(ok)
    }
    socket.on('connect', () => finish(true)).on('error', () => finish(false)).setTimeout(1200, () => finish(false))
  })
}

export function config() {
  const key = process.env.FACTORY_ISOLATED_TEST === '1' ? '' : process.env.OPENAI_API_KEY?.trim() || userKey()
  return { keys: { openai: key }, models: { openai: modelNames }, proxy: proxyAddress(), baseUrl: openaiBaseUrl }
}

const SECRET_PREFIX_RE = /\b(?:s[k]|p[k]|r[k]|oc)[_-][\w.-]{6,}|\b(?:gh[pousr]|github_pat)_[\w.-]{6,}/ig

export function cleaner(cfg) {
  const secrets = [...Object.values(cfg.keys || {}), cfg.proxy].filter(Boolean)
  return value => {
    let s = String(value)
    for (const secret of secrets) s = s.replaceAll(secret, '[已隐藏]')
    return s
      .replace(/(?:authorization|proxy-authorization|x-api-key|api[_-]?key|bearer)\s*[:= ]+[^\r\n]*/ig, '[已隐藏]')
      .replace(/https?:\/\/[^/\s]+@[^ \r\n]*/gi, '[已隐藏]')
      .replace(SECRET_PREFIX_RE, '[已隐藏]')
  }
}

const TOKEN_RE = /\b(?:s[k]|p[k]|r[k]|oc)[_-][A-Za-z0-9._-]{6,}|\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{6,}|\bAIza[0-9A-Za-z_-]{10,}|\bya29\.[0-9A-Za-z._-]{10,}|\bxox[baprs]-[A-Za-z0-9-]{8,}|\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]{6,}){0,2}/g
const WIN_USER_PATH_RE = /[A-Za-z]:\\[U]sers\\[^\r\n"'<>|;,\]]+/gi
const WIN_USER_SLASH_RE = /[A-Za-z]:\/[U]sers\/[^\r\n"'<>|;,\]]+/gi

export function sanitizeText(value, maxLen = 120) {
  let s = String(value ?? '')
  if (!s) return ''
  s = s.replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@[^\s"'<>]+/gi, '[已隐藏]')
  s = s.replace(/https?:\/\/[^/\s@]+@[^\s"'<>]+/gi, '[已隐藏]')
  s = s.replace(
    /\b(?:proxy-authorization|authorization|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|set-cookie|cookie)\b\s*[:=]\s*[^\r\n;,]+/gi,
    '[已隐藏]'
  )
  s = s.replace(/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, '[已隐藏]')
  s = s.replace(TOKEN_RE, '[已隐藏]')
  s = s.replace(/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g, '[邮箱已隐藏]')
  s = s.replace(WIN_USER_PATH_RE, '[路径已隐藏]')
  s = s.replace(WIN_USER_SLASH_RE, '[路径已隐藏]')
  s = s.replace(/(^|[\s"'(\[=:,;])\/(?:home|Users)\/[^/\s"'<>|;,\]]+(?:\/[^\s"'<>|;,\]]*)*/g, '$1[路径已隐藏]')
  s = s.replace(/(^|[\s"'(\[=:,;])~\/\.[^\s"'<>|;,\]]*/g, '$1[路径已隐藏]')
  s = s.replace(/%APPDATA%[^\s"'<>|;,\]]*/gi, '[路径已隐藏]')
  s = s.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (maxLen > 0 && s.length > maxLen) {
    return s.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…'
  }
  return s
}

export function redactMultiline(value, { secrets = [], maxLen = 0 } = {}) {
  let s = String(value ?? '')
  if (!s) return ''
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      s = s.replaceAll(secret, '[已隐藏]')
    }
  }
  s = s.replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@[^\s"'<>]+/gi, '[已隐藏]')
  s = s.replace(/https?:\/\/[^/\s@]+@[^\s"'<>]+/gi, '[已隐藏]')
  s = s.replace(
    /\b(?:proxy-authorization|authorization|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|set-cookie|cookie)\b\s*[:=]\s*[^\r\n;,]+/gi,
    '[已隐藏]'
  )
  s = s.replace(/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, '[已隐藏]')
  s = s.replace(
    /\b(?:token|secret|password|passwd|pwd|cookie|sessionid)\b["']?\s*[:=]\s*(?!\d+\b)[^\s;,]+/gi,
    '[已隐藏]'
  )
  s = s.replace(TOKEN_RE, '[已隐藏]')
  s = s.replace(/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g, '[邮箱已隐藏]')
  s = s.replace(WIN_USER_PATH_RE, '[路径已隐藏]')
  s = s.replace(WIN_USER_SLASH_RE, '[路径已隐藏]')
  s = s.replace(/(^|[\s"'(\[=:,;])\/(?:home|Users)\/[^/\s"'<>|;,\]]+(?:\/[^\s"'<>|;,\]]*)*/g, '$1[路径已隐藏]')
  s = s.replace(/(^|[\s"'(\[=:,;])~\/\.[^\s"'<>|;,\]]*/g, '$1[路径已隐藏]')
  s = s.replace(/%APPDATA%[^\s"'<>|;,\]]*/gi, '[路径已隐藏]')
  s = s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
  if (maxLen > 0 && s.length > maxLen) {
    return s.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…'
  }
  return s
}

export function isAllowedHubIp(rawIp) {
  if (typeof rawIp !== 'string') return false
  let ip = rawIp.trim()
  if (!ip) return false
  if (ip.toLowerCase().startsWith('::ffff:')) {
    ip = ip.slice(7)
  }
  if (ip === '127.0.0.1' || ip === '::1') return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return false
  const octets = m.slice(1)
  for (const part of octets) {
    if (part.length > 1 && part.startsWith('0')) return false
    const n = Number(part)
    if (n < 0 || n > 255) return false
  }
  const a = Number(octets[0])
  const b = Number(octets[1])
  // RFC 6598 shared address space (100.64.0.0/10) for private overlay networks
  return a === 100 && b >= 64 && b <= 127
}

export function isLoopbackIp(rawIp) {
  if (typeof rawIp !== 'string') return false
  let ip = rawIp.trim()
  if (ip.toLowerCase().startsWith('::ffff:')) {
    ip = ip.slice(7)
  }
  return ip === '127.0.0.1' || ip === '::1'
}

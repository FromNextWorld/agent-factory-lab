import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync,
  rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve, relative, dirname } from 'node:path'

export function check(ok, message, code = 1) {
  if (!ok) throw Object.assign(new Error(message), { exitCode: code })
}

export const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export const digest = value => hash(JSON.stringify(value))

export function id(value) {
  check(typeof value === 'string' && /^[a-z][a-z0-9_-]{0,47}$/.test(value) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(value), 'Invalid identifier')
  return value
}

export function parts(name) {
  check(typeof name === 'string' && name.length <= 240 && name.split('/').every(part =>
    /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(part) && !part.endsWith('.') &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)), 'Invalid relative path')
  return name.split('/')
}

export function stat(path) {
  return lstatSync(path, { throwIfNoEntry: false })
}

// Only descend through real directories under the selected tenant.
export function local(root, name) {
  let path = root
  for (const part of parts(name)) {
    path = join(path, part)
    const entry = stat(path)
    check(!entry || (!entry.isSymbolicLink() && (entry.isDirectory() || entry.isFile())),
      'Links and special files are not supported')
  }
  const rel = relative(root, path)
  check(rel && !isAbsolute(rel) && !rel.startsWith('..'), 'Path outside tenant')
  return path
}

export function bytes(path) {
  const info = stat(path)
  check(info?.isFile() && info.nlink === 1 && info.size <= 8 * 1024 * 1024, 'Missing, shared or oversized file')
  return readFileSync(path)
}

export function json(path, fallback) {
  if (fallback !== undefined && !existsSync(path)) return fallback
  return JSON.parse(bytes(path).toString('utf8'))
}

export function save(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = path + '.' + randomUUID()
  try {
    writeFileSync(tmp, JSON.stringify(value) + '\n', { flag: 'wx' })
    renameSync(tmp, path)
  } finally {
    rmSync(tmp, { force: true })
  }
}

export function context(options = {}, env = process.env) {
  const file = options.config || env.LAB_CONFIG
  const config = file ? json(resolve(file)) : {}
  check(config && Object.getPrototypeOf(config) === Object.prototype, 'Expected a config object')
  const tenants = config.tenants === undefined ? ['default'] : config.tenants
  check(Array.isArray(tenants) && tenants.length && new Set(tenants.map(id)).size === tenants.length,
    'Expected unique tenant IDs')
  const tenant = id(options.tenant ?? 'default')
  check(tenants.includes(tenant), 'Unknown tenant')
  const home = realpathSync(env.LAB_HOME || resolve(file ? dirname(resolve(file)) : '.', config.root ?? '.'))
  const root = local(home, tenant)
  check(stat(root)?.isDirectory(), 'Create the tenant directory first')
  const targets = config.targets ?? []
  check(Array.isArray(targets) && new Set(targets.map(t => id(t.id))).size === targets.length,
    'Expected unique harness IDs')
  const paths = []
  for (const { path, mode } of targets) {
    const key = parts(path).join('/').normalize('NFKC').toLowerCase() + '/'
    check(key.startsWith('harnesses/') && key !== 'harnesses/' &&
      !paths.some(other => other.startsWith(key) || key.startsWith(other)) &&
      ['copy', 'link'].includes(mode), 'Expected disjoint harness directories and valid modes')
    paths.push(key)
  }
  const site = env.LAB_SITE ?? config.site ?? ''
  if (site) {
    const url = new URL(site)
    check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
      'Expected a plain HTTPS site')
  }
  return { root, tenant, targets, site, path: name => local(root, name) }
}

// Serialize one CLI mutation at a time. A stale lock requires operator inspection.
export function exclusive(ctx, action) {
  const lock = ctx.path('state/busy')
  mkdirSync(dirname(lock), { recursive: true })
  mkdirSync(lock)
  try { return action() } finally { rmdirSync(lock) }
}

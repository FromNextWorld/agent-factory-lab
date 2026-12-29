import { join, resolve, relative, isAbsolute, sep } from 'node:path'
import { mkdirSync, existsSync, lstatSync, realpathSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'

export function valid(name) {
  return typeof name === 'string' && name.length <= 160 && name.split('/').every(s =>
    /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(s) && !/[ .]$/.test(s) &&
    !/^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(s) && s.toLowerCase() !== 'node_modules')
}

export function safe(root, name) {
  if (!valid(name)) throw Error('路径不可用')
  let p = resolve(root)
  for (const part of name.split('/')) {
    p = join(p, part)
    if (existsSync(p)) {
      const s = lstatSync(p)
      const rel = relative(root, realpathSync.native(p))
      if (s.isSymbolicLink() || (!s.isDirectory() && (!s.isFile() || s.nlink !== 1)) || isAbsolute(rel) || rel.split(sep).includes('..')) {
        throw Error('拒绝链接')
      }
    } else if (lstatSync(p, { throwIfNoEntry: false })) {
      throw Error('拒绝链接')
    }
  }
  return p
}

export function workspace(root, t) {
  const p = safe(root, 'data/jobs/' + t.id + '/' + t.cwd)
  mkdirSync(p, { recursive: true })
  return p
}

const digest = b => createHash('sha256').update(b).digest('hex')

export function collect(root, store, id, dir, clean) {
  let count = 0, total = 0
  function visit(prefix) {
    for (const f of readdirSync(prefix ? safe(dir, prefix) : dir)) {
      const name = prefix ? prefix + '/' + f : f
      if (!valid(name) || /(\.db|\.log|\.pem|\.key|\.sqlite|\.pfx)$/i.test(f)) continue
      const p = safe(dir, name), s = lstatSync(p)
      if (s.isDirectory()) { visit(name); continue }
      if (++count > 100 || s.size > 10_000_000 || (total += s.size) > 30_000_000) throw Error('产物超限')
      const bytes = readFileSync(p)
      if (clean(bytes.toString()) !== bytes.toString()) throw Error('产物含敏感信息')
      const filename = name.replaceAll('/', '__')
      const dest = safe(root, 'artifacts/' + id)
      mkdirSync(dest, { recursive: true })
      writeFileSync(safe(dest, filename), bytes, { flag: 'wx' })
      store.run('INSERT INTO artifacts VALUES(?,?,?,?)', id, filename, bytes.length, digest(bytes))
    }
  }
  visit('')
}

export function download(root, store, id, name) {
  const ref = store.files(id).find(x => x.filename === name)
  if (!ref || !valid(name) || name.includes('/')) throw Error('未登记')
  const p = safe(root, 'artifacts/' + id + '/' + name)
  if (lstatSync(p).size !== ref.size) throw Error('产物已变化')
  const b = readFileSync(p)
  if (digest(b) !== ref.sha256) throw Error('产物已变化')
  return b
}

// Restricted command subset. Only quoted literal operands reach Git Bash / POSIX sh.
export function parseCommand(input, cwd) {
  if (typeof input !== 'string' || input.length > 1024) throw Error('命令过长')
  return input.split('&&').map(s => {
    const line = s.trim()
    if (/^(true|false|pwd|ls|exit [0-9]{1,3})$/.test(line)) return line === 'ls' ? 'command ls' : line
    const m = /^(test -[efs]|cat|wc -[lc]|node --check|mkdir|grep -[qF]+ [\p{L}\p{N}_.-]+) (.+)$/u.exec(line)
    if (!m) throw Error('超出安全命令范围')
    safe(cwd, m[2])
    return m[1] + " '" + m[2] + "'"
  }).join(' && ')
}

export function shell(cmd, cwd, signal) {
  const line = parseCommand(cmd, cwd)
  const win = process.platform === 'win32'
  const bash = win ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/bash'
  const env = win
    ? { SystemRoot: process.env.SystemRoot, PATH: 'C:\\Program Files\\Git\\usr\\bin;C:\\Program Files\\nodejs' }
    : { PATH: '/usr/bin:/bin' }
  return new Promise(resolve => {
    const p = spawn(bash, ['--noprofile', '--norc', '-c', line], { cwd, env, signal, timeout: 15000, windowsHide: true })
    let out = ''
    for (const stream of [p.stdout, p.stderr]) stream.on('data', chunk => { if (out.length < 4096) out += chunk.toString() })
    p.on('error', () => resolve({ code: 125, out: '命令未能启动' }))
    p.on('close', code => resolve({ code: code ?? 125, out: out.slice(0, 4096) }))
  })
}

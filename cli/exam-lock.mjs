import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { bytes, check, digest, exclusive, hash, id, json } from './paths.mjs'
import { checkReuse } from './reuse.mjs'

export const TAMPERED = 23
export const BYPASS = 24

function fingerprint(ctx, file) {
  check(typeof file === 'string' && /^work\/[^\s]+\.test\.mjs$/.test(file), 'Expected work/*.test.mjs')
  const data = bytes(ctx.path(file))
  const source = data.toString('utf8')
  check(data.length && !/\.(skip|todo|only)\s*\(|\b(skip|todo|only|mockBypass|fakePass)\s*:\s*true/i.test(source),
    'Disabled or empty exam', BYPASS)
  return { file, bytes: data.length, sha256: hash(data) }
}

function lockPath(ctx, task) {
  return ctx.path('state/exams/' + id(task) + '.json')
}

export function lockExam(ctx, task, exams) {
  return exclusive(ctx, () => {
    const path = lockPath(ctx, task)
    check(Array.isArray(exams) && exams.length > 0 && exams.length <= 32 &&
      new Set(exams.map(f => f.toLowerCase())).size === exams.length, 'Provide distinct exams')
    const files = exams.map(file => fingerprint(ctx, file))
    const lock = { version: 1, tenant: ctx.tenant, task, runner: 'node-test-tap', files }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(lock) + '\n', { flag: 'wx' })
    return { pin: digest(lock), files: files.length }
  })
}

function verify(ctx, task, pin) {
  try {
    const lock = json(lockPath(ctx, task))
    check(lock.version === 1 && lock.tenant === ctx.tenant && lock.task === task &&
      lock.runner === 'node-test-tap' && lock.files.length && digest(lock) === pin, 'Lock mismatch')
    for (const expected of lock.files) {
      check(digest(fingerprint(ctx, expected.file)) === digest(expected), 'Exam mismatch')
    }
    return lock.files.map(row => row.file)
  } catch {
    check(false, 'Exam or lock changed, missing or invalid', TAMPERED)
  }
}

export function gate(ctx, task, pin, requireReuse = true, env = process.env) {
  return exclusive(ctx, () => {
    const files = verify(ctx, task, pin)
    for (const key of ['MOCK_BYPASS', 'SKIP_REAL_CHECK', 'BYPASS_EXAM', 'USE_MOCK_DATA', 'NODE_OPTIONS']) {
      check(!env[key] || /^(false|0)$/i.test(env[key]), 'Unsafe runner option', BYPASS)
    }
    if (requireReuse) checkReuse(ctx, task)
    const clean = {}
    for (const key of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'PATH']) if (env[key]) clean[key] = env[key]
    const results = []
    for (const file of files) {
      const child = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], {
        cwd: ctx.root, env: clean, encoding: 'utf8', windowsHide: true, timeout: 30000
      })
      verify(ctx, task, pin)
      if (requireReuse) checkReuse(ctx, task)
      const output = child.stdout || ''
      check(!/^# (?:skipped|todo) [1-9]/im.test(output), 'Skipped or pending exam', BYPASS)
      // Node can report the file itself as a passing test if it registered no cases.
      const cases = output.split(/\r?\n/).filter(line => line.startsWith('# Subtest: '))
      check(cases.some(line => !line.replace(/\\+/g, '/').endsWith(file)), 'No named tests')
      const count = Number(output.match(/^# tests (\d+)\s*$/m)?.[1])
      const pass = Number(output.match(/^# pass (\d+)\s*$/m)?.[1])
      check(!child.error && child.status === 0 && count > 0 && count === pass, 'Exam failed or incomplete')
      results.push(count)
    }
    return { ok: true, files: files.length, tests: results.reduce((a, b) => a + b, 0), reuse: requireReuse }
  })
}

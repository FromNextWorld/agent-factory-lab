import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
  existsSync, symlinkSync, realpathSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { context } from './paths.mjs'
import { syncSkills } from './sync.mjs'
import { checkReuse, reuse } from './reuse.mjs'
import { gate, lockExam, TAMPERED, BYPASS } from './exam-lock.mjs'

const load = name => JSON.parse(readFileSync(name, 'utf8'))
const config = load('examples/lab.example.json')
const catalog = load('examples/catalog.example.json')
const exam = 'work/shape.test.mjs'
const passing = "import test from 'node:test'\ntest('shape', () => {})\n"

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lab-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'default')
  const file = name => join(root, name)
  function put(name, value) {
    mkdirSync(dirname(file(name)), { recursive: true })
    writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value))
  }
  put('skills/contrast/SKILL.md', 'Shape contrast')
  put('skills/contrast/data/table.txt', 'blue')
  put('assets/palette.txt', 'blue orange')
  put('work/output/result.txt', 'checked shapes')
  put('catalog.json', catalog)
  put(exam, passing)
  const cfg = join(dir, 'lab.json')
  function setup(value) {
    writeFileSync(cfg, JSON.stringify(value))
    return context({ config: cfg }, {})
  }
  const ctx = setup(config)
  const run = (...args) => {
    const env = { LAB_CONFIG: cfg }
    for (const key of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'PATH']) {
      if (process.env[key]) env[key] = process.env[key]
    }
    const result = spawnSync(process.execPath, [resolve('cli/cli.mjs'), ...args], {
      cwd: dir, env, encoding: 'utf8', windowsHide: true
    })
    return { status: result.status, body: JSON.parse(result.stdout || result.stderr) }
  }
  return { ctx, file, put, run, setup, dir }
}

const opts = { task: 'shape', query: 'CHART', ref: 'palette', action: 'check shapes', proof: 'work/output/result.txt' }
function used(ctx) {
  for (const phase of ['find', 'open', 'use']) reuse(ctx, phase, opts)
}
const fails = code => error => error.exitCode === code

test('default tenant, optional site and isolated configuration', t => {
  const { dir, run } = fixture(t)
  assert.equal(run('config').body.site, config.site)
  assert.equal(run('config', '--tenant', 'other').status, 1)
  assert.equal(run('config', '--typo').status, 1)
  assert.equal(context({}, { LAB_HOME: dir }).tenant, 'default')
  assert.equal(context({}, { LAB_HOME: dir }).site, '')
})

test('reject aliasing, traversal, overlapping targets and invalid site', t => {
  const { setup, ctx } = fixture(t)
  for (const bad of ['..', 'a/../b', '/outside', 'x\\other', 'a:stream', 'nul.txt', 'root/.env']) {
    assert.throws(() => ctx.path(bad))
  }
  assert.throws(() => setup({ ...config, tenants: ['default', 'default'] }))
  assert.throws(() => setup({ ...config, site: 'relative' }))
  assert.throws(() => setup({ ...config, targets: [
    config.targets[0], { id: 'nest', path: 'harnesses/Studio', mode: 'copy' }
  ] }))
})

test('preview writes nothing, link and copy are idempotent, same-size changes propagate', t => {
  const { file, ctx, put } = fixture(t)
  const sync = apply => syncSkills(ctx, 'contrast', apply).results.map(r => r.action)
  assert.deepEqual(sync(false), ['create', 'create'])
  assert.equal(existsSync(file('harnesses')), false)
  assert.equal(existsSync(file('state')), false)
  assert.deepEqual(sync(true), ['create', 'create'])
  assert.deepEqual(sync(true), ['current', 'current'])
  assert.equal(realpathSync(file('harnesses/bench/skills/contrast')), realpathSync(file('skills/contrast')))
  put('skills/contrast/data/table.txt', 'cyan')
  assert.deepEqual(sync(true), ['update', 'current'])
  assert.equal(readFileSync(file('harnesses/studio/skills/contrast/data/table.txt'), 'utf8'), 'cyan')
  assert.equal(readdirSync(file('state/backups')).length, 1)
})

test('preflight preserves unrelated harness directories and prevents partial writes', t => {
  const { file, ctx, put } = fixture(t)
  put('harnesses/bench/skills/contrast/README.md', 'local')
  assert.throws(() => syncSkills(ctx, 'contrast', true), /Conflict/)
  assert.equal(existsSync(file('harnesses/studio')), false)
})

test('manual edit and nested junction are never overwritten or copied', t => {
  const { file, ctx, put } = fixture(t)
  syncSkills(ctx, 'contrast', true)
  put('harnesses/studio/skills/contrast/SKILL.md', 'manual')
  assert.throws(() => syncSkills(ctx, 'contrast', true), /Conflict/)
  symlinkSync(file('assets'), file('skills/contrast/shared'), 'junction')
  assert.throws(() => syncSkills(ctx, 'contrast'), /Links/)
})

test('real CLI sync defaults to preview and a busy writer fails closed', t => {
  const { run, file } = fixture(t)
  assert.equal(run('sync', '--skill', 'contrast').body.applied, false)
  mkdirSync(file('state/busy'), { recursive: true })
  assert.equal(run('sync', '--apply', '--skill', 'contrast').status, 1)
  assert.ok(existsSync(file('state/busy')))
})

test('search excludes inactive and differently scoped records', t => {
  const { ctx, put } = fixture(t)
  const data = structuredClone(catalog)
  data.items[0].enabled = false
  data.items[1].tenant = 'second'
  put('catalog.json', data)
  assert.deepEqual(reuse(ctx, 'find', opts), [])
  assert.throws(() => reuse(ctx, 'open', opts))
  put('catalog.json', { ...catalog, tenant: 'second' })
  assert.throws(() => reuse(ctx, 'find', opts), /scope/)
})

test('recommendation and opening do not satisfy the use gate', t => {
  const { ctx } = fixture(t)
  assert.throws(() => reuse(ctx, 'open', opts))
  assert.equal(reuse(ctx, 'find', opts).length, 2)
  assert.throws(() => reuse(ctx, 'use', opts))
  reuse(ctx, 'open', opts)
  assert.throws(() => checkReuse(ctx, 'shape'))
  assert.throws(() => reuse(ctx, 'use', { ...opts, proof: 'assets/palette.txt' }))
  assert.throws(() => reuse(ctx, 'use', { ...opts, action: ' ' }))
})

test('use is idempotent, scoped to a task and evidence is rechecked', t => {
  const { ctx, put } = fixture(t)
  used(ctx)
  used(ctx)
  assert.equal(checkReuse(ctx, 'shape').uses, 1)
  assert.throws(() => checkReuse(ctx, 'another'))
  put(opts.proof, 'changed')
  assert.throws(() => checkReuse(ctx, 'shape'), /Evidence/)
})

test('changed content invalidates an open and a previous use', t => {
  const { ctx, put } = fixture(t)
  used(ctx)
  put('assets/palette.txt', 'grey yellow')
  assert.throws(() => reuse(ctx, 'use', opts), /phase/)
  assert.throws(() => checkReuse(ctx, 'shape'), /changed/)
  used(ctx)
  assert.equal(checkReuse(ctx, 'shape').uses, 1)
})

test('exam lock is write-once, requires its original pin and detects missing files', t => {
  const { ctx, file } = fixture(t)
  assert.throws(() => lockExam(ctx, 'shape', [exam, exam]))
  const { pin } = lockExam(ctx, 'shape', [exam])
  assert.throws(() => lockExam(ctx, 'shape', [exam]))
  assert.throws(() => gate(ctx, 'shape', 'wrong', false, {}), fails(TAMPERED))
  unlinkSync(file(exam))
  assert.throws(() => gate(ctx, 'shape', pin, false, {}), fails(TAMPERED))
})

test('changed lock or test before the run stops execution', t => {
  const { ctx, put } = fixture(t)
  const { pin } = lockExam(ctx, 'shape', [exam])
  put(exam, passing + '// changed')
  assert.throws(() => gate(ctx, 'shape', pin, false, {}), fails(TAMPERED))
  put(exam, passing)
  put('state/exams/shape.json', {})
  assert.throws(() => gate(ctx, 'shape', pin, false, {}), fails(TAMPERED))
})

test('disabled tests and unsafe environment options are rejected', t => {
  const { ctx, put } = fixture(t)
  put(exam, passing.replace('test(', 'test.skip('))
  assert.throws(() => lockExam(ctx, 'shape', [exam]), fails(BYPASS))
  put(exam, passing)
  const { pin } = lockExam(ctx, 'shape', [exam])
  assert.throws(() => gate(ctx, 'shape', pin, false, { MOCK_BYPASS: '1' }), fails(BYPASS))
})

test('child runner failures and dynamic skips cannot pass', t => {
  const { ctx, put } = fixture(t)
  put(exam, passing.replace('() => {}', "t => t['skip']('later')"))
  const first = lockExam(ctx, 'shape', [exam])
  assert.throws(() => gate(ctx, 'shape', first.pin, false, process.env), fails(BYPASS))
  put(exam, passing.replace('() => {}', '() => { throw Error() }'))
  const next = lockExam(ctx, 'other', [exam])
  assert.throws(() => gate(ctx, 'other', next.pin, false, process.env), fails(1))
})

test('an empty suite cannot count the file itself as an exam', t => {
  const { ctx, put } = fixture(t)
  put(exam, '// no tests')
  const { pin } = lockExam(ctx, 'shape', [exam])
  assert.throws(() => gate(ctx, 'shape', pin, false, process.env), fails(1))
})

test('post-run verification detects a self-modifying exam even on a passing run', t => {
  const { ctx, put } = fixture(t)
  put(exam, passing + "import { appendFileSync } from 'node:fs'\nappendFileSync(new URL(import.meta.url), ' ')")
  const { pin } = lockExam(ctx, 'shape', [exam])
  assert.throws(() => gate(ctx, 'shape', pin, false, process.env), fails(TAMPERED))
})

test('real CLI ties recommendation, open, use and two sealed exams together', t => {
  const { run, put } = fixture(t)
  put('work/other.test.mjs', passing)
  const lock = run('lock-exam', '--task', 'shape', '--exam', exam, '--exam', 'work/other.test.mjs')
  assert.equal(lock.status, 0)
  const args = ['--task', 'shape', '--pin', lock.body.pin]
  assert.equal(run('gate', ...args).status, 1)
  assert.equal(run('verify-exam', ...args).body.reuse, false)
  assert.equal(run('reuse', 'find', '--task', 'shape', '--query', 'chart').body.length, 2)
  const ref = ['--task', 'shape', '--ref', 'palette']
  assert.equal(run('reuse', 'open', ...ref).status, 0)
  assert.equal(run('reuse', 'use', ...ref, '--action', opts.action, '--proof', opts.proof).status, 0)
  assert.deepEqual(run('gate', ...args).body, { ok: true, files: 2, tests: 2, reuse: true })
})

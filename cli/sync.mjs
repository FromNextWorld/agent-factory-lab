import { cpSync, mkdirSync, readdirSync, readlinkSync, renameSync, symlinkSync } from 'node:fs'
import { join, resolve, relative, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { bytes, check, digest, exclusive, hash, id, json, local, parts, save, stat } from './paths.mjs'

// Include every relative name, empty directory and file digest. Never dereference a nested link.
export function tree(root) {
  check(stat(root)?.isDirectory() && stat(local(root, 'SKILL.md'))?.isFile(), 'Expected a skill directory')
  const rows = []
  function visit(folder) {
    for (const name of readdirSync(folder).sort()) {
      check(parts(name).length === 1, 'Invalid entry')
      const path = local(folder, name)
      const dir = stat(path).isDirectory()
      rows.push([relative(root, path).split('\\').join('/'), dir ? null : hash(bytes(path))])
      if (dir) visit(path)
    }
  }
  visit(root)
  return digest(rows)
}

function inspect(ctx, target, skill, src, revision) {
  const dest = join(ctx.path(target.path), skill)
  const entry = stat(dest)
  const stamp = ctx.path('state/sync/' + target.id + '/' + skill + '.json')
  let action = 'create'
  if (entry?.isSymbolicLink()) {
    const link = resolve(dirname(dest), readlinkSync(dest))
    action = target.mode === 'link' && relative(src, link) === '' ? 'current' : 'conflict'
  } else if (entry) {
    action = 'conflict'
    if (target.mode === 'copy' && entry.isDirectory() && stat(join(dest, 'SKILL.md'))?.isFile()) {
      const before = tree(dest)
      const prior = json(stamp, {})
      if (before === revision) action = 'current'
      else if (prior.path === target.path && prior.revision === before) action = 'update'
    }
  }
  return { target, dest, stamp, action }
}

export function syncSkills(ctx, name, apply = false) {
  const skill = id(name)
  check(ctx.targets.length, 'No harnesses configured')
  const src = ctx.path('skills/' + skill)
  function run() {
    const revision = tree(src)
    const plan = ctx.targets.map(target => inspect(ctx, target, skill, src, revision))
    const results = plan.map(({ target, action }) => ({ harness: target.id, mode: target.mode, action }))
    if (!apply) return { applied: false, revision, results }
    check(!plan.some(p => p.action === 'conflict'), 'Conflict with unmanaged or edited destination')
    for (const { target, action, dest, stamp } of plan) {
      if (action === 'current') continue
      mkdirSync(dirname(dest), { recursive: true })
      if (target.mode === 'link') {
        symlinkSync(src, dest, process.platform === 'win32' ? 'junction' : 'dir')
        continue
      }
      const temp = dest + '.' + randomUUID()
      cpSync(src, temp, { recursive: true, errorOnExist: true, force: false })
      check(tree(temp) === revision, 'Source changed during copy')
      const backup = ctx.path('state/backups/' + randomUUID())
      if (action === 'update') {
        mkdirSync(dirname(backup), { recursive: true })
        renameSync(dest, backup)
      }
      try {
        renameSync(temp, dest)
        save(stamp, { path: target.path, revision })
      } catch (error) {
        if (stat(dest)) renameSync(dest, temp)
        if (action === 'update') renameSync(backup, dest)
        throw error
      }
    }
    return { applied: true, revision, results }
  }
  return apply ? exclusive(ctx, run) : run()
}

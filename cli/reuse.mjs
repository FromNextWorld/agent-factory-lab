import { bytes, check, digest, exclusive, hash, id, json, save } from './paths.mjs'

const normalize = text => text.normalize('NFKC').trim().toLowerCase()

function catalog(ctx) {
  const data = json(ctx.path('catalog.json'))
  check(data.tenant === ctx.tenant && Array.isArray(data.items), 'Catalog scope mismatch')
  const names = new Set()
  return data.items.filter(item => {
    check(!names.has(id(item.id)), 'Ambiguous catalog entry')
    names.add(item.id)
    if (item.enabled !== true || item.tenant !== ctx.tenant) return false
    check(typeof item.description === 'string' && normalize(item.description) &&
      typeof item.version === 'string' && normalize(item.version), 'Missing description or version')
    if (item.kind === 'skill') check(item.file === 'skills/' + item.id + '/SKILL.md', 'Invalid skill')
    else check(item.kind === 'asset' && item.file.startsWith('assets/'), 'Invalid asset')
    return true
  })
}

function resource(ctx, item) {
  const data = bytes(ctx.path(item.file))
  check(data.length, 'Empty resource')
  const revision = digest([item.kind, item.file, item.version, hash(data)])
  return { id: item.id, version: item.version, revision }
}

function proof(ctx, name) {
  check(typeof name === 'string' && name.startsWith('work/output/'), 'Provide work output')
  const data = bytes(ctx.path(name))
  check(data.length, 'Empty evidence')
  return { file: name, hash: hash(data) }
}

function ledger(ctx, task) {
  const path = ctx.path('state/usage/' + id(task) + '.json')
  const log = json(path, { tenant: ctx.tenant, task, events: [] })
  check(log.tenant === ctx.tenant && log.task === task && Array.isArray(log.events), 'Invalid usage scope')
  return { path, log }
}

function same(a, b) {
  return a.id === b.id && a.version === b.version && a.revision === b.revision
}

export function checkReuse(ctx, task) {
  const { log } = ledger(ctx, task)
  const items = catalog(ctx)
  // Keep the audit trail while letting a freshly reviewed version supersede its predecessor.
  const latest = new Map()
  for (const event of log.events) if (event.phase === 'use') latest.set(event.id, event)
  const used = [...latest.values()]
  check(used.length, 'Actual use with evidence is required')
  for (const event of used) {
    const item = items.find(row => row.id === event.id)
    check(item && same(resource(ctx, item), event), 'Resource changed or withdrawn')
    check(proof(ctx, event.proof.file).hash === event.proof.hash, 'Evidence changed')
  }
  return { ok: true, uses: used.length }
}

export function reuse(ctx, phase, options) {
  const { task, query, ref, action } = options
  if (phase === 'check') return checkReuse(ctx, task)
  return exclusive(ctx, () => {
    const { path, log } = ledger(ctx, task)
    const items = catalog(ctx)
    function record(event) {
      const last = log.events.findLast(e => e.id === event.id && e.phase === event.phase)
      if (!last || digest(last) !== digest(event)) log.events.push(event)
    }
    let result
    if (phase === 'find') {
      check(typeof query === 'string' && normalize(query), 'Provide a search term')
      const matches = items.filter(row => normalize(row.id + ' ' + row.description).includes(normalize(query)))
      result = matches.map(row => {
        const item = resource(ctx, row)
        record({ phase, ...item })
        return { ...item, description: row.description }
      })
    } else {
      check(['open', 'use'].includes(phase), 'Unknown reuse phase')
      const row = items.find(entry => entry.id === id(ref))
      check(row, 'No eligible resource')
      const item = resource(ctx, row)
      const prior = phase === 'open' ? 'find' : 'open'
      check(log.events.some(e => e.phase === prior && same(e, item)), 'Repeat the previous phase for this revision')
      if (phase === 'open') {
        result = { ...item, file: row.file }
        record({ phase, ...item })
      } else {
        check(typeof action === 'string' && action.trim() && action.length <= 200, 'Describe the use')
        const evidence = proof(ctx, options.proof)
        check(evidence.hash !== hash(bytes(ctx.path(row.file))), 'Evidence must be distinct')
        record({ phase, ...item, action: action.trim(), proof: evidence })
        result = { ...item, recorded: true }
      }
    }
    save(path, log)
    return result
  })
}

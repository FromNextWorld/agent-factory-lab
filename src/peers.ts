import { field, requireThat } from './model'

export type Peer = { id: string; name: string; paused: boolean }
export type PeerEdit =
  | { kind: 'add'; name: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'pause'; id: string; paused: boolean }

// IDs are stable across renames. Inactive peers retain their layout and history.
export function directoryFor(rows: Peer[]) {
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const row of rows) {
    requireThat(/^p[1-9]\d*$/.test(row.id) && !ids.has(row.id) && typeof row.paused === 'boolean',
      '工位标识重复或无效。')
    const name = field(row.name, '工位代号', 32).normalize('NFKC').toLowerCase()
    requireThat(!names.has(name), '工位代号重复。')
    ids.add(row.id)
    names.add(name)
  }
  return { active: rows.filter(p => !p.paused), paused: rows.filter(p => p.paused) }
}

export function editPeer(rows: Peer[], edit: PeerEdit): Peer[] {
  const next = rows.map(row => ({ ...row }))
  if (edit.kind === 'add') {
    requireThat(next.length < 120, '最多登记 120 个工位。')
    const id = 'p' + (1 + Math.max(0, ...next.map(row => Number(row.id.slice(1)))))
    next.push({ id, name: field(edit.name, '工位代号', 32), paused: false })
  } else {
    const peer = next.find(row => row.id === edit.id)
    requireThat(peer, '工位已变化。')
    if (edit.kind === 'rename') peer.name = field(edit.name, '工位代号', 32)
    else if (edit.kind === 'pause') peer.paused = edit.paused
    else throw new Error('未知工位操作。')
  }
  directoryFor(next)
  return next
}

import { byId, field, requireThat } from './model'
import type { Peer } from './peers'

export type Section = { id: string; name: string; closed: boolean; ids: string[] }
export type Layout = {
  groups: Section[]
  pins: string[]
  aliases: Record<string, string>
  parents: Record<string, string>
}
export type Edit =
  | { kind: 'add'; name: string }
  | { kind: 'rename'; group: string; name: string }
  | { kind: 'fold' | 'delete'; group: string }
  | { kind: 'move'; id: string; group: string; before?: string }
  | { kind: 'pin' | 'unpair'; id: string }
  | { kind: 'alias'; id: string; name: string }
  | { kind: 'pair'; id: string; parent: string }

export const blank = (): Layout => ({
  groups: [{ id: 'inbox', name: '未分组', closed: false, ids: [] }],
  pins: [], aliases: {}, parents: {}
})

// Reconcile an old snapshot with today's local directory, including paused members.
export function reconcile(layout: Layout, peers: Peer[]): Layout {
  const ids = new Set(peers.map(p => p.id))
  const remaining = new Set(ids)
  const groups = layout.groups.map(g => ({ ...g, ids: g.ids.filter(id => remaining.delete(id)) }))
  const inbox = byId(groups, 'inbox')
  inbox.ids.push(...remaining)
  const pins = [...new Set(layout.pins.filter(id => ids.has(id)))]
  const aliases = Object.fromEntries(Object.entries(layout.aliases).filter(([id]) => ids.has(id)))
  const parents: Record<string, string> = {}
  const roots = new Set<string>()
  for (const g of groups) {
    for (const id of g.ids) {
      const parent = layout.parents[id]
      if (parent && id !== parent && g.ids.includes(parent) && !parents[parent] && !roots.has(id)) {
        parents[id] = parent
        roots.add(parent)
      }
    }
  }
  return { groups, pins, aliases, parents }
}

export function ordered(g: Section, layout: Layout) {
  const roots = g.ids.filter(id => !layout.parents[id])
  const priority = (id: string) => Number(layout.pins.includes(id))
  return roots.sort((a, b) => priority(b) - priority(a))
    .flatMap(id => [id, ...g.ids.filter(child => layout.parents[child] === id)])
}

export function apply(layout: Layout, edit: Edit, peers: Peer[], serial: number): Layout {
  const next = reconcile(layout, peers)
  const { groups, parents, pins, aliases } = next
  if ('id' in edit) byId(peers, edit.id)
  if ('group' in edit) byId(groups, edit.group)
  switch (edit.kind) {
    case 'add':
    case 'rename': {
      const name = field(edit.name, '分组名称', 24)
      const group = edit.kind === 'rename' ? byId(groups, edit.group) : undefined
      requireThat(group?.id !== 'inbox' && !groups.some(g => g !== group && g.name === name), '分组名称重复或不可编辑。')
      if (group) group.name = name
      else {
        requireThat(groups.length < 24, '最多 24 组。')
        groups.splice(groups.length - 1, 0, { id: 'g' + serial, name, closed: false, ids: [] })
      }
      break
    }
    case 'fold': {
      const group = byId(groups, edit.group)
      group.closed = !group.closed
      break
    }
    case 'delete': {
      requireThat(edit.group !== 'inbox', '保留未分组。')
      const group = byId(groups, edit.group)
      byId(groups, 'inbox').ids.push(...group.ids)
      groups.splice(groups.indexOf(group), 1)
      break
    }
    case 'move': {
      const dest = byId(groups, edit.group)
      const moving = [edit.id, ...peers.filter(p => parents[p.id] === edit.id).map(p => p.id)]
      delete parents[edit.id]
      for (const g of groups) g.ids = g.ids.filter(id => !moving.includes(id))
      const index = edit.before === undefined ? dest.ids.length : dest.ids.indexOf(edit.before)
      requireThat(index >= 0, '请核对移动位置。')
      dest.ids.splice(index, 0, ...moving)
      break
    }
    case 'pin':
      requireThat(!parents[edit.id], '请置顶主工位。')
      if (pins.includes(edit.id)) pins.splice(pins.indexOf(edit.id), 1)
      else pins.push(edit.id)
      break
    case 'alias': {
      const name = field(edit.name, '简称', 18, true)
      if (name) aliases[edit.id] = name
      else delete aliases[edit.id]
      break
    }
    case 'pair':
      requireThat(edit.id !== edit.parent && !parents[edit.parent] && !Object.values(parents).includes(edit.id) &&
        groups.some(g => g.ids.includes(edit.id) && g.ids.includes(edit.parent)), '请选择同组主工位，不支持嵌套或循环。')
      parents[edit.id] = edit.parent
      next.pins = pins.filter(id => id !== edit.id)
      break
    case 'unpair':
      delete parents[edit.id]
      break
    default: throw new Error('未知分组操作。')
  }
  return next
}

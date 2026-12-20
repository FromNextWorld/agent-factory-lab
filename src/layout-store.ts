import { apply, blank, reconcile, type Edit, type Layout } from './groups'
import { requireThat } from './model'
import type { Peer } from './peers'

export type State = { version: 2; revision: number; layout: Layout; history: Layout[] }
export type LayoutEdit = Edit | { kind: 'undo' }

export function initial(peers: Peer[] = []): State {
  return { version: 2, revision: 0, layout: reconcile(blank(), peers), history: [] }
}

// The worker commits this value and the directory together in one board revision.
export function change(state: State, expected: number, edit: LayoutEdit, peers: Peer[]): State {
  requireThat(state.version === 2 && state.revision === expected && Number.isSafeInteger(expected + 1),
    '布局已变更，请刷新。')
  const revision = expected + 1
  const history = state.history.slice()
  let layout: Layout
  if (edit.kind === 'undo') {
    const prior = history.pop()
    requireThat(prior, '没有更早的布局。')
    layout = reconcile(prior, peers)
  } else {
    layout = apply(state.layout, edit, peers, revision)
    history.push(state.layout)
  }
  return { version: 2, revision, layout, history: history.slice(-12) }
}

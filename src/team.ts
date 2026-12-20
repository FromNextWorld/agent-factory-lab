import { byId, field, requireThat } from './model'
import { change, initial, type LayoutEdit, type State } from './layout-store'
import { reconcile } from './groups'
import { editPeer, type Peer, type PeerEdit } from './peers'
import { localDay, validArrival, weekAt, type Arrival, type Kind } from './weekly'
import { membershipStore, type Membership, type MembershipEdit } from './memberships'
import { quotaPace, type Sample } from './quota-pace'

export type Team = {
  peers: Peer[]
  state: State
  arrivals: Arrival[]
  memberships: Membership[]
  samples: Sample[]
}

export type TeamAction =
  | { kind: 'peer'; edit: PeerEdit }
  | { kind: 'layout'; revision: number; edit: LayoutEdit }
  | { kind: 'arrive'; id: string; recipient: string; category: Kind }
  | { kind: 'retract'; id: string; recipient: string }
  | { kind: 'membership'; edit: MembershipEdit }
  | { kind: 'sample'; name: string; minutes: Sample['minutes']; used: number; remaining: number }
  | { kind: 'forget'; name: string; minutes: Sample['minutes'] }

export function emptyTeam(): Team {
  return { peers: [], state: initial(), arrivals: [], memberships: [], samples: [] }
}

export function updateTeam(team: Team, action: TeamAction, now: number): Team {
  switch (action.kind) {
    case 'peer': {
      const peers = editPeer(team.peers, action.edit)
      const state = { ...team.state, layout: reconcile(team.state.layout, peers) }
      return { ...team, peers, state }
    }
    case 'layout':
      return { ...team, state: change(team.state, action.revision, action.edit, team.peers) }
    case 'arrive': {
      const { id, recipient, category: kind } = action
      requireThat(!byId(team.peers, recipient).paused, '工位暂停中。')
      const arrival = { id, recipient, kind, at: now }
      validArrival(arrival)
      const { start } = weekAt(now)
      const arrivals = team.arrivals.filter(row => row.at >= start)
      const prior = arrivals.find(row => row.recipient === recipient && row.id === id)
      if (prior) {
        requireThat(prior.kind === kind, '来件编号冲突。')
        return team
      }
      requireThat(arrivals.length < 2000, '本周来件已达上限。')
      return { ...team, arrivals: [...arrivals, arrival] }
    }
    case 'retract':
      return { ...team, arrivals: team.arrivals.filter(row =>
        row.id !== action.id || row.recipient !== action.recipient) }
    case 'membership':
      return { ...team, memberships: membershipStore(team.memberships, action.edit, now) }
    case 'sample':
    case 'forget': {
      const { minutes } = action
      const name = field(action.name, '额度代号', 32)
      const samples = team.samples.filter(s => s.name !== name || s.minutes !== minutes)
      if (action.kind === 'sample') {
        const { used, remaining } = action
        requireThat(Number.isInteger(remaining) && remaining >= 1 && remaining <= minutes, '请填写窗口内剩余分钟。')
        requireThat(samples.length < 48, '最多 48 个额度窗口。')
        const row = { name, minutes, used, sampledAt: now, resetAt: now + remaining * 60_000 }
        quotaPace(row, now)
        samples.push(row)
      }
      return { ...team, samples }
    }
    default: throw new Error('未知团队操作。')
  }
}

// Synthetic practice desk. No host discovery, message bodies or provider connections.
export function practiceTeam(now: number): Team {
  let team = emptyTeam()
  const apply = (action: TeamAction) => { team = updateTeam(team, action, now) }
  for (const name of ['纸船 01', '纸船 02', '纸船 03']) apply({ kind: 'peer', edit: { kind: 'add', name } })
  const layout = (edit: LayoutEdit) => apply({ kind: 'layout', revision: team.state.revision, edit })
  layout({ kind: 'add', name: '拼图小组' })
  layout({ kind: 'move', id: 'p1', group: 'g1' })
  layout({ kind: 'move', id: 'p2', group: 'g1' })
  layout({ kind: 'pair', id: 'p2', parent: 'p1' })
  const kinds: Kind[] = ['human', 'human', 'dispatch', 'question', 'handoff']
  kinds.forEach((category, index) =>
    apply({ kind: 'arrive', category, recipient: index < 3 ? 'p1' : 'p2', id: 'card' + index }))
  apply({ kind: 'membership', edit: { kind: 'add', data: {
    name: '练习月卡', due: localDay(weekAt(now).end - 1), lead: 7, balance: 3, unit: '次'
  } } })
  apply({ kind: 'sample', name: '练习额度', minutes: 300, used: 60, remaining: 150 })
  return team
}

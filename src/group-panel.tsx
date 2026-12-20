import { Badge, Box, Collapsible, Heading, List, ListItem, read, Row, Separator, Stack, Text } from 'orca'
import { ordered } from './groups'
import type { LayoutEdit } from './layout-store'
import { directoryFor, type Peer } from './peers'
import { status } from './memberships'
import { kinds, weekly, type Kind } from './weekly'
import { emptyTeam, type Team } from './team'
import type { Board } from './model'
import { action, choice, form, go, input, primary, route, saveTeam, show, value } from './view'
import { memberships, quota } from './usage-panel'

const category: Record<Kind, string> = {
  human: '人工', question: '机器人提问', dispatch: '机器人派单', handoff: '机器人交接'
}

function layout(team: Team, edit: LayoutEdit, back = false) {
  return saveTeam({ kind: 'layout', revision: team.state.revision, edit },
    back ? 'groups' : read(route).page, back ? '' : read(route).id)
}

function directory(team: Team, now: number) {
  const { active, paused } = directoryFor(team.peers)
  const { groups, aliases, parents, pins } = team.state.layout
  const week = weekly(team.peers, team.arrivals, now)
  const counts = Object.values(week.counts)
  const sum = (kind: 'human' | 'robot') => counts.reduce((n, c) => n + (c[kind] ?? 0), 0)
  const groupTotal = (ids: string[], kind: 'human' | 'robot') =>
    ids.reduce((n, id) => n + (week.counts[id][kind] ?? 0), 0)
  const reminders = team.memberships.filter(row => status(row, now).pending).length
  return (
    <Stack gap="md">
      <Box background="muted" radius="md" padding="md" gap="sm">
        <Row wrap justify="between">
          <Heading level={2}>本周来件</Heading>
          <Badge>{active.length} 可用 · {paused.length} 暂停</Badge>
        </Row>
        <Heading>人工 {sum('human')} · 机器人 {sum('robot')}</Heading>
        <Text muted size="xs">{week.range} · UTC+8 · 只统计本地登记</Text>
      </Box>
      <Row wrap gap="sm">
        {action('会员提醒 · ' + reminders, () => go('memberships'))}
        {action('额度节奏 · ' + team.samples.length, () => go('quota'))}
      </Row>
      <Separator />
      <Row wrap gap="sm">
        {primary('新增工位', () => show('newPeer'))}
        {action('新建分组', () => show('newSection'))}
        {team.state.history.length > 0 && action('撤销布局', () => layout(team, { kind: 'undo' }))}
      </Row>
      {!team.peers.length && (
        <Text muted>为机器人起个本地代号。打开工位可登记来件、设置简称、移动或配对。不会读取聊天记录。</Text>
      )}
      {groups.map(g => (
        <Stack key={g.id} gap="sm">
          <Row wrap justify="between">
            <Heading level={2}>{g.name} · {g.ids.length}</Heading>
            <Row gap="xs" wrap>
              {g.id !== 'inbox' && action('管理', () => go('section', g.id))}
              {!!g.ids.length && action(g.closed ? '展开' : '收起', () => layout(team, { kind: 'fold', group: g.id }))}
            </Row>
          </Row>
          {g.ids.length > 0 && (
            <Text muted size="xs">本组人工 {groupTotal(g.ids, 'human')} · 机器人 {groupTotal(g.ids, 'robot')}</Text>
          )}
          {!g.closed && g.ids.length > 0 && (
            <List label={g.name}>
              {ordered(g, team.state.layout).map(id => {
                const peer = team.peers.find(p => p.id === id)!
                const count = week.counts[id]
                const prefix = parents[id] ? '↳ ' : pins.includes(id) ? '置顶 · ' : ''
                return (
                  <ListItem
                    key={id}
                    title={prefix + (aliases[id] || peer.name)}
                    description={`${peer.paused ? '暂停 · ' : ''}人工 ${count.human} · 机器人 ${count.robot}`}
                    onPress={() => go('peer', id)}
                  />
                )
              })}
            </List>
          )}
        </Stack>
      ))}
    </Stack>
  )
}

function profile(team: Team, peer: Peer, now: number) {
  const { id, name, paused } = peer
  const { groups, aliases, parents, pins } = team.state.layout
  const group = groups.find(g => g.ids.includes(id))!
  const leaders = team.peers.filter(p => p.id !== id && group.ids.includes(p.id) && !parents[p.id])
  const week = weekly(team.peers, team.arrivals, now)
  const count = week.counts[id]
  const recent = team.arrivals.filter(r => r.recipient === id && r.at >= week.start).reverse()
  const ref = () => value('reference').trim()
  return (
    <Stack gap="md">
      <Heading>{aliases[id] || name}</Heading>
      <Text muted>{group.name} · {paused ? '已暂停' : '可登记'} · {name}</Text>
      <Box background="muted" radius="md" padding="md" gap="xs">
        <Text weight="semibold">本周人工 {count.human} · 机器人 {count.robot}</Text>
        <Text size="sm">提问 {count.breakdown.question} · 派单 {count.breakdown.dispatch} · 交接 {count.breakdown.handoff}</Text>
      </Box>
      <Stack gap="sm">
        {!paused && choice('category', '来件类别', kinds.map(k => ({ value: k, label: category[k] })), '选择类别')}
        {input('reference', '来件编号', '用字母、数字、短横或下划线', '', 48)}
        <Row wrap>
          {!paused && primary('登记来件', () => saveTeam({
            kind: 'arrive', recipient: id, id: ref(), category: value('category') as Kind
          }), !ref() || !kinds.some(k => k === value('category')))}
          {recent.some(r => r.id === ref()) && action('撤回该编号', () =>
            saveTeam({ kind: 'retract', recipient: id, id: ref() }))}
        </Row>
        <Text size="xs" muted>同一工位本周按编号去重。输入已有编号可撤回。</Text>
        {recent.length > 0 && (
          <Text size="xs">最近登记 · {recent.slice(0, 4).map(r => r.id + ' ' + category[r.kind]).join(' / ')}</Text>
        )}
      </Stack>
      <Separator />
      {choice('dest', '所在分组', groups.map(g => ({ value: g.id, label: g.name })), '选择分组', group.id)}
      {primary('移动工位', () => layout(team, { kind: 'move', id, group: value('dest') }, true),
        !value('dest') || value('dest') === '-' || value('dest') === group.id)}
      <Row wrap>
        {!parents[id] && action(pins.includes(id) ? '取消置顶' : '组内置顶', () => layout(team, { kind: 'pin', id }))}
        {action(paused ? '恢复工位' : '暂停工位', () =>
          saveTeam({ kind: 'peer', edit: { kind: 'pause', id, paused: !paused } }))}
      </Row>
      {parents[id] ? (
        <Stack gap="sm">
          <Text>主工位 · {team.peers.find(p => p.id === parents[id])?.name}</Text>
          {action('解除配对', () => layout(team, { kind: 'unpair', id }))}
        </Stack>
      ) : leaders.length > 0 && !Object.values(parents).includes(id) && (
        <Stack gap="sm">
          {choice('parent', '配对主工位', leaders.map(p => ({ value: p.id, label: p.name })), '选择同组工位')}
          {primary('建立配对', () => layout(team, { kind: 'pair', id, parent: value('parent') }),
            !leaders.some(p => p.id === value('parent')))}
        </Stack>
      )}
      <Collapsible title="修改代号与简称">
        <Stack gap="sm">
          {input('name', '工位代号', '', name, 32)}
          {action('更新代号', () => saveTeam({ kind: 'peer', edit: { kind: 'rename', id, name: value('name', name) } }))}
          {input('alias', '组内简称', '留空恢复代号', aliases[id], 18)}
          {action('更新简称', () => layout(team, { kind: 'alias', id, name: value('alias', aliases[id]) }))}
        </Stack>
      </Collapsible>
    </Stack>
  )
}

export function groupPage(board: Board) {
  const team = board.team ?? emptyTeam()
  const { page, id } = read(route)
  const now = Date.now()
  const group = team.state.layout.groups.find(g => g.id === id)
  const peer = team.peers.find(p => p.id === id)
  if (read(form) === 'newPeer')
    return (
      <Stack>
        {input('name', '工位代号', '本地唯一代号', '', 32)}
        {primary('添加工位', () => saveTeam({ kind: 'peer', edit: { kind: 'add', name: value('name') } }))}
      </Stack>
    )
  if (read(form) === 'newSection' || (page === 'section' && group)) {
    const name = () => value('name', group?.name)
    return (
      <Stack>
        {input('name', '分组名称', '', group?.name, 24)}
        {primary('保存分组', () => layout(team, group
          ? { kind: 'rename', group: id, name: name() }
          : { kind: 'add', name: name() }, true))}
        {group && action('解散并移回未分组', () => layout(team, { kind: 'delete', group: id }, true))}
      </Stack>
    )
  }
  if (page === 'peer' && peer) return profile(team, peer, now)
  if (page === 'memberships') return memberships(team, now)
  if (page === 'quota') return quota(team, now)
  return directory(team, now)
}

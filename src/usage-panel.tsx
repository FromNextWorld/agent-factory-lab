import { Badge, Box, Heading, Progress, read, Row, Stack, Text } from 'orca'
import { status, type Membership, type MembershipEdit } from './memberships'
import { quotaPace, type Sample } from './quota-pace'
import type { Team } from './team'
import { action, choice, form, go, input, primary, route, saveTeam, show, stamp, value } from './view'

function numeric(raw: string) {
  return /^\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw) : NaN
}

const member = (edit: MembershipEdit) => saveTeam({ kind: 'membership', edit }, 'memberships', '')

function memberForm(row?: Membership) {
  const balance = row?.balance?.toString() ?? ''
  const lead = row?.lead.toString() ?? '3'
  const amount = value('balance', balance).trim()
  const invalid = !!amount && !Number.isFinite(numeric(amount))
  return (
    <Stack gap="sm">
      <Heading>{row ? '编辑提醒' : '添加会员提醒'}</Heading>
      {input('name', '会员代号', '仅填本地代号', row?.name, 32)}
      {input('due', '到期日', 'YYYY-MM-DD', row?.due, 10)}
      {input('lead', '提前提醒天数', '0 到 365', lead, 3)}
      {input('balance', '余量（选填）', '', balance, 16)}
      {input('unit', '余量单位', '次、小时或其他单位', row?.unit, 12)}
      {primary('保存提醒', () => {
        const data = {
          name: value('name', row?.name), due: value('due', row?.due), lead: numeric(value('lead', lead)),
          balance: amount ? numeric(amount) : null, unit: value('unit', row?.unit)
        }
        return member(row ? { kind: 'edit', id: row.id, data } : { kind: 'add', data })
      }, invalid)}
      {invalid && <Text tone="warning">请输入非负余量，或留空。</Text>}
    </Stack>
  )
}

export function memberships(team: Team, now: number) {
  if (read(form) === 'member') return memberForm(team.memberships.find(row => row.id === read(route).id))
  const rows = team.memberships.map(row => ({ row, ...status(row, now) })).sort((a, b) =>
    Number(a.row.archived) - Number(b.row.archived) || Number(b.pending) - Number(a.pending) || a.days - b.days)
  function edit(id = '') {
    go('memberships', id)
    show('member')
  }
  return (
    <Stack gap="md">
      <Heading>会员提醒</Heading>
      <Text muted size="sm">按 UTC+8 计算。只更新本地日期，不会续费或推送通知。</Text>
      {primary('新增提醒', () => edit())}
      {rows.map(({ row, stage, pending, days }) => (
        <Box key={row.id} padding="md" radius="md" background="muted" gap="sm">
          <Row wrap justify="between">
            <Text weight="semibold">{row.name}</Text>
            <Badge tone={pending ? 'warning' : 'neutral'}>{row.archived ? '已归档' : stage}</Badge>
          </Row>
          <Text size="sm">{row.due} · {days < 0 ? `已过 ${-days} 天` : `还剩 ${days} 天`}</Text>
          {row.balance !== null && <Text size="sm">余量 {row.balance} {row.unit}</Text>}
          {row.archived ? action('恢复记录', () => member({ kind: 'restore', id: row.id })) : (
            <Stack gap="sm">
              {pending && (
                <Row wrap>
                  {action('本阶段已处理', () => member({ kind: 'ack', id: row.id }))}
                  {action('24 小时后提醒', () => member({ kind: 'snooze', id: row.id }))}
                </Row>
              )}
              {!pending && !!(row.handled || row.snooze > now) &&
                action('恢复提醒', () => member({ kind: 'resume', id: row.id }))}
              <Row wrap>
                {action('编辑', () => edit(row.id))}
                {action('顺延一个月', () => member({ kind: 'renew', id: row.id }))}
                {action('归档', () => member({ kind: 'archive', id: row.id }))}
              </Row>
            </Stack>
          )}
        </Box>
      ))}
    </Stack>
  )
}

function sampleForm() {
  return (
    <Stack gap="sm">
      <Heading>记录当前用量</Heading>
      <Text muted size="sm">使用手头的读数。同名同窗口将替换上次采样。</Text>
      {input('name', '额度代号', '', '', 32)}
      {choice('window', '窗口长度', [
        { value: '300', label: '5 小时' }, { value: '10080', label: '7 天' }
      ], '选择长度', '300')}
      {input('used', '已用百分比', '0 到 100', '', 8)}
      {input('remaining', '距离重置的分钟数', '正整数', '', 5)}
      {primary('保存采样', () => saveTeam({
        kind: 'sample', name: value('name'), minutes: numeric(value('window', '300')) as Sample['minutes'],
        used: numeric(value('used')), remaining: numeric(value('remaining'))
      }))}
    </Stack>
  )
}

export function quota(team: Team, now: number) {
  if (read(form) === 'sample') return sampleForm()
  return (
    <Stack gap="md">
      <Heading>额度节奏</Heading>
      <Text muted size="sm">以采样时的平均速度估算期末用量。跨日或重置后重新采样，刷新可复核状态。</Text>
      {primary('新增采样', () => show('sample'))}
      {team.samples.map(s => {
        const pace = quotaPace(s, now)
        return (
          <Box key={s.name + '/' + s.minutes} background="muted" padding="md" radius="md" gap="sm">
            <Row wrap justify="between">
              <Text weight="semibold">{s.name} · {s.minutes === 300 ? '5 小时' : '7 天'}</Text>
              <Badge tone={pace.risk || pace.reason ? 'warning' : 'neutral'}>{pace.reason || pace.band}</Badge>
            </Row>
            {pace.reason ? <Text>请重新采样</Text> : (
              <Stack gap="xs">
                <Progress label={`已用 ${s.used}%`} value={s.used} />
                <Text size="sm">已过 {pace.elapsed.toFixed(1)}% · 期末预测 {pace.projected === null ? '待观察' : pace.projected.toFixed(1) + '%'}</Text>
                {pace.short && <Text size="xs" muted>采样不足 30 分钟，预测易波动。</Text>}
                {pace.runsOutAt !== null && <Text tone="warning">或提前耗尽 · {stamp(pace.runsOutAt)}</Text>}
                <Text size="xs" muted>重置 · {stamp(s.resetAt)}</Text>
              </Stack>
            )}
            <Text size="xs" muted>采样 · {stamp(s.sampledAt)}</Text>
            {action('移除采样', () => saveTeam({ kind: 'forget', name: s.name, minutes: s.minutes }))}
          </Box>
        )
      })}
    </Stack>
  )
}

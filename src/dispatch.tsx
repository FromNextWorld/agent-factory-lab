import { Badge, Callout, Heading, plugin, read, set, Stack, Text, Textarea } from 'orca'
import type { Order, Board } from './model'
import { agents } from './protocol'
import { handoff } from './factory'
import {
  action,
  checked,
  check,
  choice,
  cut,
  detail,
  download,
  finish,
  form,
  options,
  preview,
  primary,
  run,
  show,
  value
} from './view'

export function targets() {
  show('dispatch')
  return run(async () => {
    const result = await plugin.request('dispatch.targets')
    set(options, result)
  })
}

export function dispatchPage(board: Board, job: Order) {
  const screen = read(form)
  if (screen === 'handoff') {
    const text = handoff(board, job)
    return (
      <Stack gap="md">
        <Heading>手工交接 · {job.id}</Heading>
        <Text>先核对所有指针与接收方权限。选中下方文字复制到 Orca 聊天，或保存为文本。</Text>
        <Textarea label="交接摘要" rows={14} value={text} />
        {action('保存摘要', () => download(`${job.id}.txt`, text))}
      </Stack>
    )
  }
  const ticket = read(preview)
  if (screen === 'confirm' && ticket) {
    const { agent, target, token, prompt } = ticket
    return (
      <Stack gap="md">
        <Heading>确认派工 · {job.id}</Heading>
        <Badge tone="accent">{agent}</Badge>
        {detail('本机工作区', `${target.name} · ${target.branch || '文件夹'}`)}
        {detail('路径', target.path)}
        <Textarea label="将发送的完整提示词" value={prompt} rows={10} />
        <Callout tone="warning" title="将启动真实智能体">
          <Text>
            使用该工位的本机配置和权限，可能修改文件、发送内容给模型服务或产生费用。启动后请核实终端，进度仍需手填。
          </Text>
        </Callout>
        {check('confirm', '我已核对工作区、材料、权限与费用，允许启动一次。')}
        {primary(
          '确认启动智能体',
          () =>
            run(async () => {
              finish(await plugin.request('dispatch.confirm', { token, confirmed: checked('confirm') }))
            }),
          !checked('confirm')
        )}
        {action('改用手工交接', () => show('handoff'))}
      </Stack>
    )
  }
  const { targets: rows, truncated } = read(options)
  const agent = value('agent')
  const selected = rows.find((t) => t.id === value('workspace'))
  return (
    <Stack gap="md">
      <Heading>选择工位 · {job.id}</Heading>
      <Text muted>仅列本机工作区。工位须自行安装并登录，列表不检测可用性。</Text>
      {choice(
        'agent',
        '智能体',
        agents.map((s) => ({ value: s, label: s })),
        '选择已配置的工位'
      )}
      {choice(
        'workspace',
        '目标工作区',
        rows.map((t) => ({
          value: t.id,
          label: cut(`${t.name} · ${t.branch || t.path}`, 80)
        })),
        '选择本机工作区'
      )}
      {selected && detail('路径', selected.path)}
      {(!rows.length || truncated) && (
        <Text tone="warning">
          {rows.length
            ? '工作区列表有截断。目标不在列表时请手工交接。'
            : '暂无可选工作区。缺少权限或能力时，请手工交接。'}
        </Text>
      )}
      {primary(
        '预览派工',
        () =>
          run(async () => {
            const result = await plugin.request('dispatch.preview', {
              demo: board.demo,
              id: job.id,
              revision: board.revision,
              agent,
              workspaceId: selected!.id
            })
            show('confirm')
            set(preview, result)
          }),
        !agents.includes(agent) || !selected
      )}
      {action('改用手工交接', () => show('handoff'))}
    </Stack>
  )
}

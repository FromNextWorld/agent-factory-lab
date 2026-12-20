import {
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  Heading,
  Progress,
  read,
  Row,
  Separator,
  Slider,
  Stack,
  Text
} from 'orca'
import { blocker, claimable } from './factory'
import { byId, last, studyOf, type Board, type Order } from './model'
import {
  action,
  checked,
  check,
  choice,
  cut,
  detail,
  dispatchEnabled,
  form,
  go,
  input,
  primary,
  put,
  saveJob,
  show,
  stamp,
  value
} from './view'
import { dispatchPage, targets } from './dispatch'

export function briefForm(b: Board, job?: Order) {
  const prior = (job ? b.orders.slice(0, b.orders.indexOf(job)) : b.orders).slice().reverse()
  const choices = prior.map((j) => ({ value: j.id, label: `${j.id} · ${cut(j.goal, 30)}` }))
  const dep = value('dep', job?.prerequisite || '-')
  return (
    <Stack gap="md">
      <Heading>{job ? '编辑独立单' : '新建工单'}</Heading>
      <Text size="sm" muted>
        独立研究和维修从这里开单。实验制作请到假说卡批准本版。
      </Text>
      {input('goal', '目标', '要交付什么？', job?.goal, 600, 3)}
      {input('scope', '可用范围', '哪些材料可用，哪些不要动？', job?.scope, 400, 2)}
      {input('criteria', '验收条件', '怎么确认做好了？', job?.criteria, 320, 2)}
      {prior.length > 0 && choice('dep', '依赖工单', choices, '无依赖', job?.prerequisite || '-')}
      {primary(job ? '保存修改' : '创建工单', () => {
        const brief = {
          goal: value('goal', job?.goal),
          scope: value('scope', job?.scope),
          criteria: value('criteria', job?.criteria),
          prerequisite: dep === '-' ? '' : dep
        }
        return saveJob(job ? { kind: 'edit', id: job.id, brief } : { kind: 'new', brief })
      })}
    </Stack>
  )
}

function orderForm(b: Board, j: Order) {
  const id = j.id
  switch (read(form)) {
    case 'edit':
      return briefForm(b, j)
    case 'handoff':
    case 'dispatch':
    case 'confirm':
      return dispatchPage(b, j)
    case 'remove':
      return (
        <Stack gap="md">
          <Heading>删除独立工单 {id}</Heading>
          <Text>{j.goal}</Text>
          {check('delete', '永久移除此单及关联记录。不会删除原始文件。')}
          <Button
            tone="danger"
            disabled={!checked('delete')}
            onPress={() => saveJob({ kind: 'remove', id })}
          >
            确认删除
          </Button>
        </Stack>
      )
    case 'release':
      return (
        <Stack gap="md">
          <Heading>交还 {id}</Heading>
          <Text>仅解除本地占用，不会停止任何终端或智能体。</Text>
          {check('released', '已人工核对，确认没有执行者仍在处理此单。')}
          {primary('确认交还', () => saveJob({ kind: 'release', id }), !checked('released'))}
        </Stack>
      )
    case 'reuse': {
      const records = b.orders.filter((item) => item.final).reverse()
      const selected = records.find((item) => item.id === value('from'))
      return (
        <Stack gap="md">
          <Heading>登记复用 · {id}</Heading>
          {choice(
            'from',
            '已交付资产与 Skill',
            records.map((item) => ({
              value: item.id,
              label: cut(`${item.id} · ${item.final!.version} · ${item.final!.skill || item.goal}`)
            })),
            '选择来源'
          )}
          {selected && (
            <Stack key={selected.id} gap="sm">
              {asset(selected)}
              <Text muted>仅关联获准提供给接手人的内容。指针与 Skill 都将出现在交接摘要里。</Text>
              {input(
                selected.id,
                '实际用途与核对依据',
                '如何用、怎样复验？',
                j.uses.find((u) => u.from === selected.id)?.purpose,
                200,
                3
              )}
              {primary('保存复用', () =>
                saveJob({
                  kind: 'reuse',
                  id,
                  from: selected.id,
                  purpose: value(selected.id, j.uses.find((u) => u.from === selected.id)?.purpose)
                })
              )}
            </Stack>
          )}
        </Stack>
      )
    }
    case 'progress':
      return (
        <Stack gap="md">
          <Heading>更新进度 · {id}</Heading>
          <Slider
            label="完成百分比"
            min={0}
            max={99}
            step={1}
            showValue
            value={Number(value('percent', String(j.progress)))}
            onChange={(n) => put('percent', String(n))}
          />
          {input('update', '进展与下一步', '实际改动、风险、下一步', j.update, 320, 4)}
          {primary('保存进度', () =>
            saveJob({
              kind: 'progress',
              id,
              percent: Number(value('percent', String(j.progress))),
              update: value('update', j.update)
            })
          )}
        </Stack>
      )
    case 'block':
      return (
        <Stack gap="md">
          <Heading>标记阻塞 · {id}</Heading>
          {input('note', '阻塞原因', '缺什么，谁能解除？', '', 320, 3)}
          {primary('保存阻塞', () => saveJob({ kind: 'block', id, note: value('note') }))}
        </Stack>
      )
    case 'rework':
      return (
        <Stack gap="md">
          <Heading>退回返工 · {id}</Heading>
          <Text>
            {last(j.attempts).version} · {last(j.attempts).pointer}
          </Text>
          {input('note', '退回原因与修正要求', '保留失败证据和复查步骤', '', 320, 4)}
          {primary('确认返工', () => saveJob({ kind: 'rework', id, note: value('note') }))}
        </Stack>
      )
    case 'submit':
      return (
        <Stack gap="md">
          <Heading>提交验收 · {id}</Heading>
          {detail('通过条件', j.criteria)}
          {input('version', '候选版本', '例如 B2', '', 48)}
          {input('pointer', '资产指针', '版本化路径或资源编号')}
          {input('checks', '复查方法与未测项', '改了什么，如何复验？', '', 320, 4)}
          {primary('提交候选包', () =>
            saveJob({
              kind: 'submit',
              id,
              version: value('version'),
              pointer: value('pointer'),
              checks: value('checks')
            })
          )}
        </Stack>
      )
    case 'deliver':
      return (
        <Stack gap="md">
          <Heading>登记定稿 · {id}</Heading>
          {detail(last(j.attempts).version, last(j.attempts).pointer)}
          {input('rights', '复用许可', '允许谁在什么条件下复用？')}
          <Text muted size="sm">
            如有纠偏，为这份定稿留下 Skill 记录。不会改动本机 Skill 文件。
          </Text>
          {input('skill', 'Skill 名称或指针（选填）', '', '', 96)}
          {input('lesson', '纠偏与复验方法（选填）', '问题、修正动作、验证方式', '', 320, 3)}
          {primary(j.origin ? '交付到实验卡' : '确认交付', () =>
            saveJob({
              kind: 'deliver',
              id,
              rights: value('rights'),
              skill: value('skill'),
              lesson: value('lesson')
            })
          )}
        </Stack>
      )
    case 'history': {
      const offset = Number(value('offset'))
      return (
        <Stack gap="md">
          <Heading>工单记录 · {id}</Heading>
          {j.events
            .slice()
            .reverse()
            .slice(offset, offset + 12)
            .map((event, i) => (
              <Box key={i} gap="xs">
                {detail(stamp(event.at), event.text)}
              </Box>
            ))}
          <Row wrap>
            {offset > 0 && action('较新记录', () => put('offset', String(offset - 12)))}
            {offset + 12 < j.events.length &&
              action('更早记录', () => put('offset', String(offset + 12)))}
          </Row>
        </Stack>
      )
    }
  }
}

function asset(j: Order) {
  const a = j.final!
  return (
    <Box gap="sm" background="muted" radius="md" padding="sm">
      {detail(`定稿 · ${a.version}`, a.pointer)}
      {detail('复用许可', a.rights)}
      {a.skill && detail(`Skill · ${a.skill}`, a.lesson)}
    </Box>
  )
}

function next(b: Board, j: Order) {
  const id = j.id
  const reason = blocker(b, j)
  if (reason)
    return (
      <Callout tone="warning" title="阻塞">
        <Text>{reason}</Text>
        {j.blocked
          ? action('解除阻塞', () => saveJob({ kind: 'unblock', id }))
          : action('打开上游工单', () => go('order', j.prerequisite))}
      </Callout>
    )
  if (j.dispatch && !j.dispatch.terminal)
    return (
      <Callout tone="warning" title="启动结果待核">
        <Text>
          {j.dispatch.agent} · {j.dispatch.workspace}
        </Text>
        <Text>没有启动回执，请先核查终端，勿重复派工。仍在执行时保留占用。</Text>
        {action('核查后交还', () => show('release'))}
      </Callout>
    )
  if (j.stage === '待核执行')
    return (
      <Stack gap="sm">
        <Text>检查工位是否收到提示词并在处理本单。未接单且已停止时可交还。</Text>
        {primary('确认智能体已接单', () => saveJob({ kind: 'verify', id }))}
        {action('核查后交还', () => show('release'))}
      </Stack>
    )
  if (claimable(b, j))
    return (
      <Stack gap="sm">
        {input('owner', '负责人', '手工认领人或工位名', '', 64)}
        <Row wrap>
          {primary('认领工单', () => saveJob({ kind: 'claim', id, owner: value('owner') }))}
          {!b.demo && read(dispatchEnabled) && action('派给智能体', targets)}
        </Row>
        {!b.demo && read(dispatchEnabled) && (
          <Text muted size="xs">
            派工会先读取工作区供选择。预览并确认后才启动。
          </Text>
        )}
      </Stack>
    )
  if (j.final) return asset(j)
  if (j.stage === '待验收' || j.stage === '已验收') {
    const t = last(j.attempts)
    return (
      <Stack gap="sm">
        {detail(`候选 · ${t.version}`, t.pointer)}
        {detail('复查方法与未测项', t.checks)}
        {j.stage === '待验收'
          ? input('note', '验收依据与范围', '谁核对过哪些项目？', '', 320, 2)
          : detail('验收通过', t.accepted!)}
        <Row wrap>
          {j.stage === '待验收'
            ? primary('验收通过', () => saveJob({ kind: 'accept', id, note: value('note') }))
            : primary('登记交付', () => show('deliver'))}
          {action('退回返工', () => show('rework'))}
        </Row>
      </Stack>
    )
  }
  return (
    <Stack gap="sm">
      {j.stage === '返工中' && (
        <Callout title="本次返工" tone="warning">
          <Text>{last(j.attempts).failure}</Text>
        </Callout>
      )}
      {j.update && detail('最近进展', j.update)}
      <Row wrap>
        {primary('提交验收', () => show('submit'))}
        {action('更新进度', () => show('progress'))}
        {action('交还工单', () => show('release'))}
      </Row>
    </Stack>
  )
}

export function orderPage(b: Board, j: Order) {
  if (read(form)) return orderForm(b, j)
  const s = studyOf(b, j)
  const first = j.attempts.find((t) => t.failure)
  const editable = !s && !j.dispatch && j.stage === '待认领'
  const reusable =
    !blocker(b, j) &&
    b.orders.some((item) => item.final) &&
    ['待认领', '制作中', '返工中'].includes(j.stage)
  return (
    <Stack gap="md">
      <Row wrap justify="between">
        <Heading>
          {j.id} · {j.origin ? '实验制作' : '独立工单'}
        </Heading>
        <Badge tone={j.final ? 'success' : 'accent'}>
          {blocker(b, j) ? '阻塞' : j.dispatch && !j.dispatch.terminal ? '派工待核' : j.stage}
        </Badge>
      </Row>
      <Text weight="medium">{j.goal}</Text>
      <Stack gap="xs">
        <Text size="sm" muted>
          {j.owner || '未分配'} · {j.progress}%
        </Text>
        <Progress label="制作进度" labelHidden value={j.progress} />
      </Stack>
      {s && action(`回到假说 ${j.origin}`, () => go('study', s.id))}
      {j.dispatch?.terminal && (
        <Callout tone="accent" title={j.stage === '待核执行' ? '仅确认终端已启动' : '启动记录'}>
          <Text>{j.dispatch.agent}</Text>
          <Text>{j.dispatch.workspace}</Text>
          <Text>{j.dispatch.terminal} · 请在 Orca 核实任务进展。</Text>
        </Callout>
      )}
      <Stack gap="sm">
        {detail('可用范围', j.scope)}
        {detail('验收条件', j.criteria)}
        {j.prerequisite && detail('依赖', j.prerequisite)}
      </Stack>
      <Separator />
      {next(b, j)}
      <Row wrap>
        {action('交接摘要', () => show('handoff'))}
        {!j.final && !blocker(b, j) && action('标记阻塞', () => show('block'))}
        {editable && action('编辑工单', () => show('edit'))}
        {reusable && action('登记复用', () => show('reuse'))}
      </Row>
      {first && detail(`首次失败 · ${first.version}`, first.failure!)}
      {!!j.uses.length && (
        <Collapsible title={`已采用 ${j.uses.length} 项`}>
          {j.uses.map((u) => (
            <Stack key={u.from}>
              {detail(byId(b.orders, u.from).final!.version, u.purpose)}
              {action(`查看 ${u.from}`, () => go('order', u.from))}
            </Stack>
          ))}
        </Collapsible>
      )}
      <Separator />
      <Row wrap>
        {action(`工单记录 ${j.events.length}`, () => show('history'))}
        {!s && !j.dispatch && (
          <Button size="sm" variant="ghost" tone="danger" onPress={() => show('remove')}>
            删除工单
          </Button>
        )}
      </Row>
    </Stack>
  )
}

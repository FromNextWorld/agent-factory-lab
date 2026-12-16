import {
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  Heading,
  IconButton,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Separator,
  set,
  Spinner,
  Stack,
  Text
} from 'orca'
import { blocker } from './factory'
import { phase } from './lab'
import { proposal, type Board, type Order, type Study } from './model'
import {
  action,
  busy,
  checked,
  check,
  cut,
  desk,
  download,
  error,
  form,
  go,
  input,
  load,
  primary,
  put,
  route,
  run,
  show,
  stale,
  value
} from './view'
import { briefForm, orderPage } from './orders'
import { planForm, studyPage } from './studies'
export { setup } from './view'

function orderRow(b: Board, j: Order, catalog = false) {
  const asset = j.final
  const status = blocker(b, j) ? '阻塞' : j.dispatch && !j.dispatch.terminal ? '待核派工' : j.stage
  return (
    <ListItem
      key={j.id}
      icon={catalog ? 'package' : 'file-text'}
      title={`${j.id}  ${cut(j.goal, 32)}`}
      description={
        catalog && asset
          ? cut(`${asset.version} · ${asset.skill || asset.pointer}`)
          : `${status} · ${j.progress}% · ${j.owner || '未分配'}`
      }
      onPress={() => go('order', j.id)}
    />
  )
}

function studyRow(b: Board, s: Study) {
  return (
    <ListItem
      key={s.id}
      icon="lightbulb"
      title={`${s.id}  ${cut(proposal(s).claim, 32)}`}
      description={`${phase(s, b)} · 第 ${s.rounds.length} 轮 · ${proposal(s).medium || '待定载体'}`}
      onPress={() => go('study', s.id)}
    />
  )
}

function createButtons() {
  return (
    <Row gap="sm" wrap>
      <Button icon="add" tone="accent" variant="solid" onPress={() => show('new')}>
        新建工单
      </Button>
      <Button icon="lightbulb" variant="outline" onPress={() => show('study')}>
        提出假说
      </Button>
    </Row>
  )
}

function home(b: Board) {
  const active = b.orders.filter((j) => !j.final)
  const pending = b.studies.filter((s) => !s.archive)
  const fresh = !b.orders.length && !b.studies.length
  return (
    <Stack gap="md">
      <Stack gap="sm">
        <Heading>我的工作台</Heading>
        {createButtons()}
        {fresh && (
          <Text muted size="sm">
            维修、研究直接开单。想验证一个猜想，就从三行假说开始。
          </Text>
        )}
      </Stack>
      {fresh && (
        <Box background="muted" padding="md" gap="sm" radius="md">
          <Row wrap>
            <Badge>虚构示例</Badge>
            <Text weight="semibold">《末班车》</Text>
          </Row>
          <Text>4 人讨论，历史中位数 2.5。为什么还差 1 人？</Text>
          {action('打开独立示例', () => load(true, true))}
          <Text muted size="xs">
            单独保存练习，禁用派工。
          </Text>
        </Box>
      )}
      {b.demo && (
        <Callout tone="accent" title="《末班车》练习">
          <Text>打开 H1 查看增量，或打开 W1 回看窄屏返工。可把本次人数从 4 改到 5，比较判断。</Text>
        </Callout>
      )}
      <Separator />
      <Stack gap="sm">
        <Row justify="between" wrap>
          <Heading level={2}>工厂</Heading>
          {action(`全部工单 ${b.orders.length}`, () => go('orders'))}
        </Row>
        {active.length > 0 && (
          <Row gap="xs" wrap>
            <Badge tone="accent">在办 {active.length}</Badge>
            <Badge tone={active.some((j) => blocker(b, j)) ? 'warning' : 'neutral'}>
              阻塞 {active.filter((j) => blocker(b, j)).length}
            </Badge>
            <Badge>待验 {active.filter((j) => j.stage === '待验收').length}</Badge>
          </Row>
        )}
        {b.orders.length ? (
          <List label="近期工单">
            {(active.length ? active : b.orders)
              .slice(-3)
              .reverse()
              .map((j) => orderRow(b, j))}
          </List>
        ) : (
          <Text size="sm" muted>
            建单后可手动认领、跟进进度和验收。
          </Text>
        )}
      </Stack>
      <Separator />
      <Stack gap="sm">
        <Row justify="between" wrap>
          <Heading level={2}>认知实验室</Heading>
          {action(`全部假说 ${b.studies.length}`, () => go('studies'))}
        </Row>
        {b.studies.length ? (
          <List label="近期假说">
            {(pending.length ? pending : b.studies)
              .slice(-3)
              .reverse()
              .map((s) => studyRow(b, s))}
          </List>
        ) : (
          <Text size="sm" muted>
            批准具体版本后，再交给工厂制作。
          </Text>
        )}
      </Stack>
      <Separator />
      <Row wrap>
        {action('资产与 Skill', () => go('assets'))}
        {!fresh && !b.demo && action('《末班车》示例', () => load(true, true))}
        {b.demo && action('重置示例', () => show('reset'))}
      </Row>
      <Collapsible title="数据与权限">
        <Stack gap="sm">
          <Text>
            当前 Orca 主机的所有工作区共用本插件记录。只保存文本与指针，勿填密码、密钥或互动明细。
          </Text>
          <Text>
            只有主动派工才读取工作区。启动智能体可能消耗额度。终审和授权只作人工记录，不会发布。
          </Text>
          <Text muted size="xs">
            可导出此工作台的完整 JSON 供离线查阅，含工作区路径等内容，请妥善保管。
          </Text>
          {action('导出当前记录', () =>
            download(b.demo ? 'example.json' : 'factory-lab.json', JSON.stringify(b, null, 2))
          )}
        </Stack>
      </Collapsible>
    </Stack>
  )
}

function index(b: Board) {
  const page = read(route).page
  const studies = page === 'studies'
  const assets = page === 'assets'
  const term = value('term').trim().toLowerCase()
  const matches = (item: Order | Study) => JSON.stringify(item).toLowerCase().includes(term)
  const orders = b.orders.filter((j) => (!assets || j.final) && matches(j)).reverse()
  const cases = b.studies.filter(matches).reverse()
  const length = studies ? cases.length : orders.length
  const start = Math.min(Number(value('start')), Math.max(0, Math.floor((length - 1) / 10) * 10))
  return (
    <Stack gap="md">
      <Heading>{assets ? '资产与 Skill' : studies ? '全部假说' : '全部工单'}</Heading>
      {assets ? (
        <Text muted>打开来源工单查看定稿、复用范围和纠偏。新单在「登记复用」里关联它。</Text>
      ) : (
        createButtons()
      )}
      {input('term', '检索记录', assets ? '版本、位置或纠偏经验' : '编号、内容或阶段')}
      {!length ? (
        <Text muted>暂无匹配记录。</Text>
      ) : (
        <List label="检索结果">
          {studies
            ? cases.slice(start, start + 10).map((s) => studyRow(b, s))
            : orders.slice(start, start + 10).map((j) => orderRow(b, j, assets))}
        </List>
      )}
      {length > 10 && (
        <Row wrap>
          {start > 0 && action('上一页', () => put('start', String(start - 10)))}
          <Text>
            {start + 1}–{Math.min(start + 10, length)} / {length}
          </Text>
          {start + 10 < length && action('下一页', () => put('start', String(start + 10)))}
        </Row>
      )}
    </Stack>
  )
}

function body(b: Board) {
  const { page, id } = read(route)
  const f = read(form)
  if (f === 'reset')
    return (
      <Stack>
        <Heading>重置《末班车》</Heading>
        {check('reset', '确认清除所有演练修改。我的工作台不受影响。')}
        {primary(
          '恢复虚构示例',
          () =>
            run(async () => {
              set(desk, await plugin.request('desk.resetExample', { revision: b.revision }))
              set(stale, false)
              go()
            }),
          !checked('reset')
        )}
      </Stack>
    )
  if (f === 'new') return briefForm(b)
  if (f === 'study') return planForm()
  const job = b.orders.find((j) => j.id === id)
  const study = b.studies.find((s) => s.id === id)
  if (page === 'order' && job) return orderPage(b, job)
  if (page === 'study' && study) return studyPage(b, study)
  if (page === 'orders' || page === 'studies' || page === 'assets') return index(b)
  return home(b)
}

export default function Panel() {
  const b = read(desk)
  const editing = read(form)
  const message = read(error)
  return (
    <Stack gap="md">
      <Row gap="xs" justify="between" wrap>
        {editing ? (
          action('取消', () => show())
        ) : read(route).page !== 'home' ? (
          action('返回工作台', () => go())
        ) : (
          <Badge tone={b?.demo ? 'warning' : 'neutral'}>{b?.demo ? '虚构示例' : '本机 · 手填'}</Badge>
        )}
        <Row gap="xs" wrap>
          {b?.demo && action('退出演练', () => load(false, true))}
          <IconButton
            icon="refresh"
            label="刷新并放弃未保存输入"
            disabled={read(busy)}
            onPress={() => load(read(route).demo)}
          />
        </Row>
      </Row>
      {b?.demo && (editing || read(route).page !== 'home') && (
        <Badge tone="warning">虚构演练 · 不派工</Badge>
      )}
      {message && (
        <Callout tone="warning" title="操作未确认">
          <Text>{message}</Text>
        </Callout>
      )}
      {read(stale) && !read(busy) && (
        <Callout tone="warning" title="工作台有更新">
          <Text>请先保留未保存的输入，再刷新核对。</Text>
        </Callout>
      )}
      {read(busy) && <Spinner label="正在核对记录" />}
      {b && body(b)}
    </Stack>
  )
}

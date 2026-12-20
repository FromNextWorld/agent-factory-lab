import {
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  Heading,
  IconButton,
  Link,
  List,
  ListItem,
  plugin,
  read,
  Row,
  Separator,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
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
  saveSite,
  show,
  stale,
  stamp,
  value
} from './view'
import { groupPage } from './group-panel'
import { briefForm, orderPage } from './orders'
import { planForm, studyPage } from './studies'
export { setup } from './view'

function orderRow(b: Board, j: Order, catalog = false, recent = false) {
  const event = recent && j.events[j.events.length - 1]
  const activity = event ? ' · ' + stamp(event.at) + ' · ' + cut(event.text, 24) : ''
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
          : `${status} · ${j.progress}% · ${j.owner || '未分配'}${activity}`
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

function newOrder() {
  return <Button icon="add" tone="accent" variant="solid" onPress={() => show('new')}>新建工单</Button>
}

function home(b: Board) {
  const active = b.orders.filter(j => !j.final)
  const blocked = active.filter(j => blocker(b, j))
  const fresh = !b.orders.length && !b.studies.length && !b.team && !b.site
  const latest = (order: Order) => order.events[order.events.length - 1]?.at ?? 0
  const recent = b.orders.slice().reverse().sort((a, b) => latest(b) - latest(a)).slice(0, 6)
  return (
    <Stack gap="md">
      <Box background="muted" padding="md" gap="sm" radius="md">
        <Row wrap justify="between">
          <Heading>在办 {active.length}</Heading>
          {newOrder()}
        </Row>
        <Row gap="sm" wrap>
          <Badge tone={blocked.length ? 'warning' : 'neutral'}>阻塞 {blocked.length}</Badge>
          <Badge tone="accent">待验 {active.filter(j => j.stage === '待验收').length}</Badge>
          <Badge>交付 {b.orders.length - active.length}</Badge>
        </Row>
      </Box>
      {!!recent.length ? (
        <List label="最近更新的工单">{recent.map(j => orderRow(b, j, false, true))}</List>
      ) : (
        <Text size="sm" muted>先写目标和验收条件。保存后可以认领、交接、登记进度和验收。</Text>
      )}
      <Row wrap>
        {action(`全部工单 ${b.orders.length}`, () => go('orders'))}
        {action('资产与 Skill', () => go('assets'))}
      </Row>
      <Separator />
      {b.demo ? (
        <Callout tone="accent" title="《末班车》练习">
          <Text>打开 W1 回看返工。切到「选题实验」复算 H1，或在「机器人分组」检查 5 条演练来件。</Text>
          {action('重置示例', () => show('reset'))}
        </Callout>
      ) : (
        <Stack gap="sm">
          {fresh && <Text size="sm">还没想好怎么开始？用虚构短片《末班车》练习返工、分组和实验复算。</Text>}
          {action('打开独立示例', () => load(true, true))}
          {b.site && <Link href={b.site}>外部站点 · {b.site}</Link>}
          {action('配置外部站点', () => show('site'))}
        </Stack>
      )}
      <Collapsible title="数据与权限">
        <Stack gap="sm">
          <Text>同一主机的工作区共用本地记录。只登记代号、汇总和文件指针，请勿填写秘密或互动原文。</Text>
          <Text>默认仅使用插件存储。交接、审批、回执和提醒由人登记。不会自动访问外部站点或发布。</Text>
          <Text muted size="xs">导出文件含全部记录和指针，请妥善保管。</Text>
          {action('导出当前记录', () =>
            download(b.demo ? 'example.json' : 'factory-lab.json', JSON.stringify(b, null, 2))
          )}
        </Stack>
      </Collapsible>
    </Stack>
  )
}

function siteForm(b: Board) {
  return (
    <Stack gap="md">
      <Heading>外部站点</Heading>
      <Text>可选。只在「最近执行」显示跳转链接。留空保存可移除。请使用可信的 HTTPS 地址。</Text>
      {input('site', '站点地址', 'https://example.invalid', b.site, 240)}
      {primary('保存站点', () => saveSite(value('site', b.site)))}
    </Stack>
  )
}

function index(b: Board) {
  const page = read(route).page
  const studies = page === 'studies'
  const assets = page === 'assets'
  const term = value('term').trim().toLowerCase()
  const matches = (item: Order | Study) => JSON.stringify(item).toLowerCase().includes(term)
  const pending = studies ? b.studies.filter(s => phase(s, b) === '待复盘').length : 0
  const orders = b.orders.filter((j) => (!assets || j.final) && matches(j)).reverse()
  const cases = b.studies.filter(matches).reverse()
  const length = studies ? cases.length : orders.length
  const start = Math.min(Number(value('start')), Math.max(0, Math.floor((length - 1) / 10) * 10))
  return (
    <Stack gap="md">
      <Heading>{assets ? '资产与 Skill' : studies ? `假说 ${b.studies.length} · 待复盘 ${pending}` : '全部工单'}</Heading>
      {assets ? (
        <Text muted>打开来源工单查看定稿、复用范围和纠偏。新单在「登记复用」里关联它。</Text>
      ) : studies ? (
        <Stack gap="sm">
          <Text muted size="sm">记录异常、猜想与最小探针。先锁定增量，再观察独立样本。同一猜想最多三针。</Text>
          {primary('提出假说', () => show('study'))}
        </Stack>
      ) : newOrder()}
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
  if (f === 'site' && !b.demo) return siteForm(b)
  if (f === 'new') return briefForm(b)
  if (f === 'study') return planForm()
  const job = b.orders.find((j) => j.id === id)
  const study = b.studies.find((s) => s.id === id)
  if (page === 'order' && job) return orderPage(b, job)
  if (page === 'study' && study) return studyPage(b, study)
  if (page === 'orders' || page === 'studies' || page === 'assets') return index(b)
  if (teamPages.includes(page)) return groupPage(b)
  return home(b)
}

const teamPages = ['groups', 'peer', 'section', 'memberships', 'quota']

export default function Panel() {
  const b = read(desk)
  const editing = read(form)
  const page = read(route).page
  const message = read(error)
  const selected = teamPages.includes(page) ? 'groups' : page === 'study' || page === 'studies' ? 'studies' : 'home'
  const locked = !!editing || read(busy)
  const back = () => go(selected)
  return (
    <Stack gap="md">
      <Row gap="xs" justify="between" wrap>
        {editing ? action('取消', () => show()) : page !== selected ? (
          action(selected === 'groups' ? '返回分组' : selected === 'studies' ? '返回实验' : '返回工作台', back)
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
      {b?.demo && (editing || page !== selected) && <Badge tone="warning">虚构演练 · 不派工</Badge>}
      {message && <Callout tone="warning" title="操作未确认"><Text>{message}</Text></Callout>}
      {read(stale) && !read(busy) && (
        <Callout tone="warning" title="工作台有更新">
          <Text>请先保留未保存的输入，再刷新核对。</Text>
        </Callout>
      )}
      {read(busy) && <Spinner label="正在核对记录" />}
      {b && (
        <Tabs label="工作台" value={selected} onChange={tab => {
          if (!locked && (tab === 'home' || tab === 'groups' || tab === 'studies')) go(tab)
        }}>
          <Tab value="home" label="最近执行" disabled={locked && selected !== 'home'}>
            {selected === 'home' && body(b)}
          </Tab>
          <Tab value="groups" label="机器人分组" disabled={locked && selected !== 'groups'}>
            {selected === 'groups' && body(b)}
          </Tab>
          <Tab value="studies" label="选题实验" disabled={locked && selected !== 'studies'}>
            {selected === 'studies' && body(b)}
          </Tab>
        </Tabs>
      )}
    </Stack>
  )
}

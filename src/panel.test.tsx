import {
  afterEach,
  assert,
  mockHost,
  mount,
  mountWorker,
  test,
  type TestPanel,
  type TestWorker
} from 'orca/testing'
import * as panel from './panel'
import * as main from './worker'
import { bus } from './example'
import { empty, type Board } from './model'
import { addOrder } from './factory'

let view: TestPanel
let worker: TestWorker
const local = {
  id: 'w',
  name: 'Playground',
  hostId: 'local',
  kind: 'worktree',
  path: '/demo',
  branch: 'topic'
}
const results = {
  'workspace.list': { workspaces: [local], truncated: false },
  'agent.launch': { terminalId: 'test-only' }
}

async function open(
  theme: 'light' | 'dark' = 'light',
  host = mockHost({ results }),
  persisted?: TestPanel['persisted']
) {
  worker = await mountWorker(main, { host })
  view = await mount(panel, { host, theme, persisted, panelId: 'workbench' })
  assert.deepEqual(view.errors, [])
}

function clean() {
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  assert.equal(view.find({ text: /操作未确认/ }), null)
}
async function close() {
  await view?.unmount()
  await worker?.deactivate()
}
afterEach(close)
async function reopen() {
  const { storage } = view.host.data()
  const persisted = view.persisted
  await close()
  await open('dark', mockHost({ storage: JSON.parse(JSON.stringify(storage)), results }), persisted)
}
const board = () => view.host.data().storage['desk.v1'] as Board
const click = async (text: string | RegExp) => {
  await view.press({ text })
  clean()
}
const fill = (label: string, text: string) => view.type({ label }, text, { replace: true })

async function tab(value: 'home' | 'groups' | 'studies') {
  await view.select({ type: 'Tabs', label: '工作台' }, value)
  clean()
  assert.equal(view.valueOf({ type: 'Tabs' }), value)
}

async function create() {
  await click('新建工单')
  await fill('目标', '修播放器')
  await fill('可用范围', '限本项目')
  await fill('验收条件', '竖屏可读')
  await click('创建工单')
  assert.equal(board().orders.length, 1)
}
async function candidate(version: string) {
  await click('提交验收')
  await fill('候选版本', version)
  await fill('资产指针', 'demo/' + version)
  await fill('复查方法与未测项', '逐帧核对')
  await click('提交候选包')
}
async function deliver(lab: boolean) {
  await fill('验收依据与范围', '两种画幅通过')
  await click('验收通过')
  await click('登记交付')
  await fill('复用许可', '练习中可用')
  await fill('Skill 名称或指针（选填）', 'S1')
  await fill('纠偏与复验方法（选填）', '增加最窄屏复查')
  await click(lab ? '交付到实验卡' : '确认交付')
}

test('fresh install → independent order → rework → durable delivery and manual handoff', async () => {
  await open()
  assert.equal(view.valueOf({ type: 'Tabs' }), 'home')
  assert.deepEqual(view.host.data().storage, {})
  await create()
  await click('编辑工单')
  await fill('目标', '修窄屏裁切')
  await click('保存修改')
  await fill('负责人', '甲')
  await click('认领工单')
  await click('更新进度')
  await view.slide({ label: '完成百分比' }, 62)
  await fill('进展与下一步', '等样片')
  await click('保存进度')
  assert.equal(board().orders[0].progress, 62)
  await click('标记阻塞')
  await fill('阻塞原因', '缺样片')
  await click('保存阻塞')
  assert.equal(view.find({ text: '提交验收' }), null)
  await reopen()
  await click('解除阻塞')
  await candidate('B1')
  await click('退回返工')
  await fill('退回原因与修正要求', '窄屏裁掉末站')
  await click('确认返工')
  await candidate('B2')
  await deliver(false)
  await reopen()
  assert.ok(view.find({ text: '窄屏裁掉末站' }))
  assert.equal(board().orders[0].final?.version, 'B2')
  await click('交接摘要')
  const summary = String(view.valueOf({ label: '交接摘要' }))
  assert.ok(summary.includes('窄屏裁掉末站') && summary.includes('demo/B2'))
  await click('保存摘要')
  assert.equal(view.host.callsOf('files.saveAs').length, 1)
  await click('取消')
  await click('删除工单')
  await view.toggle({ label: /永久移除/ })
  await click('确认删除')
  assert.equal(board().orders.length, 0)
  assert.deepEqual(view.host.callsOf('workspace.list'), [])
  assert.deepEqual(view.host.callsOf('agent.launch'), [])
})

test('hypothesis → revised version → unique child → review, consent and receipt → manual evidence → archive', async () => {
  await open('dark')
  await tab('studies')
  await click('提出假说')
  await fill('现实异常', bus.observation)
  await fill('反共识猜想', bus.claim)
  await fill('十秒最小探针', bus.probe)
  await click('保存假说')
  await click('补齐本轮约定')
  for (const [label, value] of Object.entries({
    目标账号: bus.account,
    载体: bus.medium,
    素材: bus.material,
    检验变量: bus.variable,
    观察窗口: bus.window,
    计数口径: bus.metric,
    '最小增量（人）': '2',
    交付验收: bus.criteria
  }))
    await fill(label, value)
  await click('保存新版本')
  await fill('开测确认人', '甲')
  await click('批准本版 v2')
  assert.equal(board().orders.length, 0)
  await click('创建唯一制作单')
  await fill('负责人', '乙')
  await click('认领工单')
  await candidate('A')
  await deliver(true)
  await click(/回到假说/)
  assert.equal(view.find({ text: '登记回执' }), null)
  await fill('完整作品包说明', '封面 C1 及文案 T1')
  await fill('终审人', '丙')
  await click('记录终审通过')
  await fill('授权人', '甲')
  await click('登记本包发布授权')
  await fill('回执账号', bus.account)
  await fill('回执作品包', 'W1-A-R1')
  await fill('平台作品标识', 'P-001')
  await fill('回执指针', 'R1')
  await click('登记回执')
  await click('填写观测')
  const sample = '3182403251'
  for (let i = 0; i < 9; i++) await fill(`第 ${i + 1} 条`, sample[i])
  await fill('本次人数', '5')
  await fill('证据来源', '记录 A')
  await view.toggle({ label: /我已核对同号/ })
  await click('保存并复算')
  assert.equal(view.find({ text: '归档结论' }), null)
  await click('填写观测')
  await fill('第 10 条', '1')
  await click('保存并复算')
  assert.ok(view.find({ text: '达标即止' }))
  assert.equal(view.find({ text: '提出补测' }), null)
  await click('归档结论')
  await fill('观察与解释', '有 5 人参与')
  await fill('适用范围和其他解释', '不能排除分发因素')
  await click('确认归档')
  await reopen()
  assert.ok(view.find({ text: '有 5 人参与' }))
  await click('复查各轮与版本')
  assert.ok(view.find({ text: /P-001/ }))
  await click('上次观测')
  assert.ok(view.find({ text: /历史观测/ }))
  assert.ok(view.find({ text: /缺 \/ 5/ }))
  await click('下次观测')
  assert.ok(view.find({ text: /当前观测/ }))
  await click('上一版')
  assert.ok(view.find({ text: 'T1 / v1 · 提案快照' }), JSON.stringify(view.findAll({ type: 'Heading' })))
  assert.equal(board().orders.length, 1)
  assert.deepEqual(view.host.callsOf('agent.launch'), [])
})

test('demo can be changed, reopened and reset separately, with no launch control', async () => {
  await open()
  await click('打开独立示例')
  await tab('studies')
  await view.press({ type: 'ListItem', label: /H1/ })
  await click('修正手填观测')
  await fill('本次人数', '5')
  await click('保存并复算')
  assert.ok(view.find({ text: '达标即止' }))
  await reopen()
  await click('返回实验')
  await tab('home')
  await click('重置示例')
  await view.toggle({ label: /清除所有演练/ })
  await click('恢复虚构示例')
  await tab('studies')
  await view.press({ type: 'ListItem', label: /H1/ })
  assert.ok(view.find({ text: '未达标，可补测' }))
  await click('提出补测')
  await click('保存新一轮')
  await fill('开测确认人', '示例')
  await click('批准本版 v1')
  await click('创建唯一制作单')
  assert.equal(view.find({ text: '派给智能体' }), null)
  await click('登记复用')
  await view.select({ label: '已交付资产与 Skill' }, 'W1')
  await fill('实际用途与核对依据', '按 S1 复查新画幅')
  await click('保存复用')
  await click('交接摘要')
  assert.ok(String(view.valueOf({ label: '交接摘要' })).includes('按 S1 复查新画幅'))
  await click('退出演练')
  assert.equal(board(), undefined)
  assert.equal(view.host.callsOf('workspace.list').length, 0)
})

test('unavailable launch capability leaves the manual handoff available', async () => {
  await open('light', mockHost({ capabilities: ['storage:own'] }))
  await create()
  assert.equal(view.find({ text: '派给智能体' }), null)
  await click('交接摘要')
  assert.equal(view.host.callsOf('workspace.list').length, 0)
  assert.ok(String(view.valueOf({ label: '交接摘要' })).includes('修播放器'))
  assert.equal(view.host.callsOf('agent.launch').length, 0)
})

test('launch only from explicit selection, immutable preview and confirmation (mock host)', async () => {
  await open('light', mockHost({ results, capabilities: ['storage:own', 'workspace:read', 'agent:launch'] }))
  await create()
  const host = view.host
  assert.deepEqual(host.callsOf('workspace.list'), [])
  await click('派给智能体')
  assert.ok(view.find({ text: '预览派工' })?.disabled)
  await view.select({ label: '智能体' }, 'codex')
  await view.select({ label: '目标工作区' }, 'w')
  await click('预览派工')
  assert.ok(view.find({ text: '确认启动智能体' })?.disabled)
  const prompt = view.valueOf({ label: '将发送的完整提示词' })
  await view.toggle({ label: /我已核对工作区/ })
  assert.deepEqual(host.callsOf('agent.launch'), [])
  await click('确认启动智能体')
  assert.deepEqual(host.callsOf('agent.launch'), [{ agent: 'codex', workspaceId: 'w', prompt }])
  assert.equal(board().orders[0].dispatch?.terminal, 'test-only')
  assert.equal(view.find({ text: '派给智能体' }), null)
  assert.equal(board().orders[0].owner, '')
  assert.equal(view.find({ text: '提交验收' }), null)
  await click('确认智能体已接单')
  assert.equal(board().orders[0].owner, 'codex')
  assert.equal(host.callsOf('agent.launch').length, 1)
})

test('all three tabs share one local desk and the selected page survives restart', async () => {
  await open()
  assert.equal(view.findAll({ type: 'Tabs' }).length, 1)
  assert.equal(view.find({ type: 'Link' }), null)
  await tab('groups')
  assert.ok(view.find({ text: '人工 0 · 机器人 0' }))
  await click('新建分组')
  await fill('分组名称', '形状组')
  await click('保存分组')
  await click('新增工位')
  await fill('工位代号', '三角形')
  await click('添加工位')
  await view.press({ type: 'ListItem', label: /三角形/ })
  await view.select({ label: '所在分组' }, 'g1')
  await click('移动工位')
  assert.deepEqual(board().team?.state.layout.groups[0].ids, ['p1'])
  await view.press({ type: 'ListItem', label: /三角形/ })
  await view.select({ label: '来件类别' }, 'question')
  await fill('来件编号', 'A1')
  await click('登记来件')
  await reopen()
  assert.equal(view.valueOf({ type: 'Tabs' }), 'groups')
  assert.ok(view.find({ text: '本周人工 0 · 机器人 1' }))
  await fill('来件编号', 'A1')
  await click('撤回该编号')
  assert.equal(board().team?.arrivals.length, 0)
  await click('返回分组')
  await click('撤销布局')
  assert.deepEqual(board().team?.state.layout.groups[1].ids, ['p1'])
  await tab('studies')
  assert.ok(view.find({ text: '提出假说' }))
  await tab('home')
  await create()
  assert.equal(view.find({ text: '派给智能体' }), null)
  assert.equal(view.host.callsOf('workspace.list').length, 0)
  assert.equal(view.host.callsOf('agent.launch').length, 0)
})

test('membership and quota forms round-trip and update only the selected desk', async () => {
  await open('dark')
  await tab('groups')
  await click('会员提醒 · 0')
  await click('新增提醒')
  await fill('会员代号', '圆形卡')
  await fill('到期日', '2028-01-31')
  await click('保存提醒')
  await click('顺延一个月')
  assert.equal(board().team?.memberships[0].due, '2028-02-29')
  await click('归档')
  await click('恢复记录')
  await click('返回分组')
  await click('额度节奏 · 0')
  await click('新增采样')
  await fill('额度代号', '沙漏')
  await fill('已用百分比', '60')
  await fill('距离重置的分钟数', '150')
  await click('保存采样')
  assert.ok(view.find({ text: /期末预测 120.0%/ }))
  await click('移除采样')
  assert.equal(board().team?.samples.length, 0)
  assert.equal(view.host.data().storage['practice.v1'], undefined)
})

test('practice groups and experiments stay isolated from local settings', async () => {
  await open()
  await click('配置外部站点')
  await fill('站点地址', 'https://example.invalid')
  await click('保存站点')
  assert.equal(board().site, 'https://example.invalid/')
  assert.ok(view.find({ type: 'Link' }))
  await click('打开独立示例')
  assert.equal(view.find({ type: 'Link' }), null)
  await tab('groups')
  assert.ok(view.find({ text: '人工 2 · 机器人 3' }))
  assert.ok(view.find({ text: '本组人工 2 · 机器人 3' }))
  await tab('studies')
  await view.press({ type: 'ListItem', label: /H1/ })
  assert.ok(view.find({ text: /多人信号/ }))
  await click('退出演练')
  await click('配置外部站点')
  await fill('站点地址', '')
  await click('保存站点')
  assert.equal(view.find({ type: 'Link' }), null)
  assert.equal(view.host.callsOf('shell.openExternal').length, 0)
})

test('recent activity follows the last event and keeps the complete index reachable', async () => {
  const data = empty()
  for (let i = 0; i < 8; i++) {
    addOrder(data, { goal: '图形 ' + i, scope: '演练', criteria: '可读', prerequisite: '' })
    data.orders[i].events[0].at = 1000 + i
  }
  data.orders[0].events.push({ text: '调整配色', at: 2000 })
  await open('light', mockHost({ storage: { 'desk.v1': JSON.parse(JSON.stringify(data)) } }))
  const items = view.findAll({ type: 'ListItem' })
  assert.equal(items.length, 6)
  assert.ok(JSON.stringify(items[0]).includes('图形 0'))
  await click('全部工单 8')
  assert.equal(view.findAll({ type: 'ListItem' }).length, 8)
})

test('moving a paired lead updates the subtotals without changing arrivals', async () => {
  await open()
  await click('打开独立示例')
  await tab('groups')
  await view.press({ type: 'ListItem', label: /纸船 01/ })
  await view.select({ label: '所在分组' }, 'inbox')
  await click('移动工位')
  assert.ok(view.find({ text: '未分组 · 3' }))
  assert.ok(view.find({ text: '本组人工 2 · 机器人 3' }))
  await click('撤销布局')
  assert.ok(view.find({ text: '拼图小组 · 2' }))
  assert.equal(board(), undefined)
})

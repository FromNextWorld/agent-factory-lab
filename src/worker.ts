import type { OrcaWorkerApi } from 'orca/worker'
import { byId, empty, field, mark, requireThat, type Board } from './model'
import { claimable, factory, handoff } from './factory'
import { emptyTeam, updateTeam } from './team'
import { lab } from './lab'
import { example } from './example'
import { agents, type Preview, type Target } from './protocol'

const key = (demo: boolean) => (demo ? 'practice.v1' : 'desk.v1')

export default function activate(orca: OrcaWorkerApi) {
  // One queue per plugin worker. Always reload inside the queue, including after errors.
  let tail = Promise.resolve()
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(fn)
    tail = result.then(
      () => {},
      () => {}
    )
    return result
  }

  async function read(demo: boolean, expected?: number): Promise<Board> {
    requireThat(typeof demo === 'boolean', '请选择工作台。')
    const raw = await orca.storage.get(key(demo))
    const board: Board = raw === null ? (demo ? example() : empty()) : JSON.parse(JSON.stringify(raw))
    requireThat(
      board.schema === 1 &&
        board.demo === demo &&
        Number.isSafeInteger(board.revision) &&
        Array.isArray(board.orders) &&
        Array.isArray(board.studies),
      '存储格式无法识别，已停止写入。'
    )
    requireThat(expected === undefined || board.revision === expected, '另一处已更新，刷新后再操作。')
    return board
  }

  async function commit(board: Board) {
    board.revision++
    const body = JSON.stringify(board)
    requireThat(
      new TextEncoder().encode(body).length < 768 * 1024,
      '工作台已满。请导出记录，精简内容或清理不再需要的独立单。'
    )
    await orca.storage.set(key(board.demo), JSON.parse(body))
    const saved = await read(board.demo, board.revision)
    requireThat(JSON.stringify(saved) === body, '回读不一致，请刷新核对，勿重复操作。')
    orca.panels.post('desk.changed', { demo: board.demo, revision: board.revision })
    return saved
  }

  // The distributed manifest grants storage only. Never probe the directory to discover access.
  const canDispatch = () =>
    ['workspace:read', 'agent:launch'].every(c => orca.grantedCapabilities.includes(c)) &&
    orca.host.has('workspace.list') && orca.host.has('agent.launch')
  orca.panels.handle('desk.features', () => ({ dispatch: canDispatch() }))
  orca.panels.handle('desk.read', ({ demo }) => serial(() => read(demo)))
  orca.panels.handle('desk.write', ({ demo, revision, change }) =>
    serial(async () => {
      requireThat(Number.isSafeInteger(revision), '缺少当前工作台版本。')
      const board = await read(demo, revision)
      if (change.area === 'settings') {
        requireThat(!demo, '演练不连接外部站点。')
        const site = field(change.site, '站点', 240, true)
        if (site) {
          let url: URL
          try { url = new URL(site) } catch { throw new Error('请输入完整的 HTTPS 地址。') }
          requireThat(url.protocol === 'https:' && !url.username && !url.password &&
            !url.search && !url.hash && !/\s/.test(site), '只支持无登录信息、参数和片段的 HTTPS 地址。')
          board.site = url.href
        } else delete board.site
        return { board: await commit(board), focus: '' }
      }
      if (change.area === 'team') {
        board.team = updateTeam(board.team ?? emptyTeam(), change.action, Date.now())
        return { board: await commit(board), focus: '' }
      }
      requireThat(change.area === 'factory' || change.area === 'lab', '未知工作台操作。')
      const focus = change.area === 'factory' ? factory(board, change.action) : lab(board, change.action)
      return { board: await commit(board), focus }
    })
  )
  orca.panels.handle('desk.resetExample', ({ revision }) =>
    serial(async () => {
      requireThat(Number.isSafeInteger(revision), '请刷新示例。')
      const current = await read(true, revision)
      return commit({ ...example(), revision: current.revision })
    })
  )

  // The panel cannot supply a command, a prompt or an arbitrary agent name.
  async function list() {
    requireThat(
      canDispatch(),
      '当前 Orca 缺少派工能力或权限，请用手工交接。'
    )
    const { workspaces, truncated } = await orca.host.call('workspace.list')
    const all = workspaces.filter((w) => w.hostId === 'local')
    const targets: Target[] = all
      .slice(0, 400)
      .map(({ id, name, path, branch }) => ({ id, name, path, branch }))
    return { targets, truncated: truncated || targets.length < all.length }
  }
  async function resolve(workspaceId: string) {
    const matches = (await list()).targets.filter((t) => t.id === workspaceId)
    requireThat(matches.length === 1, '请选择唯一可用的本机工作区。')
    return matches[0]
  }
  type Ticket = Preview & { id: string; revision: number; expires: number }
  const tickets = new Map<string, Ticket>()

  orca.panels.handle('dispatch.targets', list)
  orca.panels.handle('dispatch.preview', (a, { panel }) =>
    serial(async () => {
      requireThat(a.demo === false, '虚构演练不派工。')
      requireThat(agents.includes(a.agent) && Number.isSafeInteger(a.revision), '请指定工位与工单版本。')
      const board = await read(false, a.revision)
      const job = byId(board.orders, a.id)
      requireThat(claimable(board, job), '该单当前不可派工。')
      const target = await resolve(a.workspaceId)
      const preview = { token: crypto.randomUUID(), agent: a.agent, target, prompt: handoff(board, job) }
      const now = Date.now()
      for (const [key, ticket] of tickets) if (ticket.expires < now) tickets.delete(key)
      tickets.set(panel.id, { ...preview, id: a.id, revision: a.revision, expires: now + 120_000 })
      return preview
    })
  )

  orca.panels.handle('dispatch.confirm', (a, { panel, signal }) =>
    serial(async () => {
      const ticket = tickets.get(panel.id)
      requireThat(
        a.confirmed === true && ticket && ticket.token === a.token && ticket.expires > Date.now(),
        '请重新预览后明确确认。'
      )
      tickets.delete(panel.id)
      const board = await read(false, ticket.revision)
      const job = byId(board.orders, ticket.id)
      requireThat(claimable(board, job) && ticket.prompt === handoff(board, job), '工单有变化，请刷新。')
      const target = await resolve(ticket.target.id)
      requireThat(
        JSON.stringify(target) === JSON.stringify(ticket.target) && !signal.aborted,
        '目标已变化或预览失效。'
      )

      // Reserve durably *before* the irreversible call. Never replay after a lost reply.
      const agent = ticket.agent
      job.dispatch = {
        agent,
        workspace: `${target.name} · ${target.path} · ${target.branch || '文件夹'}`
      }
      mark(job, `等待启动回执 · ${agent} · ${job.dispatch.workspace}`)
      await commit(board)
      try {
        requireThat(!signal.aborted, '已取消。')
        const result = await orca.host.call('agent.launch', {
          agent,
          workspaceId: target.id,
          prompt: ticket.prompt
        })
        requireThat(result?.terminalId, '缺少终端标识。')
        job.dispatch.terminal = result.terminalId
        job.stage = '待核执行'
        mark(job, `终端已启动 · ${result.terminalId}，请另行核实任务进展。`)
      } catch {
        mark(job, '未取得启动回执。先核查工作区，禁止自动重试。')
      }
      return { board: await commit(board), focus: job.id }
    })
  )
}

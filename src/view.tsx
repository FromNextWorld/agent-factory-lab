import {
  atom,
  Button,
  Checkbox,
  files,
  Input,
  plugin,
  read,
  Select,
  set,
  Stack,
  Text,
  Textarea,
  update,
  type PanelContext
} from 'orca'
import type { Board } from './model'
import type { FactoryAction } from './factory'
import type { LabAction } from './lab'
import type { TeamAction } from './team'
import type { Change, Preview, Result, Target } from './protocol'

export type Page = 'home' | 'orders' | 'studies' | 'assets' | 'order' | 'study'
  | 'groups' | 'peer' | 'section' | 'memberships' | 'quota'
type Route = { demo: boolean; page: Page; id: string }
type Form =
  | ''
  | 'new'
  | 'edit'
  | 'block'
  | 'reuse'
  | 'progress'
  | 'submit'
  | 'rework'
  | 'deliver'
  | 'remove'
  | 'release'
  | 'handoff'
  | 'dispatch'
  | 'confirm'
  | 'study'
  | 'revise'
  | 'retry'
  | 'review'
  | 'measure'
  | 'archive'
  | 'reset'
  | 'history'
  | 'versions'
  | 'newPeer'
  | 'newSection'
  | 'member'
  | 'sample'
  | 'site'

export const route = atom<Route>('location', { demo: false, page: 'home', id: '' }, { persist: 'plugin' })
export const desk = atom<Board | null>(null)
export const dispatchEnabled = atom(false)
export const busy = atom(false)
export const error = atom('')
export const stale = atom(false)
// Form values and dispatch confirmations are deliberately session-only.
export const form = atom<Form>('')
const draft = atom<Record<string, string>>({})
export const options = atom<{ targets: Target[]; truncated: boolean }>({ targets: [], truncated: false })
export const preview = atom<Preview | null>(null)

export function value(key: string, fallback = '') {
  return read(draft)[key] ?? fallback
}
export function put(key: string, text: string) {
  update(draft, (old) => ({ ...old, [key]: text }))
}

export function show(next: Form = '') {
  set(form, next)
  set(draft, {})
  set(error, '')
  set(preview, null)
  if (next !== 'dispatch') set(options, { targets: [], truncated: false })
}

export function go(page: Page = 'home', id = '') {
  show()
  set(route, { page, id, demo: read(desk)?.demo ?? read(route).demo })
}

export async function run(fn: () => Promise<void>) {
  if (read(busy)) return
  set(busy, true)
  set(error, '')
  try {
    await fn()
  } catch (e) {
    set(error, e instanceof Error ? e.message : '操作未确认，请刷新核对。')
  } finally {
    set(busy, false)
  }
}

export function load(demo: boolean, home = false) {
  return run(async () => {
    const board = await plugin.request('desk.read', { demo })
    set(dispatchEnabled, !demo && (await plugin.request('desk.features')).dispatch)
    set(desk, board)
    set(stale, false)
    if (home) go()
    else show()
  })
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(
    plugin.on('desk.changed', (event) => {
      const b = read(desk)
      if (b && event.demo === b.demo && event.revision > b.revision) set(stale, true)
    })
  )
  void load(read(route).demo)
}

export function finish({ board, focus }: Result) {
  set(desk, board)
  set(stale, false)
  go(focus.startsWith('H') ? 'study' : focus ? 'order' : 'home', focus)
}

function write(change: Change) {
  return run(async () => {
    const { demo, revision } = read(desk)!
    finish(await plugin.request('desk.write', { demo, revision, change }))
  })
}
export const saveJob = (action: FactoryAction) => write({ area: 'factory', action })
export const saveSite = (site: string) => write({ area: 'settings', site })
export function saveTeam(action: TeamAction, page = read(route).page, id = read(route).id) {
  return run(async () => {
    const { demo, revision } = read(desk)!
    const result = await plugin.request('desk.write', { demo, revision, change: { area: 'team', action } })
    set(desk, result.board)
    set(stale, false)
    go(page, id)
  })
}
export const saveStudy = (action: LabAction) => write({ area: 'lab', action })

export function download(name: string, data: string) {
  return run(async () => {
    await files.saveAs({ suggestedName: name, data })
  })
}

export function input(key: string, label: string, placeholder = '', fallback = '', max = 320, rows = 0) {
  const props = {
    key,
    label,
    placeholder,
    maxLength: max,
    value: value(key, fallback),
    onChange: (v: string) => put(key, v)
  }
  return rows ? <Textarea {...props} rows={rows} /> : <Input {...props} />
}
export function choice(
  key: string,
  label: string,
  choices: { value: string; label: string }[],
  first: string,
  fallback = '-'
) {
  return (
    <Select
      key={key}
      label={label}
      value={value(key, fallback)}
      options={[{ value: '-', label: first }, ...choices.slice(0, 490)]}
      onChange={(v) => put(key, v)}
    />
  )
}
export function checked(key: string, fallback = false) {
  return value(key, String(fallback)) === 'true'
}
export function check(key: string, label: string, fallback = false) {
  return (
    <Checkbox
      key={key}
      label={label}
      checked={checked(key, fallback)}
      onChange={(v) => put(key, String(v))}
    />
  )
}
export function primary(label: string, act: () => unknown, disabled = false) {
  return (
    <Button tone="accent" variant="solid" disabled={disabled || read(busy) || read(stale)} onPress={act}>
      {label}
    </Button>
  )
}
export function action(label: string, act: () => unknown) {
  return (
    <Button variant="outline" size="sm" disabled={read(busy)} onPress={act}>
      {label}
    </Button>
  )
}
export function detail(title: string, text: string) {
  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {title}
      </Text>
      <Text>{text || '未填'}</Text>
    </Stack>
  )
}
export function cut(text: string, n = 55) {
  const s = text.replace(/\s+/g, ' ')
  return s.length > n ? s.slice(0, n) + '…' : s
}

export function stamp(at: number) {
  return new Date(at).toLocaleString('zh-CN', { hour12: false })
}

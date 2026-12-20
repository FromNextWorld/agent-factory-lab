import { byId, field, requireThat } from './model'
import { day, localDay } from './weekly'

export type Details = {
  name: string
  due: string
  lead: number
  balance: number | null
  unit: string
}
export type Membership = Details & {
  id: string
  anchor: number
  archived: boolean
  snooze: number
  handled: string
}
export type MembershipEdit =
  | { kind: 'add'; data: Details }
  | { kind: 'edit'; id: string; data: Details }
  | { kind: 'renew' | 'snooze' | 'ack' | 'resume' | 'archive' | 'restore'; id: string }

function date(s: string) {
  requireThat(typeof s === 'string' && /^20\d\d-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().startsWith(s), '请用有效日期 YYYY-MM-DD。')
  return Date.parse(s)
}

export function nextMonth(due: string, anchor: number) {
  const d = new Date(date(due))
  requireThat(Number.isInteger(anchor) && anchor >= 1 && anchor <= 31, '月度日期无效。')
  const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate()
  return new Date(first + (Math.min(last, anchor) - 1) * day).toISOString().slice(0, 10)
}

export function status(row: Membership, now: number) {
  const days = (date(row.due) - Date.parse(localDay(now))) / day
  const stage = days < 0 ? '已过期' : days === 0 ? '今日到期' : days <= row.lead ? '即将到期' : '有效'
  const pending = !row.archived && stage !== '有效' && row.snooze <= now && row.handled !== stage
  return { days, stage, pending }
}

function details(data: Details): Details {
  const { lead, balance } = data
  date(data.due)
  requireThat(Number.isInteger(lead) && lead >= 0 && lead <= 365, '提醒天数须为 0 到 365 的整数。')
  requireThat(balance === null || (Number.isFinite(balance) && balance >= 0 && balance <= 1e12), '余量无效。')
  return {
    name: field(data.name, '会员代号', 32), due: data.due, lead, balance,
    unit: field(data.unit, '余量单位', 12, balance === null)
  }
}

export function membershipStore(rows: Membership[], edit: MembershipEdit, now: number) {
  const next = rows.map(r => ({ ...r }))
  if (edit.kind === 'add') {
    requireThat(next.length < 60, '最多 60 条会员记录。')
    const data = details(edit.data)
    next.push({ ...data, id: 'm' + (next.length + 1), anchor: Number(data.due.slice(-2)),
      archived: false, snooze: 0, handled: '' })
    return next
  }
  const row = byId(next, edit.id)
  requireThat(!row.archived || edit.kind === 'restore', '请先恢复会员记录。')
  switch (edit.kind) {
    case 'edit': {
      const data = details(edit.data)
      if (data.due !== row.due) row.anchor = Number(data.due.slice(-2))
      Object.assign(row, data)
      break
    }
    case 'renew':
      row.due = nextMonth(row.due, row.anchor)
      date(row.due)
      break
    case 'archive': row.archived = true; break
    case 'restore': row.archived = false; break
    case 'resume': break
    case 'ack':
    case 'snooze': {
      const phase = status(row, now)
      requireThat(phase.pending, '提醒已更新。')
      if (edit.kind === 'ack') row.handled = phase.stage
      else row.snooze = now + day
      return next
    }
    default: throw new Error('未知会员操作。')
  }
  row.handled = ''
  row.snooze = 0
  return next
}

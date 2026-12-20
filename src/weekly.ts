import { requireThat } from './model'
import type { Peer } from './peers'

export const day = 86_400_000
export const localDay = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 10)

export function weekAt(now: number) {
  const date = new Date(localDay(now))
  const start = date.getTime() - (date.getUTCDay() + 6) % 7 * day - 8 * 3_600_000
  const end = start + 7 * day
  return { start, end, range: localDay(start) + ' – ' + localDay(end - 1) }
}

export const kinds = ['human', 'question', 'dispatch', 'handoff'] as const
export type Kind = typeof kinds[number]
export type Arrival = { id: string; recipient: string; at: number; kind: Kind }
export type Coverage = { human: boolean; robot: boolean }
export type Count = {
  human: number | null
  robot: number | null
  breakdown: { question: number; dispatch: number; handoff: number }
  total: number | null
  partial: boolean
}

export function validArrival(input: Arrival) {
  requireThat(typeof input.id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(input.id) &&
    Number.isSafeInteger(input.at) && input.at > 0 && kinds.includes(input.kind), '来件编号、时间或类别有误。')
}

// Count acknowledged arrivals only. Repeated deliveries to the same recipient share a reference.
export function weekly(peers: Peer[], events: Arrival[], now: number,
  coverage: Partial<Record<string, Coverage>> = {}) {
  const week = weekAt(now)
  const counts: Record<string, Count> = {}
  const seen = new Map<string, Kind>()
  for (const peer of peers) {
    const known = coverage[peer.id] ?? { human: true, robot: true }
    counts[peer.id] = {
      human: known.human ? 0 : null,
      robot: known.robot ? 0 : null,
      breakdown: { question: 0, dispatch: 0, handoff: 0 },
      total: null, partial: !known.human || !known.robot
    }
  }
  for (const entry of events) {
    validArrival(entry)
    if (entry.at < week.start || entry.at >= week.end || entry.at > now ||
      !Object.hasOwn(counts, entry.recipient)) continue
    const row = counts[entry.recipient]
    const key = entry.recipient + '/' + entry.id
    if (seen.has(key)) {
      requireThat(entry.kind === seen.get(key), '同一来件编号对应多个类别。')
      continue
    }
    seen.set(key, entry.kind)
    if (entry.kind === 'human') {
      if (row.human !== null) row.human++
    } else if (row.robot !== null) {
      row.breakdown[entry.kind]++
      row.robot++
    }
  }
  for (const row of Object.values(counts)) {
    const total = (row.human ?? 0) + (row.robot ?? 0)
    row.total = row.partial && total === 0 ? null : total
  }
  return { ...week, counts }
}

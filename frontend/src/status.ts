type State = { database: 'online' | 'offline'; worker: 'online' | 'offline' | 'waiting' | 'unknown' }
export type Check = {
  id: string
  created: string
  completed: string | null
  status: 'queued' | 'completed'
  result: number | null
}
export type ComponentState = {
  name: string
  status: string
  optional: boolean
  reason: string
  version: string
  lastIssue: { id: string; time: string; event: string; component: string } | null
}
export type Health = State & {
  stale?: boolean
  day?: { events: number; errors: number; decisions: number }
  checked?: string
  components?: ComponentState[]
  cpu?: number | null
  memory?: number | null
  dbBytes?: number
  disk?: { total: number; free: number; warning: number } | null
  seen?: string | null
  checks?: Check[]
}

export function summary(data: State | null) {
  if (!data) return 'API unreachable'
  if (data.database !== 'online') return 'Database unavailable'
  if (data.worker === 'waiting') return 'Waiting for worker'
  if (data.worker !== 'online') return 'Worker overdue'
  return 'API, database and worker online'
}

export function resources(data?: Health | null) {
  const disk = data?.disk
  const diskPercent = disk && disk.total > 0 ? Math.round(1000 * (1 - disk.free / disk.total)) / 10 : null
  return [
    ['CPU', data?.cpu],
    ['Memory', data?.memory],
    ['Disk', diskPercent],
  ].map(([label, n]) => {
    const value = typeof n === 'number' && n >= 0 && n <= 100 ? n : null
    return {
      label: String(label),
      value,
      text: value === null ? 'Unknown' : value + '%',
      alert: label === 'Disk' && disk && value !== null && disk.free * 100 <= disk.total * disk.warning,
    }
  })
}
export function keepReading(previous?: Health | null) {
  return previous ? { ...previous, stale: true } : null
}

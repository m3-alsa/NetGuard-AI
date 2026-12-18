type State = { database: 'online' | 'offline'; worker: 'online' | 'offline' | 'waiting' | 'unknown' }
export type Check = {
  id: string; created: string; completed: string | null; status: 'queued' | 'completed'; result: number | null
}
export type Health = State & {seen?: string | null; checks?: Check[]}

export function summary(data: State | null) {
  if (!data) return 'API unreachable'
  if (data.database !== 'online') return 'Database unavailable'
  if (data.worker === 'waiting') return 'Waiting for worker'
  if (data.worker !== 'online') return 'Worker overdue'
  return 'All services online'
}

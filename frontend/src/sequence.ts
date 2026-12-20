export type Profile = { id: string; source: string; name: string }
export type Row = { key: string; profile: string; label: string }
export type Change = 'duplicate' | 'remove' | 'up' | 'down'
export const capacity = 20

export function labelOK(value: string) {
  return (
    Array.from(value).length <= 60 &&
    !/[\x00-\x1f\x7f-\x9f\ud800-\udfff\u2028-\u202e\u2066-\u2069]/u.test(value)
  )
}

// Whitelist the two reusable fields, never IDs, attempts, or prior decisions.
export function reuse(ops: { profile: string; label?: string }[], library: Profile[]): Row[] | undefined {
  const ids = new Set(library.map((p) => p.id))
  if (!ops.length || ops.length > capacity || ops.some((o) => !ids.has(o.profile))) return
  return ops.map((o) => ({ key: crypto.randomUUID(), profile: o.profile, label: o.label || '' }))
}

export function revise(rows: Row[], i: number, action: Change) {
  const entry = rows[i]
  if (!entry) return rows
  const next = [...rows]
  if (action === 'duplicate') {
    if (rows.length >= capacity) return rows
    next.splice(i + 1, 0, { ...entry, key: crypto.randomUUID() })
  } else if (action === 'remove') next.splice(i, 1)
  else {
    const j = action === 'up' ? i - 1 : i + 1
    if (!rows[j]) return rows
    next[i] = rows[j]
    next[j] = entry
  }
  return next
}

type Observed = { status: string; attempts: { evidence?: string }[] }
export function summarize(ops: Observed[]) {
  const attempts = ops.flatMap((o) => o.attempts)
  return {
    completed: ops.filter((o) => o.status === 'Completed').length,
    skipped: ops.filter((o) => o.status === 'Skipped').length,
    receipts: new Set(attempts.map((a) => a.evidence).filter(Boolean)).size,
    attempts: attempts.length,
  }
}

type SearchRow = {
  name: string
  number: number
  operations: { name: string; source: string; label?: string; attempts: { receipt?: string }[] }[]
}
export function containsTask(t: SearchRow, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [
    t.name,
    'T' + t.number,
    ...t.operations.flatMap((o) => [o.name, o.source, o.label, ...o.attempts.map((a) => a.receipt)]),
  ].some((s) => s?.toLowerCase().includes(q))
}

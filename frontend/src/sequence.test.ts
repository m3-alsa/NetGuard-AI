import { expect, it } from 'vitest'
import { reuse, revise, labelOK, summarize, containsTask, type Row } from './sequence'

const library = [
  { id: 'inventory', name: 'Count records', source: 'Asset list' },
  { id: 'labels', name: 'Count unique labels', source: 'Asset list' },
]
const rows: Row[] = [
  { key: 'a', profile: 'inventory', label: 'Desk' },
  { key: 'b', profile: 'inventory', label: 'QA' },
]

it('reuses only the ordered profiles and labels and needs all referenced profiles', () => {
  const saved = rows.map((r) => ({ ...r, attempts: [{ receipt: 'private' }], status: 'Completed' }))
  const copy = reuse(saved, library)!
  expect(copy.map(({ profile, label }) => [profile, label])).toEqual([
    ['inventory', 'Desk'],
    ['inventory', 'QA'],
  ])
  expect(copy[0].key).not.toEqual(rows[0].key)
  expect(copy[0]).not.toHaveProperty('attempts')
  expect(copy[0]).not.toHaveProperty('status')
  expect(reuse(saved, [])).toBeUndefined()
  expect(reuse([{ profile: 'labels' }], library)![0].label).toBe('')
})
it('duplicates independently, then reorders, removes and respects the 20-operation cap', () => {
  const next = revise(rows, 0, 'duplicate')
  expect(next.map((r) => r.label)).toEqual(['Desk', 'Desk', 'QA'])
  expect(next[1].key).not.toBe('a')
  next[1].label = 'Copy'
  expect(rows[0].label).toBe('Desk')
  expect(revise(next, 1, 'up').map((r) => r.label)).toEqual(['Copy', 'Desk', 'QA'])
  expect(revise(next, 1, 'down').map((r) => r.label)).toEqual(['Desk', 'QA', 'Copy'])
  expect(revise(next, 1, 'remove')).toEqual(rows)
  expect(revise(rows, 0, 'up')).toEqual(rows)
  expect(revise(Array(20).fill(rows[0]), 0, 'duplicate')).toHaveLength(20)
})
it('validates labels without treating ordinary Arabic as a control character', () => {
  expect(labelOK('مراجعة العمليات')).toBe(true)
  expect(labelOK('x'.repeat(61))).toBe(false)
  expect(labelOK('abc\u202edef')).toBe(false)
})
it('keeps actual completed work, skips, decisions and receipts separate', () => {
  const ops = [
    { status: 'Completed', attempts: [{}, { evidence: 'a' }] },
    { status: 'Skipped', attempts: [{}] },
    { status: 'Copy failed', attempts: [{ evidence: 'b' }] },
    { status: 'Waiting', attempts: [] },
  ]
  expect(summarize(ops)).toEqual({ completed: 1, skipped: 1, receipts: 2, attempts: 4 })
})
it('searches task numbers, aliases and evidence without exposing private decision notes', () => {
  const task = {
    name: 'Review',
    number: 3,
    operations: [
      {
        name: 'Count',
        source: 'Records',
        label: 'Baseline',
        attempts: [{ receipt: 'EV-2', fault: 'not searchable' }],
      },
    ],
  }
  for (const q of ['baseline', 'ev-2', 'T3', 'count', ' Review ']) expect(containsTask(task, q)).toBe(true)
  expect(containsTask(task, 'not searchable')).toBe(false)
})

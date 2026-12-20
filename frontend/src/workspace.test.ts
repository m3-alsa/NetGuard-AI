import { expect, it } from 'vitest'
import { readSeverities, timeAgo } from './workspace'

it('summarizes only recognized severity data from local records', () => {
  const raw =
    '{"info":{"severity":"HIGH"},"host":"ignored"}\n{"info":{"severity":"info"}}\n{"info":{"severity":"wrong"}}\n{'
  expect(readSeverities(raw)).toEqual({ high: 1, info: 1, rejected: 2 })
  expect(() => readSeverities('[]')).toThrow()
  expect(() => readSeverities('{}\n'.repeat(10001))).toThrow()
})
it('keeps unknown heartbeats distinct from recent ones', () => {
  expect(timeAgo(undefined, 1000)).toBe('Unknown')
  expect(timeAgo(900, 1000)).toBe('1m ago')
})

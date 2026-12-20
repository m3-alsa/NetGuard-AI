import { expect, it } from 'vitest'
import { summary, resources, keepReading, type Health } from './status'

it('distinguishes connection loss from a worker delay', () => {
  expect(summary(null)).toBe('API unreachable')
  expect(summary({ database: 'offline', worker: 'unknown' })).toBe('Database unavailable')
  expect(summary({ database: 'online', worker: 'offline' })).toBe('Worker overdue')
  expect(summary({ database: 'online', worker: 'waiting' })).toBe('Waiting for worker')
  expect(summary({ database: 'online', worker: 'online' })).toBe('API, database and worker online')
})

it('retains the timestamp when stale and distinguishes missing measurements from zero', () => {
  const reading: Health = {
    database: 'online',
    worker: 'online',
    cpu: 0,
    memory: null,
    checked: '2026-12-20T00:00:00Z',
  }
  expect(keepReading(reading)).toEqual({ ...reading, stale: true })
  expect(keepReading()).toBeNull()
  expect(resources(reading).map((x) => x.text)).toEqual(['0%', 'Unknown', 'Unknown'])
})
it('warns on low free space, including the threshold', () => {
  const disk = (free: number) =>
    resources({ database: 'online', worker: 'online', disk: { free, total: 100, warning: 10 } })[2]
  expect(disk(11).alert).toBe(false)
  expect(disk(10)).toMatchObject({ text: '90%', alert: true })
  expect(disk(0).alert).toBe(true)
})

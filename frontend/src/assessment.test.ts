import { describe, expect, it } from 'vitest'
import { buildGraph, caseMatches, emptyFilters, receiptMatches, citedLine } from './assessment'

const edge = (a: string, b: string, verified = true) => ({ ends: [a, b], sources: [{ verified }] })

describe('direct evidence map', () => {
  it('places each asset once and does not infer extra connections', () => {
    const graph = buildGraph(
      ['B', 'A', 'C', 'D', 'E', 'F'],
      [edge('B', 'A'), edge('B', 'C'), edge('D', 'E', false), edge('E', 'F'), edge('C', 'missing')],
    )
    expect(graph.links.map((e) => e.ends)).toEqual([
      ['B', 'A'],
      ['B', 'C'],
      ['E', 'F'],
    ])
    expect(graph.isolated).toEqual(['D'])
    expect(graph.points.map((n) => n.id).sort()).toEqual(['A', 'B', 'C', 'E', 'F'])
    expect(new Set(graph.points.map((p) => p.x + ',' + p.y)).size).toBe(5)
  })
  it('keeps unrelated nodes out of the focused neighborhood', () => {
    const graph = buildGraph(['A', 'B', 'C', 'D'], [edge('A', 'B'), edge('B', 'C')], 'A')
    expect(graph.points.map((n) => n.id).sort()).toEqual(['A', 'B'])
    expect(graph.isolated).toEqual([])
    expect(graph.links).toHaveLength(1)
  })
  it('rotates independent pairs on narrow screens without shrinking the labels', () => {
    const graph = buildGraph(['A', 'B', 'C', 'D'], [edge('A', 'B'), edge('C', 'D')], '', true)
    expect(graph.width).toBeLessThan(260)
    const [a, b, c, d] = graph.points
    expect(a.x).toBe(b.x)
    expect(b.y - a.y).toBeGreaterThan(100)
    expect(c.y - b.y).toBeGreaterThan(100)
    expect(d.y + 50).toBeLessThan(graph.height)
  })
  it('keeps nodes within the canvas and apart on larger components', () => {
    const ids = Array.from({ length: 18 }, (_, i) => 'H' + i)
    const graph = buildGraph(
      ids,
      ids.slice(1).map((id) => edge(ids[0], id)),
    )
    for (const p of graph.points) {
      expect(p.x >= 70 && p.x <= graph.width - 70 && p.y >= 50 && p.y <= graph.height - 50).toBe(true)
      for (const q of graph.points)
        if (p !== q) expect(Math.abs(p.x - q.x) >= 140 || Math.abs(p.y - q.y) >= 100).toBe(true)
    }
  })
})

it('does not treat missing services as evidence of certainty or classify unknown severity as low', () => {
  const c = {
    asset: 'A',
    definition: 'owner-missing',
    service: '',
    severity: null,
    status: 'Potential',
    analysis: { priority: null },
  }
  expect(caseMatches(c, { ...emptyFilters, service: 'Unspecified', severity: 'Unknown' })).toBe(true)
  expect(caseMatches(c, { ...emptyFilters, severity: 'Low' })).toBe(false)
  expect(caseMatches(c, { ...emptyFilters, priority: 'High' })).toBe(true)
  expect(caseMatches({ ...c, status: 'Confirmed' }, { ...emptyFilters, priority: 'High' })).toBe(false)
})
it('filters independent evidence states without counting blocked readings as usable', () => {
  const r = { attention: '', usable: true, original: 'Verified', reading: 'Complete' }
  expect(receiptMatches(r, 'attention')).toBe(false)
  expect(receiptMatches({ ...r, usable: false }, 'applied')).toBe(false)
  expect(receiptMatches({ ...r, original: 'Mismatch' }, 'integrity')).toBe(true)
  expect(receiptMatches({ ...r, attention: 'Review incomplete records' }, 'attention')).toBe(true)
})
it('limits a citation to its applied reading and line, never to a pending one', () => {
  const runs = [
    { number: 1, values: { '3': 'original' } },
    { number: 2, values: { '3': 'pending' } },
  ]
  expect(citedLine(runs, 1, '3', true)).toEqual('original')
  expect(citedLine(runs, 1, '3', false)).toBeUndefined()
  expect(citedLine(runs, null, '3', true)).toBeUndefined()
  expect(citedLine(runs, 1, '5', true)).toBeUndefined()
})

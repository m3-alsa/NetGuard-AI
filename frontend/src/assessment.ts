import type { Receipt, Run } from './Evidence'

export function countLabel(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's')
}

type Link = { ends: string[]; sources: { verified: boolean }[] }
type Point = { id: string; x: number; y: number }

// Group directly attested edges into connected components. Never manufacture links
// from address proximity, shared services, a layout path or a common receipt.
export function buildGraph<T extends Link>(ids: string[], edges: T[], focus = '', narrow = false) {
  const all = new Set(ids)
  const links = edges.filter(
    ({ ends: [a, b], sources }) =>
      a !== b &&
      all.has(a) &&
      all.has(b) &&
      (!focus || a === focus || b === focus) &&
      sources.some((s) => s.verified),
  )
  const adjacent = new Map<string, Set<string>>()
  for (const {
    ends: [a, b],
  } of links) {
    for (const [left, right] of [
      [a, b],
      [b, a],
    ]) {
      if (!adjacent.has(left)) adjacent.set(left, new Set())
      adjacent.get(left)!.add(right)
    }
  }
  const isolated = [...all].filter((id) => !adjacent.has(id) && (!focus || focus === id))
  const components: string[][] = []
  const seen = new Set<string>()
  for (const id of [...adjacent.keys()].sort()) {
    if (seen.has(id)) continue
    const group = [id]
    seen.add(id)
    for (const item of group) {
      for (const neighbor of adjacent.get(item)!)
        if (!seen.has(neighbor)) {
          seen.add(neighbor)
          group.push(neighbor)
        }
    }
    components.push(group)
  }
  // Rotate simple pairs to keep both labels readable on small screens. Ring spacing bounds the chord between
  // consecutive centers, keeping the HTML labels separate even at high degree.
  const layouts = components.map((group) => {
    const radius = group.length === 2 ? 132 : Math.ceil(93 / Math.sin(Math.PI / group.length))
    if (group.length === 2 && narrow) return { group, radius: 82, width: 196, height: 312, vertical: true }
    return {
      group,
      radius,
      width: radius * 2 + 182,
      height: group.length === 2 ? 202 : radius * 2 + 154,
      vertical: false,
    }
  })
  const width = layouts.reduce((v, l) => Math.max(v, l.width), 0)
  const points: Point[] = []
  let height = 0
  for (const { group, radius, vertical, height: h } of layouts) {
    group.forEach((id, i) => {
      const angle =
        group.length === 2
          ? Math.PI * (i + (vertical ? -0.5 : 1))
          : (i * 2 * Math.PI) / group.length - Math.PI / 2
      points.push({
        id,
        x: width / 2 + Math.round(Math.cos(angle) * radius),
        y: height + h / 2 + Math.round(Math.sin(angle) * radius),
      })
    })
    height += h
  }
  return { links, points, width, height, isolated }
}

export const emptyFilters = { asset: '', definition: '', severity: '', priority: '', service: '' }
export type CaseFilters = typeof emptyFilters
type Case = {
  asset: string
  definition: string
  severity: string | null
  status: string
  service: string
  analysis: { priority: string | null }
}

export function caseMatches(c: Case, f: CaseFilters) {
  return (
    (!f.asset || c.asset === f.asset) &&
    (!f.service || (c.service || 'Unspecified') === f.service) &&
    (!f.definition || c.definition === f.definition) &&
    (!f.severity || (c.severity || 'Unknown') === f.severity) &&
    (c.status !== 'Confirmed' || !f.priority || (c.analysis.priority || 'Unassigned') === f.priority)
  )
}

export type ReceiptFilter = 'all' | 'attention' | 'applied' | 'integrity'
export function receiptMatches(r: Pick<Receipt, 'attention' | 'usable' | 'original'>, mode: ReceiptFilter) {
  switch (mode) {
    case 'attention':
      return !!r.attention
    case 'applied':
      return r.usable && r.original === 'Verified'
    case 'integrity':
      return r.original !== 'Verified'
    default:
      return true
  }
}

// Keep citations tied to the applied values even during a re-read.
export function citedLine(
  runs: Pick<Run, 'number' | 'values'>[],
  applied: number | null,
  line: string,
  safe: boolean,
) {
  if (!safe || applied === null) return
  const values = runs.find((run) => run.number === applied)?.values
  return values && Object.hasOwn(values, line) ? values[line] : undefined
}

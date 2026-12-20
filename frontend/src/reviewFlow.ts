import type { Engagement } from './Registry'
type Entry = Pick<Engagement, 'status' | 'deliveryStatus' | 'draft'>
export const stages = [
  'Awaiting review',
  'Under correction',
  'In editing',
  'Returned',
  'In progress',
  'Approved',
  'Closed',
]
export function stageOf(j: Entry) {
  if (j.deliveryStatus === 'Under correction') return 'Under correction'
  if (j.status === 'Closed') return 'Closed'
  if (!j.draft) return 'In progress'
  if (j.draft.approved) return 'Approved'
  if (j.draft.accepted) return 'In editing'
  return j.draft.returned ? 'Returned' : 'Awaiting review'
}
export function stageRank(j: Entry, analyst: boolean) {
  const s = stageOf(j)
  if (analyst && s === 'Returned') return -1
  return stages.indexOf(s)
}
// Resolve only known warning forms. Unknown text must not become an arbitrary selector.
export function attentionTarget(message: string) {
  const [key, kind] = message.split(' · ')
  if (/^T\d+$/.test(key)) return 'coverage-' + key
  if (/^E\d+-EV-\d+$/.test(key)) return key
  if (kind === 'unresolved values') return 'field-' + key
  if (kind === 'potential' || kind === 'severity conflict') return key
  return 'Coverage'
}
export function reviewStats(
  cases: { status: string; analysis: { conflict: boolean } }[],
  warnings: string[],
) {
  return {
    confirmed: cases.filter((c) => c.status === 'Confirmed').length,
    potential: cases.filter((c) => c.status === 'Potential').length,
    gaps: warnings.filter((w) => w.endsWith(' · coverage gap')).length,
    conflicts:
      cases.filter((c) => c.analysis.conflict).length +
      warnings.filter((w) => w.endsWith(' · unresolved values')).length,
  }
}

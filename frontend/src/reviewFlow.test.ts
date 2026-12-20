import { it, expect } from 'vitest'
import { stageOf, stageRank, attentionTarget, reviewStats } from './reviewFlow'
it('prioritizes submissions for reviewers and returned drafts for analysts', () => {
  const draft = { number: 2, notes: 0, returned: false, accepted: false, approved: false }
  const submitted = { status: 'Active', draft },
    returned = { status: 'Active', draft: { ...draft, returned: true } }
  expect(stageRank(submitted, false)).toBeLessThan(stageRank(returned, false))
  expect(stageRank(submitted, true)).toBeGreaterThan(stageRank(returned, true))
  expect(stageOf({ status: 'Closed', deliveryStatus: 'Under correction' })).toBe('Under correction')
  expect(stageOf({ status: 'Closed' })).toBe('Closed')
})
it('distinguishes tasks, evidence and fields and does not derive anchors from unknown messages', () => {
  expect(attentionTarget('T3 · O1 skipped · coverage gap')).toBe('coverage-T3')
  expect(attentionTarget('E0001-EV-003 · original Mismatch')).toBe('E0001-EV-003')
  expect(attentionTarget('H1/tcp/443/service · unresolved values')).toBe('field-H1/tcp/443/service')
  expect(attentionTarget('H1/owner-missing · potential')).toBe('H1/owner-missing')
  expect(attentionTarget('No reviewer assigned')).toBe('Coverage')
})
it('counts gaps separately and does not double-count a conflict as another finding', () => {
  expect(
    reviewStats(
      [
        { status: 'Confirmed', analysis: { conflict: true } },
        { status: 'Potential', analysis: { conflict: false } },
      ],
      ['T1 · O2 skipped · coverage gap', 'H1 · unresolved values', 'other'],
    ),
  ).toEqual({ confirmed: 1, potential: 1, gaps: 1, conflicts: 2 })
})

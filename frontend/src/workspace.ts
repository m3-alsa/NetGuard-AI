// Adapted from Nuclei-Control-Panel's _ncTimeAgo (MIT, see THIRD-PARTY.md).
export function timeAgo(epoch: number | undefined, now = Math.floor(Date.now() / 1000)) {
  if (!epoch || !Number.isFinite(epoch)) return 'Unknown'
  const diff = now - epoch
  if (diff < 60) return 'just now'
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago'
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago'
  return Math.floor(diff / 86400) + 'd ago'
}

export const severityNames = ['critical', 'high', 'medium', 'low', 'info', 'unknown'] as const
export type SeverityCounts = Partial<Record<(typeof severityNames)[number], number>> & { rejected: number }

// Retain aggregate counts only. File content never becomes markup or an application finding.
export function readSeverities(raw: string) {
  const counts: SeverityCounts = { rejected: 0 }
  let total = 0
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    if (++total > 10000) throw Error('The report exceeds 10,000 records.')
    try {
      const value = JSON.parse(line).info?.severity
      const severity = severityNames.find((s) => s === value?.toLowerCase())
      if (!severity) counts.rejected++
      else counts[severity] = (counts[severity] || 0) + 1
    } catch {
      counts.rejected++
    }
  }
  if (total === counts.rejected) throw Error('No valid Nuclei JSONL records with info.severity.')
  return counts
}

import type { Snapshot } from './Drafts'
import type { Receipt } from './Evidence'
import { Dialog, Icon } from './shared'

export function ReviewPanel({
  snapshot,
  version,
  finding,
  path,
  close,
  inspect,
  note,
}: {
  snapshot: Snapshot
  version: number
  finding: string
  path: string
  close: () => void
  inspect: (r: Receipt, line: string) => void
  note?: () => void
}) {
  const c = snapshot.inventory.cases[finding]
  const asset = snapshot.inventory.assets[c.asset]
  const observations = snapshot.observations[finding] || []
  const links = snapshot.inventory.links.filter((l) => l.ends.includes(c.asset))
  return (
    <Dialog title={'Finding review · v' + version} close={close}>
      <div className="findingPanel">
        <strong>
          {finding} · {c.status}
        </strong>
        <p>
          {asset?.names.join(' · ')} · {c.service || 'No linked service'}
        </p>
        <div className="basisValues">
          {[
            ['Observed', c.severity],
            ['Reference', c.analysis.reference?.severity],
            ['Priority', c.status === 'Confirmed' ? c.analysis.priority : 'Not applicable'],
          ].map(([label, value]) => (
            <div key={label}>
              {label}
              <b>{value || 'Unrated'}</b>
            </div>
          ))}
        </div>
        <p>
          {c.analysis.reference?.source || 'No reference'} · Knowledge v
          {snapshot.inventory.knowledge.version}
        </p>
        {c.analysis.conflict && <p className="warning">Resolve severity before acceptance.</p>}
        {note && (
          <button className="primary" onClick={note}>
            Return with a note
          </button>
        )}
        <h3>Submitted evidence · v{version}</h3>
        <p>These references are frozen. Open the current record separately to check for later readings.</p>
        {c.sources.map((s) => {
          const r = snapshot.receipts.find((v) => v.id === s.id && v.number === s.number)
          return (
            <div className="sourceCard" key={s.id + '-' + s.line}>
              <b>
                {s.number} · L{s.line}
              </b>
              {r ? (
                <>
                  <p>
                    {r.source} · {r.original} · Applied #{r.applied || '—'}
                  </p>
                  <code>{r.sha256}</code>
                  <button className="receiptLink" onClick={() => inspect(r, s.line)}>
                    <Icon name="archive" />
                    Inspect current record
                  </button>
                </>
              ) : (
                <p>Source missing from submission</p>
              )}
            </div>
          )
        })}
        <details>
          <summary>Observations and decisions · {observations.length + c.history.length}</summary>
          {observations.map((o, i) => (
            <p key={i}>
              {o.number} · L{o.line} · Reading {o.reading} ·{' '}
              {o.current ? 'Observed' : 'Previously observed'} · {new Date(o.captured).toLocaleString()}
            </p>
          ))}
          {c.history.map((h) => (
            <p key={h.id}>
              {new Date(h.time).toLocaleString()} · {h.actor} · {h.mode} · {h.reason}
            </p>
          ))}
        </details>
        <details>
          <summary>Submitted map · {links.length} direct links</summary>
          <img
            loading="lazy"
            src={'/api/v1/' + path + '/map.png'}
            alt="Finding relationships at submission"
          />
          {links.map((l) => (
            <p key={l.ends.join()}>{l.ends.join(' ↔ ')}</p>
          ))}
        </details>
      </div>
    </Dialog>
  )
}

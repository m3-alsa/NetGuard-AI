import { useEffect, useState } from 'react'
import { Dialog, Icon, api } from './shared'
import type { Engagement } from './Registry'
import { countLabel, receiptMatches, citedLine, type ReceiptFilter } from './assessment'
import './evidence.css'
import './assessment.css'

export type Receipt = {
  id: string
  engagement: string
  number: string
  task: string
  taskNumber: number
  taskName: string
  source: string
  operation: number
  attempt: number
  filename: string
  size: number
  sha256: string
  captured: string
  original: string
  copy: string
  reading: string
  applied: number | null
  attention: string
  usable: boolean
  version: number
}
export type Run = {
  number: number
  status: string
  started: string
  ended?: string
  values: Record<string, string>
  issues: string[]
  decision?: string
  reason?: string
  actor?: string
  decided?: string
}
type Detail = Receipt & {
  preview?: string
  runs: Run[]
  events: { time: string; actor: string; message: string }[]
}
type Props = {
  rows: Receipt[]
  jobs: Engagement[]
  analyst: boolean
  initial: string
  refresh: () => Promise<void>
  offline: boolean
  openTask: (row: Receipt) => void
}
const time = (s: string) => new Date(s).toLocaleString('en-GB')
const origin = (r: Receipt) => 'T' + r.taskNumber + ' / O' + r.operation + ' / Attempt ' + r.attempt

function State({ value }: { value: string }) {
  const tone = ['Failed', 'Blocked', 'Mismatch', 'Unavailable', 'Unreadable'].includes(value)
    ? 'bad'
    : value === 'Partial'
      ? 'warn'
      : ['Verified', 'Complete', 'Ready'].includes(value)
        ? 'good'
        : ''
  return <span className={'evState ' + tone}>{value}</span>
}
function Comparison({ run, previous }: { run: Run; previous?: Run }) {
  const [all, show] = useState(false)
  const old = previous?.values || {}
  const lines = [...new Set([...Object.keys(old), ...Object.keys(run.values)])]
  const changes = lines.filter((k) => old[k] !== run.values[k])
  const rows = previous
    ? all
      ? [...changes, ...lines.filter((k) => old[k] === run.values[k])]
      : changes
    : lines
  return (
    <>
      <div className="evLine">
        <h3>{previous ? 'Compare with reading ' + previous.number : 'Read values'}</h3>
        {previous && <button onClick={() => show(!all)}>{all ? 'Changes only' : 'Show all lines'}</button>}
      </div>
      {previous && (
        <p>
          {changes.length} changed lines. Applying replaces the entire current set. Previous readings stay
          in history.
        </p>
      )}
      {rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Line</th>
              {previous && <th>Applied</th>}
              <th>Reading {run.number}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((k) => (
              <tr key={k}>
                <td>{k}</td>
                {previous && <td>{old[k] ?? '—'}</td>}
                <td>{run.values[k] ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

export function RecordPanel({
  contextLabel,
  citation,
  row,
  analyst,
  openTask,
  close,
  refresh,
}: {
  contextLabel?:string
  citation?: string
  row: Receipt
  analyst: boolean
  openTask: Props['openTask']
  close: () => void
  refresh: Props['refresh']
}) {
  const [detail, set] = useState<Detail>()
  const [error, fail] = useState('')
  const [reason, explain] = useState('')
  const [busy, wait] = useState(false)
  const [copied, copy] = useState(false)
  const path = 'evidence/' + row.id
  useEffect(() => {
    let live = true
    api<Detail>(path)
      .then((d) => {
        if (live) {
          set(d)
          explain('')
          fail('')
        }
      })
      .catch((e) => {
        if (live) {
          set(undefined)
          fail(e.message)
        }
      })
    return () => {
      live = false
    }
  }, [path, row.version, row.original])
  async function act(action: string) {
    if (!detail || busy) return
    wait(true)
    fail('')
    try {
      set(await api<Detail>(path, { action, version: detail.version, reason }))
      explain('')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      // The decision request has finished. A slow list refresh must not block closing.
      wait(false)
      await refresh()
    }
  }
  const latest = detail?.runs[detail.runs.length - 1]
  const applied = detail?.runs.find((r) => r.number === detail.applied)
  const pending = latest?.decision === 'Pending'
  const displayed = pending ? latest : applied
  const partial = latest?.status === 'Partial'
  const safe = detail?.original === 'Verified' && row.original === 'Verified'
  const citedValue =
    detail && citation ? citedLine(detail.runs, detail.applied, citation, !!safe) : undefined
  const available = analyst && safe && detail?.reading !== 'Reading'
  async function copyHash() {
    try {
      await navigator.clipboard.writeText(row.sha256)
      copy(true)
    } catch {
      fail('Select the full SHA-256 value and copy it manually.')
    }
  }
  return (
    <Dialog
      title={row.number}
      close={() => {
        if (!busy) close()
      }}
    >
      {error && <p role="alert">{error}</p>}
      {contextLabel&&<p className="warning">{contextLabel}</p>}
      {!detail && !error && <p>Checking original…</p>}
      {detail && (
        <>
          <p>
            {row.taskName} · {row.source}
          </p>
          <div className="evLine">
            {analyst ? (
              <button className="receiptLink" onClick={() => openTask(row)}>
                {origin(row)} <Icon name="arrow-right" />
              </button>
            ) : (
              <b>{origin(row)}</b>
            )}
            <span>{time(row.captured)}</span>
          </div>
          <div className="evStats">
            {[
              ['Original', detail.original],
              ['Working copy', detail.copy],
              ['Reading', detail.reading],
            ].map(([label, value]) => (
              <div key={label}>
                {label}
                <State value={value} />
              </div>
            ))}
          </div>
          {citation && (
            <div className="citationFocus">
              <strong>
                <Icon name="file-text" />
                Cited line {citation}
              </strong>
              {citedValue !== undefined ? (
                <>
                  <span>Applied reading #{detail.applied}</span>
                  <pre>{citedValue}</pre>
                </>
              ) : (
                <p role="alert">
                  This line is unavailable in the verified applied reading. Refresh the asset before relying
                  on it.
                </p>
              )}
            </div>
          )}
          <div className="evHash">
            <div className="evLine">
              <span>SHA-256 · {row.size} bytes</span>
              <button onClick={copyHash}>{copied ? 'Copied' : 'Copy hash'}</button>
            </div>
            <code>{row.sha256}</code>
          </div>
          {!safe && (
            <p role="alert">
              Original integrity is not verified. All values listed here are blocked from use.
            </p>
          )}
          {safe && detail.preview && (
            <details>
              <summary>View original · {row.filename}</summary>
              <pre>{detail.preview}</pre>
            </details>
          )}
          {detail.copy === 'Failed' && (
            <p>
              Copy could not be verified. Preparing it again keeps the original and the same operation
              attempt.
            </p>
          )}
          {latest?.status === 'Unreadable' && (
            <p role="alert">No records could be read. See reading history for details.</p>
          )}
          {displayed && (
            <>
              {displayed.issues.map((issue) => (
                <p key={issue} className="evWarning">
                  {issue} Omitted lines are outside the accepted set.
                </p>
              ))}
              <Comparison key={displayed.number} run={displayed} previous={pending ? applied : undefined} />
            </>
          )}
          {available && pending && partial && (
            <label>
              Reason for partial acceptance
              <input
                maxLength={500}
                value={reason}
                onChange={(e) => explain(e.target.value)}
                placeholder="Explain why the readable lines are sufficient"
              />
            </label>
          )}
          {available && (
            <div className="evActions">
              {detail.copy === 'Failed' ? (
                <button className="primary" disabled={busy} onClick={() => act('prepare')}>
                  Prepare copy
                </button>
              ) : (
                <>
                  {pending && (
                    <>
                      <button
                        className="primary"
                        disabled={busy || (partial && !reason.trim())}
                        onClick={() => act('apply')}
                      >
                        {partial ? 'Accept partial reading' : 'Apply full set'}
                      </button>
                      <button disabled={busy} onClick={() => act('discard')}>
                        Discard reading
                      </button>
                    </>
                  )}
                  <button disabled={busy} onClick={() => act('read')}>
                    Read again
                  </button>
                </>
              )}
            </div>
          )}
          {detail.reading === 'Reading' && <p role="status">Reading verified working copy…</p>}
          <h3>Reading history · {detail.runs.length}</h3>
          {latest && (
            <p>
              {detail.applied ? 'Applied reading #' + detail.applied : 'No reading applied'}
              {!safe ? ' · Blocked by integrity check' : ''}
            </p>
          )}
          {!latest && <p>No reading attempts yet.</p>}
          {[...detail.runs].reverse().map((r) => (
            <details key={r.number}>
              <summary>
                #{r.number} · {r.status} ·{' '}
                {r.number === detail.applied ? 'Currently applied' : r.decision || r.status}
              </summary>
              <p>
                {time(r.started)} {r.ended && ' – ' + time(r.ended)}
              </p>
              {r.actor && (
                <p>
                  {r.actor} · {r.decided && time(r.decided)} · {r.reason}
                </p>
              )}
              {r.issues.map((i) => (
                <p key={i}>{i}</p>
              ))}
              {Object.entries(r.values).map(([k, v]) => (
                <p key={k}>
                  Line {k} · {v}
                </p>
              ))}
            </details>
          ))}
          <details>
            <summary>Audit history · {detail.events.length}</summary>
            {detail.events.map((e, i) => (
              <p key={i}>
                {time(e.time)} · {e.actor} · {e.message}
              </p>
            ))}
          </details>
        </>
      )}
    </Dialog>
  )
}

export function Evidence({ rows, jobs, analyst, initial, refresh, offline, openTask }: Props) {
  const [scope, filter] = useState(initial.startsWith('job:') ? initial.slice(4) : '')
  const [selected, open] = useState(initial === 'All' || initial.startsWith('job:') ? '' : initial)
  const [query, search] = useState('')
  const [mode, focus] = useState<ReceiptFilter>('all')
  const [reading, setReading] = useState('')
  const [order, sort] = useState('Newest first')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const scoped = rows.filter((r) => !scope || r.engagement === scope)
  const readings = [...new Set([...scoped.map((r) => r.reading), reading].filter(Boolean))].sort()
  const match = scoped.filter(
    (r) =>
      (!reading || reading === r.reading) &&
      [r.number, r.source, r.filename, r.taskName, r.sha256, origin(r)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const options: [ReceiptFilter, string, string][] = [
    ['all', 'All', 'archive'],
    ['attention', analyst ? 'Needs my attention' : 'Needs attention', 'circle-alert'],
    ['applied', 'Applied & verified', 'shield-check'],
    ['integrity', 'Integrity issues', 'lock-keyhole'],
  ]
  const visible = match
    .filter((r) => receiptMatches(r, mode))
    .sort((a, b) => {
      if (order === 'Largest first') return b.size - a.size
      const delta = Date.parse(b.captured) - Date.parse(a.captured)
      return order === 'Newest first' ? delta : -delta
    })
  function reset() {
    setReading('')
    focus('all')
    search('')
    sort('Newest first')
  }
  const canEdit = (r: Receipt) =>
    analyst && jobs.some((j) => j.id === r.engagement && j.status === 'Active')
  const chosen = rows.find((r) => r.id === selected)
  async function prepare(r: Receipt) {
    wait(true)
    fail('')
    try {
      await api('evidence/' + r.id, { action: 'prepare', version: r.version })
    } catch (e) {
      fail((e as Error).message)
    } finally {
      await refresh()
      wait(false)
    }
  }
  return (
    <div className="evidence">
      <div className="heading">
        <div>
          <h1>Evidence</h1>
          <p>
            Local sample outputs · {countLabel(scoped.length, 'record')} ·{' '}
            {scoped.reduce((sum, row) => sum + row.size, 0).toLocaleString('en-US')} bytes
          </p>
        </div>
        <div className="tools">
          <select
            aria-label="Filter evidence by engagement"
            value={scope}
            onChange={(e) => {
              filter(e.target.value)
              reset()
            }}
          >
            <option value="">All engagements</option>
            {jobs
              .filter((j) => j.status === 'Active' || j.status === 'Closed')
              .map((j) => (
                <option key={j.id} value={j.id}>
                  {j.code} · {j.name}
                </option>
              ))}
          </select>
          <button onClick={refresh}>
            <Icon name="refresh-cw" />
            Refresh
          </button>
        </div>
      </div>
      <div className="assessmentSummary evidenceSummary">
        {options.map(([key, title, icon]) => (
          <button key={key} aria-pressed={mode === key} onClick={() => focus(key)}>
            <Icon name={icon} />
            <span>{title}</span>
            <b>{match.filter((r) => receiptMatches(r, key)).length}</b>
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <section className="evPanel">
        <div className="bar">
          <input
            aria-label="Search evidence"
            type="search"
            placeholder="ID, task, filename or SHA-256"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="tools evidenceTools">
            <select
              aria-label="Filter reading"
              value={reading}
              onChange={(e) => setReading(e.target.value)}
            >
              <option value="">All readings</option>
              {readings.map((v) => (
                <option key={v} value={v}>
                  {v} only
                </option>
              ))}
            </select>
            <select aria-label="Evidence order" value={order} onChange={(e) => sort(e.target.value)}>
              {['Newest first', 'Oldest first', 'Largest first'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <button
              onClick={reset}
              disabled={!query && !reading && mode === 'all' && order === 'Newest first'}
            >
              Clear filters
            </button>
          </div>
          <span role="status">{countLabel(visible.length, 'record')}</span>
        </div>
        <div className="evTable">
          <table>
            <thead>
              <tr>
                {['Evidence', 'Source', 'Original', 'Working copy', 'Reading', 'SHA-256'].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id}>
                  <td>
                    <button
                      className="receiptLink"
                      onClick={() => {
                        fail('')
                        open(r.id)
                      }}
                    >
                      {r.number}
                    </button>
                    <small>{time(r.captured)}</small>
                  </td>
                  <td>
                    {r.source}
                    {canEdit(r) ? (
                      <button className="receiptLink originLink" onClick={() => openTask(r)}>
                        {origin(r)}
                        <Icon name="arrow-right" />
                      </button>
                    ) : (
                      <small>{origin(r)}</small>
                    )}
                  </td>
                  <td data-column="Original">
                    <State value={r.original} />
                  </td>
                  <td data-column="Working copy">
                    <State value={r.copy} />
                    {canEdit(r) && r.original === 'Verified' && r.copy === 'Failed' && (
                      <button className="receiptLink" disabled={busy} onClick={() => prepare(r)}>
                        Prepare copy
                      </button>
                    )}
                  </td>
                  <td data-column="Reading">
                    <State value={r.reading} />
                    {r.attention && <small className="evWarning">{r.attention}</small>}
                    {r.applied && <small>Applied #{r.applied}</small>}
                  </td>
                  <td data-column="SHA-256">
                    <code title={r.sha256}>{r.sha256.slice(0, 10)}…</code>
                    <small>{r.size.toLocaleString('en-US')} bytes</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!visible.length && (
          <p className="empty">
            {offline
              ? 'Waiting for sync'
              : rows.length
                ? 'No matching evidence.'
                : 'New task outputs appear here after capture.'}
          </p>
        )}
      </section>
      {chosen && !offline && (
        <RecordPanel
          key={chosen.id}
          row={chosen}
          analyst={canEdit(chosen)}
          openTask={openTask}
          refresh={refresh}
          close={() => open('')}
        />
      )}
    </div>
  )
}

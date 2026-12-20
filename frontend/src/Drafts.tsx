import { useLeave, usePending } from './Unsaved'
import { useState, useEffect, useRef, type ComponentProps } from 'react'
import { api, Dialog, Icon } from './shared'
import { Assets, type Model } from './Assets'
import { RecordPanel, type Receipt, type Run } from './Evidence'
import type { Queue } from './Operations'
import { Acceptance, Report } from './Report'
import { ReviewPanel } from './ReviewPanel'
import { stageOf as stageName, stageRank, stages, attentionTarget, reviewStats } from './reviewFlow'
import './drafts.css'
import './review-workspace.css'

type Props = ComponentProps<typeof Assets> & { refresh: () => Promise<void> }
type Note = { finding: string; text: string }
type Version = {
  id: string
  number: number
  time: string
  accepted: string | null
  author: string
  decision: null | { reviewer: string; time: string; reason: string; notes: Note[] }
}
export type Snapshot = {
  job: {
    name: string
    organization: string
    dictionary?: string
    code: string
    scope: string
    exclusions: string
    start: string
    end: string
    people: { reviewer?: { name: string } }
  }
  tasks: Queue['items']
  receipts: (Receipt & { runs: Omit<Run, 'values'>[] })[]
  observations: Record<
    string,
    {
      number: string
      line: string
      verified: boolean
      captured: string
      reading: number
      current: boolean
    }[]
  >
  inventory: Omit<Model, 'revision' | 'knowledge'> & { knowledge: { version: number } }
  warnings: string[]
  blockers: string[]
}
type Listing = { preview: Snapshot | null; history: Version[]; revision: string }
type View = Listing & { shown: Snapshot; version?: Version; before?: Snapshot }
const date = (v: string) => new Date(v).toLocaleString('en-GB')
function jump(id: string) {
  const node =
    document.getElementById(id) || (id.includes('/') ? document.getElementById('Findings') : null)
  if (node instanceof HTMLDetailsElement) node.open = true
  node?.scrollIntoView({ block: 'start' })
}
const status = (v: Version) => (v.accepted ? 'Accepted' : v.decision ? 'Returned' : 'Awaiting review')
const sections = ['Coverage', 'Evidence', 'Assets', 'Findings']

// Stable domain keys match the two editions. Labels and display names never establish identity.
function compare(before: Snapshot, after: Snapshot) {
  const changes: { section: string; key: string; action: string }[] = []
  function inspect(section: string, a: Record<string, unknown>, b: Record<string, unknown>) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[key]) !== JSON.stringify(b[key]))
        changes.push({
          section,
          key,
          action: !(key in a) ? 'Added' : !(key in b) ? 'No longer present' : 'Changed',
        })
    }
  }
  const left = before.inventory,
    right = after.inventory
  inspect(
    'Coverage',
    Object.fromEntries(before.tasks.map((t) => ['T' + t.number, t])),
    Object.fromEntries(after.tasks.map((t) => ['T' + t.number, t])),
  )
  inspect(
    'Evidence',
    Object.fromEntries(before.receipts.map((t) => [t.number, t])),
    Object.fromEntries(after.receipts.map((t) => [t.number, t])),
  )
  inspect('Assets', left.assets, right.assets)
  inspect('Assets', left.fields, right.fields)
  inspect('Assets', { Links: left.links }, { Links: right.links })
  inspect('Findings', left.cases, right.cases)
  inspect(
    'Findings',
    Object.fromEntries(Object.entries(before.observations).map(([key, rows]) => ['History ' + key, rows])),
    Object.fromEntries(Object.entries(after.observations).map(([key, rows]) => ['History ' + key, rows])),
  )
  inspect('Findings', { Knowledge: left.knowledge }, { Knowledge: right.knowledge })
  inspect('Coverage', { Engagement: before.job }, { Engagement: after.job })
  return changes
}

export function Drafts(props: Props) {
  const [stage, setStage] = useState('All')
  const [selected, select] = useState(props.initial === 'All' ? '' : props.initial)
  const [query, search] = useState('')
  const jobs = props.jobs
    .filter((j) => j.status === 'Active' || j.status === 'Closed')
    .sort((a, b) => stageRank(a, props.analyst) - stageRank(b, props.analyst))
  const matches = jobs.filter(
    (j) =>
      (stage === 'All' || stageName(j) === stage) &&
      [j.code, j.name, j.organization].some((t) => t.toLowerCase().includes(query.trim().toLowerCase())),
  )
  const leave = useLeave()
  const job = jobs.find((j) => j.id === selected) || (!selected ? jobs[0] : undefined)
  useEffect(() => {
    if (!selected && job) select(job.id)
  }, [selected, job])
  return (
    <div className="inventory drafts" id="draft-top">
      <div className="heading">
        <div>
          <h1>Drafts</h1>
          <p>
            {props.analyst
              ? 'Preview the full assessment before submitting.'
              : 'Review submitted versions and request corrections.'}
          </p>
        </div>
        <select
          aria-label="Draft engagement"
          value={job?.id || ''}
          onChange={(e) => {
            const id = e.target.value
            leave(() => select(id))
          }}
        >
          {!job && <option value="">Select engagement</option>}
          {jobs.map((j) => (
            <option value={j.id} key={j.id}>
              {j.code} · {j.name}
              {j.draft
                ? j.draft.approved
                  ? ' · ' + stageName(j)
                  : j.draft.accepted
                    ? ' · Report editor'
                    : j.draft.returned
                      ? ' · Returned (' + j.draft.notes + ')'
                      : ' · Awaiting review'
                : ''}
            </option>
          ))}
        </select>
      </div>
      {!props.analyst && jobs.length > 0 && (
        <details className="ibox reviewQueue" open>
          <summary>Review queue · {jobs.length} assignments</summary>
          <div className="bar">
            <input
              type="search"
              aria-label="Search assignments"
              placeholder="Search by client, code or name"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select aria-label="Review stage" value={stage} onChange={(e) => setStage(e.target.value)}>
              {['All', ...stages].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <span role="status">
              {matches.length} shown · {jobs.filter((j) => stageName(j) === 'Awaiting review').length}{' '}
              awaiting review overall
            </span>
          </div>
          {!matches.length && (
            <p>No assignments match these filters. Your open assessment stays in view.</p>
          )}
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Engagement</th>
                  <th>Version</th>
                  <th>Stage</th>
                </tr>
              </thead>
              <tbody>
                {matches.map((j) => (
                  <tr key={j.id} aria-selected={j.id === job?.id}>
                    <td>
                      <button onClick={() => j.id !== selected && leave(() => select(j.id))}>
                        {j.code} · {j.name}
                      </button>
                      <small>{j.organization}</small>
                    </td>
                    <td>{j.draft ? 'v' + j.draft.number : '—'}</td>
                    <td>
                      <span className="reviewStage">{stageName(j)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {job && (!props.offline || !props.analyst) ? (
        <div hidden={props.offline} inert={props.offline}>
          <Workspace key={job.id + job.status + job.assignmentId} {...props} initial={job.id} />
        </div>
      ) : (
        <p role="status">
          {selected && !props.offline
            ? 'This assignment is no longer available. Select another engagement.'
            : 'No available engagement.'}
        </p>
      )}
    </div>
  )
}

function Workspace(props: Props) {
  const { analyst, initial, receipts, openTask, refresh } = props
  const path = 'engagements/' + initial + '/drafts'
  const [data, set] = useState<View>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [accepting, accept] = useState(false)
  const [dialog, show] = useState(false)
  const [reason, explain] = useState('')
  const [notes, annotate] = useState<Note[]>([])
  const [changesOnly, filter] = useState(false)
  const [target, edit] = useState<Props['target']>()
  const [receipt, inspect] = useState<Receipt>()
  const [finding, review] = useState('')
  const [citation, setCitation] = useState('')
  const seq = useRef(0)
  const [edition, resetEditor] = useState(0)
  const leave = useLeave()
  usePending(!!reason || notes.length > 0, 'Reviewer feedback')
  useEffect(() => {
    if (props.offline) {
      show(false)
      accept(false)
      inspect(undefined)
      setCitation('')
      review('')
    }
  }, [props.offline])
  async function load(id?: string, section?: string) {
    const ticket = ++seq.current
    wait(true)
    fail('')
    try {
      const list = await api<Listing>(path)
      const version = id
        ? list.history.find((v) => v.id === id)
        : list.preview
          ? undefined
          : list.history[0]
      const index = version ? list.history.indexOf(version) + 1 : 0
      const previous = list.history[index]
      const read = (v: Version) => api<Snapshot>(path + '/' + v.id)
      const [shown, before] = await Promise.all([
        version ? read(version) : list.preview,
        previous ? read(previous) : undefined,
      ])
      if (!shown) throw Error('Version unavailable')
      if (seq.current === ticket) {
        resetEditor(ticket)
        set({ ...list, shown, version, before })
        review('')
        inspect(undefined)
        setCitation('')
        filter(false)
        show(false)
        explain('')
        annotate([])
        if (section) requestAnimationFrame(() => jump(section))
      }
    } catch (e) {
      if (ticket === seq.current) {
        set(undefined)
        fail((e as Error).message)
      }
    } finally {
      if (seq.current === ticket) wait(false)
    }
  }
  useEffect(() => {
    void load()
    return () => {
      seq.current++
    }
  }, [path])
  if (target)
    return (
      <>
        <button
          className="primary"
          onClick={() => {
            edit(undefined)
            void load(
              undefined,
              target.finding ||
                (target.field
                  ? 'field-' + target.field
                  : target.tab === 'Findings'
                    ? 'Findings'
                    : 'Assets'),
            )
          }}
        >
          Back to draft
        </button>
        <Assets {...props} jobs={props.jobs.filter((j) => j.id === initial)} target={target} />
      </>
    )
  if (!data)
    return (
      <p role="status">
        {error || 'Loading assessment…'}
        {error && <button onClick={() => leave(() => void load())}>Retry</button>}
      </p>
    )
  const { shown: s, version, history, before, revision } = data
  const { inventory: inv, job, warnings, blockers } = s
  const latest = history[0]
  const returned = version || latest
  const decision = returned?.decision
  const writable = analyst && !version
  const canReturn =
    !analyst && version && version.id === latest?.id && !version.decision && !version.accepted
  const changes = before ? compare(before, s) : []
  const visible = (section: string, key: string) =>
    !changesOnly || changes.some((c) => c.section === section && c.key === key)
  const cases = Object.entries(inv.cases)
  const stats = reviewStats(Object.values(inv.cases), warnings)
  const previousOnly = Object.keys(s.observations).filter((k) => !inv.cases[k])
  function observations(key: string) {
    const entries = s.observations[key] || []
    return (
      <details>
        <summary>Observation history · {entries.length}</summary>
        {entries.map((row) => (
          <div key={row.number}>
            <p>
              {date(row.captured)} · Reading {row.reading} ·{' '}
              {row.current ? 'Observed' : 'Not extracted on latest applied reading'}
            </p>
            {cites([row])}
          </div>
        ))}
      </details>
    )
  }
  const metrics = [
    [s.tasks.length, 'Tasks'],
    [s.receipts.length, 'Evidence'],
    [Object.keys(inv.assets).length, 'Assets'],
    [cases.length + previousOnly.length, 'Findings'],
  ]
  const reviewer = job.people.reviewer?.name || 'Unassigned'
  const submitLabel = latest ? 'Resubmit draft' : 'Submit draft'
  async function commit() {
    if (busy) return
    wait(true)
    try {
      if (version) await api(path + '/' + version.id + '/decision', { reason, notes })
      else await api(path, { revision })
      await load()
      void refresh()
    } catch (e) {
      if (!version) {
        show(false)
        await load()
      }
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function cites(sources: { number: string; line: string; verified: boolean }[]) {
    return (
      <div className="cites">
        {sources.map((x, i) => (
          <button
            key={i}
            className={x.verified ? '' : 'warning'}
            onClick={() => {
              filter(false)
              requestAnimationFrame(() => jump(x.number))
            }}
          >
            {x.number} · L{x.line}
          </button>
        ))}
      </div>
    )
  }
  return (
    <>
      <div className="bar">
        <div className="actions">
          {data.preview && (
            <button
              disabled={busy}
              className={!version ? 'selected' : ''}
              onClick={() => leave(() => void load())}
            >
              Current preview
            </button>
          )}
          {history.map((v) => (
            <button
              disabled={busy}
              className={version?.id === v.id ? 'selected' : ''}
              key={v.id}
              onClick={() => leave(() => void load(v.id))}
            >
              v{v.number} · {status(v)}
            </button>
          ))}
        </div>
        <button disabled={busy} onClick={() => leave(() => void load())}>
          <Icon name="refresh-cw" />
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {accepting && version && canReturn && (
        <Acceptance
          path={path + '/' + version.id + '/decision'}
          snapshot={s}
          close={() => accept(false)}
          accepted={async () => {
            accept(false)
            await load(undefined, 'editor')
            void refresh()
          }}
        />
      )}
      {!analyst && version?.accepted && (
        <Report
          offline={props.offline}
          key={edition}
          id={initial}
          draftId={version.id}
          snapshot={s}
          refresh={refresh}
          correctionPending={props.jobs.some(
            (j) => j.id === initial && j.deliveryStatus === 'Under correction',
          )}
        />
      )}
      <div className="reviewIndex" role="navigation" aria-label="Assessment sections">
        <b>
          {job.code} · {version ? 'v' + version.number : 'Preview'}
        </b>
        {sections.map((name) => (
          <button key={name} aria-label={'Go to ' + name} onClick={() => jump(name)}>
            {name}
          </button>
        ))}
      </div>
      {decision && (
        <section className="ibox returned">
          <h2>
            Returned v{returned.number} · {decision.notes.length} notes
          </h2>
          <strong>{decision.reason}</strong>
          <p>
            {decision.reviewer} · {date(decision.time)}
          </p>
          {[...new Set(decision.notes.map((n) => n.finding))].map((id) => {
            const key = id.slice(returned.id.length + 1),
              group = decision.notes.filter((n) => n.finding === id)
            const old = (version ? s : before)?.inventory.cases[key],
              current = inv.cases[key]
            return (
              <div key={id}>
                <h3>
                  {key} · {group.length}
                </h3>
                {group.map((n, i) => (
                  <p key={i}>{n.text}</p>
                ))}
                {!version && old && (
                  <p>
                    Submitted · {old.status} · {old.severity || 'Unrated'} · {old.service || 'No service'} ·
                    Importance {before?.inventory.assets[old.asset]?.importance?.value || 'Unrated'}
                    <br />
                    Current ·{' '}
                    {current
                      ? [
                          current.status,
                          current.severity || 'Unrated',
                          current.service || 'No service',
                          'Importance ' + (inv.assets[current.asset]?.importance?.value || 'Unrated'),
                        ].join(' · ')
                      : 'No matching finding'}
                  </p>
                )}
                {!version && <button onClick={() => load(returned.id)}>Open original</button>}
                <button
                  onClick={() => {
                    filter(false)
                    requestAnimationFrame(() => jump(current ? key : 'Findings'))
                  }}
                >
                  View finding{!current ? 's' : ''}
                </button>
              </div>
            )
          })}
        </section>
      )}
      <section className="ibox">
        <div className="bar">
          <div>
            <h2>
              {job.code} · {job.name}
            </h2>
            <p>
              {job.organization} · Reviewer {reviewer} · Dictionary {job.dictionary} · Knowledge v
              {inv.knowledge.version}
            </p>
          </div>
          {writable && (
            <button className="primary" disabled={!!blockers.length || busy} onClick={() => show(true)}>
              {submitLabel}
            </button>
          )}
          {canReturn && (
            <button className="primary" disabled={busy} onClick={() => accept(true)}>
              Accept draft
            </button>
          )}
          {canReturn && (
            <button className="primary" disabled={busy} onClick={() => show(true)}>
              Return draft
            </button>
          )}
        </div>
        {version ? (
          <p>
            Read-only v{version.number} · {version.author} · {date(version.time)}
          </p>
        ) : (
          <p>Live preview · No version saved until submission</p>
        )}
        <div className="draftMetrics">
          {metrics.map(([n, label], i) => (
            <button key={label} onClick={() => jump(sections[i])}>
              <b>{n}</b>
              {label}
            </button>
          ))}
        </div>
        <div className="basisValues reviewCounts">
          {[
            [stats.confirmed, 'Confirmed'],
            [stats.potential, 'Potential'],
            [stats.gaps, 'Coverage gaps'],
            [stats.conflicts, 'Conflicts'],
          ].map(([num, label]) => (
            <div key={label}>
              {label}
              <b>{num}</b>
            </div>
          ))}
        </div>
        <p>
          {blockers.length} blockers · {warnings.length} warnings
        </p>
        {blockers.map((x) => (
          <button
            className="warning"
            key={x}
            onClick={() => {
              filter(false)
              requestAnimationFrame(() => jump(attentionTarget(x)))
            }}
          >
            {x}
          </button>
        ))}
        {warnings.length > 0 && (
          <details>
            <summary>Review coverage and warnings</summary>
            {warnings.map((x) => (
              <button
                key={x}
                onClick={() => {
                  filter(false)
                  requestAnimationFrame(() => jump(attentionTarget(x)))
                }}
              >
                {x}
              </button>
            ))}
          </details>
        )}
        {before && (
          <>
            <button className={changesOnly ? 'selected' : ''} onClick={() => filter(!changesOnly)}>
              {changesOnly ? 'Show full assessment' : 'Changes only'} · {changes.length}
            </button>
            {changesOnly && (
              <>
                <p>This filter never limits the submitted snapshot.</p>
                {changes.map((x) => (
                  <p key={x.section + x.key}>
                    {x.section} · {x.key} · {x.action}
                  </p>
                ))}
              </>
            )}
          </>
        )}
      </section>
      <section className="ibox" id="Coverage">
        <h2>Coverage</h2>
        <p>
          {date(job.start)} – {date(job.end)}
        </p>
        <p>
          Scope · {job.scope}
          <br />
          Exclusions · {job.exclusions || 'None'}
        </p>
        {s.tasks
          .filter((t) => visible('Coverage', 'T' + t.number))
          .map((t) => (
            <details key={t.id} id={'coverage-T' + t.number}>
              <summary>
                T{t.number} · {t.name} · {t.status} · {t.operations.length} operations
              </summary>
              <p>
                {t.createdBy} · {date(t.updated)} · {t.description}
              </p>
              {t.operations.map((op, i) => (
                <div key={i}>
                  <strong>
                    O{i + 1} · {op.name} · {op.status}
                  </strong>
                  {op.attempts.map((a, j) => (
                    <p key={j}>
                      Attempt {j + 1} · {date(a.started)} – {a.ended ? date(a.ended) : 'In progress'} ·{' '}
                      {a.receipt} {a.fault}
                      {a.decision && (
                        <>
                          {' '}
                          · {a.decision.action} by {a.decision.actor} · {a.decision.reason}{' '}
                          {a.decision.note}
                        </>
                      )}
                    </p>
                  ))}
                </div>
              ))}
              <details>
                <summary>Activity</summary>
                {t.events.map((e, i) => (
                  <p key={i}>
                    {date(e.time)} · {e.actor} · {e.message}
                  </p>
                ))}
              </details>
            </details>
          ))}
      </section>
      <section className="ibox" id="Evidence">
        <h2>Evidence</h2>
        {s.receipts
          .filter((r) => visible('Evidence', r.number))
          .map((r) => (
            <details className="receiptLine" key={r.id} id={r.number}>
              <summary>
                {r.number} · {r.source} · {r.original} · Reading {r.applied || 'not applied'}
              </summary>
              <p>
                {r.filename} · {date(r.captured)} · {r.original} · T{r.taskNumber} / O{r.operation} /
                Attempt {r.attempt}
              </p>
              <code>SHA-256 · {r.sha256}</code>
              <p>
                Applied reading · {r.applied || 'None'} · {r.attention}
              </p>
              {r.runs.map((run) => (
                <p key={run.number}>
                  #{run.number} · {run.status} · {run.decision} {run.reason} {run.actor}{' '}
                  {run.issues?.join(' · ')}
                </p>
              ))}
              {(writable || !analyst) && (
                <button onClick={() => inspect(r)}>
                  {writable ? 'Open source' : 'Inspect live evidence'}
                </button>
              )}
            </details>
          ))}
      </section>
      <section className="ibox" id="Assets">
        <h2>Assets & services</h2>
        {!analyst && version && Object.keys(inv.assets).length > 0 && (
          <details>
            <summary>Submitted map · v{version.number}</summary>
            <img
              loading="lazy"
              style={{ width: '100%', maxWidth: 700 }}
              src={'/api/v1/' + path + '/' + version.id + '/map.png'}
              alt="Submitted asset relationships"
            />
          </details>
        )}
        {Object.values(inv.assets).map((a) => {
          const fields = Object.entries(inv.fields).filter(
            ([k]) => k.startsWith(a.id + '/') && visible('Assets', k),
          )
          if (!visible('Assets', a.id) && !fields.length) return null
          return (
            <div className="draftRow" key={a.id}>
              <strong>
                {a.id} · {a.names.join(' · ')} · {a.addresses.join(', ')}
              </strong>
              <p>
                Importance · {a.importance?.value || 'Unrated'} {a.importance?.reason}
              </p>
              {cites(a.sources)}
              <p>{a.services.join(' · ') || 'No verified services'}</p>
              {a.incomplete.map((x, i) => (
                <p key={i}>Port {x.port} · Protocol missing</p>
              ))}
              {fields.map(([key, f]) => (
                <details key={key} id={'field-' + key}>
                  <summary>
                    {key} ·{' '}
                    {f.choice?.value ||
                      f.choice?.mode ||
                      (Object.keys(f.options).length > 1 ? 'Unresolved' : Object.keys(f.options)[0])}
                  </summary>
                  {Object.entries(f.options).map(([v, src]) => (
                    <div key={v}>
                      {v}
                      {cites(src)}
                    </div>
                  ))}
                  {f.choice && (
                    <p>
                      {f.choice.actor} · {f.choice.reason}
                    </p>
                  )}
                  {writable && Object.keys(f.options).length > 1 && (
                    <button onClick={() => edit({ tab: 'Conflicts', asset: a.id, field: key })}>
                      Review conflict
                    </button>
                  )}
                </details>
              ))}
              {writable && <button onClick={() => edit({ tab: 'Table', asset: a.id })}>Edit {a.id}</button>}
            </div>
          )
        })}
        {visible('Assets', 'Links') &&
          inv.links.map((l) => (
            <div key={l.ends.join()}>
              {l.ends.join(' ↔ ')}
              {cites(l.sources)}
            </div>
          ))}
      </section>
      <section className="ibox" id="Findings">
        <h2>Findings</h2>
        {['Confirmed', 'Potential'].map((state) => (
          <div key={state}>
            <h3>{state}</h3>
            {cases
              .filter(
                ([k, c]) =>
                  c.status === state && (visible('Findings', k) || visible('Findings', 'History ' + k)),
              )
              .map(([key, c]) => (
                <div key={key} className="draftRow" id={key}>
                  <strong>
                    {key} · {c.service || 'No service'}
                  </strong>
                  {!analyst && version && (
                    <button className="sourceBtn" onClick={() => review(key)}>
                      Review sources
                    </button>
                  )}
                  <p>Observed severity · {c.severity || 'Unrated'}</p>
                  {cites(c.severitySources)}
                  <p>
                    Reference · {c.analysis.reference?.source || 'Unavailable'} ·{' '}
                    {c.analysis.reference?.severity || 'Unrated'}
                  </p>
                  <p>{c.analysis.reference?.guidance}</p>
                  {c.analysis.conflict && <p className="warning">Severity conflict</p>}
                  {state === 'Confirmed' ? (
                    <p>Priority · {c.analysis.priority || 'Unassigned'}</p>
                  ) : (
                    <p>{c.missing}</p>
                  )}
                  {observations(key)}
                  <div>
                    {c.history.map((h) => (
                      <p key={h.id}>
                        {date(h.time)} · {h.actor} · {h.mode} · {h.reason}
                      </p>
                    ))}
                  </div>
                  {writable && (
                    <button
                      onClick={() =>
                        edit({ tab: 'Findings', asset: c.asset, status: c.status, finding: key })
                      }
                    >
                      Review finding
                    </button>
                  )}
                </div>
              ))}
          </div>
        ))}
        {previousOnly.length > 0 && (
          <>
            <h3>Previously observed</h3>
            {previousOnly
              .filter((k) => visible('Findings', k) || visible('Findings', 'History ' + k))
              .map((k) => (
                <div className="draftRow" key={k}>
                  <strong>{k}</strong>
                  <p>Not extracted on the latest reading. Resolution is unverified.</p>
                  {observations(k)}
                </div>
              ))}
          </>
        )}
      </section>
      <button onClick={() => jump('draft-top')}>Back to summary</button>
      {version && finding && (
        <ReviewPanel
          snapshot={s}
          version={version.number}
          path={path + '/' + version.id}
          finding={finding}
          close={() => review('')}
          inspect={(r, line) => {
            inspect(r)
            setCitation(line)
          }}
          note={
            canReturn
              ? () => {
                  review('')
                  annotate([...notes, { finding: version.id + ':' + finding, text: '' }])
                  show(true)
                }
              : undefined
          }
        />
      )}
      {receipt && (
        <RecordPanel
          row={receipts.find((r) => r.id === receipt.id) ?? receipt}
          analyst={analyst && props.jobs.some((j) => j.id === initial && j.status === 'Active')}
          citation={citation}
          contextLabel={
            version
              ? 'Current evidence record · Submitted v' +
                version.number +
                ' used reading #' +
                (receipt.applied || '—')
              : undefined
          }
          close={() => {
            inspect(undefined)
            setCitation('')
          }}
          refresh={async () => {
            await refresh()
            await load(undefined, 'Evidence')
          }}
          openTask={openTask}
        />
      )}
      {dialog && (
        <Dialog
          title={version ? 'Return for correction' : submitLabel}
          close={() => {
            if (!busy) show(false)
          }}
        >
          {error && <p role="alert">{error}</p>}
          <p>
            {job.code} · {job.name} · Reviewer {reviewer}
          </p>
          {version ? (
            <>
              <label>
                Return reason
                <input
                  placeholder="Clarify the evidence for the first finding"
                  value={reason}
                  maxLength={500}
                  onChange={(e) => explain(e.target.value)}
                />
              </label>
              {cases.length > 0 && (
                <>
                  <button
                    onClick={() =>
                      annotate([...notes, { finding: version.id + ':' + cases[0][0], text: '' }])
                    }
                  >
                    Add finding note
                  </button>
                  {notes.map((n, i) => (
                    <div key={i}>
                      <select
                        aria-label={'Finding ' + (i + 1)}
                        value={n.finding}
                        onChange={(e) =>
                          annotate(notes.map((v, j) => (i === j ? { ...v, finding: e.target.value } : v)))
                        }
                      >
                        {cases.map(([k]) => (
                          <option key={k} value={version.id + ':' + k}>
                            {k}
                          </option>
                        ))}
                      </select>
                      <label>
                        Note {i + 1}
                        <input
                          maxLength={500}
                          placeholder="Include the source reference"
                          value={n.text}
                          onChange={(e) =>
                            annotate(notes.map((v, j) => (i === j ? { ...v, text: e.target.value } : v)))
                          }
                        />
                      </label>
                      <button onClick={() => annotate(notes.filter((_, j) => j !== i))}>Remove</button>
                    </div>
                  ))}
                </>
              )}
            </>
          ) : (
            <>
              <p>{metrics.map(([n, label]) => n + ' ' + label).join(' · ')}</p>
              {latest && (
                <p>
                  Returned v{latest.number} · {changes.length} changes
                </p>
              )}
              {warnings.map((w) => (
                <p key={w} className="warning">
                  {w}
                </p>
              ))}
              <p>
                {warnings.length} warnings · The full assessment will be frozen as v{history.length + 1}.
                Filters do not limit submission.
              </p>
            </>
          )}
          <button
            className="primary"
            disabled={busy || (!!version && (!reason.trim() || notes.some((n) => !n.text.trim())))}
            onClick={commit}
          >
            {version ? 'Confirm return' : 'Confirm submission'}
          </button>
        </Dialog>
      )}
    </>
  )
}

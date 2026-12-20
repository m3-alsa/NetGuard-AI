import { useState, useEffect, useRef } from 'react'
import { api, Dialog, Icon } from './shared'
import { RecordPanel, type Receipt } from './Evidence'
import type { Engagement } from './Registry'
import type { Reference } from './Knowledge'
import './assets.css'

type Source = { id: string; number: string; line: string; verified: boolean }
type Asset = {
  importance?: Decision
  id: string
  names: string[]
  addresses: string[]
  services: string[]
  sources: Source[]
  incomplete: { port: number; source: Source }[]
}
type Decision = { id: number; actor: string; time: string; reason: string; mode: string; value: string }
type Field = {
  options: Record<string, Source[]>
  choice: Decision | null
  history: Decision[]
  reopened: boolean
}
type Finding = {
  analysis: { reference: Reference | null; conflict: boolean; priority: string | null }
  asset: string
  definition: string
  severity: string | null
  severitySources: Source[]
  status: string
  service: string
  missing: string
  sources: Source[]
  history: Decision[]
  blocked: boolean
}
export type Model = {
  knowledge: {
    version: number
    latest: number
    changes: Record<string, { before: Reference | null; after: Reference }>
  }
  revision: string
  assets: Record<string, Asset>
  fields: Record<string, Field>
  cases: Record<string, Finding>
  links: { ends: string[]; sources: Source[] }[]
  unlinked: string[]
}
type Props = {
  target?: { tab: string; asset: string; status?: string; field?: string }
  receipts: Receipt[]
  jobs: Engagement[]
  initial: string
  analyst: boolean
  offline: boolean
  openTask: (r: Receipt) => void
}
const title = (a: Asset) => a.names[0] || a.id
const labels: Record<string, string> = {
  select: 'Select value',
  separate: 'Keep separate',
  ambiguous: 'Leave ambiguous',
  confirm: 'Confirm case',
  importance: 'Asset importance',
  refresh: 'Refresh knowledge',
  link: 'Link service',
}
const supported = (f: Field) => Object.keys(f.options).filter((k) => f.options[k].some((s) => s.verified))

function History({ items }: { items: Decision[] }) {
  return items.length ? (
    <details>
      <summary>Decision history ({items.length})</summary>
      {[...items].reverse().map((d) => (
        <p key={d.id}>
          {labels[d.mode]} {d.value} · {d.reason}
          <br />
          {d.actor} · {new Date(d.time).toLocaleString()}
        </p>
      ))}
    </details>
  ) : null
}

export function Assets(props: Props) {
  const choices = props.jobs.filter((j) => j.status === 'Active' || j.status === 'Closed')
  const [id, set] = useState(props.initial === 'All' ? '' : props.initial)
  const job = id ? choices.find((j) => j.id === id) : choices[0]
  return (
    <div className="inventory">
      <div className="heading">
        <div>
          <h1>Assets & findings</h1>
          <p>Applied evidence · Local samples</p>
        </div>
        <select aria-label="Engagement" value={job?.id || ''} onChange={(e) => set(e.target.value)}>
          {!job && <option value="">Select engagement</option>}
          {choices.map((j) => (
            <option key={j.id} value={j.id}>
              {j.code} · {j.name}
            </option>
          ))}
        </select>
      </div>
      {job && !props.offline ? (
        <Inventory
          key={job.id + job.status}
          id={job.id}
          {...props}
          analyst={props.analyst && job.status === 'Active'}
        />
      ) : (
        <p>Choose an available engagement to continue.</p>
      )}
    </div>
  )
}

function Inventory({ id, analyst, openTask, receipts, target }: { id: string } & Props) {
  const path = 'engagements/' + id + '/assets'
  const [model, set] = useState<Model>()
  const [tab, view] = useState(target?.tab || 'Table')
  const [selected, pick] = useState(target?.asset || '')
  const [query, search] = useState('')
  const [assetFilter, filter] = useState(target?.tab === 'Findings' ? target.asset : '')
  const [status, group] = useState(target?.status || 'Confirmed')
  const [error, fail] = useState('')
  const [source, inspect] = useState<Receipt>()
  const [choice, decide] = useState<{ target: string; mode: string; value: string; revision: string }>()
  const [reason, explain] = useState('')
  const [busy, wait] = useState(false)
  const [analysis, analyze] = useState('')
  const [conflict, focus] = useState(target?.field || '')
  const seq = useRef(0)

  // A newer response supersedes any in-flight refresh or stale comparison.
  async function load() {
    const request = ++seq.current
    try {
      const next = await api<Model>(path)
      if (request === seq.current) {
        set(next)
        fail('')
      }
    } catch (e) {
      if (request === seq.current) {
        set(undefined)
        inspect(undefined)
        decide(undefined)
        fail((e as Error).message)
      }
    }
  }
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 8000)
    return () => {
      clearInterval(timer)
      seq.current++
    }
  }, [path])
  async function evidence(s: Source) {
    try {
      inspect(await api<Receipt>('evidence/' + s.id))
    } catch (e) {
      fail((e as Error).message)
      void load()
    }
  }
  function sources(list: Source[]) {
    return (
      <div className="cites">
        {list.map((s) => (
          <button
            key={s.id + ':' + s.line}
            className={s.verified ? '' : 'warning'}
            onClick={() => evidence(s)}
          >
            {s.number} · L{s.line}
            {!s.verified ? ' · Blocked' : ''}
          </button>
        ))}
      </div>
    )
  }
  if (!model) return <p role="status">{error || 'Loading applied readings…'}</p>
  const data = model
  const assets = Object.values(data.assets)
  const levels = ['Critical', 'High', 'Medium', 'Low', 'Informational']
  const rank = (c: Finding) => (c.analysis.priority ? levels.indexOf(c.analysis.priority) : levels.length)
  const weight = (c: Finding) =>
    ['High', 'Normal', 'Low'].indexOf(data.assets[c.asset].importance?.value || 'Normal')
  const findings = Object.entries(data.cases).sort(
    ([, a], [, b]) => rank(a) - rank(b) || (a.analysis.priority ? weight(a) - weight(b) : 0),
  )
  const kb = data.knowledge
  function importance(asset: Asset) {
    const entry = asset.importance
    return (
      <div>
        <h3>Asset importance · {entry?.value || 'Unrated'}</h3>
        {entry && (
          <p>
            {entry.actor} · {entry.reason}
          </p>
        )}
        {analyst && (
          <div className="actions">
            {['High', 'Normal', 'Low'].map((v) => (
              <button
                key={v}
                disabled={entry?.value === v}
                onClick={() => begin(asset.id, 'importance', v)}
              >
                {v}
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }
  const active = data.assets[selected] || assets[0]
  const fields = Object.entries(data.fields)
    .filter(([, f]) => Object.keys(f.options).length > 1 || f.reopened)
    .sort(
      ([, a], [, b]) => Number(b.reopened) - Number(a.reopened) || Number(!!a.choice) - Number(!!b.choice),
    )
  const matches = (...s: string[]) => s.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const visible = assets.filter((a) => matches(a.id, ...a.names, ...a.addresses))
  const cases = findings.filter(
    ([, c]) =>
      c.status === status &&
      (!assetFilter || c.asset === assetFilter) &&
      matches(c.asset, c.definition, c.service || 'Unspecified', c.severity || 'Unknown'),
  )
  function begin(target: string, mode: string, value = '') {
    explain('')
    fail('')
    decide({ target, mode, value, revision: data.revision })
  }
  async function save() {
    if (!choice || busy) return
    wait(true)
    fail('')
    try {
      const next = await api<Model>(path, { ...choice, reason })
      seq.current++
      set(next)
      decide(undefined)
    } catch (e) {
      await load()
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function change(t: string) {
    view(t)
    focus('')
    search('')
    filter('')
    fail('')
  }
  function field(key: string) {
    const f = data.fields[key]
    if (!f) return null
    const options = supported(f)
    return (
      <div key={key}>
        <b>{key.split('/').pop()}</b> ·{' '}
        {f.choice ? f.choice.value || labels[f.choice.mode] : options.join(' / ') || 'No verified value'}
        {(Object.keys(f.options).length > 1 || f.reopened) && (
          <button
            className="textLink"
            onClick={() => {
              change('Conflicts')
              focus(key)
            }}
          >
            Compare
          </button>
        )}
        {Object.entries(f.options).map(([v, list]) => (
          <div key={v}>
            {v}
            {sources(list)}
          </div>
        ))}
      </div>
    )
  }
  function node(a: Asset) {
    return (
      <button className={active.id === a.id ? 'node selected' : 'node'} onClick={() => pick(a.id)}>
        <Icon name="database" />
        {a.id} · {title(a)}
      </button>
    )
  }
  return (
    <>
      <div className="tabs">
        {['Table', 'Map', 'Findings', 'Conflicts'].map((t) => (
          <button className={tab === t ? 'selected' : ''} key={t} onClick={() => change(t)}>
            {t}{' '}
            {t === 'Findings'
              ? findings.length
              : t === 'Conflicts'
                ? fields.filter(([, f]) => !f.choice).length
                : assets.length}
          </button>
        ))}
        <button onClick={load}>
          <Icon name="refresh-cw" />
          Refresh
        </button>
      </div>
      {error && !choice && <p role="alert">{error}</p>}
      {!assets.length ? (
        <section className="ibox empty">
          <h2>No applied asset records</h2>
          <p>
            In My operations, choose New task, then Add asset review to include all three local samples.
          </p>
        </section>
      ) : (
        <>
          {tab !== 'Conflicts' && (
            <input
              type="search"
              aria-label="Search inventory"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder={
                tab === 'Findings' ? 'Find a case, service or severity' : 'Name, alias or address'
              }
            />
          )}
          {(tab === 'Table' || tab === 'Map') && (
            <div className="inventoryGrid">
              <section className="ibox">
                {tab === 'Table' ? (
                  <>
                    <h2>Asset register</h2>
                    <div className="scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Asset</th>
                            <th>Address</th>
                            <th>Services</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visible.map((a) => (
                            <tr key={a.id} className={active.id === a.id ? 'selected' : ''}>
                              <td>{node(a)}</td>
                              <td>{a.addresses.join(', ') || '—'}</td>
                              <td>{a.services.length}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <>
                    <h2>Verified relationships</h2>
                    <p>Only links with direct evidence appear here.</p>
                    {data.links
                      .filter((e) => e.ends.some((x) => visible.includes(data.assets[x])))
                      .map((e) => (
                        <div key={e.ends.join('-')} className="edge">
                          <div className="pair">
                            {node(data.assets[e.ends[0]])}
                            <div className="wire" />
                            {node(data.assets[e.ends[1]])}
                          </div>
                          {sources(e.sources)}
                        </div>
                      ))}
                    {!data.links.length && <p>No verified links</p>}
                    <h3>Without verified links</h3>
                    {visible
                      .filter((a) => data.unlinked.includes(a.id))
                      .map((a) => (
                        <div key={a.id}>{node(a)}</div>
                      ))}
                  </>
                )}
                {!visible.length && <p>No matching assets.</p>}
              </section>
              <section className="ibox">
                <h2>
                  {active.id} · {title(active)}
                </h2>
                {importance(active)}
                <p>{[...active.names.slice(1), ...active.addresses].join(' · ')}</p>
                <details>
                  <summary>Asset sources</summary>
                  {sources(active.sources)}
                </details>
                <h3>Services · {active.services.length}</h3>
                {active.services.map((key) => (
                  <div className="service" key={key}>
                    <strong>{key}</strong>
                    {field(key + '/service')}
                    {field(key + '/version')}
                  </div>
                ))}
                {active.incomplete.map((o) => (
                  <div key={o.source.id + o.source.line}>
                    Incomplete · Port {o.port}, protocol unknown{sources([o.source])}
                  </div>
                ))}
                <h3>Findings</h3>
                {findings
                  .filter(([, c]) => c.asset === active.id)
                  .map(([k, c]) => (
                    <button
                      key={k}
                      className="textLink"
                      onClick={() => {
                        change('Findings')
                        filter(c.asset)
                        group(c.status)
                      }}
                    >
                      {c.definition} · {c.service || 'Unspecified service'}
                    </button>
                  ))}
              </section>
            </div>
          )}
          {tab === 'Findings' && (
            <>
              <div className="filters">
                <span>Knowledge v{kb.version}</span>
                {kb.version !== kb.latest &&
                  (analyst ? (
                    <button onClick={() => begin('', 'refresh')}>Compare v{kb.latest}</button>
                  ) : (
                    <span>v{kb.latest} available</span>
                  ))}
                {['Confirmed', 'Potential'].map((s) => (
                  <button key={s} className={s === status ? 'selected' : ''} onClick={() => group(s)}>
                    {s} {findings.filter(([, c]) => c.status === s).length}
                  </button>
                ))}
                <select
                  aria-label="Filter by asset"
                  value={assetFilter}
                  onChange={(e) => filter(e.target.value)}
                >
                  <option value="">All assets</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {title(a)}
                    </option>
                  ))}
                </select>
              </div>
              <p>
                {new Set(cases.map(([, c]) => c.definition)).size} definitions · {cases.length} cases ·{' '}
                {new Set(cases.map(([, c]) => c.asset)).size} assets
              </p>
              {cases.map(([k, c]) => (
                <section key={k} className="ibox">
                  <h2>
                    {c.asset} · {c.definition}
                  </h2>
                  <p>
                    {c.service || 'Unspecified service'} · Severity {c.severity || 'Unknown'}
                    {status === 'Confirmed' ? ' · Priority ' + (c.analysis.priority || 'not assigned') : ''}
                  </p>
                  <div className="filters">
                    <button className={analysis !== k ? 'selected' : ''} onClick={() => analyze('')}>
                      Evidence & decisions
                    </button>
                    <button className={analysis === k ? 'selected' : ''} onClick={() => analyze(k)}>
                      Analysis
                    </button>
                  </div>
                  {analysis === k ? (
                    <>
                      <h3>{c.blocked ? 'Source integrity blocked' : c.status}</h3>
                      <p>
                        {c.status === 'Potential'
                          ? c.missing || 'Human verification needed'
                          : c.history.some((h) => h.mode === 'confirm')
                            ? 'Confirmed by analyst'
                            : 'Confirmed in applied evidence'}
                      </p>
                      {c.analysis.conflict && (
                        <p className="warning">
                          Severity conflict · Reviewer decision required. Priority withheld.
                        </p>
                      )}
                      <div className="inventoryGrid">
                        <div>
                          <h3>Observed · {c.severity || 'No severity supplied'}</h3>
                          {sources(c.severitySources.length ? c.severitySources : c.sources)}
                        </div>
                        <div>
                          <h3>Reference · {c.analysis.reference?.severity || 'No rating'}</h3>
                          {c.analysis.reference ? (
                            <>
                              <strong>
                                {c.analysis.reference.source} · v{kb.version}
                              </strong>
                              <p>{c.analysis.reference.guidance}</p>
                            </>
                          ) : (
                            'No matching local definition'
                          )}
                        </div>
                      </div>
                      {importance(data.assets[c.asset])}
                      <p>
                        {c.status === 'Potential'
                          ? 'Potential cases have no priority.'
                          : c.blocked
                            ? 'Priority unavailable while evidence is blocked.'
                            : c.analysis.conflict
                              ? 'Resolve severity before assigning priority.'
                              : !c.analysis.priority
                                ? 'Priority unassigned because neither source supplies a severity.'
                                : 'Priority follows ' +
                                  (c.severity ? 'observed' : 'reference') +
                                  ' severity. Importance breaks ties only.'}
                      </p>
                    </>
                  ) : (
                    <>
                      {c.blocked && <p className="warning">Source integrity blocked</p>}
                      {c.missing && <p>Original gap · {c.missing}</p>}
                      {sources(c.sources)}
                      {c.severitySources.length > 0 && (
                        <details>
                          <summary>Severity sources</summary>
                          {sources(c.severitySources)}
                        </details>
                      )}
                      {analyst && !c.blocked && (
                        <div className="actions">
                          {data.assets[c.asset].services
                            .filter((x) => x !== c.service)
                            .map((s) => (
                              <button key={s} onClick={() => begin(k, 'link', s)}>
                                Link {s}
                              </button>
                            ))}
                          {status === 'Potential' && (
                            <button onClick={() => begin(k, 'confirm')}>Confirm case</button>
                          )}
                        </div>
                      )}
                      <History items={c.history} />
                    </>
                  )}
                </section>
              ))}
            </>
          )}
          {tab === 'Conflicts' && (
            <>
              {conflict && <button onClick={() => focus('')}>All fields</button>}
              {!fields.length && <p>No conflicting values.</p>}
              {fields
                .filter(([k]) => !conflict || k === conflict)
                .map(([k, f]) => (
                  <section className="ibox" key={k}>
                    <h2>{k}</h2>
                    <p>
                      {f.reopened
                        ? 'Reopened'
                        : f.choice
                          ? labels[f.choice.mode] + ' ' + f.choice.value
                          : 'Unresolved'}
                    </p>
                    {Object.entries(f.options).map(([v, list]) => (
                      <div key={v} className="alternative">
                        <strong>{v}</strong>
                        {sources(list)}
                        {analyst && supported(f).length > 1 && supported(f).includes(v) && (
                          <button onClick={() => begin(k, 'select', v)}>Select {v}</button>
                        )}
                      </div>
                    ))}
                    {analyst && supported(f).length > 1 && (
                      <div className="actions">
                        {['separate', 'ambiguous'].map((mode) => (
                          <button key={mode} onClick={() => begin(k, mode)}>
                            {labels[mode]}
                          </button>
                        ))}
                      </div>
                    )}
                    <History items={f.history} />
                  </section>
                ))}
            </>
          )}
        </>
      )}
      {choice && (
        <Dialog
          title={labels[choice.mode]}
          close={() => {
            if (!busy) decide(undefined)
          }}
        >
          <h3>
            {choice.target} {choice.value && '→ ' + choice.value}
          </h3>
          <p>
            {choice.mode === 'importance'
              ? 'Applies to all cases on this asset.'
              : choice.mode === 'refresh'
                ? 'Update references from v' +
                  kb.version +
                  ' to v' +
                  kb.latest +
                  '. Evidence and certainty stay unchanged.'
                : choice.mode === 'confirm'
                  ? 'Move this case to Confirmed based on your review.'
                  : choice.mode === 'link'
                    ? 'Update the service association only. Certainty stays unchanged.'
                    : choice.mode === 'select'
                      ? 'Use the selected value and retain every source.'
                      : choice.mode === 'separate'
                        ? 'Report each supported value independently.'
                        : 'Keep the field unresolved without choosing a value.'}
          </p>
          {choice.mode === 'refresh' &&
            (Object.keys(kb.changes).length ? (
              Object.entries(kb.changes).map(([key, v]) => (
                <article key={key}>
                  <strong>{key}</strong>
                  <p>
                    Before · {v.before?.severity || 'Unrated'} · {v.before?.source} · {v.before?.guidance}
                  </p>
                  <p>
                    After · {v.after.severity || 'Unrated'} · {v.after.source} · {v.after.guidance}
                  </p>
                </article>
              ))
            ) : (
              <p>No matched definitions changed.</p>
            ))}
          <label>
            Decision reason
            <input placeholder="Verified against the approved inventory" value={reason} onChange={(e) => explain(e.target.value)} maxLength={500} />
          </label>
          {error && <p role="alert">{error}</p>}
          {choice.revision !== data.revision ? (
            <button onClick={() => decide(undefined)}>Data changed · Review again</button>
          ) : (
            <button className="primary" disabled={busy || !reason.trim()} onClick={save}>
              Apply decision
            </button>
          )}
        </Dialog>
      )}
      {source && (
        <div className="evidence">
          <RecordPanel
            row={receipts.find((r) => r.id === source.id && r.version >= source.version) ?? source}
            analyst={analyst}
            openTask={openTask}
            close={() => inspect(undefined)}
            refresh={load}
          />
        </div>
      )}
    </>
  )
}

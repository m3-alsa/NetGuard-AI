import { useState, useEffect, useRef } from 'react'
import { api, Dialog, Icon } from './shared'
import { RecordPanel, type Receipt } from './Evidence'
import type { Engagement } from './Registry'
import type { Reference } from './Knowledge'
import { countLabel, caseMatches, emptyFilters, type CaseFilters } from './assessment'
import { RelationshipMap } from './RelationshipMap'
import './assets.css'
import './assessment.css'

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
  target?: { tab: string; asset: string; status?: string; field?: string; finding?: string }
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
  const [filters, filter] = useState<CaseFilters>({
    ...emptyFilters,
    asset: target?.tab === 'Findings' ? target.asset : '',
  })
  const [selectedCase, showCase] = useState(target?.finding || '')
  const [expanded, expand] = useState(false)
  const [status, group] = useState(target?.status || 'Confirmed')
  const [error, fail] = useState('')
  const [source, inspect] = useState<{ row: Receipt; line: string }>()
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
      const row =
        receipts.find((r) => r.id === s.id && r.engagement === id) ??
        (await api<Receipt>('evidence/' + s.id))
      if (row.engagement === id) inspect({ row, line: s.line })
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
            title={'Open ' + s.number + ', line ' + s.line}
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
  const fields = Object.entries(data.fields)
    .filter(([, f]) => Object.keys(f.options).length > 1 || f.reopened)
    .sort(
      ([, a], [, b]) => Number(b.reopened) - Number(a.reopened) || Number(!!a.choice) - Number(!!b.choice),
    )
  const matches = (...s: string[]) => s.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const visible = assets.filter((a) => matches(a.id, ...a.names, ...a.addresses))
  const active = visible.find((a) => a.id === selected) || visible[0]
  const filtered = findings.filter(
    ([key, c]) =>
      caseMatches(c, filters) &&
      matches(
        key,
        c.asset,
        ...(data.assets[c.asset]?.names || []),
        c.definition,
        c.service || 'Unspecified',
        c.severity || 'Unknown',
      ),
  )
  const cases = filtered.filter(([, c]) => c.status === status)
  const currentCase = cases.find(([key]) => key === selectedCase) || cases[0]
  const optionLists: [keyof CaseFilters, string, string[]][] = [
    ['asset', 'asset', assets.map((a) => a.id)],
    ['definition', 'definition', findings.map(([, c]) => c.definition)],
    ['service', 'service', findings.map(([, c]) => c.service || 'Unspecified')],
    ['severity', 'severity', findings.map(([, c]) => c.severity || 'Unknown')],
    [
      'priority',
      'priority',
      findings
        .filter(([, c]) => c.status === 'Confirmed')
        .map(([, c]) => c.analysis.priority || 'Unassigned'),
    ],
  ]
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
      // Follow the reviewed case when a decision changes its active filter.
      if (choice.mode === 'link' || choice.mode === 'confirm') {
        showCase(choice.target)
        if (choice.mode === 'link' && filters.service) filter({ ...filters, service: choice.value })
        if (choice.mode === 'confirm') group('Confirmed')
      }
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
    if (!(['Map', 'Table'].includes(tab) && ['Map', 'Table'].includes(t))) search('')
    filter(emptyFilters)
    showCase('')
    analyze('')
    expand(false)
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
          <div key={v} className="fieldValue">
            <span className={list.some((s) => s.verified) ? '' : 'warning'}>
              {v}
              {!list.some((s) => s.verified) && ' · Unverified'}
            </span>
            {sources(list)}
          </div>
        ))}
      </div>
    )
  }
  function node(a: Asset) {
    return (
      <button
        aria-pressed={active.id === a.id}
        className={active.id === a.id ? 'node selected' : 'node'}
        onClick={() => pick(a.id)}
      >
        <Icon name="database" />
        {a.id} · {title(a)}
      </button>
    )
  }
  return (
    <>
      <div className="assessmentSummary">
        {[
          ['monitor', 'Assets', assets.length],
          ['server', 'Services', assets.reduce((n, a) => n + a.services.length, 0)],
          ['shield-check', 'Confirmed cases', findings.filter(([, c]) => c.status === 'Confirmed').length],
          ['clock', 'Potential cases', findings.filter(([, c]) => c.status === 'Potential').length],
          ['circle-alert', 'Open conflicts', fields.filter(([, f]) => !f.choice).length],
        ].map(([icon, name, n]) => (
          <div key={name}>
            <Icon name={String(icon)} />
            <span>{name}</span>
            <b>{n}</b>
          </div>
        ))}
      </div>
      <div className="tabs inventoryTabs">
        {['Table', 'Map', 'Findings', 'Conflicts'].map((t) => (
          <button
            aria-pressed={tab === t}
            className={tab === t ? 'selected' : ''}
            key={t}
            onClick={() => change(t)}
          >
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
            <div className={'inventoryGrid assetWorkspace' + (expanded && active ? ' detailExpanded' : '')}>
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
                            <tr
                              key={a.id}
                              aria-pressed={active.id === a.id}
                              className={active.id === a.id ? 'selected' : ''}
                            >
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
                  <RelationshipMap
                    data={data}
                    selected={active?.id || ''}
                    select={(id) => {
                      if (!visible.some((a) => a.id === id)) search('')
                      pick(id)
                    }}
                    visible={visible.map((a) => a.id)}
                    sources={sources}
                  />
                )}
                {!visible.length && <p>No matching assets.</p>}
              </section>
              {active && (
                <section className="ibox assetDetail">
                  <div className="assetDetailTitle">
                    <h2>
                      {active.id} · {title(active)}
                    </h2>
                    <button aria-pressed={expanded} onClick={() => expand(!expanded)}>
                      {expanded ? 'Split view' : 'Expand details'}
                    </button>
                  </div>
                  <p>
                    {[...active.names.slice(1), ...active.addresses].join(' · ') ||
                      'No additional verified identifiers'}
                  </p>
                  <details>
                    <summary>
                      Asset sources · {countLabel(new Set(active.sources.map((s) => s.id)).size, 'record')}
                    </summary>
                    {sources(active.sources)}
                  </details>
                  {importance(active)}
                  <h3>Services · {active.services.length}</h3>
                  {active.services.length > 0 && (
                    <div className="scroll">
                      <table className="assetServices">
                        <thead>
                          <tr>
                            <th>Protocol / port</th>
                            <th>Observed values and sources</th>
                          </tr>
                        </thead>
                        <tbody>
                          {active.services.map((key) => (
                            <tr key={key}>
                              <td>
                                <code>{key.split('/').slice(1).join(' / ')}</code>
                              </td>
                              <td>
                                {field(key + '/service')}
                                {field(key + '/version')}
                                {!data.fields[key + '/service'] &&
                                  !data.fields[key + '/version'] &&
                                  'No service label'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {!!active.incomplete.length && <h3>Incomplete observations</h3>}
                  {active.incomplete.map((o) => (
                    <div key={o.source.id + o.source.line} className="incomplete">
                      Incomplete · Port {o.port}, protocol unknown{sources([o.source])}
                    </div>
                  ))}
                  <h3>Findings</h3>
                  {!findings.some(([, c]) => c.asset === active.id) && (
                    <p>No cases in the applied records.</p>
                  )}
                  {[
                    ...new Set(findings.filter(([, c]) => c.asset === active.id).map(([, c]) => c.service)),
                  ].map((service) => (
                    <div key={service} className="caseGroup">
                      <b>{service || 'Unspecified service'}</b>
                      {findings
                        .filter(([, c]) => c.asset === active.id && c.service === service)
                        .map(([key, c]) => (
                          <button
                            key={key}
                            className="textLink"
                            onClick={() => {
                              change('Findings')
                              filter({ ...emptyFilters, asset: c.asset })
                              group(c.status)
                              showCase(key)
                              pick(c.asset)
                            }}
                          >
                            {c.definition} · {c.status} <Icon name="arrow-right" />
                          </button>
                        ))}
                    </div>
                  ))}
                </section>
              )}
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
                  <button
                    key={s}
                    className={s === status ? 'selected' : ''}
                    aria-pressed={s === status}
                    onClick={() => {
                      group(s)
                      analyze('')
                      filter({ ...filters, priority: '' })
                    }}
                  >
                    {s} {filtered.filter(([, c]) => c.status === s).length}
                  </button>
                ))}
              </div>
              <div className="caseFilters">
                {optionLists
                  .filter(([key]) => key !== 'priority' || status === 'Confirmed')
                  .map(([key, label, options]) => (
                    <select
                      key={key}
                      aria-label={'Filter by ' + label}
                      value={filters[key]}
                      onChange={(e) => filter({ ...filters, [key]: e.target.value })}
                    >
                      <option value="">
                        {label === 'asset'
                          ? 'All assets'
                          : label === 'definition'
                            ? 'All definitions'
                            : label === 'service'
                              ? 'All services'
                              : label === 'severity'
                                ? 'Any severity'
                                : 'Any priority'}
                      </option>
                      {[...new Set([...options, filters[key]].filter(Boolean))].sort().map((v) => (
                        <option key={v} value={v}>
                          {key === 'asset' && data.assets[v] ? title(data.assets[v]) : v}
                        </option>
                      ))}
                    </select>
                  ))}
                <button
                  onClick={() => {
                    filter(emptyFilters)
                    search('')
                  }}
                >
                  Clear filters
                </button>
              </div>
              <p role="status">
                {countLabel(new Set(cases.map(([, c]) => c.definition)).size, 'definition')} ·{' '}
                {countLabel(cases.length, 'case')} ·{' '}
                {countLabel(new Set(cases.map(([, c]) => c.asset)).size, 'asset')}
              </p>
              {cases.length === 0 ? (
                <div className="ibox">No matching {status.toLowerCase()} cases.</div>
              ) : (
                <section className="caseList scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Finding</th>
                        <th>Asset</th>
                        <th>Service</th>
                        <th>Severity</th>
                        {status === 'Confirmed' && <th>Priority</th>}
                        <th>Evidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cases.map(([key, c]) => (
                        <tr key={key} className={key === currentCase?.[0] ? 'selected' : ''}>
                          <td>
                            <button
                              className="textLink"
                              aria-pressed={key === currentCase?.[0]}
                              onClick={() => {
                                showCase(key)
                                analyze('')
                              }}
                            >
                              {c.definition}
                            </button>
                            {c.blocked && <span className="warning">Integrity blocked</span>}
                          </td>
                          <td>{title(data.assets[c.asset])}</td>
                          <td>{c.service || 'Unspecified'}</td>
                          <td>
                            <span className={'casePill ' + (c.severity || 'Unknown').toLowerCase()}>
                              {c.severity || 'Unknown'}
                            </span>
                          </td>
                          {status === 'Confirmed' && <td>{c.analysis.priority || 'Unassigned'}</td>}
                          <td>{new Set(c.sources.map((src) => src.id)).size}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
              {currentCase &&
                [currentCase].map(([k, c]) => (
                  <section key={k} className={'ibox caseDetail ' + (c.severity || 'unknown').toLowerCase()}>
                    <div className="assetDetailTitle">
                      <h2>
                        {c.asset} · {c.definition}
                      </h2>
                      <button
                        onClick={() => {
                          change('Map')
                          pick(c.asset)
                        }}
                      >
                        Locate on map <Icon name="arrow-right" />
                      </button>
                    </div>
                    <p>
                      {c.status} · {c.service || 'Unspecified service'} ·{' '}
                      {countLabel(new Set(c.sources.map((s) => s.id)).size, 'evidence record')}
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
                            {c.severitySources.length > 0 ? (
                              sources(c.severitySources)
                            ) : (
                              <p>No severity source recorded.</p>
                            )}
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
            <input
              placeholder="Verified against the approved inventory"
              value={reason}
              onChange={(e) => explain(e.target.value)}
              maxLength={500}
            />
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
            key={source.row.id}
            citation={source.line}
            row={
              receipts.find((r) => r.id === source.row.id && r.version >= source.row.version) ?? source.row
            }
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

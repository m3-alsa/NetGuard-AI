import { useEffect, useRef, useState } from 'react'
import { Dialog, Icon } from './shared'
import type { Engagement } from './Registry'
import { capacity, labelOK, revise, type Profile, type Row, type Change } from './sequence'

export type Editor = { id: string; engagement: string; rows: Row[]; copied?: number }
type Props = {
  initial: Editor
  jobs: Engagement[]
  profiles: Profile[]
  offline: boolean
  busy: boolean
  error: string
  close: () => void
  save: (body: {
    id: string
    engagement: string
    name: string
    description: string
    operations: { profile: string; label: string }[]
  }) => void
}
const categories = ['All', 'Asset review', 'Counts', 'Recovery']
const review = ['atlas', 'ownership', 'records']
function category(id: string) {
  return review.includes(id)
    ? 'Asset review'
    : ['missing', 'partial', 'copy'].includes(id)
      ? 'Recovery'
      : 'Counts'
}
const descriptions: Record<string, string> = {
  atlas: 'Devices, services & links',
  ownership: 'Check owner records',
  records: 'Compare observed services',
  inventory: 'Count all rows',
  labels: 'Count distinct names',
  summary: 'Total review entries',
  missing: 'First attempt stops',
  copy: 'Needs a working copy',
  partial: 'Review partial values',
}
const suggested = (job?: Engagement) => (job ? 'Review ' + job.code : '')

export function SequenceBuilder({ initial, profiles, jobs, save, close, busy, offline, error }: Props) {
  const [id, choose] = useState(initial.engagement)
  const job = jobs.find((j) => j.id === id)
  const [name, title] = useState(suggested(job))
  const [description, describe] = useState('')
  const [rows, set] = useState(initial.rows)
  const [removed, undo] = useState<Row[]>()
  const [query, search] = useState('')
  const [tab, show] = useState('All')
  const [expanded, expand] = useState('')
  const [discard, confirm] = useState(false)
  const [sequencePanel, showSequence] = useState(initial.rows.length > 0)
  const list = useRef<HTMLDivElement>(null)
  const reveal = useRef('')
  // Only scroll the ordered list on desktop. Leave the profile library in place for repeated additions.
  useEffect(() => {
    const parent = list.current
    if (!parent || !reveal.current) return
    const row = parent.querySelector<HTMLElement>('[data-row="' + reveal.current + '"]')
    if (row && parent.scrollHeight > parent.clientHeight) {
      const delta = row.getBoundingClientRect().top - parent.getBoundingClientRect().top
      if (delta < 0 || delta + row.offsetHeight > parent.clientHeight) parent.scrollTop += delta
    }
    reveal.current = ''
  }, [rows, expanded, sequencePanel])

  const available = job?.permission === 'Valid' && job.status === 'Active'
  const byId = new Map(profiles.map((p) => [p.id, p]))
  const visible = profiles.filter(
    (p) =>
      (tab === 'All' || category(p.id) === tab) &&
      (p.name + ' ' + p.source).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const dirty = !!rows.length || !!removed || !!description || name !== suggested(job)
  useEffect(() => {
    if (!dirty || !job) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, job?.id])
  const bad = rows.findIndex((r) => !byId.has(r.profile) || !labelOK(r.label))
  const ready =
    available && !offline && !busy && name.trim() && rows.length > 0 && rows.length <= capacity && bad < 0
  function cancel() {
    if (busy) return
    if (!job) {
      close()
      return
    }
    if (dirty && !discard) confirm(true)
    else if (discard) confirm(false)
    else close()
  }
  function change(i: number, action: Change) {
    const next = revise(rows, i, action)
    if (next === rows) return
    undo(action === 'remove' ? rows : undefined)
    reveal.current = action === 'duplicate' ? next[i + 1].key : rows[i].key
    if (action === 'duplicate') expand(next[i + 1].key)
    if (action === 'remove' && rows[i].key === expanded) expand('')
    set(next)
  }
  function add(ids: string[]) {
    if (ids.length + rows.length > capacity || ids.some((k) => !byId.has(k))) return
    const additions = ids.map((profile) => ({ key: crypto.randomUUID(), profile, label: '' }))
    reveal.current = additions[additions.length - 1].key
    set([...rows, ...additions])
    undo(undefined)
  }
  function update(i: number, patch: Partial<Pick<Row, 'label' | 'profile'>>) {
    set(rows.map((r, k) => (i === k ? { ...r, ...patch } : r)))
    undo(undefined)
  }
  return (
    <Dialog title="New task" close={cancel}>
      {!job ? (
        <p role="alert">Assignment unavailable. Close this task and review your engagements.</p>
      ) : discard ? (
        <div className="confirmDiscard">
          <h3>Discard this sequence?</h3>
          <p>Unsaved changes to this task will be lost.</p>
          <div className="tools">
            <button onClick={close}>Discard task</button>
            <button className="primary" onClick={() => confirm(false)}>
              Keep editing
            </button>
          </div>
        </div>
      ) : (
        <>
          <fieldset className="sequenceForm" disabled={busy || offline}>
            <div className="sequenceFields">
              <label>
                Engagement
                <select
                  value={id}
                  disabled={initial.copied !== undefined}
                  onChange={(e) => {
                    const next = jobs.find((j) => j.id === e.target.value)
                    if (name === suggested(job)) title(suggested(next))
                    choose(e.target.value)
                  }}
                >
                  {jobs
                    .filter((j) => j.id === id || (j.permission === 'Valid' && j.status === 'Active'))
                    .map((j) => (
                      <option value={j.id} key={j.id}>
                        {j.code} · {j.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Task name
                <input
                  value={name}
                  maxLength={90}
                  required
                  aria-invalid={!name.trim()}
                  placeholder="Review inventory records"
                  onChange={(e) => title(e.target.value)}
                />
              </label>
              <label>
                Description (optional)
                <input
                  value={description}
                  maxLength={500}
                  placeholder="Compare the latest approved evidence"
                  onChange={(e) => describe(e.target.value)}
                />
              </label>
            </div>
            <details className="sequenceScope">
              <summary>
                {job.organization} · {job.permission} · View scope
              </summary>
              <p>
                {new Date(job.start).toLocaleString('en-GB')} – {new Date(job.end).toLocaleString('en-GB')}
              </p>
              <div>
                <b>Included</b>
                <pre>{job.scope}</pre>
                <b>Exclusions</b>
                <pre>{job.exclusions || 'None'}</pre>
              </div>
            </details>
            {initial.copied !== undefined && (
              <p className="sequenceNotice">
                From T{initial.copied} · Profiles and labels only. Attempts, evidence and decisions stay
                with the original.
              </p>
            )}
            <div className="builderSwitch">
              <button aria-pressed={!sequencePanel} onClick={() => showSequence(false)}>
                Profiles
              </button>
              <button aria-pressed={sequencePanel} onClick={() => showSequence(true)}>
                Sequence ({rows.length})
              </button>
            </div>
            <div className={'builder' + (sequencePanel ? ' sequencePanel' : '')}>
              <section>
                <div className="seqHeading">
                  <h3>
                    <Icon name="files" />
                    Local profiles
                  </h3>
                  <small>Sample v1</small>
                </div>
                <button
                  className="bundle"
                  aria-label="Add asset review · 3 operations"
                  disabled={review.some((k) => !byId.has(k)) || rows.length > capacity - review.length}
                  onClick={() => add(review)}
                >
                  <Icon name="server" />
                  <span>
                    <b>Add asset review</b>
                    <small>Inventory · Ownership · Records</small>
                  </span>
                  <strong>+3</strong>
                </button>
                <input
                  type="search"
                  aria-label="Search profiles"
                  placeholder="Find a profile or source"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <div className="profileTabs">
                  {categories.map((c) => (
                    <button key={c} aria-pressed={tab === c} onClick={() => show(c)}>
                      {c}
                    </button>
                  ))}
                </div>
                <div className="profiles">
                  {visible.map((p) => {
                    const count = rows.filter((r) => r.profile === p.id).length
                    return (
                      <button
                        key={p.id}
                        aria-label={'Add ' + p.name}
                        className={count ? 'chosen' : ''}
                        disabled={rows.length >= capacity}
                        onClick={() => add([p.id])}
                      >
                        <span>
                          <small>{p.source}</small>
                          <b>{p.name}</b>
                          <small>{descriptions[p.id]}</small>
                        </span>
                        <span className="addition">
                          {count > 0 && <span>{count} added</span>}
                          <b>+</b>
                        </span>
                      </button>
                    )
                  })}
                  {!visible.length && (
                    <p>
                      No matching profiles.{' '}
                      <button
                        className="receiptLink"
                        onClick={() => {
                          show('All')
                          search('')
                        }}
                      >
                        Reset search
                      </button>
                    </p>
                  )}
                </div>
              </section>
              <section>
                <div className="seqHeading">
                  <h3>
                    <Icon name="list-checks" />
                    Sequence
                  </h3>
                  <small role="status">
                    {rows.length} / {capacity}
                  </small>
                </div>
                {!!rows.length && (
                  <p className="sequenceTip">Select an operation to edit its label or profile.</p>
                )}
                {removed && (
                  <button
                    className="receiptLink"
                    onClick={() => {
                      set(removed)
                      undo(undefined)
                    }}
                  >
                    Undo removal
                  </button>
                )}
                {!rows.length && (
                  <div className="seqEmpty">
                    <Icon name="files" />
                    <b>No operations yet</b>
                    <p>Choose a profile or add all three asset reviews. Each operation runs in order.</p>
                  </div>
                )}
                <div className="sequenceRows" ref={list}>
                  {rows.map((r, i) => {
                    const p = byId.get(r.profile),
                      open = r.key === expanded
                    return (
                      <div key={r.key} data-row={r.key} className={'opLine' + (open ? ' editing' : '')}>
                        <div className="seqRow">
                          <button
                            className="seqName"
                            aria-label={'Edit operation ' + (i + 1)}
                            aria-expanded={open}
                            onClick={() => {
                              reveal.current = r.key
                              expand(open ? '' : r.key)
                            }}
                          >
                            <span className="seqIndex">{i + 1}</span>
                            <span>
                              <b>{r.label.trim() || p?.name || 'Unavailable profile'}</b>
                              <small>
                                {p?.source}
                                {r.label.trim() && ' · ' + p?.name}
                              </small>
                            </span>
                            <Icon name="settings-2" />
                          </button>
                          <div className="seqActions">
                            {(['up', 'down', 'duplicate', 'remove'] as const).map((act, k) => {
                              const label =
                                ['Move up', 'Move down', 'Duplicate', 'Remove'][k] + ' ' + (i + 1)
                              return (
                                <button
                                  key={act}
                                  aria-label={label}
                                  title={label}
                                  disabled={
                                    (act === 'up' && !i) ||
                                    (act === 'down' && i === rows.length - 1) ||
                                    (act === 'duplicate' && rows.length >= capacity)
                                  }
                                  onClick={() => change(i, act)}
                                >
                                  <Icon name={['chevron-up', 'chevron-down', 'files', 'x'][k]} />
                                </button>
                              )
                            })}
                          </div>
                        </div>
                        {open && (
                          <div className="seqEdit">
                            <label>
                              Operation label (optional)
                              <input
                                placeholder="Baseline comparison"
                                maxLength={60}
                                value={r.label}
                                aria-invalid={!labelOK(r.label)}
                                onChange={(e) => update(i, { label: e.target.value })}
                              />
                            </label>
                            <label>
                              Sample profile
                              <select
                                value={r.profile}
                                onChange={(e) => update(i, { profile: e.target.value })}
                              >
                                {profiles.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.source} / {p.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <div className="seqHeading">
                              <small>{descriptions[r.profile]}</small>
                              <button onClick={() => expand('')}>Done</button>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            </div>
          </fieldset>
          <div className="sequenceFooter">
            <div>
              {error && <p role="alert">{error}</p>}
              {offline ? (
                <p role="alert">Offline · Waiting for sync</p>
              ) : !available ? (
                <p role="alert">Current authorization required.</p>
              ) : !name.trim() ? (
                <p role="alert">Enter a task name.</p>
              ) : bad >= 0 ? (
                <p role="alert">Check the profile and label for operation {bad + 1}.</p>
              ) : (
                <>
                  <b>
                    {rows.length} / {capacity} operations · Sources{' '}
                    {new Set(rows.map((r) => byId.get(r.profile)?.source)).size}
                  </b>
                  <small>
                    {rows.length === capacity ? 'Sequence full. ' : ''}Local samples only. Start separately
                    after saving.
                  </small>
                </>
              )}
            </div>
            <button
              className="primary"
              disabled={!ready}
              onClick={() =>
                save({
                  id: initial.id,
                  engagement: id,
                  name,
                  description,
                  operations: rows.map(({ profile, label }) => ({ profile, label: label.trim() })),
                })
              }
            >
              <Icon name="check" />
              {busy ? 'Saving…' : 'Save task'}
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}

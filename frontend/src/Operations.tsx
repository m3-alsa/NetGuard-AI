import { useState, useEffect } from 'react'
import { api, Dialog, Icon } from './shared'
import type { Engagement } from './Registry'
import './operations.css'

type Profile = { id: string; source: string; name: string }
type Attempt = {
  evidence?: string
  receipt?: string
  started: string
  ended?: string
  result?: number
  fault?: string
  decision?: { action: string; actor: string; reason: string; note: string }
}
type Op = { source: string; name: string; profile: string; status: string; attempts: Attempt[] }
type Task = {
  id: string
  number: number
  name: string
  description: string
  engagement: string
  createdBy: string
  version: number
  status: string
  index: number
  updated: string
  operations: Op[]
  events: { time: string; actor: string; message: string }[]
}
export type Queue = { items: Task[]; profiles: Profile[] }
type Props = {
  evidence: (id: string) => void
  source: string
  jobs: Engagement[]
  queue: Queue
  initial: string
  refresh: () => Promise<void>
  offline: boolean
  updated: string
  selected: string
  select: (id: string) => void
  back: () => void
}
const time = (s: string) => new Date(s).toLocaleString('en-GB')
const states = ['All', 'Needs decision', 'Running', 'Ready', 'Paused', 'Completed']
const gap = (t: Task) => t.operations.some((o) => o.status === 'Skipped')
function day(s: string) {
  const date = new Date(s)
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

function Attempts({ op, evidence, source }: { op: Op; evidence: Props['evidence']; source: string }) {
  const highlight = op.attempts.some((a) => a.evidence === source)
  useEffect(() => {
    if (source && highlight)
      document.getElementById('attempt-' + source)?.scrollIntoView({ block: 'center' })
  }, [source, highlight])
  function show(a: Attempt, i: number) {
    return (
      <div
        key={i}
        id={a.evidence ? 'attempt-' + a.evidence : undefined}
        className={source && a.evidence === source ? 'attempt highlighted' : 'attempt'}
      >
        <b>Attempt {i + 1}</b> · {time(a.started)}
        {a.ended && ' → ' + time(a.ended)}
        {a.result !== undefined && <p>Sample count · {a.result}</p>}
        {a.evidence && (
          <button className="receiptLink" onClick={() => evidence(a.evidence!)}>
            <Icon name="archive" />
            {a.receipt} · View evidence
          </button>
        )}
        {a.fault && <p className="caution">{a.fault}</p>}
        {a.decision && (
          <p>
            {a.decision.actor} · {a.decision.action} · {a.decision.reason} {a.decision.note}
          </p>
        )}
      </div>
    )
  }
  const n = op.attempts.length
  return (
    <>
      {n > 0 && show(op.attempts[n - 1], n - 1)}
      {n > 1 && (
        <details>
          <summary>Previous attempts ({n - 1})</summary>
          {op.attempts.slice(0, -1).map(show)}
        </details>
      )}
    </>
  )
}

export function Operations({
  source,
  evidence,
  jobs,
  queue,
  initial,
  refresh,
  offline,
  updated,
  selected,
  select,
  back,
}: Props) {
  const [scope, filter] = useState(states.includes(initial) ? '' : initial)
  const [status, change] = useState(initial === 'Running' ? 'Running' : 'All')
  const [date, setDate] = useState('')
  const [editor, edit] = useState('')
  const [name, title] = useState('')
  const [description, describe] = useState('')
  const [ops, setOps] = useState<Profile[]>([])
  const [undo, remember] = useState<Profile[]>()
  const [query, search] = useState('')
  const [decision, setDecision] = useState<{ task: Task; action: string }>()
  const [reason, choose] = useState('')
  const [note, explain] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const demo = ['atlas','ownership','records'].flatMap(id=>queue.profiles.filter(p=>p.id===id))
  const job = jobs.find((j) => j.id === scope)
  const current = queue.items.find((t) => t.id === decision?.task.id)
  const rows = queue.items.filter(
    (t) => (!scope || t.engagement === scope) && (!date || day(t.updated) === date),
  )
  const visible = rows.filter((t) => status === 'All' || t.status === status)
  const locked = busy || offline
  function start(j: Engagement) {
    filter(j.id)
    title('Review ' + j.code)
    describe('')
    setOps([])
    remember(undefined)
    search('')
    edit(crypto.randomUUID())
    fail('')
  }
  async function submit(path: string, body: object) {
    if (locked) return
    wait(true)
    fail('')
    try {
      const t = await api<Task>(path, body)
      select(t.id)
      edit('')
      setDecision(undefined)
      change('All')
      setDate('')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      await refresh()
      wait(false)
    }
  }
  function move(i: number, to: number) {
    const next = [...ops]
    const [op] = next.splice(i, 1)
    if (to < 0) remember(ops)
    else {
      next.splice(to, 0, op)
      remember(undefined)
    }
    setOps(next)
  }
  function action(t: Task, a: string) {
    fail('')
    if (a === 'retry' || a === 'skip') {
      setDecision({ task: t, action: a })
      choose('')
      explain('')
    } else void submit('tasks/' + t.id, { version: t.version, action: a })
  }
  const alert = error && <p role="alert">{error}</p>
  return (
    <div className="operations">
      <div className="heading">
        <div>
          <h1>My operations</h1>
          <p>
            {offline ? 'Offline · Last synced' : 'Last synced'} {updated || '—'} · Local samples only
          </p>
        </div>
        <div className="tools">
          <button onClick={refresh}>
            <Icon name="refresh-cw" />
            Sync
          </button>
          <button
            className="primary"
            disabled={
              locked || (scope ? job?.permission !== 'Valid' : !jobs.some((j) => j.permission === 'Valid'))
            }
            onClick={() => {
              const valid = jobs.filter((j) => j.permission === 'Valid')
              const target = scope ? job : valid[0]
              if (target) start(target)
            }}
          >
            New task
          </button>
        </div>
      </div>
      <div className="op-context">
        <label>
          Engagement
          <select value={scope} onChange={(e) => filter(e.target.value)}>
            <option value="">All assigned engagements</option>
            {jobs.map((j) => (
              <option value={j.id} key={j.id}>
                {j.code} · {j.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Updated on
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button onClick={back}>Back to engagements</button>
      </div>
      {job && (
        <p>
          {job.organization} · {job.permission} · {time(job.start)} – {time(job.end)}
        </p>
      )}
      <div className="filters">
        {states.map((s) => (
          <button className={s === status ? 'selected' : ''} key={s} onClick={() => change(s)}>
            {s} <b>{rows.filter((t) => s === 'All' || s === t.status).length}</b>
          </button>
        ))}
      </div>
      {!editor && !decision && alert}
      {!visible.length && (
        <section className="blank">
          <Icon name="list-checks" />
          <h2>No tasks in this view</h2>
          <p>
            {!jobs.length
              ? 'An analyst assignment is required.'
              : !jobs.some((j) => j.permission === 'Valid')
                ? 'No current authorization.'
                : 'Choose New task to arrange local sample operations, or adjust the filters.'}
          </p>
        </section>
      )}
      {visible.map((t) => {
        const j = jobs.find((x) => x.id === t.engagement)
        if (!j) return null
        const open = t.id === selected
        const available = j.permission === 'Valid'
        const copyFailed = t.operations[t.index].status === 'Copy failed'
        const actions =
          t.status === 'Ready'
            ? ['start']
            : t.status === 'Running'
              ? ['pause']
              : t.status === 'Paused'
                ? ['resume']
                : t.status === 'Needs decision'
                  ? copyFailed
                    ? ['skip']
                    : ['retry', 'skip']
                  : []
        return (
          <section key={t.id} className="task">
            <button className="taskHead" aria-expanded={open} onClick={() => select(open ? '' : t.id)}>
              <span>
                <small>
                  {j.code} / T{t.number} · {j.organization}
                </small>
                <strong>{t.name}</strong>
              </span>
              <span>
                Operation {t.index + 1} of {t.operations.length}
              </span>
              <span className={t.status === 'Needs decision' ? 'caution' : 'state'}>{t.status}</span>
              {gap(t) && <span className="caution">Coverage gap</span>}
              <Icon name="chevron-up" />
            </button>
            {open && (
              <div className="taskBody">
                <div className="bar">
                  <div>
                    <p>
                      Created by {t.createdBy} · {time(t.updated)}
                    </p>
                    {t.description && <p>{t.description}</p>}
                  </div>
                  <div className="tools">
                    {actions.map((a) => (
                      <button
                        key={a}
                        disabled={locked || !available}
                        className={a === 'skip' ? '' : 'primary'}
                        onClick={() => action(t, a)}
                      >
                        {a[0].toUpperCase() + a.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                {!available && <p className="caution">Authorization {j.permission}. Read only.</p>}
                {t.status === 'Needs decision' && (
                  <p className="caution">
                    Sequence stopped at O{t.index + 1}.{' '}
                    {copyFailed
                      ? 'Open the evidence to prepare its copy, or skip.'
                      : 'Retry or skip to continue.'}
                  </p>
                )}
                {t.operations.map((o, k) => (
                  <div key={k} className={'op' + (t.index === k ? ' focus' : '')}>
                    <div className="bar">
                      <b>
                        O{k + 1} · {o.name}
                      </b>
                      <span>
                        {o.status}
                        {o.status === 'Skipped' ? ' · Coverage gap' : ''}
                      </span>
                    </div>
                    <small>{o.source} · Sample v1</small>
                    <Attempts op={o} evidence={evidence} source={source} />
                  </div>
                ))}
                <details className="log">
                  <summary>
                    Event history ({t.events.length}) · {t.events[t.events.length - 1].message}
                  </summary>
                  {t.events.map((e, i) => (
                    <p key={i}>
                      {time(e.time)} · {e.actor} · {e.message}
                    </p>
                  ))}
                </details>
              </div>
            )}
          </section>
        )
      })}
      {editor && job && (
        <Dialog
          title="New task"
          close={() => {
            if (!busy) {
              edit('')
              fail('')
            }
          }}
        >
          <fieldset disabled={locked}>
            <label>
              Engagement
              <select
                value={scope}
                onChange={(e) => {
                  filter(e.target.value)
                  const next = jobs.find((j) => j.id === e.target.value)
                  if (next && name === 'Review ' + job?.code) title('Review ' + next.code)
                }}
              >
                {jobs
                  .filter((j) => j.permission === 'Valid')
                  .map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.code} · {j.name}
                    </option>
                  ))}
              </select>
            </label>
            {job && (
              <details>
                <summary>
                  {job.organization} · {job.permission} · View scope
                </summary>
                <p>
                  {time(job.start)} – {time(job.end)}
                </p>
                <p>Scope · {job.scope}</p>
                <p>Exclusions · {job.exclusions || 'None'}</p>
              </details>
            )}
            <div className="op-context">
              <label>
                Task name
                <input placeholder="Review inventory records" value={name} maxLength={90} onChange={(e) => title(e.target.value)} />
              </label>
              <label>
                Description (optional)
                <input placeholder="Compare the latest approved evidence" value={description} maxLength={500} onChange={(e) => describe(e.target.value)} />
              </label>
            </div>
            <div className="builder">
              <section>
                <h3>Sample profiles · v1</h3>
                  <button className="receiptLink" disabled={demo.length!==3||ops.length>17}
                   onClick={()=>{setOps([...ops,...demo]);remember(undefined)}}>Add asset review · 3 operations</button>
                <p>
                  Local records only. Recovery exercise pauses once. Copy interruption and Incomplete record
                  require evidence review.
                </p>
                <input
                  aria-label="Search profiles"
                  placeholder="Find a profile or source"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <div className="profiles">
                  {queue.profiles
                    .filter((p) => (p.source + ' ' + p.name).toLowerCase().includes(query.toLowerCase()))
                    .map((p) => (
                      <button
                        disabled={ops.length >= 20}
                        key={p.id}
                        onClick={() => {
                          setOps([...ops, p])
                          remember(undefined)
                        }}
                      >
                        <small>{p.source}</small>
                        <b>+ {p.name}</b>
                      </button>
                    ))}
                </div>
              </section>
              <section>
                <div className="bar">
                  <h3>Sequence · {ops.length} / 20</h3>
                  {undo && (
                    <button
                      onClick={() => {
                        setOps(undo)
                        remember(undefined)
                      }}
                    >
                      Undo removal
                    </button>
                  )}
                </div>
                {ops.map((p, i) => (
                  <div className="opLine" key={i}>
                    <span>
                      O{i + 1} · {p.source} / {p.name}
                    </span>
                    <div>
                      <button
                        disabled={!i}
                        aria-label={'Move up ' + (i + 1)}
                        onClick={() => move(i, i - 1)}
                      >
                        ↑
                      </button>
                      <button
                        disabled={i === ops.length - 1}
                        aria-label={'Move down ' + (i + 1)}
                        onClick={() => move(i, i + 1)}
                      >
                        ↓
                      </button>
                      <button aria-label={'Remove ' + (i + 1)} onClick={() => move(i, -1)}>
                        ×
                      </button>
                    </div>
                  </div>
                ))}
                {!ops.length && (
                  <p>Choose a profile to add an operation. You can add the same profile again.</p>
                )}
              </section>
            </div>
            {alert}
            <p>Saving creates a ready task. Start it separately.</p>
            <button
              className="primary"
              disabled={!ops.length || !name.trim() || job?.permission !== 'Valid'}
              onClick={() =>
                submit('tasks', {
                  id: editor,
                  engagement: scope,
                  name,
                  description,
                  operations: ops.map((p) => p.id),
                })
              }
            >
              Save task
            </button>
          </fieldset>
          {offline && <p role="alert">Offline · Waiting for sync</p>}
        </Dialog>
      )}
      {decision && current && (
        <Dialog
          title={decision.action === 'retry' ? 'Retry operation' : 'Skip operation'}
          close={() => {
            if (!busy) {
              setDecision(undefined)
              fail('')
            }
          }}
        >
          <p>
            {current.name} · O{decision.task.index + 1}
          </p>
          <p>
            {decision.action === 'retry'
              ? 'Keep the previous attempt and try the sample again.'
              : 'Leave a permanent coverage gap and continue the sequence.'}
          </p>
          <label>
            Reason
            <select value={reason} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose reason</option>
              <option>{decision.action === 'retry' ? 'Input restored' : 'Coverage accepted'}</option>
              <option>Other</option>
            </select>
          </label>
          <label>
            Explanation
            <input placeholder="Document the reason for this decision" value={note} maxLength={500} onChange={(e) => explain(e.target.value)} />
          </label>
          {alert}
          {current.version !== decision.task.version && <p>Task changed. Reopen the decision.</p>}
          {offline && <p>Offline · Waiting for sync</p>}
          <button
            disabled={
              locked ||
              !reason ||
              (reason === 'Other' && !note.trim()) ||
              current.version !== decision.task.version
            }
            className="primary"
            onClick={() =>
              submit('tasks/' + current.id, {
                action: decision.action,
                version: decision.task.version,
                reason,
                note,
              })
            }
          >
            Confirm {decision.action}
          </button>
        </Dialog>
      )}
    </div>
  )
}

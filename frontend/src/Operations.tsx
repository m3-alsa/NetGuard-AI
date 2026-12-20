import { useState, useEffect } from 'react'
import { api, ApiError, Dialog, Icon } from './shared'
import type { Engagement } from './Registry'
import './operations.css'
import { SequenceBuilder, type Editor } from './SequenceBuilder'
import { reuse, summarize, containsTask, type Profile } from './sequence'

type Attempt = {
  evidence?: string
  receipt?: string
  started: string
  ended?: string
  result?: number
  fault?: string
  decision?: { action: string; actor: string; reason: string; note: string }
}
type Op = {
  label?: string
  source: string
  name: string
  profile: string
  status: string
  attempts: Attempt[]
}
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
  monitor: (id: string) => void
  back: (id: string) => void
}
const time = (s: string) => new Date(s).toLocaleString('en-GB')
const states = ['All', 'Needs decision', 'Running', 'Ready', 'Paused', 'Completed', 'Gaps']
function matchesState(t: Task, state: string) {
  return (
    state === 'All' ||
    (state === 'Gaps' ? t.operations.some((o) => o.status === 'Skipped') : t.status === state)
  )
}
function fresh(engagement: string): Editor {
  return { id: crypto.randomUUID(), engagement, rows: [] }
}
function marker(status: string) {
  switch (status) {
    case 'Completed':
      return 'done'
    case 'Blocked':
    case 'Copy failed':
      return 'blocked'
    case 'Skipped':
      return 'skipped'
    case 'Processing':
      return 'processing'
    default:
      return 'waiting'
  }
}

function day(s: string) {
  const date = new Date(s)
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

function Attempts({ op, evidence, source }: { op: Op; evidence: Props['evidence']; source: string }) {
  const highlight = op.attempts.some((a) => a.evidence === source)
  useEffect(() => {
    if (source && highlight) {
      const row = document.getElementById('attempt-' + source)
      const previous = row?.closest('details')
      if (previous) previous.open = true
      row?.scrollIntoView({ block: 'center' })
    }
  }, [source, highlight])
  function show(a: Attempt, i: number) {
    return (
      <div
        key={i}
        id={a.evidence ? 'attempt-' + a.evidence : undefined}
        className={source && a.evidence === source ? 'attempt highlighted' : 'attempt'}
      >
        <span className="attemptTime">
          <b>Attempt {i + 1}</b> {time(a.started)}
          {a.ended && ' → ' + time(a.ended)}
        </span>
        {a.result !== undefined && <span className="sampleCount">Sample count · {a.result}</span>}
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
  monitor,
}: Props) {
  const fromJob = initial.startsWith('new:') ? initial.slice(4) : initial
  useEffect(() => {
    if (selected && !source)
      document.getElementById('task-' + selected)?.scrollIntoView({ block: 'nearest' })
  }, [selected, source])
  const [scope, filter] = useState(states.includes(fromJob) ? '' : fromJob)
  const [status, change] = useState(states.includes(initial) ? initial : 'All')
  const [date, setDate] = useState('')
  const [editor, edit] = useState<Editor | undefined>(() =>
    initial.startsWith('new:') ? fresh(fromJob) : undefined,
  )
  const [query, search] = useState('')
  const [decision, setDecision] = useState<{ task: Task; action: string }>()
  const [reason, choose] = useState('')
  const [note, explain] = useState('')
  const [pauseConflict, reviewPause] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const job = jobs.find((j) => j.id === scope)
  const current = queue.items.find((t) => t.id === decision?.task.id)
  const rows = queue.items.filter(
    (t) =>
      (!scope || t.engagement === scope) && (!date || day(t.updated) === date) && containsTask(t, query),
  )
  const visible = rows.filter((t) => matchesState(t, status))
  const locked = busy || offline
  useEffect(() => {
    if (!offline && decision && !current) {
      setDecision(undefined)
      choose('')
      explain('')
      fail('Task no longer assigned. Review your current engagements.')
    }
  }, [offline, decision, current])
  function start(j: Engagement, original?: Task) {
    fail('')
    const draft = fresh(j.id)
    if (original) {
      const copy = reuse(original.operations, queue.profiles)
      if (!copy) {
        fail('A required profile is unavailable. Create a new sequence instead.')
        return
      }
      draft.rows = copy
      draft.copied = original.number
    }
    edit(draft)
  }
  async function submit(path: string, body: object, pauseId?: string) {
    if (locked) return
    wait(true)
    fail('')
    try {
      const t = await api<Task>(path, body)
      reviewPause('')
      select(t.id)
      if (t.status === 'Running') monitor(t.id)
      if (path === 'tasks') filter(t.engagement)
      search('')
      edit(undefined)
      setDecision(undefined)
      change('All')
      setDate('')
    } catch (e) {
      // A worker tick may have advanced this sequence. Never replay a stale request.
      if (pauseId && e instanceof ApiError && e.status === 409) {
        reviewPause(pauseId)
        select(pauseId)
        change('All')
        setDate('')
      } else fail((e as Error).message)
    } finally {
      await refresh()
      wait(false)
    }
  }
  function action(t: Task, a: string) {
    fail('')
    if (a === 'retry' || a === 'skip') {
      setDecision({ task: t, action: a })
      choose('')
      explain('')
    } else void submit('tasks/' + t.id, { version: t.version, action: a }, a === 'pause' ? t.id : undefined)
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
              locked ||
              (scope
                ? job?.permission !== 'Valid' || job.status !== 'Active'
                : !jobs.some((j) => j.permission === 'Valid' && j.status === 'Active'))
            }
            onClick={() => {
              const valid = jobs.filter((j) => j.permission === 'Valid' && j.status === 'Active')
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
          Search tasks
          <input
            type="search"
            value={query}
            placeholder="Task, label or evidence ID"
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <label>
          Updated on
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button className="returnJob" onClick={() => back(job?.id || 'All')}>
          {job ? 'Back to ' + job.code : 'Back to engagements'}
        </button>
      </div>
      {job && (
        <p>
          {job.organization} · {job.permission} · {time(job.start)} – {time(job.end)}
        </p>
      )}
      <div className="taskFilters">
        {states.map((s, i) => {
          const n = rows.filter((t) => matchesState(t, s)).length
          return (
            <button
              className={'taskFilter tone' + i}
              aria-pressed={s === status}
              key={s}
              onClick={() => change(s)}
            >
              <Icon
                name={
                  ['list-checks', 'circle-alert', 'activity', 'play', 'clock', 'check', 'shield-check'][i]
                }
              />
              <strong>{n}</strong>
              <span>{s}</span>
            </button>
          )
        })}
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
          {(date || query || status !== 'All') && (
            <button
              className="receiptLink"
              onClick={() => {
                search('')
                setDate('')
                change('All')
              }}
            >
              Clear task filters
            </button>
          )}
        </section>
      )}
      {visible.map((t) => {
        const j = jobs.find((x) => x.id === t.engagement)
        if (!j) return null
        const open = t.id === selected
        const available = j.permission === 'Valid' && j.status === 'Active'
        const counts = summarize(t.operations)
        const currentOp = t.operations[t.index]
        const latest = currentOp.attempts.at(-1)
        const copyFailed = currentOp.status === 'Copy failed'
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
          <section key={t.id} className={'task' + (open ? ' taskOpen' : '')}>
            <button
              id={'task-' + t.id}
              className="taskHead"
              aria-expanded={open}
              onClick={() => select(open ? '' : t.id)}
            >
              <span>
                <small>
                  {j.code} / T{t.number} · {j.organization}
                </small>
                <strong>{t.name}</strong>
              </span>
              <span className="progressGroup">
                <span>
                  {counts.completed} of {t.operations.length} completed
                  {counts.skipped > 0 && ' · ' + counts.skipped + ' skipped'}
                </span>
                <span className="taskTrack" aria-hidden="true">
                  {t.operations.map((o, i) => (
                    <span key={i} className={marker(o.status)} title={'O' + (i + 1) + ' · ' + o.status} />
                  ))}
                </span>
              </span>
              <span
                className={
                  'state ' +
                  (t.status === 'Needs decision' ? 'blocked' : t.status === 'Completed' ? 'done' : '')
                }
              >
                {t.status}
              </span>
              {counts.skipped > 0 && <span className="caution">Coverage gap</span>}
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
                    <button onClick={() => monitor(t.id)}>
                      <Icon name="activity" />
                      Live monitor
                    </button>
                    {available && (
                      <button className="reuseSequence" disabled={locked} onClick={() => start(j, t)}>
                        <Icon name="files" />
                        Reuse sequence
                      </button>
                    )}
                    {actions.map((a) => (
                      <button
                        key={a}
                        disabled={locked || !available}
                        className={a === 'skip' ? '' : 'primary'}
                        onClick={() => action(t, a)}
                      >
                        {a === 'pause' && pauseConflict === t.id
                          ? 'Confirm pause'
                          : a[0].toUpperCase() + a.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                {pauseConflict === t.id && (
                  <div className="decisionBanner" role="alert">
                    <Icon name="circle-alert" />
                    <div>
                      <b>Pause was not applied. The sequence changed.</b>
                      <p>
                        {offline ? (
                          'Reconnect to review the latest state.'
                        ) : busy ? (
                          'Updating sequence…'
                        ) : (
                          <>
                            O{t.index + 1} · {currentOp.label || currentOp.name} · {currentOp.status}.{' '}
                            {available && t.status === 'Running'
                              ? 'Check the current operation before confirming.'
                              : 'Task status · ' + t.status}
                          </>
                        )}
                      </p>
                    </div>
                    <button aria-label="Dismiss pause notice" onClick={() => reviewPause('')}>
                      <Icon name="x" />
                    </button>
                  </div>
                )}
                {!available && <p className="caution">Authorization {j.permission}. Read only.</p>}
                <div className="executionNotes">
                  <div className="taskKPIs" aria-live="polite">
                    <span>
                      <Icon name="list-checks" />
                      Operation {t.index + 1} of {t.operations.length}
                    </span>
                    <span>
                      <Icon name="history" />
                      Attempts <b>{counts.attempts}</b>
                    </span>
                    <span>
                      <Icon name="archive" />
                      Evidence <b>{counts.receipts}</b>
                    </span>
                    <span>
                      <Icon name="circle-alert" />
                      Skipped <b>{counts.skipped}</b>
                    </span>
                  </div>
                  {t.status === 'Needs decision' && (
                    <div className="decisionBanner">
                      <Icon name="circle-alert" />
                      <div>
                        <b>
                          Stopped at O{t.index + 1} · {currentOp.label || currentOp.name}
                        </b>
                        <p>
                          {latest?.fault}.{' '}
                          {copyFailed
                            ? 'Open the existing evidence to prepare its copy, or skip.'
                            : 'Retry this operation or skip it to continue.'}
                        </p>
                        {copyFailed && latest?.evidence && (
                          <button
                            disabled={offline}
                            className="receiptLink"
                            onClick={() => evidence(latest.evidence!)}
                          >
                            Open working copy
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {t.status === 'Running' && !offline && (
                    <div className="taskMotion" role="status" aria-label="Sequence in progress">
                      <span />
                    </div>
                  )}
                </div>
                <div className="opTimeline">
                  {t.operations.map((o, k) => (
                    <div
                      key={k}
                      className={
                        'op ' +
                        marker(o.status) +
                        (t.index === k && t.status !== 'Completed' ? ' focus' : '')
                      }
                    >
                      <div className="bar">
                        <b>
                          <span className="opNumber">{k + 1}</span>
                          {o.label || o.name}
                        </b>
                        <span className="opState">
                          {o.status}
                          {o.status === 'Skipped' ? ' · Coverage gap' : ''}
                        </span>
                      </div>
                      <small>
                        {o.source} · {o.label && o.name + ' · '}Sample v1
                      </small>
                      <Attempts op={o} evidence={evidence} source={source} />
                    </div>
                  ))}
                </div>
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
      {editor && (
        <SequenceBuilder
          initial={editor}
          profiles={queue.profiles}
          jobs={jobs}
          offline={offline}
          busy={busy}
          error={error}
          close={() => {
            edit(undefined)
            fail('')
          }}
          save={(body) => void submit('tasks', body)}
        />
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
            {current.name} · O{decision.task.index + 1} ·{' '}
            {decision.task.operations[decision.task.index].name}
          </p>
          <p className="caution">{decision.task.operations[decision.task.index].attempts.at(-1)?.fault}</p>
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
            <input
              placeholder="Document the reason for this decision"
              value={note}
              maxLength={500}
              onChange={(e) => explain(e.target.value)}
            />
          </label>
          {alert}
          {current.version !== decision.task.version && <p>Task changed. Reopen the decision.</p>}
          {offline && <p>Offline · Waiting for sync</p>}
          <button
            disabled={
              locked ||
              !jobs.some(
                (j) => j.id === current.engagement && j.permission === 'Valid' && j.status === 'Active',
              ) ||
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

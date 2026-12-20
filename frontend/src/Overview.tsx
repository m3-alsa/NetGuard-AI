import { useEffect, useState } from 'react'
import type { Engagement } from './Registry'
import type { Queue } from './Operations'
import { api, Icon, type Role } from './shared'
import { timeAgo } from './workspace'
import { resources, keepReading, type Health } from './status'

export function useHealth(enabled: boolean) {
  const [health, set] = useState<Health | null>()
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    async function read() {
      try {
        const h = await api<Health>('health', undefined, undefined, 5000)
        if (!stopped) set(h)
      } catch {
        if (!stopped) set(keepReading)
      }
    }
    void read()
    const timer = setInterval(read, 10000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [enabled])
  return health
}

export function Heartbeat({ health }: { health?: Health | null }) {
  return (
    <div className="workerLine" role="status">
      <span className={'signal ' + (health?.worker === 'online' ? 'on' : 'off')} />
      {health?.stale
        ? 'Worker · stale'
        : health === undefined
          ? 'Checking worker…'
          : 'Worker ' + (health?.worker || 'unknown')}
      <span>Heartbeat · {timeAgo(health?.seen ? Date.parse(health.seen) / 1000 : undefined)}</span>
    </div>
  )
}

type Props = {
  role: Role
  jobs: Engagement[]
  queue: Queue
  offline: boolean
  updated: string
  go: (name: string, filter?: string) => void
}
export function Overview({ role, jobs, queue, offline, updated, go }: Props) {
  const manager = role === 'manager'
  const health = useHealth(manager)
  const live = !!updated && !offline
  const active = jobs.filter((j) => j.status === 'Active')
  const valid = active.filter((j) => j.permission === 'Valid').length
  const closed = jobs.filter((j) => j.status === 'Closed').length
  const counts = [valid, active.length - valid, jobs.length - active.length - closed, closed]
  const labels = ['Authorized', 'Outside period', 'Draft', 'Closed']
  const colors = ['#22bdac', '#f2ab41', '#6697ff', '#899ab6']
  let offset = 0
  const lanes = manager
    ? (['Scheduled', 'Valid', 'Expired'] as const).map(
        (label) => [label, active.filter((j) => j.permission === label).length] as const,
      )
    : role === 'analyst'
      ? ([
          ['In progress', queue.items.filter((t) => t.status === 'Running').length],
          ['Needs decision', queue.items.filter((t) => t.status === 'Needs decision').length],
          ['Returned drafts', jobs.filter((j) => j.draft?.returned).length],
        ] as const)
      : ([
          ['For review', active.filter((j) => j.draft && !j.draft.returned && !j.draft.accepted).length],
          ['Returned', active.filter((j) => j.draft?.returned).length],
          ['Accepted', active.filter((j) => j.draft?.accepted).length],
        ] as const)
  const total = Math.max(1, role === 'analyst' ? Math.max(queue.items.length, jobs.length) : active.length)
  return (
    <div className="overviewGrid">
      <section className="overviewPanel">
        <div className="overviewTitle">
          <h2>Engagements</h2>
          <button onClick={() => go('Engagements')}>
            View all <Icon name="arrow-right" />
          </button>
        </div>
        <div className="distribution">
          <div className="summaryRing">
            <svg viewBox="0 0 116 116" aria-hidden="true">
              <circle cx="58" cy="58" r="49" stroke="var(--line)" />
              {live &&
                counts.map((n, i) => {
                  const length = (100 * n) / (jobs.length || 1)
                  const start = offset
                  offset += length
                  return (
                    <circle
                      key={i}
                      cx="58"
                      cy="58"
                      r="49"
                      stroke={colors[i]}
                      pathLength="100"
                      strokeDasharray={length + ' 100'}
                      strokeDashoffset={-start}
                    />
                  )
                })}
            </svg>
            <div>
              <b>{live ? jobs.length : '—'}</b>
              <span>Total</span>
            </div>
          </div>
          <div className="legend">
            {labels.map((s, i) => (
              <div key={s}>
                <span style={{ background: colors[i] }} />
                {s}
                <b>{live ? counts[i] : '—'}</b>
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="overviewPanel">
        <div className="overviewTitle">
          <h2>
            {manager ? 'Authorization periods' : role === 'analyst' ? 'Task activity' : 'Draft review'}
          </h2>
          <span className="syncState">{live ? 'Synced ' + updated : offline ? 'Offline' : 'Loading'}</span>
        </div>
        <div className="workLanes">
          {lanes.map(([name, n], i) => (
            <div key={name}>
              <span>{name}</span>
              <div>
                <div
                  style={{
                    width: (live ? (100 * n) / total : 0) + '%',
                    background: colors[(manager ? [2, 0, 1] : [2, 1, 0])[i]],
                  }}
                />
              </div>
              <b>{live ? n : '—'}</b>
            </div>
          ))}
        </div>
        {manager ? (
          <>
            <Heartbeat health={health} />
            <button className="overviewHealth" onClick={() => go('Service health')}>
              <Icon name="activity" />
              {resources(health).map((m) => (
                <span className={m.alert ? 'warn' : ''} key={m.label}>
                  {m.label} {m.text}
                </span>
              ))}
              {health?.checked && (
                <time>
                  {health.stale ? 'Stale · ' : ''}
                  {new Date(health.checked).toLocaleTimeString('en-GB')}
                </time>
              )}
            </button>
          </>
        ) : (
          <p>
            {role === 'analyst'
              ? 'Task operations use local samples.'
              : 'Counts cover assigned engagements.'}
          </p>
        )}
      </section>
      {manager && (
        <div className="overviewLinks">
          <button onClick={() => go('Tool integrations')}>
            <Icon name="cpu" />
            <span>
              <strong>Tool integrations</strong>Local readers · Background status
            </span>
            <Icon name="arrow-right" />
          </button>
          <button onClick={() => go('Data center')}>
            <Icon name="database" />
            <span>
              <strong>Data center</strong>KEV library · Database integrity
            </span>
            <Icon name="arrow-right" />
          </button>
        </div>
      )}
    </div>
  )
}

// Derive the work list entirely from the signed-in role's authorized records.
export function ActiveWork({ role, jobs, queue, offline, updated, go }: Props) {
  const [selected, select] = useState('')
  const active = jobs
    .filter((j) => j.status === 'Active')
    .sort((a, b) => Date.parse(a.end) - Date.parse(b.end))
  const job = active.find((j) => j.id === selected) || active[0]
  if (!updated || offline || !job) return null
  const tasks = queue.items.filter((t) => t.engagement === job.id)
  const pending = tasks.filter((t) => t.status === 'Needs decision').length
  const running = tasks.filter((t) => t.status === 'Running').length
  const revision = job.draft
  const current =
    job.deliveryStatus ||
    (revision
      ? 'Draft v' +
        revision.number +
        ' · ' +
        (revision.approved
          ? 'Approved'
          : revision.accepted
            ? 'Accepted'
            : revision.returned
              ? 'Returned'
              : 'Awaiting review')
      : 'No submission')
  const recent = role === 'manager' ? job.events.slice(-3).reverse() : []
  const target = role === 'manager' ? 'Engagements' : role === 'analyst' ? 'My operations' : 'Drafts'
  const start = Date.parse(job.start),
    end = Date.parse(job.end)
  const elapsed = Math.min(100, Math.max(0, ((Date.now() - start) / (end - start)) * 100))
  const stamp = (v: number) =>
    new Date(v).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <section className="workFocus">
      <div className="overviewTitle">
        <h2>Active work</h2>
        <select value={job.id} aria-label="Focus engagement" onChange={(e) => select(e.target.value)}>
          {active.map((j) => (
            <option key={j.id} value={j.id}>
              {j.code} · {j.name}
            </option>
          ))}
        </select>
      </div>
      <div className="focusBody">
        <div>
          <strong>{job.organization}</strong>
          <p>Authorization · {job.permission}</p>
          <progress aria-label="Authorization time elapsed" value={elapsed} max="100" />
          <div className="focusTime">
            <time>{stamp(start)}</time>
            <time>{stamp(end)}</time>
          </div>
        </div>
        <div className="focusEvents">
          {role === 'manager' ? (
            recent.map((event, i) => (
              <div key={i}>
                <Icon name="history" />
                <span>{event.event}</span>
                <time title={stamp(Date.parse(event.time))}>{timeAgo(Date.parse(event.time) / 1000)}</time>
              </div>
            ))
          ) : (
            <>
              <strong>
                <Icon name="file-text" />
                {current}
              </strong>
              {role === 'analyst' ? (
                <p>
                  {tasks.length} tasks · {running} running · {pending} need a decision
                </p>
              ) : (
                <p>{revision?.notes || 0} review notes</p>
              )}
            </>
          )}
        </div>
        <button className="primary" onClick={() => go(target, job.id)}>
          {role === 'manager' ? 'View engagement' : role === 'analyst' ? 'View tasks' : 'Review drafts'}
          <Icon name="arrow-right" />
        </button>
      </div>
    </section>
  )
}

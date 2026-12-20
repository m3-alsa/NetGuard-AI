import { version as reactVersion, useEffect, useRef, useState } from 'react'
import './service-health.css'
import { Dialog, Icon } from './shared'
import { resources, summary, type Health, type Check } from './status'

const time = (stamp: string) => new Date(stamp).toLocaleTimeString('en-GB')
function RecordRow({ row }: { row: Check }) {
  return (
    <details>
      <summary>
        <code>{row.id.slice(0, 8)}</code>
        <span className={row.completed ? 'good' : 'warn'}>
          <Icon name={row.completed ? 'check' : 'clock'} />
          {row.status}
        </span>
        <code>{time(row.created)}</code>
        <code>{row.completed ? time(row.completed) : '—'}</code>
        <Icon name="chevron-down" />
      </summary>
      <div className="detail">
        Request ID <code>{row.id}</code>
        <p>
          {new Date(row.created).toLocaleDateString('en-GB')} ·{' '}
          {row.completed ? 'Worker result: 6 × 7 = ' + row.result : 'Waiting for a worker'}
        </p>
      </div>
    </details>
  )
}

export function Services({ go }: { go: (page: string, key?: string) => void }) {
  const [data, setData] = useState<Health | null | undefined>()
  const [last, keep] = useState<Health>()
  const [selected, pick] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const retry = useRef<string | null>(null)
  const sequence = useRef(0)

  async function refresh() {
    const id = ++sequence.current
    let next: Health | null = null
    try {
      const response = await fetch('/api/v1/health', { signal: AbortSignal.timeout(5000) })
      const body = await response.json()
      if (response.status === 401 || response.status === 403) window.dispatchEvent(new Event('expired'))
      if ((response.ok && body?.database === 'online' && body.checked) || body.code === 'DB_UNAVAILABLE')
        next = body
    } catch {
      /* An offline API must not appear healthy. */
    }
    if (sequence.current !== id) return
    setData(next)
    if (next?.database === 'online') keep(next)
  }

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(refresh, 6000)
    return () => clearInterval(timer)
  }, [])

  async function run() {
    setBusy(true)
    setError('')
    try {
      retry.current ??= crypto.randomUUID()
      const res = await fetch('/api/v1/checks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: retry.current }),
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) throw Error()
      retry.current = null
      await refresh()
      window.setTimeout(refresh, 2300)
    } catch {
      setError('Could not confirm submission. Retry safely with the same request ID.')
    } finally {
      setBusy(false)
    }
  }

  const status = data === undefined ? 'Connecting…' : summary(data)
  const ok = data?.database === 'online' && data.worker === 'online'
  const components = last?.components
    ? [
        {
          name: 'Interface',
          version: 'React ' + reactVersion,
          status: 'Available',
          optional: false,
          reason: 'This browser rendered the local application.',
          lastIssue: null,
        },
        ...last.components,
      ]
    : []
  const active = components.find((c) => c.name === selected)
  const stale = !!last && data?.database !== 'online'
  const issue = components
    .map((c) => c.lastIssue)
    .filter((i) => !!i)
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0]
  const disk = last?.disk
  const stamp = last?.checked ? new Date(last.checked).toLocaleString('en-GB') : 'No measurement'
  const icons: Record<string, string> = {
    Interface: 'monitor',
    Worker: 'cpu',
    PostgreSQL: 'database',
    Backups: 'archive',
    API: 'server',
    'Local model': 'cpu',
  }
  return (
    <main className="healthBoard">
      <div className="heading">
        <div>
          <h1>Service health</h1>
          <p>Local components and resources · Refreshes every 6 seconds</p>
        </div>
        <button aria-label="Refresh status" onClick={refresh}>
          <Icon name="rotate-cw" />
          Refresh
        </button>
        <button className="primary" onClick={run} disabled={busy || !ok}>
          <Icon name="play" />
          {busy ? 'Submitting…' : error ? 'Retry check' : 'Run check'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <section className="panel">
        <div className="bar">
          <div>
            Core connectivity{' '}
            <strong role="status" className={ok ? 'good' : 'warn'}>
              <span className="dot" />
              {status}
            </strong>
          </div>
          <time className={stale ? 'warn' : ''}>
            {stale ? 'Stale · Last successful reading' : 'API environment'} · {stamp}
          </time>
        </div>
        {stale && (
          <p role="alert">
            Refresh failed. All readings, component states and checks below are from the last successful
            update.
          </p>
        )}
        <div className="resourceMeters">
          {resources(last).map((m) => (
            <div key={m.label} className={m.alert ? 'pressure' : ''}>
              <strong>
                {m.label}
                <code>{m.text}</code>
              </strong>
              {m.value === null ? (
                <div className="noMeter" />
              ) : (
                <progress aria-label={m.label} value={m.value} max={100} />
              )}
              {m.label === 'Disk' && disk ? (
                <span>
                  {(disk.free / 2 ** 30).toFixed(1)} GiB free · {m.alert ? 'Warning' : 'Alert'} at{' '}
                  {disk.warning}% free
                </span>
              ) : (
                <span>
                  {m.label === 'CPU'
                    ? 'Current utilization'
                    : m.label === 'Memory'
                      ? 'Physical memory used'
                      : 'Application volume'}
                </span>
              )}
            </div>
          ))}
        </div>
        <div className="foot">
          <Icon name="activity" />
          Last worker heartbeat <code>{last?.seen ? time(last.seen) : '—'}</code>
          <span>
            Database · {last?.dbBytes == null ? 'Unknown' : (last.dbBytes / 2 ** 20).toFixed(1) + ' MiB'}
          </span>
          <button onClick={() => go('Settings', 'storage')}>Storage settings</button>
        </div>
      </section>
      <div className="daily">
        <button onClick={() => go('Activity log')}>
          <Icon name="history" />
          Last 24 hours
          <span>{last?.day?.events ?? '—'} events</span>
          <span>{last?.day?.errors ?? '—'} errors</span>
          <span>{last?.day?.decisions ?? '—'} decisions</span>
          <Icon name="arrow-right" />
        </button>
        {issue ? (
          <button onClick={() => pick(issue.component)}>Latest issue · {issue.event}</button>
        ) : (
          last && <span>No recorded issue</span>
        )}
      </div>
      <h2>Component details</h2>
      {!last && <p>{data === undefined ? 'Loading components…' : 'Component data unavailable'}</p>}
      <div className="healthGrid">
        {components.map((c) => (
          <button key={c.name} onClick={() => pick(c.name)}>
            <strong>
              <Icon name={icons[c.name] || 'files'} />
              {c.name}
            </strong>
            <span className={c.status === 'Available' ? 'good' : 'warn'}>{c.status}</span>
            <small>
              {c.optional ? 'Optional' : 'Core'} · Version {c.version}
            </small>
          </button>
        ))}
      </div>
      {active && (
        <Dialog title={active.name} close={() => pick('')}>
          <p>
            {active.optional ? 'Optional' : 'Core'} · Version {active.version}
          </p>
          <strong className={active.status === 'Available' && !stale ? 'good' : 'warn'}>
            {stale ? 'Stale · ' : ''}
            {active.status} · {stamp}
          </strong>
          <p>{active.reason}</p>
          {active.name === 'Worker' && (
            <p>Heartbeat · {last?.seen ? new Date(last.seen).toLocaleString() : 'Unknown'}</p>
          )}
          <h3>Last recorded issue</h3>
          {active.lastIssue ? (
            <>
              <p>{active.lastIssue.event}</p>
              <p>
                {active.name} · {new Date(active.lastIssue.time).toLocaleString()} · {active.lastIssue.id}
              </p>
            </>
          ) : (
            <p>No recorded issue</p>
          )}
          <div className="tools">
            <button onClick={() => go('Activity log')}>Activity log</button>
            {active.name === 'Backups' && <button onClick={() => go('Backups')}>Manage backups</button>}
            {active.name.endsWith('reader') && (
              <button onClick={() => go('Tool integrations')}>Manage readers</button>
            )}
          </div>
        </Dialog>
      )}
      <section className="log">
        <div className="bar">
          <h2>
            <Icon name="history" />
            Recent checks
          </h2>
          <span>Last 10 · local time</span>
        </div>
        {last?.checks?.length ? (
          <>
            <div className="columns">
              <span>Request</span>
              <span>Status</span>
              <span>Queued</span>
              <span>Finished</span>
            </div>
            {last.checks.map((row) => (
              <RecordRow key={row.id} row={row} />
            ))}
          </>
        ) : (
          <div className="empty">
            {last?.database === 'online'
              ? 'No checks yet. Run a check to verify the worker.'
              : 'History unavailable'}
          </div>
        )}
      </section>
      <footer>Internal check only · Computes 6 × 7 and stores the result locally.</footer>
    </main>
  )
}

import { useLeave, usePending } from './Unsaved'
import { useEffect, useState } from 'react'
import { api, Dialog, Icon } from './shared'
import './management.css'
type Policy = {
  frequency: string
  destination: string
  weekday: number
  time: string
  zone: string
  keep: number
}
type Disk = { total: number; free: number }
type Run = {
  id: string
  time: string
  destination: string
  trigger: string
  actor: string
  status: string
  size: number
  digest: string | null
  recovered: string | null
  checks: Record<string, number> | null
}
type Overview = {
  revision: number
  policy: Policy
  due: string | null
  system: Disk
  destinations: Record<string, Disk | null>
  warning: number
  database: number
  evidence: number
  reports: number
  archives: number
  temporary: number
  parts: number
  files: string[]
  history: Run[]
}
type Preview = {
  id: string
  token: string
  size: number
  digest: string
  created: string
  destination: string
}
const date = (value: string) => new Date(value).toLocaleString('en-GB')
function size(n: number) {
  const i = Math.min(4, Math.floor(Math.log(Math.max(n, 1)) / Math.log(1024)))
  return Number((n / 1024 ** i).toFixed(1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
}
function Meter({ name, disk, threshold }: { name: string; disk: Disk | null; threshold: number }) {
  const low = disk && (disk.free * 100) / disk.total <= threshold
  return (
    <div className="vaultMeter">
      <strong>{name}</strong>
      {disk ? (
        <>
          <span>
            {size(disk.free)} free of {size(disk.total)}
          </span>
          <progress aria-label={name} value={disk.total - disk.free} max={disk.total} />
          {low && <small className="warning">Below the {threshold}% free space threshold</small>}
        </>
      ) : (
        <p className="warning">Destination unavailable</p>
      )}
    </div>
  )
}

export function Backups({ go }: { go: (page: string, section?: string) => void }) {
  const [panel, set] = useState<Overview>()
  const [policy, edit] = useState<Policy>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [message, tell] = useState('')
  const [preview, show] = useState<Preview>()
  const [confirmed, confirm] = useState(false)
  const [clean, cleaning] = useState(false)
  const [filter, select] = useState('All')
  const [query, search] = useState('')
  async function run(action = 'load', extra: Record<string, unknown> = {}) {
    if (busy) return
    wait(true)
    fail('')
    tell('')
    let success = ''
    try {
      if (action !== 'load') {
        const result = await api<Preview & { database?: string }>(
          'backups',
          { action, revision: panel?.revision, ...extra },
          'POST',
          270000,
        )
        if (action === 'preview') {
          show({ ...result, id: String(extra.id) })
          confirm(false)
          return
        }
        success =
          action === 'restore'
            ? 'Recovered and verified · ' + result.database
            : action === 'configure'
              ? 'Schedule saved.'
              : action === 'create'
                ? 'Backup verified.'
                : 'Temporary files removed.'
      }
      const next = await api<Overview>('backups')
      set(next)
      edit(next.policy)
      tell(success)
    } catch (e) {
      fail(success ? success + ' History unavailable. Reload before continuing.' : (e as Error).message)
      if (action !== 'load')
        try {
          const latest = await api<Overview>('backups')
          set(latest)
          if (action !== 'configure' && latest.revision !== panel?.revision) edit(latest.policy)
        } catch {
          /* Keep the last view until reload. */
        }
    } finally {
      if (action !== 'preview') show(undefined)
      cleaning(false)
      wait(false)
    }
  }
  useEffect(() => {
    void run()
  }, [])
  const dirty = JSON.stringify(policy) !== JSON.stringify(panel?.policy)
  const leave = useLeave()
  usePending(!!panel && dirty, 'Backup policy')
  const rows = panel?.history.filter(
    (r) =>
      (filter === 'All' || [r.trigger, r.status].includes(filter)) &&
      [r.actor, r.time, r.destination, r.digest || '', r.recovered || '']
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  return (
    <div className="inventory management">
      <div className="heading">
        <div>
          <h1>Backup &amp; recovery</h1>
          <p>Local PostgreSQL · Evidence, reports, accounts and settings</p>
        </div>
        <div className="mgButtons">
          <button disabled={busy} onClick={() => leave(() => void run())}>
            <Icon name="refresh-cw" />
            Reload
          </button>
          <button className="primary" disabled={!panel || dirty || busy} onClick={() => run('create')}>
            <Icon name="database" />
            Back up now
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Working… Keep this window open.</p>}
      {message && <p role="status">{message}</p>}
      {policy && panel && (
        <>
          <div className="vaultGrid">
            <section className="ibox">
              <div className="mgBar">
                <h2>Storage overview</h2>
                <button onClick={() => go('Settings', 'storage')}>Alert at {panel.warning}% free</button>
              </div>
              <Meter name="Application volume" disk={panel.system} threshold={panel.warning} />
              <Meter
                name={policy.destination + ' archive volume'}
                disk={panel.destinations[policy.destination]}
                threshold={panel.warning}
              />
              <dl className="mgStats">
                {[
                  ['Database', panel.database],
                  ['Retained archives', panel.archives],
                  ['Evidence', panel.evidence],
                  ['Word files', panel.reports],
                ].map(([name, n]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{size(Number(n))}</dd>
                  </div>
                ))}
              </dl>
              <p>
                Evidence and Word bytes are included in the database. Archives are separate. Free space may
                refer to the same physical disk.
              </p>
              <button disabled={busy || dirty || !panel.parts} onClick={() => cleaning(true)}>
                Review temporary files · {panel.parts} · {size(panel.temporary)}
              </button>
            </section>
            <section className="ibox">
              <div className="mgBar">
                <h2>Backup policy</h2>
                <small>Revision {panel.revision}</small>
              </div>
              <fieldset disabled={busy} className="mgForm">
                <label>
                  Archive destination
                  <select
                    value={policy.destination}
                    onChange={(e) => edit({ ...policy, destination: e.target.value })}
                  >
                    {Object.entries(panel.destinations).map(([name, disk]) => (
                      <option key={name} disabled={!disk} value={name}>
                        {name}
                        {disk ? '' : ' · Not mounted'}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Keep latest backups
                  <input
                    type="number"
                    min="1"
                    max="30"
                    placeholder="5"
                    value={policy.keep || ''}
                    onChange={(e) => edit({ ...policy, keep: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Schedule
                  <select
                    value={policy.frequency}
                    onChange={(e) =>
                      edit({
                        ...policy,
                        frequency: e.target.value,
                        zone:
                          policy.frequency === 'Off'
                            ? Intl.DateTimeFormat().resolvedOptions().timeZone
                            : policy.zone,
                      })
                    }
                  >
                    {['Off', 'Daily', 'Weekly'].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Start time
                  <input
                    type="time"
                    disabled={policy.frequency === 'Off'}
                    value={policy.time}
                    onChange={(e) => edit({ ...policy, time: e.target.value })}
                  />
                </label>
                {policy.frequency === 'Weekly' && (
                  <label>
                    Day
                    <select
                      value={policy.weekday}
                      onChange={(e) => edit({ ...policy, weekday: Number(e.target.value) })}
                    >
                      {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
                        (d, i) => (
                          <option key={d} value={i}>
                            {d}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                )}
              </fieldset>
              <p>
                {policy.zone} ·{' '}
                {dirty
                  ? 'Unsaved policy'
                  : panel.due
                    ? 'Next run in local time · ' + date(panel.due)
                    : 'Manual backups only'}
              </p>
              <p>
                Keep 1–30 verified archives per destination. Older copies expire only after a successful
                backup. Store archives privately.
              </p>
              <div className="mgButtons">
                <button disabled={busy || !dirty} onClick={() => edit(panel.policy)}>
                  Discard changes
                </button>
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !dirty ||
                    !Number.isInteger(policy.keep) ||
                    policy.keep < 1 ||
                    policy.keep > 30 ||
                    !policy.time
                  }
                  onClick={() => run('configure', { policy })}
                >
                  Save policy
                </button>
              </div>
            </section>
          </div>
          <section className="ibox">
            <div className="mgBar">
              <h2>Backup history · {rows?.length}</h2>
              <div className="mgButtons">
                <input
                  type="search"
                  aria-label="Search backups"
                  placeholder="Actor, date, location or hash"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <select aria-label="Filter backups" value={filter} onChange={(e) => select(e.target.value)}>
                  {['All', 'Verified', 'Failed', 'Expired', 'Manual', 'Scheduled'].map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </div>
            </div>
            {!rows?.length && <p>No matching runs. Select Back up now to create a local archive.</p>}
            {rows?.map((row) => (
              <div key={row.id} className="mgRun">
                <div>
                  <strong>{date(row.time)}</strong>
                  <small>
                    {row.actor} · {row.trigger}
                  </small>
                </div>
                <div>
                  <span className={'mgState ' + row.status}>{row.status}</span>
                  <small>
                    {row.destination} · {size(row.size)}
                  </small>
                </div>
                <div>
                  {row.digest ? (
                    <details>
                      <summary>SHA-256</summary>
                      <code>{row.digest}</code>
                    </details>
                  ) : (
                    <small>Check space and destination.</small>
                  )}
                  {row.recovered && (
                    <>
                      <b>{row.recovered}</b>
                      <small>
                        {Object.entries(row.checks || {})
                          .map(([k, v]) => v + ' ' + k)
                          .join(' · ')}
                      </small>
                    </>
                  )}
                </div>
                <button
                  disabled={busy || dirty || row.status !== 'Verified'}
                  onClick={() => run('preview', { id: row.id })}
                >
                  Verify &amp; restore
                </button>
              </div>
            ))}
            <p>
              Latest 100 attempts. Recovery creates a separate database. The running application keeps its
              current data.
            </p>
          </section>
        </>
      )}
      {preview && (
        <Dialog
          title="Restore to a separate database"
          close={() => {
            if (!busy) show(undefined)
          }}
        >
          <p>
            {date(preview.created)} · {preview.destination} · {size(preview.size)}
          </p>
          <strong>Archive verified · SHA-256</strong>
          <p className="mgDigest">{preview.digest}</p>
          <p>
            A new database will be created with sessions cleared and scheduled backups paused. The current
            database stays active. Confirm within five minutes.
          </p>
          <label className="mgCheck">
            <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
            Create an isolated recovery copy
          </label>
          <div className="mgButtons">
            <button disabled={busy} onClick={() => show(undefined)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy || !confirmed}
              onClick={() => run('restore', { id: preview.id, token: preview.token })}
            >
              {busy ? 'Restoring…' : 'Confirm recovery'}
            </button>
          </div>
        </Dialog>
      )}
      {clean && panel && (
        <Dialog title="Review temporary files" close={() => cleaning(false)}>
          <p>
            {panel.parts} incomplete archive files older than 24 hours · {size(panel.temporary)}. Evidence
            and working copies are excluded.
          </p>
          <button disabled={busy} onClick={() => run('cleanup', { files: panel.files })}>
            Clean temporary files
          </button>
        </Dialog>
      )}
    </div>
  )
}

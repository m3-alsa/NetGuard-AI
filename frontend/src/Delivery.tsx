import { useEffect, useState, useRef, type FormEvent } from 'react'
import { api, Dialog, Icon } from './shared'
import './delivery.css'

const stages = ['Ready for delivery', 'Delivered', 'Under correction'] as const
type Stage = (typeof stages)[number]
type Row = {
  id: string
  code: string
  client: string
  name: string
  reviewer: string
  edition: number
  digest: string
  approved: string
  closed: string | null
  status: Stage
}
type Preview = {
  report: Row
  paragraphs: { style: string; text: string }[]
  map: string | null
  events: {
    kind: string
    actor: string
    time: string
    edition: number
    detail: Record<string, string>
    digest: string
  }[]
}
type Action = 'Record delivery' | 'Request correction' | 'Close engagement'
const date = (value: string) => new Date(value).toLocaleString('en-GB')
const path = (id: string) => 'engagements/' + id + '/report'
function localTime() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 23)
}

export function Delivery({ initial, refresh }: { initial: string; refresh: () => Promise<void> }) {
  const [items, set] = useState<Row[]>([])
  const [stage, tab] = useState<Stage>(stages[0])
  const [selected, pick] = useState('')
  const [preview, display] = useState<Preview>()
  const [query, search] = useState('')
  const [action, open] = useState<Action>()
  const [error, fail] = useState('')
  const [manualTime, setManualTime] = useState(false)
  const [busy, wait] = useState(false)
  const [loading, load] = useState(true)
  const seq = useRef(0)
  const active = preview?.report
  async function fetchList(id: string) {
    const request = ++seq.current
    load(true)
    fail('')
    display(undefined)
    try {
      const list = (await api<{ items: Row[] }>('reports')).items
      if (seq.current !== request) return
      set(list)
      const found = list.find((r) => r.id === id)
      if (found) {
        tab(found.status)
        pick(found.id)
      } else pick('')
    } catch (e) {
      if (request === seq.current) {
        set([])
        fail((e as Error).message)
      }
    } finally {
      if (request === seq.current) load(false)
    }
  }
  useEffect(() => {
    void fetchList(initial)
    return () => {
      seq.current++
    }
  }, [initial])
  const rows = items.filter(
    (r) =>
      r.status === stage &&
      [r.code, r.client, r.name, r.reviewer].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const id = rows.find((r) => r.id === selected)?.id || rows[0]?.id
  useEffect(() => {
    if (!id || loading) return
    let live = true
    display(undefined)
    fail('')
    api<Preview>(path(id) + '/preview')
      .then((next) => {
        if (live) display(next)
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
    }
  }, [id, loading])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!active || !action || busy) return
    const values = Object.fromEntries(new FormData(e.currentTarget))
    const payload = { edition: active.edition, digest: active.digest }
    wait(true)
    fail('')
    try {
      if (action === 'Close engagement')
        await api('engagements/' + active.id + '/closure', { ...payload, confirm: true })
      else if (action === 'Record delivery')
        await api(path(active.id) + '/delivery', {
          ...payload,
          ...values,
          delivered: manualTime ? new Date(String(values.delivered)).toISOString() : 'now',
        })
      else await api(path(active.id) + '/request-correction', { ...payload, ...values })
      open(undefined)
      await fetchList(active.id)
      void refresh()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="inventory delivery">
      <div className="heading">
        <div>
          <h1>Reports</h1>
          <p>Approved documents and external delivery records</p>
        </div>
        <button onClick={() => fetchList(id || '')} disabled={loading}>
          <Icon name="refresh-cw" />
          Refresh
        </button>
      </div>
      <div className="tabs">
        {stages.map((s) => (
          <button
            key={s}
            className={stage === s ? 'selected' : ''}
            onClick={() => {
              pick('')
              tab(s)
            }}
          >
            {s} · {items.filter((r) => r.status === s).length}
          </button>
        ))}
      </div>
      {error && !action && <p role="alert">{error}</p>}
      <div className="handoff">
        <section className="ibox">
          <input
            type="search"
            aria-label="Find report"
            placeholder="Client, code or reviewer"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {rows.map((r) => (
            <button
              key={r.id}
              className={'reportRow ' + (id === r.id ? 'selected' : '')}
              onClick={() => pick(r.id)}
            >
              <strong>
                {r.code} · {r.name}
              </strong>
              <span>{r.client}</span>
              <span>
                Report v{r.edition} · {r.closed ? 'Closed' : 'Open'}
              </span>
            </button>
          ))}
          {!rows.length && <p>{loading ? 'Loading…' : 'No matching reports.'}</p>}
        </section>
        {preview && active && active.id === id && (
          <section className="ibox">
            <div className="bar">
              <div>
                <h2>
                  {active.code} · {active.name}
                </h2>
                <p>
                  {active.client} · Report v{active.edition}
                </p>
              </div>
              <a href={'/api/v1/' + path(id) + '/document'}>Download approved Word</a>
            </div>
            <p>
              Approved by {active.reviewer} · {date(active.approved)}
            </p>
            <p>Platform file · SHA-256</p>
            <code>{active.digest}</code>
            {active.closed && <p>Closed · {date(active.closed)} · Assessment locked</p>}
            <div className="controls">
              {active.status === stages[0] && (
                <button
                  className="primary"
                  onClick={() => {
                    setManualTime(false)
                    open('Record delivery')
                  }}
                >
                  Record delivery
                </button>
              )}
              {active.status === stages[1] && !active.closed && (
                <button className="primary" onClick={() => open('Close engagement')}>
                  Close engagement
                </button>
              )}
              {active.status !== stages[2] && (
                <button onClick={() => open('Request correction')}>Request correction</button>
              )}
            </div>
            {active.status === stages[2] && (
              <p className="warning">
                Waiting for the reviewer. Earlier deliveries remain in the timeline.
              </p>
            )}
            <details open={active.status !== stages[0]} key={active.id + active.status}>
              <summary>Timeline · {preview.events.length}</summary>
              {preview.events.map((ev) => (
                <div className="deliveryEvent" key={ev.edition + ev.kind}>
                  <strong>
                    v{ev.edition} · {ev.kind}
                  </strong>
                  <p>
                    {ev.actor} · {date(ev.time)}
                  </p>
                  {Object.entries(ev.detail)
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <p key={k}>
                        {k.charAt(0).toUpperCase() + k.slice(1)} · {k === 'delivered' ? date(v) : v}
                      </p>
                    ))}
                  <code>{ev.digest}</code>
                </div>
              ))}
            </details>
            <details open>
              <summary>Approved content</summary>
              <div className="approvedPaper">
                {preview.paragraphs.map(({ style, text }, i) =>
                  style === 'Map' && preview.map ? (
                    <img
                      key={i}
                      alt="Approved relationship map"
                      src={'data:image/png;base64,' + preview.map}
                    />
                  ) : style === 'Title' || style.startsWith('Heading') ? (
                    <h3 key={i}>{text}</h3>
                  ) : (
                    <p key={i}>{text}</p>
                  ),
                )}
              </div>
            </details>
          </section>
        )}
      </div>
      {action && active && (
        <Dialog
          title={action}
          close={() => {
            if (!busy) {
              open(undefined)
              fail('')
            }
          }}
        >
          <form onSubmit={submit}>
            <p>
              {active.code} · {active.client} · Report v{active.edition}
            </p>
            {action === 'Record delivery' ? (
              <>
                <p>Record an external handoff. This does not send a file or close the engagement.</p>
                <label>
                  Delivery time
                  <select
                    value={manualTime ? 'manual' : 'now'}
                    onChange={(e) => setManualTime(e.target.value === 'manual')}
                  >
                    <option value="now">Now · server time at confirmation</option>
                    <option value="manual">Enter an earlier handoff time</option>
                  </select>
                </label>
                {manualTime && (
                  <label>
                    Delivered at · local time
                    <input
                      type="datetime-local"
                      required
                      name="delivered"
                      step="any"
                      defaultValue={localTime()}
                    />
                  </label>
                )}
                <label>
                  Delivery method
                  <input required placeholder="Secure handover" name="method" maxLength={120} />
                </label>
                <label>
                  Recipient
                  <input required placeholder="Sam Taylor, IT office" name="recipient" maxLength={160} />
                </label>
                <label>
                  Notes
                  <input placeholder="Receipt filed with the project" name="notes" maxLength={500} />
                </label>
              </>
            ) : action === 'Request correction' ? (
              <>
                <p>Request a document update only. The current file stays available until replacement.</p>
                <label>
                  Correction reason
                  <input placeholder="Correct the report title" name="reason" required maxLength={500} />
                </label>
                <label>
                  Details
                  <input placeholder="Page 2, executive summary" name="details" maxLength={500} />
                </label>
              </>
            ) : (
              <p>
                End current assignments and lock the assessment. Only the assigned team at closure retains
                archive access within their roles. This cannot be undone.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            <button disabled={busy} className="primary">
              {action === 'Close engagement'
                ? 'Confirm closure'
                : action === 'Record delivery'
                  ? 'Confirm delivery'
                  : 'Send to reviewer'}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  )
}

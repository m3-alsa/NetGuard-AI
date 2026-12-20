import {useLeave,usePending} from './Unsaved'
import { useEffect, useRef, useState } from 'react'
import { api, Icon } from './shared'
import './console.css'

type Go = (page: string, id?: string) => void
type Group = { label: string; value: number; default: number; min: number; max: number; revision: number }
type Settings = Record<string, Group>
type LogItem = {
  id: string
  time: string
  event: string
  automated: boolean
  actor: string
  engagement: string | null
  code: string
  sensitive: boolean
  detail: Record<string, unknown>
  category: string
  status: string
}
type Operation = {
  summary: string
  tags: string[]
  parameters: { name: string; example?: string }[]
  requestBody?: {
    content: Record<string, { schema: { required?: string[]; properties?: Record<string, unknown> } }>
  }
  responses: Record<string, { description: string }>
  'x-access': string
  description?: string
  'x-example': string
  'x-try': boolean
}
type Description = { paths: Record<string, Record<string, Operation>> }

export function SettingsPanel({ go,initial }: { go: Go; initial?:string }) {
  const [groups, set] = useState<Settings>({})
  const [key, select] = useState(initial==='storage'?'storage':'sessions')
  const [value, edit] = useState('')
  const [error, fail] = useState('')
  const [status, tell] = useState('')
  const [busy, wait] = useState(false)
  const group = groups[key]
  const leave=useLeave()
  usePending(!!group&&value!==String(group.value),'System settings')
  function choose(k: string, all = groups) {
    select(k)
    edit(String(all[k].value))
    fail('')
    tell('')
  }
  async function load() {
    try {
      const all = await api<Settings>('settings')
      set(all)
      choose(key, all)
    } catch (e) {
      fail((e as Error).message)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  async function save() {
    wait(true)
    fail('')
    tell('')
    try {
      const all = await api<Settings>(
        'settings/' + key,
        { revision: group.revision, value: Number(value) },
        'PUT',
      )
      set(all)
      choose(key, all)
      tell('Settings saved.')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="platform">
      <div className="heading">
        <div>
          <h1>System settings</h1>
          <p>Local installation</p>
        </div>
        <button aria-label="Open service health" onClick={() => go('Service health')}>
          <Icon name="activity" />
          Service health
        </button>
      </div>
      <div className="tabs">
        {Object.keys(groups)
          .sort()
          .map((k) => (
            <button
              key={k}
              disabled={busy}
              className={key === k ? 'selected' : ''}
              onClick={() => k!==key&&leave(()=>choose(k))}
            >
              {k === 'sessions' ? 'Sessions' : 'Storage'}
            </button>
          ))}
      </div>
      {error && (
        <p role="alert">
          {error} <button onClick={()=>leave(load)}>Reload settings</button>
        </p>
      )}
      {group && (
        <section className="ibox">
          <h2>{group.label}</h2>
          <p>
            {key === 'sessions'
              ? 'Applies to new sign-ins and password changes.'
              : 'Alert managers when free space on the application volume reaches this threshold.'}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <label>
              Value ({group.min}–{group.max})
              <input
                required
                placeholder={String(group.min)} type="number"
                min={group.min}
                max={group.max}
                value={value}
                onChange={(e) => {
                  edit(e.target.value)
                  tell('')
                }}
              />
            </label>
            {value && Number(value) !== group.value && (
              <p>
                Pending change · {group.value} → {value}
              </p>
            )}
            <div className="actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  edit(String(group.default))
                  tell('')
                }}
              >
                Preview default ({group.default})
              </button>
              <button type="button" disabled={busy} onClick={() => choose(key)}>
                Cancel
              </button>
              <button className="primary" disabled={busy || !value || Number(value) === group.value}>
                Save group
              </button>
            </div>
            {status && <p role="status">{status}</p>}
          </form>
        </section>
      )}
    </div>
  )
}

export function Audit({ go }: { go: Go }) {
  const [rows, set] = useState<LogItem[]>([])
  const [tab, select] = useState('Audit')
  const [paused, pause] = useState(false)
  const [query, search] = useState('')
  const [actor, who] = useState('')
  const [code, job] = useState('')
  const [day, date] = useState('')
  const [status, filter] = useState('')
  const [sensitive, restrict] = useState(false)
  const [error, fail] = useState('')
  const [exportError, problem] = useState('')
  useEffect(() => {
    if (paused) return
    let active = true
    async function load() {
      try {
        const data = await api<{ items: LogItem[] }>('audit')
        if (active) {
          set(data.items)
          fail('')
        }
      } catch (e) {
        if (active) fail((e as Error).message)
      }
    }
    void load()
    const timer = window.setInterval(load, 10000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [paused])
  const matches = (text: string, q: string) => text.toLowerCase().includes(q.trim().toLowerCase())
  const filtered = rows.filter(
    (r) =>
      (!sensitive || r.sensitive) &&
      matches(r.actor, actor) &&
      matches(r.code, code) &&
      matches(r.event, query) &&
      (!status || r.status === status) &&
      (!day || new Date(r.time).toLocaleDateString('sv-SE') === day),
  )
  const visible = filtered.filter((r) => r.category === tab)
  async function download() {
    problem('')
    try {
      const response = await fetch('/api/v1/audit/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: visible.map((r) => r.id) }),
      })
      if (!response.ok) throw Error('Export failed. Refresh the activity list.')
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await response.blob())
      link.download = 'activity.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 5000)
    } catch (e) {
      problem((e as Error).message)
    }
  }
  return (
    <div className="platform">
      <div className="heading">
        <div>
          <h1>Activity log</h1>
          <p>
            {filtered.length} events · {filtered.filter((r) => r.category === 'Errors').length} errors
          </p>
        </div>
        <div className="actions">
          <button aria-label="Open service health" onClick={() => go('Service health')}>
            Service health
          </button>
          <button onClick={() => pause(!paused)}>{paused ? 'Resume updates' : 'Pause updates'}</button>
          <button className="primary" disabled={!visible.length} onClick={download}>
            Export CSV
          </button>
        </div>
      </div>
      <div className="tabs">
        {['Audit', 'System', 'Background', 'Errors'].map((t) => (
          <button key={t} className={t === tab ? 'selected' : ''} onClick={() => select(t)}>
            {t} · {filtered.filter((r) => r.category === t).length}
          </button>
        ))}
      </div>
      <section className="ibox">
        <div className="logFilters">
          <label>
            Employee
            <input placeholder="Sam Taylor" value={actor} onChange={(e) => who(e.target.value)} />
          </label>
          <label>
            Engagement code
            <input placeholder="E0001" value={code} onChange={(e) => job(e.target.value)} />
          </label>
          <label>
            Event type
            <input placeholder="Session hours" value={query} onChange={(e) => search(e.target.value)} />
          </label>
          <label>
            Local date
            <input type="date" value={day} onChange={(e) => date(e.target.value)} />
          </label>
          <label>
            Status
            <select value={status} onChange={(e) => filter(e.target.value)}>
              <option value="">All</option>
              <option>Recorded</option>
              <option>Failed</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={sensitive} onChange={(e) => restrict(e.target.checked)} />
            Sensitive only
          </label>
        </div>
        {(error || exportError) && <p role="alert">{error || exportError}</p>}
        {!visible.length && <p>No matching events.</p>}
        {visible.map((r) => (
          <details key={r.id}>
            <summary>
              <span>
                {r.event} {r.sensitive ? ' · Sensitive' : ''}
              </span>
              <span>
                {r.actor} {r.code}
              </span>
              <time>{new Date(r.time).toLocaleString()}</time>
            </summary>
            <p>
              {r.id} · {r.status} · {r.automated ? 'Automated' : 'Employee'}
            </p>
            {Object.entries(r.detail).map(([k, v]) => (
              <p key={k}>
                {k} · {String(v ?? '—')}
              </p>
            ))}
            {r.engagement && (
              <button onClick={() => go('Engagements', r.engagement!)}>Open engagement</button>
            )}
          </details>
        ))}
      </section>
    </div>
  )
}

const allowedReads = [
  '/health',
  '/settings',
  '/reports',
  '/clients',
  '/engagements',
  '/knowledge',
  '/notifications',
]
export function Explorer({ go }: { go: Go }) {
  const [doc, set] = useState<Description>()
  const [error, fail] = useState('')
  const [key, choose] = useState('GET /health')
  const [result, show] = useState('')
  const request = useRef(0)
  const [query, search] = useState('')
  useEffect(() => {
    api<Description>('openapi.json')
      .then(set)
      .catch((e) => fail(e.message))
  }, [])
  const ops = Object.entries(doc?.paths || {}).flatMap(([path, methods]) =>
    Object.values(methods).map((op) => ({ ...op, path })),
  )
  const active = ops.find((op) => op.summary === key)
  const schema = active?.requestBody?.content['application/json']?.schema
  const canRead =
    active?.['x-try'] && allowedReads.includes(active.path) && active.summary.startsWith('GET ')
  async function run() {
    if (!canRead || !active) return
    const ticket = ++request.current
    show('Loading…')
    try {
      const data = await api(active.path.slice(1))
      if (ticket === request.current) show(JSON.stringify(data, null, 2))
    } catch (e) {
      if (ticket === request.current) show((e as Error).message)
    }
  }
  return (
    <div className="platform">
      <div className="heading">
        <div>
          <h1>API Explorer</h1>
          <p>Local API · v1 · {ops.length} operations</p>
        </div>
        <div className="actions">
          <button aria-label="Open service health" onClick={() => go('Service health')}>
            Service health
          </button>
          <a download="netguard-openapi.json" href="/api/v1/openapi.json">
            Export OpenAPI
          </a>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="apiGrid">
        <section className="ibox">
          <input
            type="search"
            aria-label="Filter operations"
            placeholder="Find a module or path"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="ops">
            {[...new Set(ops.map((op) => op.tags[0]))].sort().map((module) => {
              const matches = ops.filter(
                (op) =>
                  op.tags[0] === module &&
                  (module + ' ' + op.summary).toLowerCase().includes(query.toLowerCase()),
              )
              return matches.length ? (
                <div key={module}>
                  <h3>{module}</h3>
                  {matches.map((op) => (
                    <button
                      className={key === op.summary ? 'selected' : ''}
                      key={op.summary}
                      onClick={() => {
                        request.current++
                        choose(op.summary)
                        show('')
                      }}
                    >
                      {op.summary}
                    </button>
                  ))}
                </div>
              ) : null
            })}
          </div>
        </section>
        {active && (
          <section className="ibox" key={key}>
            <h2>{key}</h2>
            <p>
              {active['x-access']} · {canRead ? 'Read available' : 'Documentation only'}
            </p>
            <h3>Request</h3>
            <code>{active['x-example']}</code>
            {active.description && <p>{active.description}</p>}
            {active.parameters.map((p) => (
              <p key={p.name}>
                {p.name} · required · {p.example}
              </p>
            ))}
            {schema && (
              <>
                <p>Required fields · {schema.required?.join(', ') || 'Depends on action'}</p>
                <pre>{JSON.stringify(schema.properties, null, 2)}</pre>
              </>
            )}
            <h3>Response</h3>
            <p>{active.responses['2XX'].description}</p>
            <details>
              <summary>Errors</summary>
              {Object.entries(active.responses)
                .filter(([k]) => k !== '2XX')
                .map(([k, v]) => (
                  <p key={k}>
                    {k} · {v.description}
                  </p>
                ))}
            </details>
            {canRead && (
              <button className="primary" onClick={run}>
                Run local GET
              </button>
            )}
            {result && <pre role="status">{result}</pre>}
          </section>
        )}
      </div>
    </div>
  )
}

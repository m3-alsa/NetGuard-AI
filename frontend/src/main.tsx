import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { summary, type Health, type Check } from './status'
import './style.css'

function Icon({name}: {name: string}) {
  return <i aria-hidden="true" style={{maskImage:'url(/assets/'+name+'.svg)'}}/>
}

const time = (stamp: string) => new Date(stamp).toLocaleTimeString('en-GB')
function RecordRow({row}: {row: Check}) {
  return <details>
    <summary>
      <code>{row.id.slice(0,8)}</code>
      <span className={row.completed ? 'good' : 'warn'}><Icon name={row.completed ? 'check' : 'clock'}/>{row.status}</span>
      <code>{time(row.created)}</code>
      <code>{row.completed ? time(row.completed) : '—'}</code>
      <Icon name="chevron-down"/>
    </summary>
    <div className="detail">Request ID <code>{row.id}</code>
      <p>{new Date(row.created).toLocaleDateString('en-GB')} · {row.completed ? 'Worker result: 6 × 7 = '+row.result : 'Waiting for a worker'}</p>
    </div>
  </details>
}

function App(){
  const [light, setLight] = useState(localStorage.theme === 'light')
  const [data, setData] = useState<Health | null | undefined>()
  const [stamp, setStamp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const retry = useRef<string | null>(null)
  const sequence = useRef(0)

  async function refresh(){
    const id = ++sequence.current
    let next: Health | null = null
    try {
      const response = await fetch('/api/v1/health',{ signal: AbortSignal.timeout(5000) })
      const body = await response.json()
      if (response.ok || body.code === 'DB_UNAVAILABLE') next = body
    } catch { /* An offline API must not appear healthy. */ }
    if (sequence.current !== id) return
    setData(next)
    setStamp(time(new Date().toISOString()))
  }

  useEffect(()=>{
    void refresh()
    const timer = window.setInterval(refresh, 6000)
    return () => clearInterval(timer)
  },[])

  async function run(){
    setBusy(true)
    setError('')
    try {
      retry.current ??= crypto.randomUUID()
      const res = await fetch('/api/v1/checks', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:retry.current}), signal:AbortSignal.timeout(5000)
      })
      if (!res.ok) throw Error()
      retry.current = null
      await refresh()
      window.setTimeout(refresh, 2300)
    } catch {
      setError('Could not confirm submission. Retry safely with the same request ID.')
    } finally {setBusy(false)}
  }

  const status = data === undefined ? 'Connecting…' : summary(data)
  const ok = data?.database === 'online' && data.worker === 'online'
  const nodes = [
    ['monitor','Interface','React','online'],
    ['server','API','Flask',data === undefined ? 'waiting' : data ? 'online' : 'offline'],
    ['database','Database','PostgreSQL',data?.database ?? 'unknown'],
    ['cpu','Worker','Python',data?.worker ?? 'unknown']
  ]
  return <div className={light ? 'page light' : 'page'}>
    <header><nav>
      <b><Icon name="shield-check"/>NetGuard <em>AI</em></b>
      <span className="divider"/> <span className="crumb">Developer console</span>
      <small>LOCAL DEV</small>
      <button aria-label="Switch theme" onClick={()=>{localStorage.theme=light?'dark':'light';setLight(!light)}}><Icon name={light?'moon':'sun'}/></button>
    </nav></header>
    <main>
      <div className="heading"><div><h1>Service health</h1>
        <p>Check the local application and its background worker.</p></div>
        <button className="primary" onClick={run} disabled={busy || !ok}><Icon name="play"/>{busy?'Submitting…':error?'Retry check':'Run check'}</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <section className="panel">
        <div className="bar"><strong role="status" className={ok?'good':'warn'}><span className="dot"/>{status}</strong>
          <button onClick={refresh} aria-label="Refresh status"><Icon name="rotate-cw"/> {stamp || 'Refresh'}</button></div>
        <div className="nodes">
          {nodes.map(([icon,name,tech,state])=><article key={name}>
            <div className="symbol"><Icon name={icon}/></div>
            <h2>{name}</h2><p>{tech}</p>
            <span className={'state '+(state==='online' ? 'good':'warn')}>{state}</span>
          </article>)}
        </div>
        <div className="foot"><Icon name="activity"/>Last worker heartbeat <code>{data?.seen ? time(data.seen) : '—'}</code></div>
      </section>
      <section className="log">
        <div className="bar"><h2><Icon name="history"/>Recent checks</h2><span>Last 10 · local time</span></div>
        {data?.checks?.length ? <>
          <div className="columns"><span>Request</span><span>Status</span><span>Queued</span><span>Finished</span></div>
          {data.checks.map(row=><RecordRow key={row.id} row={row}/>)}
        </> : <div className="empty">{data?.database==='online' ? 'No checks yet. Run a check to verify the worker.':'History unavailable'}</div>}
      </section>
      <footer>Internal check only · Computes 6 × 7 and stores the result locally.</footer>
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)

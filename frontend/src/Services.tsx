import { useEffect, useRef, useState } from 'react'
import { Icon } from './shared'
import { summary, type Health, type Check } from './status'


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

export function Services(){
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
      if (response.status===401 || response.status===403) window.dispatchEvent(new Event('expired'))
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
  return <main>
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
      {data?.components&&<section className="platform ibox readings">
       <div className="bar"><h2>Component details</h2><span>{data.checked&&time(data.checked)}</span></div>
       <p>API environment · CPU {data.cpu==null?'Unknown':data.cpu+'%'} · Memory {data.memory==null?'Unknown':data.memory+'%'}</p>
       <p>Application volume · {data.disk?((data.disk.free/2**30).toFixed(1)+' GiB free of '+(data.disk.total/2**30).toFixed(1)+' GiB · Alert at '+data.disk.warning+'%'):'Unknown'} · Database {data.dbBytes==null?'Unknown':(data.dbBytes/2**20).toFixed(1)+' MiB'}</p>
       {data.components.map(c=><details key={c.name}><summary><span>{c.name}</span><span>{c.optional?'Optional':'Core'}</span><span>{c.status}</span></summary>
       <p>Version · {c.version}</p><p>{c.reason}</p></details>)}
      </section>}
      <section className="log">
        <div className="bar"><h2><Icon name="history"/>Recent checks</h2><span>Last 10 · local time</span></div>
        {data?.checks?.length ? <>
          <div className="columns"><span>Request</span><span>Status</span><span>Queued</span><span>Finished</span></div>
          {data.checks.map(row=><RecordRow key={row.id} row={row}/>)}
        </> : <div className="empty">{data?.database==='online' ? 'No checks yet. Run a check to verify the worker.':'History unavailable'}</div>}
      </section>
      <footer>Internal check only · Computes 6 × 7 and stores the result locally.</footer>
    </main>
}

import { useState, type FormEvent } from 'react'
import { api, Dialog, Icon, type Account } from './shared'
import './registry.css'
import {ScopeReview} from './ScopeReview'

export type Client = Record<string, string>
export type Engagement = {
  assignmentId?: string
  dictionary?:string|null
  closedAt?:string|null
  finalNames?:Record<string,string>
  deliveryStatus?:string
  reportReady?:boolean
  draft?:{accepted:boolean;approved:boolean;number:number;returned:boolean;notes:number}|null
  id: string
  code: string
  organization: string
  client: string
  name: string
  status: string
  permission: string
  version: number
  step: number
  pdf: boolean
  events: { event: string; by: string; time: string }[]
  start: string
  end: string
  scope: string
  exclusions: string
  analyst: string
  reviewer: string
  reference: string
  contractStart: string
  contractEnd: string
  description: string
  notes: string
}
import type { Queue } from './Operations'
type Props = {
  initial:string
  queue?:Queue
  reports:(id:string)=>void
  drafts:(id:string)=>void
  assets:(id:string)=>void
  evidence:(id:string)=>void
  openTasks:(id:string,tid:string)=>void
  clientPage: boolean
  manager: boolean
  jobs: Engagement[]
  clients: Client[]
  accounts: Account[]
  refresh: () => Promise<void>
}
const clientLabels: Client = {
  name: 'Organization',
  sector: 'Sector',
  address: 'Address',
  contact: 'Contact details',
  representative: 'Representative',
  position: 'Position',
  phone: 'Phone',
  email: 'Email',
  notes: 'Notes',
}
const clientExamples:Client={name:'Northwind University',sector:'Education',address:'12 Library Street',contact:'IT office · Weekdays',representative:'Sam Taylor',position:'IT coordinator',phone:'+1 202 555 0142',email:'it@example.org',notes:'Contact before the review'}
const examples:Client={name:'Campus infrastructure review',reference:'AUTH-2026-014',description:'Annual review of campus services',notes:'Written authorization on file',scope:'10.10.0.0/24',exclusions:'10.10.0.250'}
const steps = ['Client', 'Contract', 'Scope', 'Team', 'Review']
const roles = ['analyst', 'reviewer'] as const
function local(t: string) {
  if (!t) return ''
  const d = new Date(t)
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
function date(t: string) {
  return t ? new Date(t).toLocaleString('en-GB') : '—'
}

export function Registry({ initial,reports,drafts,assets,evidence,queue,openTasks,clientPage, manager, jobs, clients, accounts, refresh }: Props) {
  const [query, search] = useState('')
  const [filter, setFilter] = useState(initial==='Active'?'Active':'All')
  const [selected, pick] = useState(initial==='All'||initial==='Active'?'':initial)
  const [profile, open] = useState('')
  const [tab, view] = useState('Overview')
  const [adding, add] = useState(false)
  const [draft, edit] = useState<Partial<Engagement> | null>(null)
  const [verified,verify]=useState('')
  const reviewed=!!draft&&verified===JSON.stringify([draft.scope||'',draft.exclusions||''])
  const [step, move] = useState(0)
  const [file, attach] = useState<File>()
  const [role, choose] = useState<(typeof roles)[number]>('analyst')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const client = clients.find((c) => c.id === profile)
  const item = jobs.find((j) => j.id === selected && j.status !== 'Draft')
  const available = clients.filter((c) => !c.archived)
  const matches = (...values: string[]) =>
    values.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const [employee, setEmployee] = useState('')
  const [from, setFrom] = useState('')
  const [through, setThrough] = useState('')
  function archiveMatch(j: Engagement) {
    if (filter !== 'Closed') return true
    if (!j.closedAt) return false
    const day = new Date(j.closedAt).toLocaleDateString('sv-SE')
    return (!from || day >= from) && (!through || day <= through) &&
      Object.values(j.finalNames || {}).join(' ').toLowerCase().includes(employee.trim().toLowerCase())
  }
  const rows = jobs.filter(
    (j) => (filter === 'All' || j.status === filter) && archiveMatch(j) && matches(j.code, j.organization, j.name),
  )
  const people = clients.filter(
    (c) =>
      (filter === 'All' || filter === (c.archived ? 'Archived' : 'Active')) &&
      matches(c.name, c.sector, c.contact),
  )
  const active = jobs.filter((j) => j.status === 'Active')
  const name = (id?: string) => accounts.find((a) => a.id === id)?.name || 'Unassigned'
  const options = (r: string, except?: string) =>
    accounts
      .filter((a) => a.active && a.role === r && a.id !== except)
      .map((a) => (
        <option key={a.id} value={a.id}>
          {a.name} · {a.employee} ({active.filter((j) => j.analyst === a.id || j.reviewer === a.id).length}{' '}
          active)
        </option>
      ))
  function close() {
    if (!busy || selected) {
      pick('')
      open('')
      edit(null)
      add(false)
      fail('')
      attach(undefined)
    }
  }
  function begin(cid: string, j?: Engagement) {
    close()
    edit(j ? { ...j, start: local(j.start), end: local(j.end) } : { client: cid })
    move(j?.step || 0)
  }
  function inspect(j: Engagement) {
    if (j.status === 'Draft') begin(j.client, j)
    else {
      open('')
      pick(j.id)
      choose('analyst')
      fail('')
    }
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return
    wait(true)
    fail('')
    try {
      await fn()
      await refresh()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  function createClient(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const values = Object.fromEntries(new FormData(e.currentTarget))
    void run(async () => {
      const result = await api<{ id: string }>('clients', values)
      if (draft) edit({ ...draft, client: result.id })
      else {
        open(result.id)
        view('Overview')
      }
      add(false)
    })
  }
  function jump(next:number){
    if(!draft)return
    fail('')
    if(next>step){
      if(!draft.client||!draft.name?.trim()){move(0);fail('Choose a client and enter the engagement name.');return}
      if(next>1){
        if(!draft.reference?.trim()||!draft.start||!draft.end){move(1);fail('Enter a contract reference and both authorization times.');return}
        if(!(new Date(draft.start)<new Date(draft.end))){move(1);fail('Authorization must end after it starts.');return}
        if(draft.contractStart&&draft.contractEnd&&draft.contractStart>draft.contractEnd){move(1);fail('Check the contract dates.');return}
      }
      if(next>2&&!reviewed){move(2);fail('Review the scope and any exclusions.');return}
      if(next>3&&(!draft.analyst||!draft.reviewer)){move(3);fail('Select the analyst and reviewer.');return}
    }
    move(next)
  }
  function save(approve: boolean) {
    if (!draft) return
    void run(async () => {
      const data: Partial<Engagement> = { client: draft.client, step, version: draft.version }
      for (const key of [
        'name',
        'reference',
        'contractStart',
        'contractEnd',
        'notes',
        'description',
        'scope',
        'exclusions',
        'analyst',
        'reviewer',
      ] as const)
        data[key] = draft[key] || ''
      for (const k of ['start', 'end'] as const) data[k] = draft[k] ? new Date(draft[k]!).toISOString() : ''
      let id = draft.id,
        version = draft.version || 1
      if (!id || file || !approve) {
        const res = await api<{ id: string }>(id ? 'engagements/' + id + '/draft' : 'engagements', data)
        if (id) version++
        id = res.id
        edit({ ...draft, id, version })
        if (file) {
          const resp = await fetch('/api/v1/engagements/' + id + '/contract.pdf', {
            method: 'PUT',
            body: file,
            headers: { 'Content-Type': 'application/pdf', 'If-Match': String(version) },
          })
          if (!resp.ok) throw Error('Draft saved. Check PDF format and size (5 MB max).')
          version++
          attach(undefined)
          edit({ ...draft, id, version, pdf: true })
        }
      }
      if (approve) await api('engagements/' + id + '/approve', { ...data, version })
      edit(null)
      search('')
      setFilter('All')
      if (approve) pick(id)
    })
  }
  function reassign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const change = Object.fromEntries(new FormData(e.currentTarget))
    void run(async () => {
      await api('engagements/' + item!.id + '/assign', { ...change, role, version: item!.version })
      pick('')
    })
  }
  function field(k: keyof Engagement, title: string, type = 'text') {
    const props = {
      value: String(draft?.[k] || ''),
      placeholder:examples[k],
      onChange: (e: { target: { value: string } }) => edit({ ...draft, [k]: e.target.value }),
    }
    return (
      <label>
        {title}
        {type === 'area' ? (
          <textarea rows={4} maxLength={8000} {...props} />
        ) : (
          <input maxLength={500} type={type} {...props} />
        )}
      </label>
    )
  }
  function summary(j: Partial<Engagement>) {
    return (
      <dl>
        {Object.entries({
          Client: clients.find((c) => c.id === j.client)?.name || j.organization,
          Engagement: j.name,
          ...(manager
            ? {
                'Contract reference': j.reference,
                'Contract dates': [j.contractStart, j.contractEnd].filter(Boolean).join(' – '),
                Description: j.description,
                Notes: j.notes,
              }
            : {}),
          'Authorized from': date(j.start || ''),
          'Authorized until': date(j.end || ''),
          Scope: j.scope,
          Exclusions: j.exclusions || 'None',
          ...(manager
            ? {
                Analyst: j.finalNames?.analyst || name(j.analyst),
                Reviewer: j.finalNames?.reviewer || name(j.reviewer),
                Attachment: file?.name || (j.pdf ? 'Contract PDF' : 'None'),
              }
            : {}),
        }).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v || '—'}</dd>
          </div>
        ))}
      </dl>
    )
  }
  const alert = error && <p role="alert">{error}</p>
  const related = jobs.filter((j) => j.client === profile)
  const tabs = clientPage
    ? ['All', 'Active', 'Archived']
    : manager
      ? ['All', 'Draft', 'Active', 'Closed']
      : ['All', 'Active', 'Closed']
  return (
    <div className="registry">
      <div className="heading">
        <div>
          <h1>{clientPage ? 'Clients' : manager ? 'Engagements' : 'Assigned engagements'}</h1>
          <p>
            {clientPage
              ? people.length +
                ' clients · ' +
                jobs.filter((j) => people.some((c) => c.id === j.client)).length +
                ' engagements'
              : rows.length +
                ' engagements · ' +
                rows.filter((j) => j.permission === 'Valid').length +
                ' currently authorized'}
          </p>
        </div>
        <div className="tools">
          <button onClick={refresh}>
            <Icon name="refresh-cw" />
            Refresh
          </button>
          {manager && (
            <button className="primary" onClick={() => (clientPage ? add(true) : begin(''))}>
              {clientPage ? 'New client' : 'New engagement'}
            </button>
          )}
        </div>
      </div>
      <div className="filters">
        {tabs.map((t) => (
          <button key={t} className={filter === t ? 'selected' : ''} onClick={() => setFilter(t)}>
            {t}
          </button>
        ))}
      </div>
      {filter === 'Closed' && <div className="archiveFilters">
        <label>Archive employee<input type="search" placeholder="Sam Taylor" value={employee} onChange={e=>setEmployee(e.target.value)}/></label>
        <label>Closed from<input type="date" max={through} value={from} onChange={e=>setFrom(e.target.value)}/></label>
        <label>Closed through<input type="date" min={from} value={through} onChange={e=>setThrough(e.target.value)}/></label>
      </div>}
      <section className="staff">
        <div className="bar">
          <input
            aria-label="Search"
            type="search"
            value={query}
            placeholder={clientPage ? 'Search clients' : 'Search by name, client or code'}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                {(clientPage
                  ? ['Organization', 'Sector', 'Contact', 'Engagements', 'Status']
                  : ['Engagement', 'Client', 'Status', 'Authorization', 'Until (local)']
                ).map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {clientPage
                ? people.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <button
                          onClick={() => {
                            open(c.id)
                            view('Overview')
                          }}
                        >
                          {c.name}
                        </button>
                      </td>
                      <td>{c.sector || '—'}</td>
                      <td>{c.contact || '—'}</td>
                      <td>{jobs.filter((j) => j.client === c.id).length}</td>
                      <td>{c.archived ? 'Archived' : 'Active'}</td>
                    </tr>
                  ))
                : rows.map((j) => (
                    <tr key={j.id}>
                      <td>
                        <button onClick={() => inspect(j)}>
                          {j.code} · {j.name || 'Untitled'}
                        </button>
                      </td>
                      <td>{j.organization}</td>
                      <td>{j.status}</td>
                      <td>
                        <span className={'permit ' + j.permission}>{j.permission}</span>
                      </td>
                      <td>{date(j.end)}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
        {!(clientPage ? people : rows).length && (
          <p className="empty">No matching {clientPage ? 'clients' : 'engagements'}.</p>
        )}
      </section>
      {adding ? (
        <Dialog
          title="New client"
          close={() => {
            if (!busy) {
              add(false)
              fail('')
            }
          }}
        >
          <form onSubmit={createClient}>
            {Object.entries(clientLabels).map(([k, v]) => (
              <label key={k}>
                {v}
                <input
                  name={k}
                  placeholder={clientExamples[k]}
                  pattern={k==='phone'?String.raw`(?=.*[0-9])[0-9+\(\). #x\-]{3,40}`:k==='email'?'.+@.+[.].+':undefined}
                  required={k === 'name'}
                  type={k === 'email' ? 'email' : 'text'}
                  maxLength={500}
                />
              </label>
            ))}
            {alert}
            <button disabled={busy} className="primary">
              Save client
            </button>
          </form>
        </Dialog>
      ) : client ? (
        <Dialog title={client.name} close={close}>
          <div className="tabs">
            {['Overview', 'Engagements', 'Reports', 'History'].map((t) => (
              <button key={t} className={tab === t ? 'selected' : ''} onClick={() => view(t)}>
                {t}
              </button>
            ))}
          </div>
          {tab === 'Overview' ? (
            <dl>
              {Object.entries(clientLabels).map(([k, v]) => (
                <div key={k}>
                  <dt>{v}</dt>
                  <dd>{client[k] || '—'}</dd>
                </div>
              ))}
            </dl>
          ) : tab === 'Engagements' ? (
            related.map((j) => (
              <button key={j.id} onClick={() => inspect(j)}>
                {j.code} · {j.name || j.status}
              </button>
            ))
          ) : tab === 'Reports' ? (
            related.some(j=>j.reportReady) ? related.filter(j=>j.reportReady).map(j=>
              <button key={j.id} className="item" onClick={()=>reports(j.id)}>{j.code} · {j.name} · {j.deliveryStatus}</button>
            ) : <p>No approved reports.</p>
          ) : (
            <>
              <p>Created · {date(client.created)}</p>
              {client.archived && <p>Archived · {date(client.archived)}</p>}
            </>
          )}
          {alert}
          {!client.archived && (
            <div className="actions">
              <button onClick={() => begin(client.id)}>New engagement</button>
              <button
                disabled={busy}
                onClick={() => {
                  if (confirm('Archive this client? New engagements will be blocked.'))
                    void run(async () => {
                      await api('clients/' + client.id + '/archive', {})
                      open('')
                    })
                }}
              >
                Archive client
              </button>
            </div>
          )}
        </Dialog>
      ) : draft ? (
        <Dialog title={draft.code || 'New engagement'} close={close}>
          <div className="steps">
            {steps.map((s, i) => (
              <button
                key={s}
                disabled={busy}
                className={i === step ? 'selected' : ''}
                onClick={() => jump(i)}
              >
                {i + 1} {s}
              </button>
            ))}
          </div>
          <fieldset disabled={busy}>
            {step === 0 ? (
              <>
                <label>
                  Client
                  <select
                    value={draft.client}
                    onChange={(e) => edit({ ...draft, client: e.target.value, pdf: false })}
                  >
                    <option value="">Select client</option>
                    {available.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button onClick={() => add(true)}>+ New client</button>
                {field('name', 'Engagement name')}
              </>
            ) : step === 1 ? (
              <>
                {field('reference', 'Contract reference')}
                {field('description', 'Description')}
                {field('notes', 'Contract notes')}
                <div className="dates">
                  {field('contractStart', 'Contract start', 'date')}
                  {field('contractEnd', 'Contract end', 'date')}
                </div>
                <h3>Authorization · local time</h3>
                <div className="dates">
                  {field('start', 'Starts at', 'datetime-local')}
                  {field('end', 'Ends at', 'datetime-local')}
                </div>
                <label>
                  Optional PDF · up to 5 MB {file?.name || (draft.pdf ? '· Attached' : '')}
                  <input
                    type="file"
                    accept="application/pdf"
                    onChange={e=>{const doc=e.target.files?.[0];fail('')
                    if(doc&&(!/\.pdf$/i.test(doc.name)||doc.size>5*1024*1024||!doc.size)){attach(undefined);e.target.value='';fail('Choose a nonempty PDF up to 5 MiB.');return}
                    attach(doc)}}
                  />
                </label>
              </>
            ) : step === 2 ? (
              <>
                <p>One address or CIDR per line. For 10.10.0.1/24, the full network is 10.10.0.0/24. Exclusions always take priority.</p>
                {field('scope', 'Included scope', 'area')}
                {field('exclusions', 'Exclusions', 'area')}
                <ScopeReview scope={draft.scope||''} exclusions={draft.exclusions||''} ready={verify} apply={values=>edit({...draft,...values})}/>
              </>
            ) : step === 3 ? (
              roles.map((r) => (
                <label key={r} className="cap">
                  {r}
                  <select value={draft[r] || ''} onChange={(e) => edit({ ...draft, [r]: e.target.value })}>
                    <option value="">Select {r}</option>
                    {options(r)}
                  </select>
                </label>
              ))
            ) : (
              <>
                <p>Approval locks the scope and authorization period.</p>
                {summary(draft)}
              </>
            )}
            {alert}
            <div className="actions">
              <button disabled={!draft.client} onClick={() => save(false)}>
                Save draft
              </button>
              {step > 0 && <button onClick={() => jump(step - 1)}>Back</button>}
              <button disabled={step===2&&!reviewed} className="primary" onClick={() => (step === 4 ? save(true) : jump(step + 1))}>
                {step === 4 ? 'Approve' : 'Next'}
              </button>
            </div>
          </fieldset>
        </Dialog>
      ) : (
        item && (
          <Dialog title={item.code + ' · ' + item.name} close={close}>
            <p>
              {item.status} · Authorization {item.permission} · Dictionary {item.dictionary}
            </p>
            {item.closedAt && <p>Closed · {date(item.closedAt)} · {Object.values(item.finalNames || {}).join(' · ')}</p>}
            {queue&&item.status==='Active'&&<section><div className="bar"><h3>My tasks</h3><div className="tools"><button onClick={()=>openTasks(item.id,'')}>Open workspace</button><button className="primary" disabled={item.permission!=='Valid'} onClick={()=>openTasks('new:'+item.id,'')}>New task</button></div></div>
            {queue.items.filter(t=>t.engagement===item.id).map(t=><button key={t.id} className="item" onClick={()=>openTasks(item.id,t.id)}>T{t.number} · {t.name} · {t.status}</button>)}</section>}
            <button onClick={()=>evidence("job:"+item.id)}><Icon name="archive"/>View evidence</button>
            <button onClick={()=>assets(item.id)}><Icon name="database"/>View assets</button>
            {!manager && <button onClick={()=>drafts(item.id)}><Icon name="file-text"/>Drafts {item.draft?.returned?'· Returned · '+item.draft.notes+' notes':''}</button>}
            {summary(item)}
            {manager && (
              <>
                {manager&&item.reportReady&&<button onClick={()=>reports(item.id)}>Open report</button>}
                {manager&&item.reportReady&&<a href={'/api/v1/engagements/'+item.id+'/report/document'}>Download approved Word</a>}
                {item.pdf && (
                  <a href={'/api/v1/engagements/' + item.id + '/contract.pdf'}>Download contract PDF</a>
                )}
                <h3>Timeline</h3>
                {item.events.map((ev, i) => (
                  <p key={i}>
                    {ev.event} · {ev.by}
                    <br />
                    {date(ev.time)}
                  </p>
                ))}
                {item.status==='Active'&&<form onSubmit={reassign}>
                  <h3>Change assignment</h3>
                  <label>
                    Role
                    <select value={role} onChange={(e) => choose(e.target.value as typeof role)}>
                      {roles.map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Replacement
                    <select key={role} name="user">
                      {item[role] && <option value="">Withdraw assignment</option>}
                      {options(role, item[role])}
                    </select>
                  </label>
                  <label>
                    Reason
                    <input required placeholder="Previous assignee unavailable" name="reason" maxLength={500} />
                  </label>
                  {alert}
                  <button disabled={busy} className="primary">
                    Confirm change
                  </button>
                </form>}
              </>
            )}
          </Dialog>
        )
      )}
    </div>
  )
}

import {useState, type FormEvent} from 'react'
import {api, Dialog, Activity, Icon, type Account, type EventRow} from './shared'

import type { Engagement } from './Registry'
type Result = {temporary?:string;recovery?:string}
const roles=['analyst','reviewer','manager']
export function Accounts({jobs,items,me,refresh,initial}:{jobs:Engagement[];items:Account[];me:string;refresh:()=>void;initial:string}){
  const [filter,setFilter]=useState(initial)
  const [query,search]=useState('')
  const [action,set]=useState('')
  const [id,select]=useState('')
  const [secret,reveal]=useState('')
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const [events,history]=useState<EventRow[]>([])
  const [tab,choose]=useState('Profile')
  const person=items.find(a=>a.id===id)
  const assigned=jobs.filter(j=>j.status==='Active'&&[j.analyst,j.reviewer].includes(id))
  const assignments=<div>{assigned.map(j=><p key={j.id}>{j.code} · {j.name}</p>)}{!assigned.length&&<p>No current assignments</p>}</div>
  const match=(a:Account,key:string)=>key==='All'||(key==='Active'?a.active:key==='Disabled'?!a.active:a.session)
  const rows=items.filter(a=>match(a,filter)&&[a.name,a.username,a.employee,a.role].join(' ').toLowerCase().includes(query.toLowerCase()))
  function close(){if(!busy){set('');reveal('');fail('');select('');choose('Profile');history([])}}
  async function details(uid:string){
    select(uid);set('details');wait(true)
    try{history((await api<{events:EventRow[]}>('accounts/'+uid)).events)}
    catch(e){fail((e as Error).message)}finally{wait(false)}
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const fields=Object.fromEntries(new FormData(e.currentTarget))
    wait(true);fail('')
    try{
      const result=await api<Result>(action==='create'?'accounts':'accounts/'+id+'/'+action,fields)
      refresh()
      if(result.recovery){reveal(result.recovery);set("recovery")}
      else if(result.temporary){reveal(result.temporary);set('secret')}
      else{set('');choose('Profile');history([])}
    }catch(e){fail((e as Error).message)}finally{wait(false)}
  }
  const title:Record<string,string>={details:'Employee details',create:'Create account',reset:'Reset password',
    terminate:'End session',disable:'Disable account',enable:'Enable account',role:'Change role',secret:'Temporary password',recovery:'New recovery code'}
  return <>
    <div className="heading"><div><h1>Employees</h1><p>Manage local access and sessions.</p></div>
      <button className="primary" onClick={()=>{select('');set('create')}}><Icon name="user-plus"/>New account</button>
    </div>
    <div className="filters">{['All','Active','Signed in','Disabled'].map(k=>
      <button className={filter===k?'selected':''} key={k} onClick={()=>{setFilter(k);search('')}}>{k}<b>{items.filter(a=>match(a,k)).length}</b></button>)}</div>
    <section className="staff">
      <div className="bar"><input aria-label="Search employees" placeholder="Search employees" type="search" value={query} onChange={e=>search(e.target.value)}/><span>{rows.length} accounts</span></div>
      <div className="scroll"><table><thead><tr>{['Employee','Username','Employee ID','Role','Status','Session','Last login'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(a=><tr key={a.id}>
        <td><button onClick={()=>details(a.id)}>{a.name}</button></td><td>{a.username}</td><td>{a.employee}</td>
        <td className="cap">{a.role}</td><td className={a.active?'good':'warn'}>{a.active?'Active':'Disabled'}</td>
        <td>{a.session?'Signed in':'—'}</td><td>{a.lastLogin?new Date(a.lastLogin).toLocaleString('en-GB'):'Never'}</td>
      </tr>)}</tbody></table></div>{!rows.length&&<p className="empty">No matching accounts.</p>}
    </section>
    {action&&<Dialog title={title[action]} close={close}>
      {error&&<p role="alert">{error}</p>}
      {action==='recovery'?<>
        <p>You are the only active manager. Store this new recovery code offline. Your previous code has expired.</p>
        <output>{secret}</output><button className="primary" onClick={close}>Done</button>
      </>:action==='secret'?<>
        <p>Shown once. Share privately with the employee. A password change is required at sign-in.</p>
        <output>{secret}</output><button className="primary" onClick={close}>Done</button>
      </>:action==='details'&&person?<>
        <div className="tabs">{['Profile','Assignments','Activity','Account log'].map(k=>
          <button className={tab===k?'selected':''} onClick={()=>choose(k)} key={k}>{k}</button>)}</div>
        {tab==='Profile'?<>
          <h3>{person.name}</h3><p>{person.username} · {person.employee} · {person.role}</p>
          <p>{person.contact||'No contact details'}</p>
          {person.mustChange&&<p>Password change required</p>}
          {person.id!==me&&<div className="actions">{(person.active?['reset','role',...(person.session?['terminate']:[]),'disable']:['enable']).map(k=>
            <button key={k} disabled={busy} onClick={()=>set(k)}>{title[k]}</button>)}</div>}
        </>:tab==='Assignments'?assignments:
          <Activity items={tab==='Activity'?events.filter(e=>['signed_in','signed_out','password_changed'].includes(e.event)):events}/>}
      </>:<form onSubmit={submit}>
        {action==='create'?<>
          <label>Full name<input placeholder="Sam Taylor" name="name" required maxLength={80}/></label>
          <label>Username<input placeholder="sam.taylor" name="username" pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,39}" required maxLength={40}/></label>
          <label>Employee ID<input placeholder="EMP-0042" name="employee" required maxLength={32}/></label>
          <label>Contact (optional)<input placeholder="sam@example.org" name="contact" maxLength={120}/></label>
        </>:<p>{person?.name} · {person?.username}. This will end any current session.</p>}
        {action==='disable'&&assigned.length>0&&<>{assignments}<label>Replacement<select name="substitute"><option value="">Leave this role vacant</option>{items.filter(a=>a.active&&a.role===person?.role&&a.id!==id).map(a=><option key={a.id} value={a.id}>{a.name} · {a.employee}</option>)}</select></label></>}
        {['create','role'].includes(action)&&<label>Role<select name="role" defaultValue={roles.find(r=>r!==person?.role)}>
          {roles.filter(r=>r!==person?.role).map(r=><option key={r} value={r}>{r}</option>)}</select></label>}
        <button className="primary" disabled={busy}>{busy?'Saving…':title[action]}</button>
      </form>}
    </Dialog>}
  </>
}

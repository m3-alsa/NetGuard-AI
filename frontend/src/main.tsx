import {Audit, Explorer, SettingsPanel} from './Console'
import {useInbox} from './Notifications'
import {DataCenter} from './DataCenter'
import {Delivery} from './Delivery'
import {Template} from './Report'
import {Drafts} from './Drafts'
import {Knowledge} from './Knowledge'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, Activity, Dialog, Icon, Logo, type Account, type EventRow, type Prefs, type User } from './shared'
import { SignIn } from './SignIn'
import { Accounts } from './Accounts'
import { Assets } from './Assets'
import { Evidence, type Receipt } from './Evidence'
import { Operations, type Queue } from './Operations'
import { Registry, type Engagement, type Client } from './Registry'
import { Services } from './Services'
import './style.css'
import './access.css'
import './workspace.css'

const cards={
  manager:['Employees','Signed in','Disabled','Service health','Assignments','Clients','Delivery queue','System settings'],
  analyst:['Assigned work','Tasks','In progress','Assets & findings','Evidence','Returned drafts'],
  reviewer:['Assigned work','Accepted drafts','Returned drafts','Reports in progress','Verification','Conflicts','Report corrections']
}
const glyphs=['users','user-round','lock-keyhole','activity','folder','files','file-text','database']
function localDate(d:Date){
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}

function Workspace({user,change,logout}:{user:User;change:()=>void;logout:()=>void}){
  const manager=user.role==='manager'
  const labels=cards[user.role]
  const analyst=user.role==='analyst'
  const [queue,setQueue]=useState<Queue>({items:[],profiles:[]})
  const [offline,setOffline]=useState(false)
  const [selectedTask,selectTask]=useState('')
  const [receipts,setReceipts]=useState<Receipt[]>([])
  const [source,focusSource]=useState('')
  const pages=[...(manager?['Overview','Employees','Service health','Clients','Engagements']:['Overview','Activity','Engagements',...(analyst?['My operations']:[])]),'Evidence','Assets',...(manager?['Data center','Knowledge','Reports','Report template','Settings','Activity log','API Explorer']:['Drafts'])]
  const [page,setPage]=useState('Overview')
  const [filter,setFilter]=useState('All')
  const [jobs,setJobs]=useState<Engagement[]>([])
  const [clients,setClients]=useState<Client[]>([])
  const [accounts,setAccounts]=useState<Account[]>([])
  const [events,setEvents]=useState<EventRow[]>([])
  const [prefs,save]=useState<Prefs>({
    light:false,collapsed:false,cards:labels.map((_,i)=>i),...user.preferences
  })
  const [custom,show]=useState(false)
  const [personal,accountMenu]=useState(false)
  const [error,fail]=useState('')
  const [period,select]=useState('Today')
  const [from,start]=useState(localDate(new Date()))
  const [to,end]=useState(from)
  const [updated,stamp]=useState('')
  const current=useRef(0)
  const pending=useRef(false)
  const saving=useRef(false)
  function go(page:string,filter='All'){setFilter(filter);setPage(page);focusSource('')}
  const inbox=useInbox(go)
  async function refresh(){
    pending.current=true
    const seq=++current.current
    try{
      const [a,d,j,c,q,ev]=await Promise.all([
        manager?api<{items:Account[]}>('accounts'):Promise.resolve({items:[]}),
        api<{events:EventRow[]}>('dashboard/'+user.role),
        api<{items:Engagement[]}>('engagements'),
        manager?api<{items:Client[]}>('clients'):Promise.resolve({items:[]}),
        analyst?api<Queue>('tasks'):null,
        analyst||page==='Evidence'||page==='Assets'?api<{items:Receipt[]}>('evidence'):null
      ])
      if(seq!==current.current)return
      setReceipts((ev?.items||[]).filter(row=>j.items.some(job=>job.id===row.engagement)))
      setOffline(false);if(q)setQueue({...q,items:q.items.filter(t=>j.items.some(x=>x.id===t.engagement))})
      setJobs(j.items);setClients(c.items);setAccounts(a.items);setEvents(d.events)
      stamp(new Date().toLocaleTimeString('en-GB')); fail('')
    }catch(e){
      if(seq!==current.current)return
      setReceipts([]);setOffline(true)
      if(analyst){fail('Sync unavailable. Decisions are disabled until reconnection.');return}
      setJobs([]);setClients([]);setAccounts([]);setEvents([]);stamp('');fail((e as Error).message)
    }finally{if(seq===current.current)pending.current=false}
  }
  useEffect(()=>{
    void refresh()
    const interval=setInterval(()=>{if(!pending.current)void refresh()},page==='My operations'||page==='Evidence'?3000:10000)
    return ()=>clearInterval(interval)
  },[page])
  async function update(patch:Partial<Prefs>){
    if(saving.current)return
    const next={...prefs,...patch}
    saving.current=true
    try{await api('preferences',next);save(next)}
    catch(e){fail((e as Error).message)}finally{saving.current=false}
  }
  const visible=prefs.cards.filter(i=>i<labels.length)
  const counts=[accounts.length,accounts.filter(a=>a.session).length,accounts.filter(a=>!a.active).length]
  const since=new Date()
  since.setHours(0,0,0,0)
  if(period==='Week')since.setDate(since.getDate()-6)
  if(period==='Month')since.setDate(1)
  const until=new Date((period==='Custom'?to:localDate(new Date()))+'T00:00:00')
  until.setDate(until.getDate()+1)
  const lower=period==='Custom'?new Date(from+'T00:00:00'):since
  const activity=events.filter(row=>new Date(row.time)>=lower&&new Date(row.time)<until)
  return <div className={'page shell'+(prefs.light?' light':'')+(prefs.collapsed?' collapsed':'')}>
    <aside>
      <Logo/><div className="role">{user.role}</div>
      {pages.map((p,i)=><button key={p} title={p} aria-label={p} className={page===p?'selected':''} onClick={()=>go(p)}>
        <Icon name={p==='Settings'?'settings-2':p==='Activity log'?'history':p==='API Explorer'?'server':p==='Drafts'||p==='Reports'||p==='Report template'?'file-text':p==='Assets'?'monitor':p==='Knowledge'?'list-checks':p==='Data center'?'database':p==='Evidence'?'archive':['layout-dashboard',manager?'users':'history',manager?'activity':'folder',manager?'files':'list-checks','folder'][i]}/><span>{p}</span></button>)}
      <div className="spacer"/>
      <button title="Change password" aria-label="Change password" onClick={change}><Icon name="key-round"/><span>Change password</span></button>
      <button title="Sign out" aria-label="Sign out" onClick={logout}><Icon name="log-out"/><span>Sign out</span></button>
    </aside>
    <div className="surface">
      <header><nav>
        <button aria-label="Toggle sidebar" onClick={()=>update({collapsed:!prefs.collapsed})}><Icon name="panel-left"/></button>
        <span className="cap">{user.role} /</span> <strong>{page}</strong>
        <button className="push" aria-label="Switch theme" onClick={()=>update({light:!prefs.light})}><Icon name={prefs.light?'moon':'sun'}/></button>
        {inbox.bell}
        <span className="username">{user.name}</span><button className="avatar" aria-label="Personal preferences" onClick={()=>accountMenu(true)}>{user.name[0].toUpperCase()}</button>
      </nav></header>
      {error&&<p role="alert">{error}</p>}
      {page==='Service health'?<Services/>:<main>
        {page==='Notifications'?inbox.page:
         manager&&page==='Data center'?<DataCenter go={go}/>:
         manager&&page==='Settings'?<SettingsPanel go={go}/>:
         manager&&page==='Activity log'?<Audit go={go}/>:
         manager&&page==='API Explorer'?<Explorer go={go}/>:
         !manager&&page==='Drafts'?<Drafts key={filter} jobs={jobs} initial={filter} analyst={analyst} offline={offline} refresh={refresh} receipts={receipts} openTask={row=>{selectTask(row.task);go('My operations',row.engagement);focusSource(row.id)}}/>:manager&&page==='Reports'?<Delivery key={filter} initial={filter} refresh={refresh}/>:manager&&page==='Report template'?<Template/>:manager&&page==='Knowledge'?<Knowledge openCatalog={()=>go('Data center')}/>:page==='Assets'?<Assets receipts={receipts} key={filter} initial={filter} jobs={jobs} analyst={analyst} offline={offline} openTask={row=>{selectTask(row.task);go('My operations',row.engagement);focusSource(row.id)}}/>:page==='Evidence'?<Evidence key={filter} jobs={jobs} rows={receipts} analyst={analyst} initial={filter} refresh={refresh} offline={offline} openTask={row=>{selectTask(row.task);go('My operations',row.engagement);focusSource(row.id)}}/>:analyst&&page==='My operations'?<Operations source={source} evidence={id=>go('Evidence',id)} jobs={jobs} queue={queue} initial={filter} refresh={refresh} offline={offline} updated={updated} selected={selectedTask} select={selectTask} back={()=>go('Engagements')}/>:page==='Engagements'||page==='Clients'?<Registry initial={filter} reports={id=>go('Reports',id)} drafts={id=>go('Drafts',id)} assets={id=>go('Assets',id)} evidence={id=>go('Evidence',id)} queue={analyst?queue:undefined} openTasks={(id,tid)=>{selectTask(tid);go('My operations',id)}} key={page+filter} clientPage={page==='Clients'} manager={manager} jobs={jobs} clients={clients} accounts={accounts} refresh={refresh}/>:page==='Employees'?<Accounts jobs={jobs} items={accounts} initial={filter} me={user.id} refresh={refresh}/>:<>
          <div className="heading"><div><h1>{page==='Activity'?'My activity':manager?'Operations overview':user.role==='analyst'?'My workspace':'Review queue'}</h1>
            <p>{user.name} · {updated?'Updated '+updated:'Waiting for data'}</p></div>
            <div className="tools">
              {page==='Overview'&&<button onClick={()=>show(true)}><Icon name="settings-2"/>Customize</button>}
              <button onClick={refresh}><Icon name="refresh-cw"/>Refresh</button>
            </div>
          </div>
          {page==='Overview'&&manager&&<button className="dataLink" onClick={()=>go('Data center')}>
            <Icon name="database"/><span><strong>Data center</strong>Enrichment library, database integrity and offline reports</span><Icon name="arrow-right"/>
          </button>}
          {page==='Overview'&&<div className="cards">
            {visible.map(i=>{
              const ready=manager?true:analyst?i<5:i===0
              return <button key={i} disabled={!ready} onClick={()=>manager&&i===7?go('Settings'):manager&&i===6?go('Reports'):analyst&&i===3?go('Assets'):analyst&&i===4?go('Evidence'):analyst&&i>0?go('My operations',i===2?'Running':'All'):!manager||i===4?go('Engagements'):i===5?go('Clients'):i===3?go('Service health'):go('Employees',['All','Signed in','Disabled'][i])}>
                <Icon name={manager?glyphs[i]:['folder','list-checks','activity','files','database','archive','file-text'][i]}/>
                {!manager&&i===0?'Assigned work':labels[i]}<strong>{ready?(i===3||manager&&i===7?'Open →':manager&&i===6?jobs.filter(j=>j.deliveryStatus==='Ready for delivery').length:updated?(analyst&&i===4?receipts.length:analyst&&i>0?queue.items.filter(t=>i===1||t.status==='Running').length:!manager||i===4?jobs.filter(j=>j.status!=='Closed').length:i===5?clients.length:counts[i]):'—'):'—'}</strong>
                <span>{ready?'Live view':'Not connected yet'}</span>
              </button>
            })}
          </div>}
          <section className="activity">
            <div className="bar"><h2>Recent account activity</h2>
              <select aria-label="Activity period" value={period} onChange={e=>select(e.target.value)}>
                {['Today','Week','Month','Custom'].map(x=><option key={x}>{x}</option>)}
              </select></div>
            {period==='Custom'&&<div className="filters"><input aria-label="From" type="date" value={from} max={to} onChange={e=>start(e.target.value)}/>
              <input aria-label="To" type="date" value={to} min={from} onChange={e=>end(e.target.value)}/></div>}
            <Activity items={activity}/>
            <div className="foot">Latest 30 account events · Local time</div>
          </section>
        </>}
      </main>}
    </div>
    {personal&&<Dialog title="Personal preferences" close={()=>accountMenu(false)}>
      <p>{user.name} · {user.role}</p>
      <button onClick={()=>update({light:!prefs.light})}>Theme · {prefs.light?'Light':'Dark'}</button>
      <button onClick={()=>update({collapsed:!prefs.collapsed})}>Sidebar · {prefs.collapsed?'Collapsed':'Expanded'}</button>
      <button onClick={()=>{accountMenu(false);show(true)}}>Customize overview</button>
    </Dialog>}
    {custom&&<Dialog title="Customize overview" close={()=>show(false)}>
      {visible.map((i,k)=><div key={i} className="item"><span>{labels[i]}</span><div className="tools">
        <button disabled={!k} aria-label={'Move up '+labels[i]} onClick={()=>{
          const order=[...visible];order.splice(k,1);order.splice(k-1,0,i);void update({cards:order})
        }}><Icon name="chevron-up"/></button>
        <button onClick={()=>update({cards:visible.filter(x=>x!==i)})}>Hide</button>
      </div></div>)}
      {labels.map((label,i)=>!visible.includes(i)&&<div className="item" key={label}>{label}<button onClick={()=>update({cards:[...visible,i]})}>Show</button></div>)}
      <button onClick={()=>update({cards:labels.map((_,i)=>i)})}>Restore defaults</button>
    </Dialog>}
  </div>
}

function App(){
  const [user,setUser]=useState<User|null>()
  const [change,setChange]=useState(false)
  const [error,fail]=useState('')
  function enter(next:User|null){fail('');setChange(false);setUser(next)}
  async function logout(){
    try{await api('logout',{});enter(null)}
    catch{fail('Sign out could not be confirmed. Try again.')}
  }
  useEffect(()=>{
    const expired=()=>enter(null)
    async function verify(){
      try {
        const res=await fetch('/api/v1/session',{cache:'no-store',signal:AbortSignal.timeout(7000)})
        if(res.status===401){expired();return}
        if(!res.ok)throw Error()
        const next:User=await res.json()
        if(!user || next.id!==user.id || next.role!==user.role || next.mustChange!==user.mustChange)enter(next)
      }catch{if(user===undefined){fail('Cannot reach the service. Reload to retry.');setUser(null)}}
    }
    if(user===undefined)void verify()
    const timer=user?setInterval(verify,10000):undefined
    window.addEventListener('expired',expired)
    return ()=>{clearInterval(timer);window.removeEventListener('expired',expired)}
  },[user])
  if(user===undefined)return <div className="page"/>
  return <>
    {error&&<div className="banner" role="alert">{error}</div>}
    {!user || user.mustChange || change ?
      <div className="page"><SignIn key={user?.id||'login'} change={!!user} done={enter}
        cancel={change?()=>setChange(false):undefined}/>
        {user?.mustChange&&<button className="leave" onClick={logout}>Sign out</button>}</div>:
      <Workspace key={user.id} user={user} change={()=>setChange(true)} logout={logout}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)

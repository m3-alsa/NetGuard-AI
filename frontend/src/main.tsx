import {Unsaved,useLeave} from './Unsaved'
import {Audit, Explorer, SettingsPanel} from './Console'
import {useInbox} from './Notifications'
import {DataCenter} from './DataCenter'
import {Delivery} from './Delivery'
import {Template} from './Report'
import {Drafts} from './Drafts'
import {Backups} from './Backups'
import {Dictionary} from './Dictionary'
import {Knowledge} from './Knowledge'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, Activity, Dialog, Icon, type Account, type EventRow, type Prefs, type User } from './shared'
import { SignIn } from './SignIn'
import { Accounts } from './Accounts'
import { Assets } from './Assets'
import { Evidence, type Receipt } from './Evidence'
import {TaskMonitor} from './TaskMonitor'
import { Operations, type Queue } from './Operations'
import { Registry, type Engagement, type Client } from './Registry'
import { Services } from './Services'
import './style.css'
import './access.css'
import './workspace.css'
import {Navigation} from './Navigation'
import {ActiveWork, Overview} from './Overview'
import {Integrations} from './Integrations'
import './dashboard.css'

const cards={
  manager:['Employees','Signed in','Disabled','Service health','Assignments','Clients','Delivery queue','System settings'],
  analyst:['Assigned work','Tasks','In progress','Assets & findings','Evidence','Returned drafts'],
  reviewer:['Assigned work','Accepted drafts','Returned drafts','Reports in progress','Awaiting review','Approved reports','Report corrections']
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
  const [monitor,watch]=useState('')
  const [monitorKey,reopen]=useState(0)
  const [returnView,rememberView]=useState<{page:string;filter:string;task:string;top:number}>()
  const [focusKey,focusTask]=useState(0)
  const watched=analyst?queue.items.find(t=>t.id===monitor):undefined
  const [selectedTask,selectTask]=useState('')
  const [receipts,setReceipts]=useState<Receipt[]>([])
  const [source,focusSource]=useState('')
  const [mobile,menu]=useState(false)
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
  const leave=useLeave()
  function go(page:string,filter='All'){
    leave(()=>navigate(page,filter))
  }
  function navigate(page:string,filter='All'){
    rememberView(undefined)
    setFilter(filter);setPage(page);focusSource('')
  }
  function revoke(id:string){
    // Invalidate any response issued before the stream revoked access.
    current.current++
    pending.current=false
    watch('');rememberView(undefined);selectTask('');focusSource('')
    setQueue(q=>({...q,items:q.items.filter(t=>t.engagement!==id)}))
    setJobs(j=>j.filter(x=>x.id!==id))
    setReceipts(r=>r.filter(x=>x.engagement!==id))
    setEvents([])
  }
  function inspectMonitor(){
    leave(openMonitor)
  }
  function openMonitor(){
    if(!watched||offline)return
    if(page!=='My operations'){
      navigate('My operations',watched.engagement)
      rememberView({page,filter,task:watched.id,top:window.scrollY})
    }else{
      setFilter(watched.engagement)
      focusSource('')
    }
    selectTask(watched.id)
    focusTask(v=>v+1)
  }
  const inbox=useInbox(go,()=>{if(!manager)void refresh()})
  // Keep the last task state visible while offline. Resume a socket only
  // after the server has confirmed the assignment on reconnection.
  const [suspended,suspend]=useState(!navigator.onLine)
  function disconnect(){
    current.current++
    pending.current=false
    suspend(true)
    setOffline(true)
    fail(analyst?'Offline. Decisions are disabled until reconnection.':'Offline. Editing is paused until access is verified.')
  }
  async function refresh(){
    // An air-gapped workstation may still reach the local API.
    pending.current=true
    const seq=++current.current
    const assignments=api<{items:Engagement[]}>('engagements')
    try{
      const [a,d,j,c,q,ev]=await Promise.all([
        manager?api<{items:Account[]}>('accounts'):Promise.resolve({items:[]}),
        api<{events:EventRow[]}>('dashboard/'+user.role),
        assignments,
        manager?api<{items:Client[]}>('clients'):Promise.resolve({items:[]}),
        analyst?api<Queue>('tasks'):null,
        analyst||page==='Evidence'||page==='Assets'?api<{items:Receipt[]}>('evidence'):null
      ])
      if(seq!==current.current)return
      setReceipts((ev?.items||[]).filter(row=>j.items.some(job=>job.id===row.engagement)))
      suspend(false)
      setOffline(false)
      if(q&&monitor&&!q.items.some(t=>t.id===monitor&&j.items.some(x=>x.id===t.engagement)))watch('')
      if(q)setQueue({...q,items:q.items.filter(t=>j.items.some(x=>x.id===t.engagement))})
      setJobs(j.items);setClients(c.items);setAccounts(a.items);setEvents(d.events)
      stamp(new Date().toLocaleTimeString('en-GB')); fail('')
    }catch(e){
      const allowed=await assignments.catch(err=>[401,403,404].includes(err.status)?{items:[]}:null)
      if(seq!==current.current)return
      setReceipts([]);setOffline(true)
      if(allowed&&!manager){
        setJobs(allowed.items)
        setEvents([])
        setQueue(q=>({...q,items:q.items.filter(t=>allowed.items.some(j=>j.id===t.engagement))}))
        if(watched&&!allowed.items.some(j=>j.id===watched.engagement))watch('')
      }
      if(user.role==='reviewer'&&page==='Drafts'){
        fail('Sync unavailable. Editing is paused until access is verified.')
        return
      }
      if(analyst){fail('Sync unavailable. Decisions are disabled until reconnection.');return}
      setJobs([]);setClients([]);setAccounts([]);setEvents([]);stamp('');fail((e as Error).message)
    }finally{if(seq===current.current)pending.current=false}
  }
  useEffect(()=>{
    void refresh()
    const online=()=>void refresh()
    window.addEventListener('offline',disconnect)
    window.addEventListener('online',online)
    const interval=setInterval(()=>{if(!pending.current)void refresh()},page==='My operations'||page==='Evidence'||monitor?3000:10000)
    return ()=>{
      window.removeEventListener('offline',disconnect)
      window.removeEventListener('online',online)
      clearInterval(interval)
    }
  },[page,monitor])
  async function update(patch:Partial<Prefs>){
    if(saving.current)return
    const next={...prefs,...patch}
    saving.current=true
    try{await api('preferences',next);save(next)}
    catch(e){fail((e as Error).message)}finally{saving.current=false}
  }
  const visible=prefs.cards.filter(i=>i<labels.length)
  const counts=[accounts.length,accounts.filter(a=>a.session).length,accounts.filter(a=>!a.active).length]
  const active=jobs.filter(j=>j.status==='Active')
  const jCount=(test:(job:Engagement)=>boolean)=>active.filter(test).length
  const returned=jCount(j=>!!j.draft?.returned)
  const reportCount=jobs.filter(j=>j.deliveryStatus==='Ready for delivery').length
  const values=manager?[...counts,'Open →',active.length,clients.length,reportCount,'Open →']:
    analyst?[active.length,queue.items.length,queue.items.filter(t=>t.status==='Running').length,'Open →',receipts.length,returned]:
    [active.length,jCount(j=>!!j.draft?.accepted),returned,jCount(j=>!!j.draft?.accepted&&!j.draft.approved),jCount(j=>!!j.draft&&!j.draft.accepted&&!j.draft.returned),jCount(j=>!!j.draft?.approved),jobs.filter(j=>j.deliveryStatus==='Under correction').length]
  const since=new Date()
  since.setHours(0,0,0,0)
  if(period==='Week')since.setDate(since.getDate()-6)
  if(period==='Month')since.setDate(1)
  const until=new Date((period==='Custom'?to:localDate(new Date()))+'T00:00:00')
  until.setDate(until.getDate()+1)
  const lower=period==='Custom'?new Date(from+'T00:00:00'):since
  const activity=events.filter(row=>new Date(row.time)>=lower&&new Date(row.time)<until)
  return <div className={'page shell'+(prefs.light?' light':'')+(prefs.collapsed?' collapsed':'')}>
    <Navigation role={user.role} page={page} go={go} change={()=>leave(change)} logout={()=>leave(logout)} mobile={mobile} close={()=>menu(false)}/>
    <div className="surface">
      <header><nav>
        <button className="openMobile" aria-label="Open navigation" onClick={()=>menu(true)}><Icon name="panel-left"/></button>
        <button className="openDesktop" aria-label="Toggle sidebar" onClick={()=>update({collapsed:!prefs.collapsed})}><Icon name="panel-left"/></button>
        <span className="cap">{user.role} /</span> <strong>{page}</strong>
        <button className="push" aria-label="Switch theme" onClick={()=>update({light:!prefs.light})}><Icon name={prefs.light?'moon':'sun'}/></button>
        {inbox.bell}
        <span className="username">{user.name}</span><button className="avatar" aria-label="Personal preferences" onClick={()=>accountMenu(true)}>{user.name[0].toUpperCase()}</button>
      </nav></header>
      {error&&<p role="alert">{error}</p>}
      {page==='Service health'?<Services go={go}/>:<main>
        {returnView&&watched?.id===returnView.task&&!offline&&
          (returnView.filter==='All'||jobs.some(j=>j.id===returnView.filter))&&
          <button className="monitorBack" onClick={()=>{
            go(returnView.page,returnView.filter)
            requestAnimationFrame(()=>window.scrollTo({top:returnView.top,behavior:'instant'}))
          }}>Back to {returnView.page}</button>}
        {page==='Notifications'?inbox.page:
         manager&&page==='Tool integrations'?<Integrations/>:
         manager&&page==='Backups'?<Backups go={go}/>:
         manager&&page==='Dictionary'?<Dictionary go={go}/>:
         manager&&page==='Data center'?<DataCenter go={go}/>:
         manager&&page==='Settings'?<SettingsPanel key={filter} initial={filter} go={go}/>:
         manager&&page==='Activity log'?<Audit go={go}/>:
         manager&&page==='API Explorer'?<Explorer go={go}/>:
         !manager&&page==='Drafts'?<Drafts key={filter} jobs={jobs} initial={filter} analyst={analyst} offline={offline} refresh={refresh} receipts={receipts} openTask={row=>{selectTask(row.task);go('My operations',row.engagement);focusSource(row.id)}}/>:manager&&page==='Reports'?<Delivery key={filter} initial={filter} refresh={refresh}/>:manager&&page==='Report template'?<Template/>:manager&&page==='Knowledge'?<Knowledge openDictionary={()=>go('Dictionary')} openCatalog={()=>go('Data center')}/>:page==='Assets'?<Assets receipts={receipts} key={filter} initial={filter} jobs={jobs} analyst={analyst} offline={offline} openTask={row=>{selectTask(row.task);go('My operations',row.engagement);focusSource(row.id)}}/>:page==='Evidence'?<Evidence key={filter} jobs={jobs} rows={receipts} analyst={analyst} initial={filter} refresh={refresh} offline={offline} openTask={row=>{selectTask(row.task);go('My operations',row.engagement);focusSource(row.id)}}/>:analyst&&page==='My operations'?<Operations key={filter+focusKey} monitor={id=>{watch(id);reopen(v=>v+1)}} source={source} evidence={id=>go('Evidence',id)} jobs={jobs} queue={queue} initial={filter} refresh={refresh} offline={offline} updated={updated} selected={selectedTask} select={selectTask} back={id=>go('Engagements',id)}/>:page==='Engagements'||page==='Clients'?<Registry initial={filter} reports={id=>go('Reports',id)} drafts={id=>go('Drafts',id)} assets={id=>go('Assets',id)} evidence={id=>go('Evidence',id)} queue={analyst?queue:undefined} openTasks={(id,tid)=>{selectTask(tid);go('My operations',id)}} key={page+filter} clientPage={page==='Clients'} manager={manager} jobs={jobs} clients={clients} accounts={accounts} refresh={refresh}/>:page==='Employees'?<Accounts jobs={jobs} items={accounts} initial={filter} me={user.id} refresh={refresh}/>:<>
          <div className="heading"><div><h1>{page==='Activity'?'My activity':manager?'Operations overview':user.role==='analyst'?'My workspace':'Review queue'}</h1>
            <p>{user.name} · {updated?'Updated '+updated:'Waiting for data'}</p></div>
            <div className="tools">
              {page==='Overview'&&<button onClick={()=>show(true)}><Icon name="settings-2"/>Customize</button>}
              <button onClick={refresh}><Icon name="refresh-cw"/>Refresh</button>
            </div>
          </div>
          {page==='Overview'&&<Overview role={user.role} jobs={jobs} updated={updated} queue={queue} offline={offline} go={go}/>}
          {page==='Overview'&&<div className="cards">
            {visible.map(i=>{
              const target=manager?['Employees','Employees','Employees','Service health','Engagements','Clients','Reports','Settings'][i]:
                analyst?['Engagements','My operations','My operations','Assets','Evidence','Drafts'][i]:i===0?'Engagements':'Drafts'
              const initial=manager&&i<3?['All','Signed in','Disabled'][i]:analyst&&i===2?'Running':target==='Engagements'?'Active':'All'
              return <button key={i} onClick={()=>go(target,initial)}>
                <Icon name={manager?glyphs[i]:['folder','list-checks','activity','files','database','archive','file-text'][i]}/>
                {labels[i]}<strong>{updated&&!offline?values[i]:'—'}</strong>
              </button>
            })}
          </div>}
          {page==='Overview'&&<ActiveWork role={user.role} jobs={jobs} updated={updated} queue={queue} offline={offline} go={go}/>}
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
    {watched&&<TaskMonitor key={watched.id+monitorKey} task={watched} code={jobs.find(j=>j.id===watched.engagement)?.code||''}
      updated={updated} offline={offline} suspended={suspended} refresh={()=>{if(!pending.current)void refresh()}} close={()=>watch('')}
      revoke={()=>revoke(watched.engagement)} inspect={inspectMonitor}/>}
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
      <Unsaved key={user.id+user.role}><Workspace user={user} change={()=>setChange(true)} logout={logout}/></Unsaved>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)

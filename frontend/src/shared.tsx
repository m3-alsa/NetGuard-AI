import { useEffect, useRef, type ReactNode } from 'react'

export type Role = 'manager'|'analyst'|'reviewer'
export type Prefs = {light:boolean; collapsed:boolean; cards:number[]}
export type User = {id:string; username:string; name:string; role:Role; mustChange:boolean; preferences:Partial<Prefs>}
export type EventRow = {event:string; time:string}
export type Account = Omit<User,'preferences'> & {
  employee:string; contact:string; active:boolean; session:boolean; lastLogin:string|null
}

export function Icon({name}: {name:string}) {
  return <i aria-hidden="true" style={{maskImage:'url(/assets/'+name+'.svg)'}}/>
}
export function Logo(){
  return <b className="brand"><Icon name="shield-check"/>NetGuard <em>AI</em></b>
}
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {super(message)}
}

export async function api<T>(path:string, body?:unknown, method:'POST'|'PUT'='POST',timeout=10000):Promise<T>{
  const res=await fetch('/api/v1/'+path,{
    method:body===undefined?'GET':method,
    headers:body===undefined?{}:{'Content-Type':'application/json'},
    body:JSON.stringify(body), cache:'no-store', signal:AbortSignal.timeout(timeout)
  })
  if(res.status===204) return undefined as T
  const value=await res.json().catch(()=>null)
  if(res.status===401 && path!=='login' && path!=='session') window.dispatchEvent(new Event('expired'))
  if(!res.ok || !value) throw new ApiError(value?.message || 'Service unavailable. Please retry.',res.status)
  return value
}

export function Dialog({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog aria-label={title} ref={ref} onCancel={e=>{e.preventDefault();close()}}>
    <div className="pair"><h2>{title}</h2><button aria-label="Close" onClick={close}><Icon name="x"/></button></div>
    {children}
  </dialog>
}
export function Activity({items}:{items:EventRow[]}){
  return <div>{items.map((row,i)=><div className="item" key={i}>
    <span className="cap">{row.event.replaceAll('_',' ')}</span>
    <code>{new Date(row.time).toLocaleString('en-GB')}</code>
  </div>)}{!items.length && <p className="empty">No activity in this period.</p>}</div>
}

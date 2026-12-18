import { useState, type FormEvent } from 'react'
import { api, Icon, Logo, type User } from './shared'

function Identity(){
  const rings=[116,164,217,278,345,423]
  const points=rings.map((r,i)=>Array.from({length:i*3+9},(_,j)=>{
    const a=2*Math.PI*j/(i*3+9)+i*.83
    return [350+r*Math.cos(a),350+r*Math.sin(a)]
  }))
  return <div className="identity"><Logo/>
    <svg className="orb" aria-hidden="true" viewBox="0 0 700 700" fill="none">
      <defs>
        <linearGradient id="glass" x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#72ddff" stopOpacity=".65"/><stop offset="1" stopColor="#076bc1" stopOpacity=".08"/>
        </linearGradient>
        <linearGradient id="edge" x1="0" x2=".6" y1="0" y2="1">
          <stop stopColor="#afffff"/><stop offset="1" stopColor="#22aaff"/>
        </linearGradient>
        <path id="crest" d="M350 251 Q382 275 431 283 V344 Q430 410 350 453 Q270 410 269 344 V283 Q318 275 350 251Z"/>
      </defs>
      {rings.map((r,i)=><g key={r} opacity={1-i*.11}>
        <circle cx="350" cy="350" r={r} stroke="#4496c8" strokeOpacity=".52" strokeDasharray={i%2?'2 6':'none'}/>
        {points[i].map(([x,y],j)=>{
          const [tx,ty]=points[i+1]?.reduce((a,b)=>Math.hypot(a[0]-x,a[1]-y)<Math.hypot(b[0]-x,b[1]-y)?a:b)??[x,y]
          return <g key={j}>
            <path d={`M${x} ${y}L${tx} ${ty}`} stroke="#46bbf6" strokeOpacity=".33"/>
            {j%3===0 && <circle cx={x} cy={y} r="9" fill="#153f61" stroke="#4bbfff"/>}
            <circle cx={x} cy={y} r={j%3===0?4:2} fill={j%3===0?'#91ffef':'#65caff'}/>
          </g>
        })}
      </g>)}
      <use href="#crest" y="12" stroke="#13a5eb" fill="#052954"/>
      <use href="#crest" fill="url(#glass)" stroke="url(#edge)" strokeWidth="3"/>
      <path d="M350 253V451Q430 409 430 344V284Z" fill="#0e70c7" opacity=".42"/>
      <path d="M312 349L339 375L389 319" stroke="#b7fff4" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round"/>
    </svg><code>v0.0.0</code></div>
}

function Password({name,label,auto}:{name:string;label:string;auto:string}){
  const [show,set]=useState(false)
  return <label><span>{label}</span><span className="field"><Icon name="lock-keyhole"/>
    <input aria-label={label} type={show?'text':'password'} name={name} autoComplete={auto} required
      minLength={auto==='new-password'?15:1} maxLength={128} placeholder={auto==='new-password'?'15–128 characters':'Enter your password'}/>
    <button type="button" aria-label={(show?'Hide ':'Show ')+label} onClick={()=>set(!show)}>
      <Icon name={show?'eye-off':'eye'}/></button></span></label>
}

export function SignIn({change=false,done,cancel}:{change?:boolean;done:(u:User)=>void;cancel?:()=>void}){
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    if(change && form.get('password')!==form.get('confirm')) return setError('Passwords must match.')
    form.delete('confirm')
    setError(''); setBusy(true)
    try {done(await api<User>(change?'password':'login',Object.fromEntries(form)))}
    catch(err){setError((err as Error).message)}
    finally{setBusy(false)}
  }
  return <main className="auth"><Identity/>
    <div className="formSide"><form onSubmit={submit}>
      <div className="symbol"><Icon name={change?'key-round':'lock-keyhole'}/></div>
      <h1>{change?'Change password':'Sign in'}</h1>
      <p>{change?'Enter your current password and choose a new one to continue.':'Enter your account details to continue.'}</p>
      {change?<Password name="current" label="Current password" auto="current-password"/>:
      <label>Username<span className="field"><Icon name="user-round"/><input name="username" required autoComplete="username" placeholder="Enter your username" maxLength={40} autoCapitalize="none"/></span></label>}
      <Password name="password" label={change?'New password':'Password'} auto={change?'new-password':'current-password'}/>
      {change && <Password name="confirm" label="Confirm password" auto="new-password"/>}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy?'Please wait…':change?'Save password':'Sign in'}<Icon name="arrow-right"/></button>
      {cancel && <button type="button" disabled={busy} onClick={cancel}>Cancel</button>}
    </form></div>
  </main>
}

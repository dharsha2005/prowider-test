'use client';
import {useEffect,useState} from 'react';
export async function api(path,options={}){
  const response=await fetch('/api/'+path,{
    ...options,cache:'no-store',headers:{'Content-Type':'application/json',...options.headers}
  });
  const data=await response.json().catch(()=>({error:'Unexpected response from the server.'}));
  if(!response.ok){const e=new Error(data.error||'Request failed.');e.status=response.status;e.code=data.code;throw e;}
  return data;
}
export function post(path,data){return api(path,{method:'POST',body:JSON.stringify(data)});}
export function formatDate(value){
  return value ? new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(value)) : '—';
}
export function Badge({status,children}){return <span className={'badge badge-'+status}>{children||status.replaceAll('_',' ')}</span>}
export function Empty({children}){return <div className="empty"><div className="empty-icon">□</div>{children}</div>}
export function AccessGate({children}){
  const [authenticated,setAuthenticated]=useState(null);
  const [password,setPassword]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{api('auth/session').then(d=>setAuthenticated(d.authenticated)).catch(e=>{setAuthenticated(false);setError(e.message);});},[]);
  async function signIn(e){
    e.preventDefault();setBusy(true);setError('');
    try{await post('auth/login',{password});setAuthenticated(true);setPassword('');}catch(err){setError(err.message);}finally{setBusy(false);}
  }
  async function signOut(){try{await post('auth/logout',{});setAuthenticated(false);}catch(err){setError(err.message);}}
  if(authenticated===null)return <div className="card gate">Checking access…</div>;
  if(!authenticated)return <section className="card gate">
    <span className="section-kicker">SECURE TEST ACCESS</span><h1>Sign in to continue</h1>
    <p className="muted">Enter the evaluator access password to view provider data and use protected testing tools.</p>
    <form onSubmit={signIn}><label htmlFor="password">Access password</label><input id="password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required placeholder="Enter password"/>
    {error&&<div className="alert error" role="alert">{error}</div>}
    <button className="primary full" disabled={busy}>{busy?'Signing in…':'Sign in'}</button></form>
  </section>;
  return <><div className="session-bar"><span><i className="live-dot"/> Authorized evaluator</span><button className="link-button" onClick={signOut}>Sign out</button></div>{children({onExpired:()=>setAuthenticated(false)})}</>;
}

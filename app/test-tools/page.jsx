'use client';
import {useEffect,useState} from 'react';
import {AccessGate,api,post,Badge,Empty,formatDate} from '../../components/client';
export default function TestToolsPage(){return <AccessGate>{({onExpired})=><TestTools onExpired={onExpired}/>}</AccessGate>}
function TestTools({onExpired}){
  const [data,setData]=useState(null),[service,setService]=useState('1'),[provider,setProvider]=useState('1'),[paymentId,setPaymentId]=useState(''),[simulateFailure,setSimulateFailure]=useState(false),[busy,setBusy]=useState(''),[report,setReport]=useState(null),[error,setError]=useState('');
  async function load(){try{setData(await api('test-tools'));}catch(e){setError(e.message);if(e.status===401)onExpired();}}
  useEffect(()=>{load();const t=setInterval(load,6000);return()=>clearInterval(t);},[]);
  async function run(label,path,body={}){
    setBusy(label);setError('');setReport(null);
    try{const result=await post(path,body);setReport({label,result});if(path==='test-tools/payment')setPaymentId('');await load();}
    catch(e){if(e.status===401&&e.code==='UNAUTHORIZED')onExpired();setError(e.message);}
    finally{setBusy('');}
  }
  const generate=count=>run('Generate '+count+' lead'+(count>1?'s':''),'test-tools/generate',{count,service_id:Number(service),simulate_failure:simulateFailure});
  const payment=(mode,label)=>run(label,'test-tools/payment',{provider_id:Number(provider),mode,payment_id:paymentId||null});
  return <>
    <div className="page-heading"><div><span className="section-kicker">EVALUATOR WORKSPACE</span><h1>Test tools</h1><p className="muted">Simulate concurrent submissions, payments and recovery scenarios.</p></div><Badge status="active">Protected</Badge></div>
    <div className="alert info">Use synthetic data only. Payment and email delivery are simulations; no real money or email is sent.</div>
    {error&&<div className="alert error" role="alert">{error}</div>}
    <div className="tool-grid">
      <section className="card tool-card"><h2>Lead generation</h2><p className="muted">Generate leads using parallel requests to the allocation service.</p>
        <label htmlFor="test-service">Service type</label><select id="test-service" value={service} onChange={e=>setService(e.target.value)}>{[1,2,3].map(i=><option key={i} value={i}>Service {i}</option>)}</select>
        <label className="checkbox-row"><input type="checkbox" checked={simulateFailure} onChange={e=>setSimulateFailure(e.target.checked)}/> Simulate initial notification failure</label>
        <div className="button-stack">{[1,10,20].map(n=><button key={n} className={n===20?'primary':'secondary'} disabled={!!busy} onClick={()=>generate(n)}>Generate {n} test lead{n!==1?'s simultaneously':''}</button>)}</div>
      </section>
      <section className="card tool-card"><h2>Payment simulation</h2><p className="muted">Create pending subscriptions and deliver signed webhook events.</p>
        <label htmlFor="test-provider">Provider</label><select id="test-provider" value={provider} onChange={e=>{setProvider(e.target.value);setPaymentId('');}}>{[1,2,3,4,5,6,7,8].map(i=><option key={i} value={i}>Provider {i}</option>)}</select>
        <label htmlFor="pending-payment">Payment record</label><select id="pending-payment" value={paymentId} onChange={e=>setPaymentId(e.target.value)}><option value="">Create a new payment</option>{data?.payments.filter(p=>p.provider_id===Number(provider)&&p.status==='pending').map(p=><option key={p.id} value={p.id}>Pending · {p.id.slice(0,8)}</option>)}</select>
        <div className="button-stack"><button className="secondary" disabled={!!busy} onClick={()=>run('Create pending subscription','subscribe',{provider_id:Number(provider)})}>Create pending subscription</button><button className="primary" disabled={!!busy} onClick={()=>payment('success','Successful payment')}>Simulate successful payment</button><button className="secondary" disabled={!!busy} onClick={()=>payment('failed','Failed payment')}>Simulate failed payment</button><button className="secondary" disabled={!!busy} onClick={()=>payment('duplicate','Duplicate webhooks')}>Trigger duplicate webhook</button><button className="secondary danger" disabled={!!busy} onClick={()=>payment('invalid','Invalid signature')}>Test invalid signature</button></div>
      </section>
      <section className="card tool-card"><h2>Recovery & access</h2><p className="muted">Retry retained records or simulate provider inactivity.</p><div className="button-stack">
      <button className="primary" disabled={!!busy} onClick={()=>run('Retry pending allocations','test-tools/retry-allocations')}>Retry pending allocations</button>
      <button className="secondary" disabled={!!busy} onClick={()=>run('Retry notifications','test-tools/retry-notifications')}>Retry failed notifications</button>
      <button className="secondary" disabled={!!busy} onClick={()=>run('Activate provider','test-tools/provider-status',{provider_id:Number(provider),active:true})}>Activate Provider {provider}</button>
      <button className="secondary danger" disabled={!!busy} onClick={()=>run('Deactivate provider','test-tools/provider-status',{provider_id:Number(provider),active:false})}>Deactivate Provider {provider}</button></div></section>
    </div>
    {busy&&<div className="alert info" role="status">Running {busy}…</div>}
    {report&&<section className="card result-card"><div className="section-heading"><div><h2>{report.label}</h2><p className="muted">Operation result</p></div><Badge status="active">Finished</Badge></div>
      {typeof report.result.requested==='number'&&<div className="result-summary"><span>Requested: <b>{report.result.requested}</b></span><span>Allocated: <b>{report.result.allocated}</b></span><span>Pending: <b>{report.result.pending}</b></span><span>Errors: <b>{report.result.errors}</b></span></div>}
      <pre>{JSON.stringify(report.result,null,2)}</pre>
    </section>}
    {!data?<div className="card empty">Loading system records…</div>:<>
      <section className="card test-panel"><h2>Provider quotas</h2><div className="table-scroll"><table><thead><tr><th>Provider</th><th>Status</th><th>Monthly limit</th><th>Used</th><th>Remaining</th></tr></thead><tbody>{data.providers.map(p=><tr key={p.id}><td><strong>{p.name}</strong></td><td><Badge status={p.active&&p.subscription_status==='active'?'active':'inactive'}/></td><td>{p.monthly_quota}</td><td>{p.quota_used}</td><td>{p.remaining}</td></tr>)}</tbody></table></div></section>
      <section className="card test-panel"><h2>Pending lead allocations <span className="count">{data.pending.length}</span></h2>{data.pending.length?<div className="table-scroll"><table><thead><tr><th>Enquiry</th><th>Customer</th><th>Service</th><th>Reason</th><th>Created</th></tr></thead><tbody>{data.pending.map(p=><tr key={p.id}><td>#{p.id}</td><td>{p.customer_name}</td><td>Service {p.service_id}</td><td>{p.pending_reason}</td><td>{formatDate(p.created_at)}</td></tr>)}</tbody></table></div>:<Empty>No pending allocations.</Empty>}</section>
      <section className="card test-panel"><h2>Notifications requiring retry <span className="count">{data.notifications.length}</span></h2>{data.notifications.length?<div className="table-scroll"><table><thead><tr><th>Notification</th><th>Assignment</th><th>Status</th><th>Attempts</th><th>Error</th></tr></thead><tbody>{data.notifications.map(n=><tr key={n.id}><td>#{n.id}</td><td>#{n.assignment_id}</td><td><Badge status={n.status}/></td><td>{n.attempts}</td><td>{n.last_error||'—'}</td></tr>)}</tbody></table></div>:<Empty>No notifications requiring retry.</Empty>}</section>
      <section className="card test-panel"><h2>Payment records</h2>{data.payments.length?<div className="table-scroll"><table><thead><tr><th>Payment ID</th><th>Provider</th><th>Status</th><th>Amount</th><th>Created</th></tr></thead><tbody>{data.payments.map(p=><tr key={p.id}><td className="mono">{p.id}</td><td>Provider {p.provider_id}</td><td><Badge status={p.status}/></td><td>₹{p.amount_minor/100}</td><td>{formatDate(p.created_at)}</td></tr>)}</tbody></table></div>:<Empty>No payment records.</Empty>}</section>
      <section className="card test-panel"><h2>Payment event history</h2>{data.events.length?<div className="table-scroll"><table><thead><tr><th>Event ID</th><th>Event type</th><th>Outcome</th><th>Received</th></tr></thead><tbody>{data.events.map(e=><tr key={e.event_id}><td className="mono">{e.event_id}</td><td>{e.event_type}</td><td>{e.outcome}</td><td>{formatDate(e.created_at)}</td></tr>)}</tbody></table></div>:<Empty>No valid payment events processed.</Empty>}</section>
    </>}
  </>
}

import { NextResponse } from 'next/server';
import { ApiError, ensure } from '../../../lib/errors.js';
import { makeSession, sessionCookie, isAdmin, requireAdmin } from '../../../lib/auth.js';
import { createEnquiry,getDashboard,getTestState,generateTestLeads,retryPending,retryNotifications,setProviderActive } from '../../../lib/leads.js';
import { subscribe, processWebhook, simulatePayment } from '../../../lib/payments.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(data,status=200,headers={})=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
async function body(req){
  const raw=await req.text();
  ensure(raw.length<=16000,'Request too large.',413);
  try { return JSON.parse(raw); } catch { throw new ApiError(400,'Invalid JSON body.'); }
}
async function pathOf(ctx){return (await ctx.params).path.join('/');}
function failure(err){
  if(err instanceof ApiError)return json({error:err.message,code:err.code},err.status);
  console.error('API error:',err.code||err.name,err.message);
  return json({error:'A server or database error occurred. Please try again.',code:'SERVER_ERROR'},500);
}
export async function GET(req,ctx){
  try{
    const path=await pathOf(ctx);
    if(path==='auth/session')return json({authenticated:isAdmin(req)});
    requireAdmin(req);
    if(path==='dashboard')return json(await getDashboard(Object.fromEntries(new URL(req.url).searchParams)));
    if(path==='test-tools')return json(await getTestState());
    return json({error:'Not found'},404);
  }catch(err){return failure(err);}
}
export async function POST(req,ctx){
  try{
    const path=await pathOf(ctx);
    if(path==='auth/login'){
      const input=await body(req);
      const session=makeSession(input.password);
      return json({authenticated:true},200,{'Set-Cookie':sessionCookie(session)});
    }
    if(path==='auth/logout')return json({authenticated:false},200,{'Set-Cookie':sessionCookie('',0)});
    if(path==='enquiries')return json(await createEnquiry(await body(req)),201);
    if(path==='webhook/payment-success'){
      const raw=await req.text();
      ensure(raw.length<=16000,'Request too large.',413);
      return json(await processWebhook(raw,req.headers.get('x-webhook-signature')));
    }
    requireAdmin(req);
    const input=await body(req);
    if(path==='subscribe')return json(await subscribe(Number(input.provider_id)),201);
    if(path==='test-tools/generate')return json(await generateTestLeads(Number(input.count),Number(input.service_id),input.simulate_failure===true),201);
    if(path==='test-tools/payment')return json(await simulatePayment(Number(input.provider_id),input.mode,input.payment_id||null));
    if(path==='test-tools/retry-allocations')return json({results:await retryPending()});
    if(path==='test-tools/retry-notifications')return json({results:await retryNotifications()});
    if(path==='test-tools/provider-status')return json(await setProviderActive(Number(input.provider_id),input.active));
    return json({error:'Not found'},404);
  }catch(err){return failure(err);}
}

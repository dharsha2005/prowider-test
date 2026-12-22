import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { ApiError } from './errors.js';
const COOKIE='prowide_admin';
const TTL=8*60*60;
function safeEqual(a,b){
  const x=Buffer.from(String(a)),y=Buffer.from(String(b));
  return x.length===y.length&&timingSafeEqual(x,y);
}
function digest(value){
  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length<24) throw new Error('AUTH_SECRET must be at least 24 characters.');
  return createHmac('sha256',process.env.AUTH_SECRET).update(value).digest('hex');
}
export function makeSession(password){
  if(!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length<12) throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
  if(typeof password!=='string'||!safeEqual(password,process.env.ADMIN_PASSWORD)) throw new ApiError(401,'Invalid access password.');
  const value=String(Math.floor(Date.now()/1000)+TTL)+'.'+randomBytes(16).toString('hex');
  return value+'.'+digest(value);
}
export function sessionCookie(token,maxAge=TTL){
  return COOKIE+'='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+maxAge+(process.env.NODE_ENV==='production'?'; Secure':'');
}
export function isAdmin(req){
  const cookie=req.headers.get('cookie')||'';
  const token=cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.split('=')[1];
  if(!token)return false;
  const [expiry,nonce,signature,...rest]=token.split('.');
  if(rest.length||!/^\d+$/.test(expiry||'')||!nonce||!signature||Number(expiry)<Math.floor(Date.now()/1000))return false;
  return safeEqual(signature,digest(expiry+'.'+nonce));
}
export function requireAdmin(req){
  if(!isAdmin(req))throw new ApiError(401,'Sign in with the testing password.','UNAUTHORIZED');
  const origin=req.headers.get('origin');
  const host=req.headers.get('x-forwarded-host')||req.headers.get('host');
  if(req.method!=='GET'&&origin&&host){
    if(new URL(origin).host!==host)throw new ApiError(403,'Cross-origin administrative request rejected.');
  }
}

'use strict';
const crypto=require('node:crypto');
const CODE_SECONDS=600,SESSION_SECONDS=30*24*60*60;
const TOKEN=/^[a-f0-9]{64}$/;
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function fail(message,status=400,extra={}){throw Object.assign(new Error(message),{status,...extra})}
function cookie(req,name){
 for(const part of (req.headers.cookie||'').split(';')){
  const i=part.indexOf('=');
  if(i>0&&part.slice(0,i).trim()===name){try{return decodeURIComponent(part.slice(i+1).trim())}catch{return ''}}
 }
 return '';
}
function origin(req){
 const host=String(req.headers.host||'');
 if(!/^[a-z0-9.-]+(?::\d+)?$/i.test(host))fail('Invalid host',400);
 const local=!process.env.VERCEL&&/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
 return (local?'http://':'https://')+host;
}
function assertSameOrigin(req){
 if(req.headers.origin!==origin(req)||req.headers['sec-fetch-site']==='cross-site')fail('Cross-site request rejected',403);
 if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))fail('JSON request required',415);
}
function setCookie(name,token,seconds){return `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`}
function normalizeEmail(value){
 const email=String(value||'').trim().toLowerCase();
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail('Enter a valid email');
 return email;
}
async function ensureSchema(client){
 // Separate from legacy sessions: unverified logins can never authorize the new APIs.
 await client.query(`CREATE TABLE IF NOT EXISTS babymarket_sessions_verified (
  token_hash text PRIMARY KEY,user_id text NOT NULL,origin text NOT NULL,
  expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`);
 await client.query(`CREATE TABLE IF NOT EXISTS babymarket_email_codes (
  challenge_hash text PRIMARY KEY,email text NOT NULL,origin text NOT NULL,code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`);
 await client.query(`CREATE TABLE IF NOT EXISTS babymarket_auth_limits (
  key text PRIMARY KEY,count integer NOT NULL,reset_at timestamptz NOT NULL)`);
}
async function sessionUser(client,req){
 const token=cookie(req,'__Host-bm_session');
 if(!TOKEN.test(token))return null;
 try{
  const result=await client.query('SELECT user_id FROM babymarket_sessions_verified WHERE token_hash=$1 AND origin=$2 AND expires_at>now()',[hash(token),origin(req)]);
  return result.rows[0]?.user_id||null;
 }catch(error){if(error.code==='42P01')return null;throw error}
}
async function rateLimit(client,key,limit,seconds){
 const result=await client.query(`INSERT INTO babymarket_auth_limits(key,count,reset_at)
  VALUES($1,1,now()+$2*interval '1 second') ON CONFLICT(key) DO UPDATE SET
  count=CASE WHEN babymarket_auth_limits.reset_at<=now() THEN 1 ELSE babymarket_auth_limits.count+1 END,
  reset_at=CASE WHEN babymarket_auth_limits.reset_at<=now() THEN EXCLUDED.reset_at ELSE babymarket_auth_limits.reset_at END
  RETURNING count,GREATEST(1,CEIL(EXTRACT(EPOCH FROM reset_at-now())))::int AS retry_after`,[key,seconds]);
 if(result.rows[0].count>limit)fail('Too many requests. Please wait before trying again.',429,{retryAfter:result.rows[0].retry_after});
}
async function requestCode(client,req,emailValue,send=sendCode){
 const email=normalizeEmail(emailValue),scope=origin(req);
 if(!process.env.RESEND_API_KEY||!process.env.RESEND_EMAIL_DOMAIN)fail('Email sign-in is not configured yet. Please try again later.',503);
 const token=crypto.randomBytes(32).toString('hex'),challengeHash=hash(token);
 const code=String(crypto.randomInt(0,1000000)).padStart(6,'0');
 // The HMAC key is a 256-bit browser challenge; only its hash is stored in Postgres.
 // A database copy alone cannot be used to brute-force the six-digit code.
 const codeHash=crypto.createHmac('sha256',token).update(code).digest('hex');
 // Vercel overwrites x-vercel-forwarded-for. Do not trust arbitrary forwarded headers locally.
 const ip=process.env.VERCEL?String(req.headers['x-vercel-forwarded-for']||'unknown').split(',')[0].trim():req.socket?.remoteAddress||'local';
 await client.query('BEGIN');
 try{
  await rateLimit(client,'send:global:'+new Date().toISOString().slice(0,10),95,86400);
  await rateLimit(client,'send:ip:'+hash(ip),20,3600);
  await rateLimit(client,'send:email:'+hash(email),5,3600);
  await rateLimit(client,'send:cooldown:'+hash(email),1,60);
  await client.query('DELETE FROM babymarket_email_codes WHERE (email=$1 AND origin=$2) OR expires_at<=now()',[email,scope]);
  await client.query(`INSERT INTO babymarket_email_codes(challenge_hash,email,origin,code_hash,expires_at)
   VALUES($1,$2,$3,$4,now()+$5*interval '1 second')`,[challengeHash,email,scope,codeHash,CODE_SECONDS]);
  await client.query('DELETE FROM babymarket_auth_limits WHERE reset_at<now()-interval \'1 day\'');
  await client.query('DELETE FROM babymarket_sessions_verified WHERE expires_at<=now()');
  await client.query('COMMIT');
 }catch(error){await client.query('ROLLBACK');throw error}
 // Delivery occurs outside the transaction and never locks the shared market row.
 // Failed delivery still counts toward limits to prevent retry abuse.
 try{await send(email,code,challengeHash)}catch(error){
  await client.query('DELETE FROM babymarket_email_codes WHERE challenge_hash=$1',[challengeHash]);
  fail('Could not send your code. Please wait a minute and try again.',503,{retryAfter:60});
 }
 return {cookie:setCookie('__Host-bm_login',token,CODE_SECONDS),body:{codeSent:true,expiresIn:CODE_SECONDS,retryAfter:60}};
}
async function sendCode(email,code,challengeHash){
 const domain=process.env.RESEND_EMAIL_DOMAIN;
 if(!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain))throw new Error('Invalid sending domain');
 const response=await fetch('https://api.resend.com/emails',{
  method:'POST',signal:AbortSignal.timeout(10000),
  headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'login/'+challengeHash},
  body:JSON.stringify({from:`Sipe Exchange <signin@${domain}>`,to:[email],subject:'Your Sipe Exchange sign-in code',
   text:`Your Sipe Exchange sign-in code is ${code}.\n\nIt expires in 10 minutes. Enter it in the browser where you requested it. Never share this code.\n\nIf you did not request this code, you can ignore this email.`})
 });
 if(!response.ok)throw new Error('Email delivery rejected');
}
async function checkCode(client,req,value){
 const token=cookie(req,'__Host-bm_login'),code=String(value||'');
 if(!TOKEN.test(token)||!/^\d{6}$/.test(code))fail('Enter the six-digit code from your email.');
 const digest=crypto.createHmac('sha256',token).update(code).digest();
 // Count incorrect guesses before the market transaction. Correct codes may be
 // resubmitted to finish a new profile without exhausting the guess allowance.
 const result=await client.query(`UPDATE babymarket_email_codes
  SET attempts=attempts+CASE WHEN code_hash=$3 THEN 0 ELSE 1 END
  WHERE challenge_hash=$1 AND origin=$2 AND expires_at>now() AND attempts<5 RETURNING email,code_hash`,[hash(token),origin(req),digest.toString('hex')]);
 const row=result.rows[0];
 if(!row||!crypto.timingSafeEqual(digest,Buffer.from(row.code_hash,'hex')))fail('Code is incorrect or expired. Try again or request a new code.',400);
 return {email:row.email,challengeHash:hash(token),codeHash:digest.toString('hex')};
}
async function consumeCode(client,req,verified){
 const result=await client.query(`DELETE FROM babymarket_email_codes WHERE challenge_hash=$1 AND origin=$2
  AND code_hash=$3 AND expires_at>now() AND attempts<=5 RETURNING email`,[verified.challengeHash,origin(req),verified.codeHash]);
 if(!result.rowCount)fail('Code is expired or already used. Request a new code.',400);
}
async function createSession(client,req,userId){
 const token=crypto.randomBytes(32).toString('hex');
 await logout(client,req);
 await client.query(`INSERT INTO babymarket_sessions_verified(token_hash,user_id,origin,expires_at)
  VALUES($1,$2,$3,now()+$4*interval '1 second')`,[hash(token),userId,origin(req),SESSION_SECONDS]);
 return [setCookie('__Host-bm_session',token,SESSION_SECONDS),setCookie('__Host-bm_login','',0)];
}
async function logout(client,req){
 const token=cookie(req,'__Host-bm_session');
 if(TOKEN.test(token))await client.query('DELETE FROM babymarket_sessions_verified WHERE token_hash=$1 AND origin=$2',[hash(token),origin(req)]);
}
module.exports={ensureSchema,assertSameOrigin,sessionUser,requestCode,checkCode,consumeCode,createSession,logout,setCookie,sendCode};

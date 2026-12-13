'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createHarness}=require('../test-support/auth-harness');
async function setup(t){const h=await createHarness();t.after(()=>h.close());return h}
const protectedRoutes=['trades','volume','odds-history','acquisition-costs','sex-volume-history','wagers','date-contract'];

test('email-only login is disabled; cross-site and non-JSON requests cannot mutate auth',async t=>{
 const h=await setup(t);
 assert.equal((await h.request({action:'login',email:'victim@example.test'})).code,400);
 assert.equal((await h.request({action:'request-code',email:'a@example.test'},{headers:{origin:'https://evil.test'}})).code,403);
 assert.equal((await h.request({action:'request-code',email:'a@example.test'},{headers:{origin:undefined}})).code,403);
 assert.equal((await h.request({action:'request-code',email:'a@example.test'},{headers:{'content-type':'text/plain'}})).code,415);
 assert.equal(h.emails.length,0);
});

test('codes are private, hashed, bound to the requesting browser, and do not create an account',async t=>{
 const h=await setup(t),sent=await h.send('  Player@Example.Test ');
 assert.equal(sent.response.code,200);
 assert.equal(h.emails[0].to[0],'player@example.test');
 assert.equal(h.emails[0].from,'Sipe Exchange <signin@example.test>');
 assert.match(h.emails[0].code,/^\d{6}$/);
 assert.match(sent.response.headers['Set-Cookie'],/^__Host-bm_login=.*HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
 assert.equal(JSON.stringify(sent.response.body).includes(sent.code),false);
 const row=(await h.query('SELECT * FROM babymarket_email_codes')).rows[0];
 assert.notEqual(row.code_hash,crypto.createHash('sha256').update(sent.code).digest('hex'));
 assert.notEqual(row.challenge_hash,sent.cookie.split('=')[1]);
 assert.equal((await h.request({action:'verify-code',code:sent.code})).code,400);
 assert.equal((await h.request()).body.current,null);
 assert.deepEqual((await h.query('SELECT data FROM babymarket_state')).rows[0].data.users,{});
});

test('new users finish their profile after verification; codes are single-use and sessions expire',async t=>{
 const h=await setup(t),sent=await h.send();
 const missing=await h.request({action:'verify-code',code:sent.code},{cookie:sent.cookie});
 assert.equal(missing.code,400);assert.equal(missing.body.needsProfile,true);
 const login=await h.request({action:'verify-code',code:sent.code,name:'Player',relationship:'Friend',email:'attacker@example.test'},{cookie:sent.cookie});
 assert.equal(login.code,200);assert.ok(login.body.current);
 assert.equal(login.body.users[login.body.current].cash,1000);
 const stored=(await h.query('SELECT data FROM babymarket_state')).rows[0].data;
 assert.equal(stored.users[login.body.current].email,'player@example.test');
 assert.equal(login.body.users[login.body.current].email,undefined);
 const session=login.headers['Set-Cookie'][0].split(';')[0];
 assert.match(login.headers['Set-Cookie'][0],/HttpOnly; Secure; SameSite=Lax; Max-Age=2592000/);
 assert.equal((await h.request(null,{cookie:session})).body.current,login.body.current);
 assert.equal((await h.request({action:'verify-code',code:sent.code},{cookie:sent.cookie})).code,400);
 assert.equal((await h.request(null,{cookie:session,headers:{host:'preview.vercel.app',origin:'https://preview.vercel.app'}})).body.current,null);
 await h.query("UPDATE babymarket_sessions_verified SET expires_at=now()-interval '1 second'");
 assert.equal((await h.request(null,{cookie:session})).body.current,null);
 for(const route of protectedRoutes)assert.equal((await h.request(null,{route,cookie:session})).code,401,route);
});

test('returning users retain balances and positions; verified sessions authorize reads and trades',async t=>{
 const h=await setup(t),first=await h.signIn();assert.equal(first.response.code,200);
 const id=first.response.body.current;
 const trade=await h.request({action:'trade',market:'sex',mode:'buy',outcome:0,amount:25},{cookie:first.session});
 assert.equal(trade.code,200);assert.ok(trade.body.users[id].sex[0]>0);
 const before=JSON.stringify(trade.body.users[id]);
 const logout=await h.request({action:'logout'},{cookie:first.session});assert.equal(logout.code,200);
 assert.equal((await h.request(null,{cookie:first.session})).body.current,null);
 await h.query('DELETE FROM babymarket_auth_limits');
 const second=await h.signIn('player@example.test',{});
 assert.equal(second.response.code,200);assert.equal(second.response.body.current,id);
 assert.equal(JSON.stringify(second.response.body.users[id]),before);
 for(const route of protectedRoutes)assert.equal((await h.request(null,{route,cookie:second.session})).code,200,route);
 const dateTrade=await h.request({contractType:'exact',mode:'buy',outcome:14,amount:5},{route:'date-contract',cookie:second.session});
 assert.equal(dateTrade.code,200);
 assert.equal((await h.request({contractType:'exact',mode:'buy',outcome:14,amount:5},{route:'date-contract',cookie:second.session,headers:{origin:'https://evil.test'}})).code,403);
});

test('five incorrect attempts exhaust a code, including across repeated failed requests',async t=>{
 const h=await setup(t),sent=await h.send(),wrong=sent.code==='000000'?'111111':'000000';
 for(let i=0;i<5;i++)assert.equal((await h.request({action:'verify-code',code:wrong},{cookie:sent.cookie})).code,400);
 assert.equal((await h.query('SELECT attempts FROM babymarket_email_codes')).rows[0].attempts,5);
 assert.equal((await h.request({action:'verify-code',code:sent.code,name:'Player',relationship:'Friend'},{cookie:sent.cookie})).code,400);
 assert.equal((await h.query('SELECT * FROM babymarket_sessions_verified')).rowCount,0);
});

test('expired codes and challenges copied to a different deployment cannot sign in',async t=>{
 const h=await setup(t),sent=await h.send();
 assert.equal((await h.request({action:'verify-code',code:sent.code},{cookie:sent.cookie,headers:{host:'preview.vercel.app',origin:'https://preview.vercel.app'}})).code,400);
 await h.query("UPDATE babymarket_email_codes SET expires_at=now()-interval '1 second'");
 assert.equal((await h.request({action:'verify-code',code:sent.code},{cookie:sent.cookie})).code,400);
});

test('resending replaces old codes and enforces cooldown and hourly email limits',async t=>{
 const h=await setup(t),first=await h.send();
 const cooldown=await h.send();assert.equal(cooldown.response.code,429);assert.ok(cooldown.response.body.retryAfter>0);
 assert.equal(h.emails.length,1);
 await h.query("UPDATE babymarket_auth_limits SET reset_at=now()-interval '1 second' WHERE key LIKE 'send:cooldown:%'");
 const second=await h.send();assert.equal(second.response.code,200);
 assert.equal((await h.request({action:'verify-code',code:first.code},{cookie:first.cookie})).code,400);
 assert.equal((await h.query('SELECT * FROM babymarket_email_codes')).rowCount,1);
 await h.query("UPDATE babymarket_auth_limits SET count=5 WHERE key LIKE 'send:email:%'");
 const limited=await h.send();assert.equal(limited.response.code,429);assert.equal(h.emails.length,2);
});

test('IP and shared daily caps cannot be bypassed by changing email or deployment',async t=>{
 const h=await setup(t);await h.send();
 await h.query("UPDATE babymarket_auth_limits SET count=20 WHERE key LIKE 'send:ip:%'");
 assert.equal((await h.send('other@example.test')).response.code,429);
 await h.query("UPDATE babymarket_auth_limits SET count=95 WHERE key LIKE 'send:global:%'");
 assert.equal((await h.send('third@example.test',{ip:'192.0.2.4',headers:{host:'preview.vercel.app',origin:'https://preview.vercel.app'}})).response.code,429);
 assert.equal(h.emails.length,1);
});

test('failed delivery creates no usable challenge and missing configuration fails closed',async t=>{
 const h=await setup(t);h.failDelivery();
 const sent=await h.send();assert.equal(sent.response.code,503);assert.equal(sent.response.headers['Set-Cookie'],undefined);
 assert.equal((await h.query('SELECT * FROM babymarket_email_codes')).rowCount,0);
 assert.equal((await h.send()).response.code,429);
 delete h.env.RESEND_API_KEY;
 assert.equal((await h.send('other@example.test')).response.code,503);
 assert.equal(h.emails.length,0);
});

test('concurrent sends and code redemption do not double-send or create duplicate accounts',async t=>{
 const h=await setup(t),sends=await Promise.all([h.send(),h.send()]);
 assert.deepEqual(sends.map(s=>s.response.code).sort(),[200,429]);assert.equal(h.emails.length,1);
 const sent=sends.find(s=>s.response.code===200);
 const body={action:'verify-code',code:sent.code,name:'Player',relationship:'Friend'};
 const replies=await Promise.all([h.request(body,{cookie:sent.cookie}),h.request(body,{cookie:sent.cookie})]);
 assert.deepEqual(replies.map(r=>r.code).sort(),[200,400]);
 assert.equal(Object.keys((await h.query('SELECT data FROM babymarket_state')).rows[0].data.users).length,1);
 assert.equal((await h.query('SELECT * FROM babymarket_sessions_verified')).rowCount,1);
});

test('legacy sessions cannot read protected data or trade through either trading API',async t=>{
 const h=await setup(t);await h.request();
 const token='a'.repeat(64);
 await h.query('CREATE TABLE babymarket_sessions(token_hash text,user_id text)');
 await h.query('INSERT INTO babymarket_sessions VALUES($1,$2)',[crypto.createHash('sha256').update(token).digest('hex'),'legacy']);
 for(const cookie of ['bm_session='+token,'__Host-bm_session='+token,'other_cookie='+token]){
  assert.equal((await h.request(null,{cookie})).body.current,null);
  for(const route of protectedRoutes)assert.equal((await h.request(null,{route,cookie})).code,401,route);
  assert.equal((await h.request({action:'trade',market:'sex',mode:'buy',outcome:0,amount:1},{cookie})).code,401);
  assert.equal((await h.request({contractType:'exact',mode:'buy',outcome:14,amount:1},{route:'date-contract',cookie})).code,401);
 }
});

test('a correct code can finish a new profile after four earlier wrong guesses',async t=>{
 const h=await setup(t),sent=await h.send(),wrong=sent.code==='000000'?'111111':'000000';
 for(let i=0;i<4;i++)await h.request({action:'verify-code',code:wrong},{cookie:sent.cookie});
 const missing=await h.request({action:'verify-code',code:sent.code},{cookie:sent.cookie});
 assert.equal(missing.body.needsProfile,true);
 assert.equal((await h.query('SELECT attempts FROM babymarket_email_codes')).rows[0].attempts,4);
 const done=await h.request({action:'verify-code',code:sent.code,name:'Player',relationship:'Friend'},{cookie:sent.cookie});
 assert.equal(done.code,200);assert.ok(done.body.current);
});

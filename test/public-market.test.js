'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHarness}=require('../test-support/auth-harness');
const readRoutes=['market','trades','date-contract','volume','wagers','acquisition-costs','sex-volume-history','odds-history','analytics'];
function privateFieldsAbsent(value){
 if(!value||typeof value!=='object')return;
 for(const [key,child] of Object.entries(value)){
  assert.doesNotMatch(key,/email|password|token|challenge/i);
  privateFieldsAbsent(child);
 }
 assert.doesNotMatch(JSON.stringify(value),/private-account@example\.test/);
}
test('anonymous visitors see the live market and trades; every reader and auth response omits private email data',async t=>{
 const h=await createHarness();t.after(()=>h.close());
 const login=await h.signIn('private-account@example.test',{name:'Market Player',relationship:'Friend'});
 const id=login.response.body.current;privateFieldsAbsent(login.response.body);
 const buy=await h.request({action:'trade',market:'sex',mode:'buy',outcome:0,amount:40},{cookie:login.session});
 assert.equal(buy.code,200);privateFieldsAbsent(buy.body);
 const dateBuy=await h.request({contractType:'exact',mode:'buy',outcome:14,amount:10},{route:'date-contract',cookie:login.session});
 assert.equal(dateBuy.code,200);privateFieldsAbsent(dateBuy.body);
 const weightBuy=await h.request({contractType:'exact',mode:'buy',outcome:65,amount:15},{route:'weight-contract',cookie:login.session});
 assert.equal(weightBuy.code,200);privateFieldsAbsent(weightBuy.body);
 const stored=(await h.query('SELECT data FROM babymarket_state WHERE id=1')).rows[0].data;
 assert.equal(stored.users[id].email,'private-account@example.test');
 // Stored records may gain private metadata later. Public responses must use explicit fields.
 stored.dateNewTrades[0].email=stored.users[id].email;
 stored.dateNewTrades[0].account={email:stored.users[id].email};
 stored.weightTrades[0].email=stored.users[id].email;
 stored.weightTrades[0].account={email:stored.users[id].email};
 stored.users[id].weightExactBasis[0]={email:stored.users[id].email};
 stored.history[0].email=stored.users[id].email;
 stored.users[id].dateExactBasis[0]={email:stored.users[id].email};
 await h.query('UPDATE babymarket_state SET data=$1 WHERE id=1',[JSON.stringify(stored)]);
 for(const cookie of ['',login.session])for(const route of readRoutes){
  const res=await h.request(null,{route,cookie});
  assert.equal(res.code,200,route);privateFieldsAbsent(res.body);
 }
 const guest=(await h.request()).body;
 assert.equal(guest.current,null);
 assert.equal(guest.weightTrades.length,1);
 assert.ok(guest.users[id].weightExact[65]>0);
 assert.equal(guest.users[id].weightExactBasis[0],null);
 assert.deepEqual(guest.sexQ,buy.body.sexQ);
 assert.equal(guest.users[id].name,'Market Player');
 assert.equal(guest.users[id].relationship,'Friend');
 assert.ok(Math.abs(guest.users[id].cash-1435)<1e-8);
 const recent=(await h.request(null,{route:'trades',query:{range:'all'}})).body.trades;
 assert.equal(recent.length,3);assert.ok(recent.every(t=>t.name==='Market Player'));
 assert.ok(recent.some(t=>t.contractType==='exact'));
 privateFieldsAbsent((await h.request(null,{route:'trades',query:{user:id}})).body);
 const logout=await h.request({action:'logout'},{cookie:login.session});
 assert.equal(logout.body.current,null);privateFieldsAbsent(logout.body);
 assert.ok(Math.abs(logout.body.users[id].cash-1435)<1e-8);
});
test('anonymous and expired sessions cannot buy or sell on any trading API',async t=>{
 const h=await createHarness();t.after(()=>h.close());const login=await h.signIn();
 await h.request({action:'trade',market:'sex',mode:'buy',outcome:0,amount:10},{cookie:login.session});
 await h.request({contractType:'exact',mode:'buy',outcome:14,amount:10},{route:'date-contract',cookie:login.session});
 const before=JSON.stringify((await h.query('SELECT data FROM babymarket_state WHERE id=1')).rows[0].data);
 await h.query("UPDATE babymarket_sessions_verified SET expires_at=now()-interval '1 second'");
 for(const cookie of ['',login.session])for(const mode of ['buy','sell']){
  assert.equal((await h.request({action:'trade',market:'sex',mode,outcome:0,amount:1},{cookie})).code,401);
  assert.equal((await h.request({contractType:'exact',mode,outcome:65,amount:1},{route:'weight-contract',cookie})).code,401);
  for(const contractType of ['exact','after'])assert.equal((await h.request({contractType,mode,outcome:14,amount:1},{route:'date-contract',cookie})).code,401);
 }
 assert.equal(JSON.stringify((await h.query('SELECT data FROM babymarket_state WHERE id=1')).rows[0].data),before);
});

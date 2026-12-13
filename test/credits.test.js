'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Pricing=require('../pricing');
const Weight=require('../weight');
const Liquidity=require('../api/liquidity');
const bonusSQL=require('../migrations/baby-shower-2026-12-13');
const {createHarness}=require('../test-support/auth-harness');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
const read=async h=>(await h.query('SELECT data FROM babymarket_state WHERE id=1')).rows[0].data;
async function fixture(h){
 await h.request();
 const s=await read(h);
 s.users={one:{name:'One',cash:12.345,sex:[2,1],date:[3],weightExact:[1]},two:{name:'Two',cash:0,sex:[0,4],date:[5]},three:{name:'Three',cash:300,sex:[1,0],date:[0]}};
 s.additionalIssuedSP=800;s.burnedSP=100;s.pricingLiquidity=Liquidity.liquidity(s);
 s.sexQ=[1234,65];s.dateQ=Array.from({length:31},(_,i)=>i*17);s.weightQ=Weight.initialInventory(s.pricingLiquidity);
 s.creditGrants={earlier:{totalSP:800}};
 s.liquidityRebases=[];
 await h.query('UPDATE babymarket_state SET data=$1 WHERE id=1',[JSON.stringify(s)]);
 await h.query("INSERT INTO babymarket_trades(user_id,market,outcome,side,shares,points) VALUES('one','sex',0,'buy',2,1)");
 return s;
}
test('baby-shower grant adds 500 once, preserves positions and prices, and excludes later signups',async t=>{
 const h=await createHarness();t.after(()=>h.close());
 const before=await fixture(h);
 const trades=(await h.query('SELECT * FROM babymarket_trades')).rows;
 await h.query(bonusSQL);const after=await read(h);
 for(const [id,u] of Object.entries(before.users))assert.deepEqual(after.users[id],{...u,cash:u.cash+500});
 assert.equal(after.additionalIssuedSP,2300);assert.equal(after.burnedSP,100);
 assert.equal(Liquidity.economy(after).issuedSP,Liquidity.economy(before).issuedSP+1500);
 near(after.pricingLiquidity,Liquidity.liquidity(after));
 for(const field of ['sexQ','dateQ','weightQ']){
  const oldPrices=Pricing.softmax(before[field],before.pricingLiquidity);
  Pricing.softmax(after[field],after.pricingLiquidity).forEach((p,i)=>near(p,oldPrices[i]));
 }
 const grant=after.creditGrants['baby-shower-2026-12-13'];
 assert.equal(grant.amountPerUser,500);assert.equal(grant.recipientCount,3);assert.equal(grant.totalSP,1500);
 assert.deepEqual(grant.userIds,['one','three','two']);assert.deepEqual(after.creditGrants.earlier,before.creditGrants.earlier);
 assert.equal(after.liquidityRebases.length,1);assert.equal(after.liquidityRebases[0].afterTradeId,'1');
 assert.deepEqual(after.history,before.history);assert.deepEqual((await h.query('SELECT * FROM babymarket_trades')).rows,trades);
 await h.query(bonusSQL);assert.deepEqual(await read(h),after);
 const login=await h.signIn();assert.equal(login.response.code,200);
 const newUser=login.response.body.users[login.response.body.current];assert.equal(newUser.cash,1500);
 assert.equal(login.response.body.economy.issuedSP,Liquidity.economy(after).issuedSP+1500);
 const signedUp=await read(h);assert.equal(signedUp.additionalIssuedSP,2800);
 for(const field of ['sexQ','dateQ','weightQ']){
  const oldPrices=Pricing.softmax(after[field],after.pricingLiquidity);
  Pricing.softmax(signedUp[field],signedUp.pricingLiquidity).forEach((p,i)=>near(p,oldPrices[i]));
 }
 await h.query(bonusSQL);assert.deepEqual(await read(h),signedUp);
 await h.request(null,{cookie:login.session});assert.deepEqual(await read(h),signedUp);
});
test('bonus refuses unsynchronized inventory and rolls back invalid balances without partial credits',async t=>{
 const h=await createHarness();t.after(()=>h.close());const s=await fixture(h);
 for(const broken of [{...s,pricingLiquidity:1},{...s,users:{...s.users,two:{...s.users.two,cash:-1}}}]){
  await h.query('UPDATE babymarket_state SET data=$1 WHERE id=1',[JSON.stringify(broken)]);
  await assert.rejects(h.query(bonusSQL));assert.deepEqual(await read(h),broken);
 }
});
test('buy forms default to 500 or available cents in every market and when returning from sell',()=>{
 const elements=new Proxy({}, {get:(target,id)=>target[id]||(target[id]={value:'',innerHTML:'',textContent:'',setAttribute(){},classList:{toggle(){},add(){},remove(){}},closest(){return {querySelector(){return {textContent:''}}}},querySelector(){return {textContent:''}}})});
 const c=vm.createContext({SipeWeight:Weight,SipePricing:Pricing,document:{getElementById:id=>elements[id]}});
 for(const file of ['app-part1.js','app-part2.js','app-weight.js'])vm.runInContext(fs.readFileSync(require.resolve('../'+file),'utf8'),c);
 const run=code=>vm.runInContext(code,c);
 run("renderTrade=()=>{};rebuildDateOutcomeOptions=()=>{};state.current='u';state.users.u={cash:1500,sex:[0,0],date:Array(30).fill(0)}");
 for(const market of ['sex','date','weight'])for(const [cash,expected] of [[1500,'500.00'],[500,'500.00'],[123.456,'123.45'],[0,'0.00']]){
  run(`state.users.u.cash=${cash};openTrade('${market}','buy')`);assert.equal(elements.tradeAmount.value,expected);
  run("tradeMode='sell';switchTradeMode('buy')");assert.equal(elements.tradeAmount.value,expected);
 }
});

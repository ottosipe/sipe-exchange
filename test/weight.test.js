'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Weight=require('../weight');
const Pricing=require('../pricing');
const Activity=require('../activity');
const {createHarness}=require('../test-support/auth-harness');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);

test('ounce steps, inclusive boundaries and open-ended tails settle consistently',()=>{
 assert.equal(Weight.label(127),'7 lb 15 oz');
 assert.equal(Weight.label(128),'8 lb 0 oz');
 const k=Weight.index(128),q=Array(Weight.SIZE).fill(0),p=Pricing.softmax(q,1000);
 const price=type=>Weight.indices(type,k).reduce((sum,i)=>sum+p[i],0);
 near(price('before')+price('after'),1+price('exact'));
 for(const type of Weight.types)assert.ok(Weight.wins(type,k,128));
 assert.ok(Weight.wins('before',k,127));assert.ok(!Weight.wins('after',k,127));
 assert.ok(Weight.wins('after',k,129));assert.ok(!Weight.wins('exact',k,129));
 assert.ok(Weight.wins('before',1,32));assert.ok(!Weight.wins('exact',1,32));
 assert.ok(Weight.wins('after',Weight.SIZE-2,240));assert.ok(!Weight.wins('exact',Weight.SIZE-2,240));
 assert.ok(Weight.wins('exact',k,127.5));
 assert.throws(()=>Weight.indices('exact',0));assert.throws(()=>Weight.indices('exact',Weight.SIZE-1));
});

test('all weight contracts buy and fully sell with correct inventory, cash, cost basis and activity',async()=>{
 const h=await createHarness();
 try{
  const {session,response}=await h.signIn(),id=response.body.current;
  const original=response.body;
  const trade=(contractType,mode,amount,outcome=Weight.index(127))=>h.request({contractType,mode,amount,outcome},{route:'weight-contract',cookie:session});
  for(const type of Weight.types){
   const before=(await h.request(null,{cookie:session})).body;
   const buy=await trade(type,'buy',25);assert.equal(buy.code,200,JSON.stringify(buy.body));
   const s=(await h.request(null,{cookie:session})).body,k=Weight.index(127),key=Weight.key(type),shares=buy.body.trade.shares;
   near(s.users[id].cash,before.users[id].cash-25);near(s.users[id][key][k],shares);near(s.users[id][key+'Basis'][k],25/shares);
   const winning=new Set(Weight.indices(type,k));
   s.weightQ.forEach((q,i)=>near(q,before.weightQ[i]+(winning.has(i)?shares:0)));
   assert.deepEqual(s.sexQ,original.sexQ);assert.deepEqual(s.dateQ,original.dateQ);
   const sell=await trade(type,'sell',shares);assert.equal(sell.code,200);near(sell.body.trade.points,25);
   const sold=(await h.request(null,{cookie:session})).body;
   near(sold.users[id].cash,1000);assert.equal(sold.users[id][key][k],0);assert.equal(sold.users[id][key+'Basis'][k],null);
  }
  const activity=await h.request(null,{route:'trades',cookie:session,query:{range:'all'}});
  assert.equal(activity.body.trades.filter(t=>t.market==='weight').length,6);
  const volume=Activity.buckets(activity.body.trades,'weight',0,Date.now(),Activity.DAY);
  near(volume.reduce((sum,b)=>sum+b.sp[0],0),150);
  const analytics=await h.request(null,{route:'analytics'});assert.equal(analytics.body.trades,6);
  assert.equal((await h.request()).body.weightTrades.length,6);
 }finally{await h.close()}
});

test('weight trades enforce authentication, origin, valid outcomes, cash and holdings without mutations',async()=>{
 const h=await createHarness();
 try{
  const {session}=await h.signIn();
  const body={contractType:'exact',mode:'buy',amount:10,outcome:65};
  const request=(patch={},options={})=>h.request({...body,...patch},{route:'weight-contract',cookie:session,...options});
  const before=JSON.stringify((await h.query('SELECT data FROM babymarket_state')).rows[0].data);
  assert.equal((await request({}, {cookie:''})).code,401);
  assert.equal((await request({}, {headers:{origin:'https://elsewhere.test'}})).code,403);
  for(const patch of [{outcome:0},{outcome:130},{outcome:1.5},{contractType:'other'},{mode:'hold'},{amount:0},{amount:-1},{amount:'NaN'},{amount:1001},{mode:'sell',amount:1}])assert.equal((await request(patch)).code,400);
  assert.equal(JSON.stringify((await h.query('SELECT data FROM babymarket_state')).rows[0].data),before);
 }finally{await h.close()}
});

test('legacy state gets normal weight odds without changing balances or other markets; signup preserves weight odds',async()=>{
 const h=await createHarness();
 try{
  const {session,response}=await h.signIn(),id=response.body.current;
  let s=(await h.query('SELECT data FROM babymarket_state')).rows[0].data;
  delete s.weightQ;delete s.weightPriorVersion;const user=JSON.stringify(s.users[id]),date=JSON.stringify(s.dateQ),sex=JSON.stringify(s.sexQ);
  await h.query('UPDATE babymarket_state SET data=$1',[JSON.stringify(s)]);
  const migrated=await h.request(null,{cookie:session});assert.equal(migrated.body.weightQ.length,Weight.SIZE);
  s=(await h.query('SELECT data FROM babymarket_state')).rows[0].data;
  assert.equal(JSON.stringify(s.users[id]),user);assert.equal(JSON.stringify(s.dateQ),date);assert.equal(JSON.stringify(s.sexQ),sex);
  await h.request({contractType:'exact',mode:'buy',amount:50,outcome:65},{route:'weight-contract',cookie:session});
  const old=(await h.request(null,{cookie:session})).body;
  await h.signIn('second@example.test',{name:'Second',relationship:'Friend'});
  const next=(await h.request(null,{cookie:session})).body;
  Pricing.softmax(next.weightQ,next.liquidity).forEach((p,i)=>near(p,Pricing.softmax(old.weightQ,old.liquidity)[i]));
  assert.deepEqual(next.users[id],old.users[id]);
 }finally{await h.close()}
});

test('browser quotes, portfolios, holdings and simulation use the same weight outcomes',()=>{
 const elements={tradeOutcome:{value:'65'}};
 const context=vm.createContext({SipeWeight:Weight,SipePricing:Pricing,document:{getElementById:id=>elements[id]}});
 for(const file of ['app-part1.js','app-part2.js','app-weight.js'])vm.runInContext(fs.readFileSync(require.resolve('../'+file),'utf8'),context);
 const run=code=>vm.runInContext(code,context);
 run("state.current='u';state.users.u={cash:900,sex:[0,0],date:Array(30).fill(0),weightBefore:Array(SipeWeight.SIZE).fill(0),weightExact:Array(SipeWeight.SIZE).fill(0),weightAfter:Array(SipeWeight.SIZE).fill(0)};state.users.u.weightBefore[65]=10;state.users.u.weightExact[65]=20;state.users.u.weightAfter[65]=30;tradeMarket='weight';tradeMode='buy';tradeContractType='exact'");
 const quote=run('quoteShares(100)');near(quote.value,100);
 near(Pricing.delta(Weight.initialInventory(1000),[65],quote.shares,1000),100);
 const p=Weight.initialProbabilities(),contract=type=>Weight.indices(type,65).reduce((sum,i)=>sum+p[i],0);
 near(run('portfolio(user())'),900+10*contract('before')+20*contract('exact')+30*contract('after'));
 assert.equal(run("settlementPortfolio(user(),{sex:0,birth:'2027-01-27',weight:128})"),960);
 assert.equal(run("settlementPortfolio(user(),{sex:0,birth:'2027-01-27',weight:127})"),910);
 assert.equal(run("settlementPortfolio(user(),{sex:0,birth:'2027-01-27',weight:129})"),930);
 assert.match(run("renderHoldingRows(user(),null,{sex:0,birth:'2027-01-27',weight:128})"),/8 lb 0 oz exactly/);
 assert.equal(run('selectedTradeHoldings()'),20);
 assert.equal(run("sellPositions().filter(p=>p.market==='weight').length"),3);
 assert.equal(run("tradeOutcomeLabel({market:'weight',outcome:65,contractType:'after'})"),'8 lb 0 oz or more');
});


test('normal starting odds integrate ounce intervals and preserve tail mass at every liquidity',()=>{
 const probabilities=Weight.initialProbabilities(),center=Weight.index(Weight.PRIOR_MEAN);
 near(probabilities.reduce((a,p)=>a+p,0),1);
 assert.ok(probabilities.every(p=>Number.isFinite(p)&&p>0));
 assert.equal(probabilities.indexOf(Math.max(...probabilities)),center);
 for(let offset=1;offset<=32;offset++)near(probabilities[center-offset],probabilities[center+offset]);
 const withinOneSD=probabilities.slice(center-Weight.PRIOR_SD,center+Weight.PRIOR_SD+1).reduce((a,p)=>a+p,0);
 assert.ok(withinOneSD>.68&&withinOneSD<.70);
 assert.ok(probabilities[0]>.007&&probabilities[0]<.009);
 assert.ok(probabilities.at(-1)>.00008&&probabilities.at(-1)<.00011);
 for(const b of [1000,6308.724118235002]){
  const q=Weight.initialInventory(b);assert.ok(q.every(Number.isFinite));
  Pricing.softmax(q,b).forEach((p,i)=>near(p,probabilities[i]));
 }
});

test('normal initialization is idempotent and never reprices trades, holdings, or custom odds',()=>{
 const fresh={users:{u:{cash:500,sex:[1,2],date:[3]}},sexQ:[1,2],dateQ:[3,4],weightQ:Array(Weight.SIZE).fill(0)};
 const before=JSON.stringify({users:fresh.users,sexQ:fresh.sexQ,dateQ:fresh.dateQ});
 assert.equal(Weight.initializeOdds(fresh,2000),true);
 assert.equal(JSON.stringify({users:fresh.users,sexQ:fresh.sexQ,dateQ:fresh.dateQ}),before);
 const initialized=JSON.stringify(fresh);assert.equal(Weight.initializeOdds(fresh,2000),false);assert.equal(JSON.stringify(fresh),initialized);
 for(const state of [
  {weightQ:Array(Weight.SIZE).fill(0),weightTrades:[{side:'buy'},{side:'sell'}]},
  {weightQ:Array(Weight.SIZE).fill(0),users:{u:{weightExact:[1]}}},
  {weightQ:Array.from({length:Weight.SIZE},(_,i)=>i)},
 ]){const original=JSON.stringify(state);assert.equal(Weight.initializeOdds(state,2000),false);assert.equal(JSON.stringify(state),original)}
});

test('existing untouched markets receive the prior once and direct trades use the same starting odds',async t=>{
 const h=await createHarness();t.after(()=>h.close());
 const {session,response}=await h.signIn(),id=response.body.current;
 const reset=async()=>{const s=(await h.query('SELECT data FROM babymarket_state WHERE id=1')).rows[0].data;s.weightQ=Array(Weight.SIZE).fill(0);delete s.weightPriorVersion;await h.query('UPDATE babymarket_state SET data=$1 WHERE id=1',[JSON.stringify(s)]);return s};
 await reset();const seeded=(await h.request(null,{cookie:session})).body;
 Pricing.softmax(seeded.weightQ,seeded.liquidity).forEach((p,i)=>near(p,Weight.initialProbabilities()[i]));
 assert.equal(JSON.stringify(seeded.users[id]),JSON.stringify(response.body.users[id]));
 assert.deepEqual((await h.request()).body.weightQ,seeded.weightQ);
 await reset();const k=Weight.index(Weight.PRIOR_MEAN);
 const buy=await h.request({contractType:'exact',mode:'buy',amount:25,outcome:k},{route:'weight-contract',cookie:session});assert.equal(buy.code,200);
 const traded=(await h.request()).body;const expected=Weight.initialInventory(traded.liquidity);expected[k]+=buy.body.trade.shares;
 traded.weightQ.forEach((q,i)=>near(q,expected[i]));
 const stored=(await h.query('SELECT data FROM babymarket_state WHERE id=1')).rows[0].data;delete stored.weightPriorVersion;
 await h.query('UPDATE babymarket_state SET data=$1 WHERE id=1',[JSON.stringify(stored)]);
 assert.deepEqual((await h.request()).body.weightQ,traded.weightQ);
});


test('reference bounds accept endpoint buys, reject outside buys, and preserve legacy sales',async t=>{
 const h=await createHarness();t.after(()=>h.close());
 const {session,response}=await h.signIn(),id=response.body.current;
 const trade=(contractType,mode,outcome,amount=1)=>h.request({contractType,mode,outcome,amount},{route:'weight-contract',cookie:session});
 const first=Weight.index(Weight.SELECT_MIN),last=Weight.index(Weight.SELECT_MAX);
 for(const type of Weight.types){
  for(const k of [first,last])assert.equal((await trade(type,'buy',k)).code,200);
  for(const k of [first-1,last+1])assert.equal((await trade(type,'buy',k)).code,400);
  assert.ok(Weight.wins('before',first,32));assert.ok(Weight.wins('after',last,240));
 }
 const s=(await h.query('SELECT data FROM babymarket_state WHERE id=1')).rows[0].data;
 const legacy=Weight.index(64);s.users[id].weightExact[legacy]=2;s.users[id].weightExactBasis[legacy]=0.01;s.weightQ[legacy]+=2;
 await h.query('UPDATE babymarket_state SET data=$1 WHERE id=1',[JSON.stringify(s)]);
 const sold=await trade('exact','sell',legacy,2);assert.equal(sold.code,200);
 const after=(await h.request()).body;
 assert.equal(after.users[id].weightExact[legacy],0);
 after.weightQ.forEach((q,i)=>near(q,s.weightQ[i]-(i===legacy?2:0)));
});

test('weight controls use reference bounds and retain legacy holdings in sell choices',()=>{
 const elements=new Proxy({}, {get:(target,id)=>target[id]||(target[id]={value:'',innerHTML:'',setAttribute(){},classList:{toggle(){}},getBoundingClientRect:()=>({left:0,width:500})})});
 Object.defineProperty(elements.tradeOutcome,'options',{get(){return [...this.innerHTML.matchAll(/<option value="(\d+)"( disabled)?/g)].map(m=>({value:m[1],disabled:!!m[2]}))}});
 const context=vm.createContext({SipeWeight:Weight,SipePricing:Pricing,document:{getElementById:id=>elements[id]}});
 for(const file of ['app-part1.js','app-part2.js','app-weight.js'])vm.runInContext(fs.readFileSync(require.resolve('../'+file),'utf8'),context);
 const run=code=>vm.runInContext(code,context);
 vm.runInContext(fs.readFileSync(require.resolve('../app-part3.js'),'utf8').split('\npopulateSettlementDates();')[0],context);
 run("render=()=>{};drawActivityVolume=()=>{};state.current='u';state.users.u={cash:1000,weightExact:Array(SipeWeight.SIZE).fill(0)};state.users.u.weightExact[1]=2;tradeMarket='weight';tradeMode='buy';tradeContractType='exact';rebuildWeightOutcomeOptions();renderWeightMarket()");
 assert.equal(elements.weightCutoff.min,25);assert.equal(elements.weightCutoff.max,78);
 assert.equal(elements.tradeOutcome.options.length,54);
 assert.equal(elements.tradeOutcome.options[0].value,'25');assert.equal(elements.tradeOutcome.options.at(-1).value,'78');
 assert.equal((elements.weightChart.innerHTML.match(/<circle/g)||[]).length,54);
 elements.weightChart.onclick({clientX:10});assert.equal(run('weightCutoff'),25);
 elements.weightChart.onclick({clientX:490});assert.equal(run('weightCutoff'),78);
 run("setWeightCutoff(79)");assert.equal(run('weightCutoff'),78);
 run("tradeMode='sell';rebuildWeightOutcomeOptions(1)");
 assert.ok(elements.tradeOutcome.options.some(o=>o.value==='1'&&!o.disabled));assert.equal(elements.tradeOutcome.value,'1');
});

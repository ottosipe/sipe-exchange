const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Activity=require('../activity');
const end=Date.parse('2026-12-12T17:15:30Z'),start=end-Activity.DAY;
const trade=(at,fields={})=>({id:String(at),userId:'u1',market:'sex',outcome:0,side:'buy',points:10,shares:20,createdAt:new Date(at).toISOString(),...fields});

test('24-hour volume includes exact boundaries and excludes older/future trades',()=>{
 const trades=[trade(start-1),trade(start),trade(start+10000,{side:'sell',points:5}),trade(end),trade(end+1)];
 const buckets=Activity.buckets(trades,'sex',start,end,Activity.MINUTE);
 assert.equal(buckets.length,1441);
 assert.equal(buckets[0].sp[0],15);
 assert.equal(buckets.at(-1).sp[0],10);
 assert.equal(buckets.reduce((sum,b)=>sum+b.sp[0],0),25);
 assert.ok(buckets.slice(1,-1).every(b=>b.sp[0]===0));
});

test('daily volume sums buys/sells and all birthday contract types on UTC days',()=>{
 const trades=[trade(start,{market:'date',contractType:'before',outcome:1}),trade(start+1000,{market:'date',contractType:'exact',outcome:14}),trade(end,{market:'date',contractType:'after',outcome:29,side:'sell',points:5}),trade(end)];
 const buckets=Activity.buckets(trades,'date',start,end,Activity.DAY);
 assert.deepEqual(buckets.map(b=>b.sp[0]),[20,5]);
 assert.deepEqual(buckets.map(b=>b.shares[0]),[40,20]);
 assert.equal(buckets[0].at,Date.parse('2026-12-11T00:00:00Z'));
});

test('price history retains the opening price at the rolling cutoff',()=>{
 const points=[{at:start-100,boy:.4},{at:start+100,boy:.6},{at:end+100,boy:.8}];
 assert.deepEqual(Activity.priceWindow(points,start,end),[{at:start,boy:.4},{at:start+100,boy:.6},{at:end,boy:.6}]);
 assert.deepEqual(Activity.priceWindow([],start,end),[]);
});

function apiHarness(){
 const queries=[];
 const ledger=Array.from({length:15},(_,i)=>trade(end-i*60000));
 ledger.push(trade(start-1));
 const extra=[trade(start-1,{market:'date',contractType:'exact'}),trade(end,{market:'date',contractType:'after'})];
 const client={release(){},async query(sql,args){
  queries.push({sql,args});
  if(sql.includes('babymarket_sessions'))return {rowCount:1,rows:[{user_id:'u1'}]};
  if(sql.includes('babymarket_state'))return {rowCount:1,rows:[{data:{users:{u1:{name:'Test'}},dateNewTrades:extra}}]};
  const selected=sql.includes('created_at >=')?ledger.filter(t=>Activity.inRange(t,Date.parse(args[0]),Date.parse(args[1]))):ledger;
  return {rows:selected.map(t=>({...t,user_id:t.userId,created_at:t.createdAt}))};
 }};
 class Clock extends Date{static now(){return end}}
 const sandbox={module:{exports:{}},console,Date:Clock,process:{env:{}},require(name){
  if(name==='pg')return {Pool:class{async connect(){return client}}};
  if(name==='../activity')return Activity;
  if(name==='../lib/auth')return require('../lib/auth');
  return require(name);
 }};
 vm.runInNewContext(fs.readFileSync(require.resolve('../api/trades'),'utf8'),sandbox);
 async function request(query={},cookie='__Host-bm_session='+ 'a'.repeat(64)){
  const response={setHeader(){},status(code){this.code=code;return this},json(body){this.body=body;return this}};
  await sandbox.module.exports({method:'GET',headers:{cookie,host:'sipe.exchange'},query},response);
  return response;
 }
 return {request,queries};
}

test('recent-trades API defaults to 24 hours and returns every matching trade',async()=>{
 const {request,queries}=apiHarness();
 const res=await request();
 assert.equal(res.code,200);
 assert.equal(res.body.range,'24h');
 assert.equal(res.body.start,start);
 assert.equal(res.body.end,end);
 assert.equal(res.body.trades.length,16);
 assert.ok(res.body.trades.every(t=>Activity.inRange(t,start,end)));
 assert.ok(queries.at(-1).sql.includes('created_at >= $1'));
 assert.deepEqual(Array.from(queries.at(-1).args),[new Date(start).toISOString(),new Date(end).toISOString()]);
});

test('all-time API includes older ledger and birthday trades; user history stays unfiltered',async()=>{
 const {request,queries}=apiHarness();
 const all=await request({range:'all'});
 assert.equal(all.body.trades.length,18);
 assert.equal(all.body.start,0);
 await request({user:'u1',offset:'0'});
 assert.ok(queries.at(-1).sql.includes('WHERE user_id=$1'));
 assert.ok(!queries.at(-1).sql.includes('created_at >='));
 assert.equal((await request({range:'invalid'})).code,400);
 assert.equal((await request({},'')).code,200);
});

function frontendHarness(){
 const elements=new Map([...fs.readFileSync(require.resolve('../index.html'),'utf8').matchAll(/id="([^"]+)"/g)].map(([,id])=>[id,{innerHTML:'',textContent:'',classList:{toggle(){}},setAttribute(name,value){this[name]=value}}]));
 const pending=[];
 const context=vm.createContext({console,SipeWeight:require('../weight'),SipeActivity:Activity,SipePricing:require('../pricing'),document:{getElementById(id){assert.ok(elements.has(id),'Missing element: '+id);return elements.get(id)}},fetch(url){return new Promise(resolve=>pending.push({url,resolve}))}});
 for(const file of ['app-part1.js','app-part2.js','app-weight.js','app-part3.js']){
  let source=fs.readFileSync(require.resolve('../'+file),'utf8');
  if(file==='app-part3.js')source=source.slice(0,source.indexOf('populateSettlementDates();'));
  vm.runInContext(source,context);
 }
 vm.runInContext("state.current='u1';state.users={u1:{name:'Test'}};loadWagerTotals=()=>{}",context);
 return {elements,pending,run:code=>vm.runInContext(code,context)};
}

test('shared toggle updates the unified feed and market charts, units, empty states and ignores stale requests',async()=>{
 const {elements,pending,run}=frontendHarness();
 const initial=run('loadRecentTrades()');
 assert.equal(pending[0].url,'/api/trades?range=24h');
 run("setActivityRange('all')");
 assert.equal(pending[1].url,'/api/trades?range=all');
 pending[1].resolve({ok:true,json:async()=>({range:'all',start:0,end,trades:[trade(start-1),trade(end,{market:'date',contractType:'exact',outcome:14}),trade(end,{market:'weight',contractType:'exact',outcome:65})]})});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(elements.get('sexVolumeTitle').textContent,'Trading volume by day');
 assert.equal(elements.get('dateVolumeTitle').textContent,'Trading volume by day');
 assert.match(elements.get('recentTrades').innerHTML,/trade-line/);
 assert.match(elements.get('recentTrades').innerHTML,/exactly/);
 assert.match(elements.get('recentTrades').innerHTML,/8 lb 0 oz exactly/);
 assert.equal(elements.get('weightVolumeTitle').textContent,'Trading volume by day');
 assert.equal(elements.get('activityRangeAll')['aria-pressed'],'true');
 pending[0].resolve({ok:true,json:async()=>({range:'24h',start,end,trades:[]})});
 await initial;
 assert.equal(elements.get('sexVolumeTitle').textContent,'Trading volume by day');
 run("setActivityRange('24h')");
 pending[2].resolve({ok:true,json:async()=>({range:'24h',start,end,trades:[]})});
 await new Promise(resolve=>setImmediate(resolve));
 for(const market of ['sex','date','weight']){
  assert.equal(elements.get(market+'VolumeTitle').textContent,'Trading volume by minute');
  assert.match(elements.get(market+'VolumeChart').innerHTML,/No trades in the last 24 hours/);
 }
 assert.match(elements.get('recentTrades').innerHTML,/No trades in the last 24 hours/);
 run("setVolumeMetric('sex','shares')");
 assert.match(elements.get('sexVolumeChart').innerHTML,/shares.*max/);
 run("setVolumeMetric('weight','shares')");
 assert.match(elements.get('weightVolumeChart').innerHTML,/shares.*max/);
 run("setActivityRange('all')");
 pending[3].resolve({ok:false});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(elements.get('dateVolumeChart').innerHTML,/Volume unavailable/);
 assert.match(elements.get('recentTrades').innerHTML,/Recent trades unavailable/);
});

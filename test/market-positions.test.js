const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Weight=require('../weight');

function app(){
 const elements=new Map();
 function element(){
  const classes=new Set();
  let html='';
  return {value:'',textContent:'',disabled:false,options:[],
   classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),toggle(x,on){if(on)classes.add(x);else classes.delete(x)}},
   setAttribute(key,value){this[key]=value},
   closest(){return this},querySelector(){return element()},
   set innerHTML(value){html=value;this.options=Array.from(value.matchAll(/<option value="([^"]*)"( disabled)?>/g),m=>({value:m[1],disabled:!!m[2]}))},
   get innerHTML(){return html}
  };
 }
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 for(const [,id] of html.matchAll(/id="([^"]+)"/g))elements.set(id,element());
 const context=vm.createContext({SipeWeight:Weight,SipePricing:require('../pricing'),document:{getElementById(id){assert.ok(elements.has(id),'Missing element: '+id);return elements.get(id)}}});
 for(const file of ['app-part1.js','app-part2.js','app-weight.js'])vm.runInContext(fs.readFileSync(require.resolve('../'+file),'utf8'),context);
 const run=code=>vm.runInContext(code,context);
 run("state.weightQ=Array(SipeWeight.SIZE).fill(0);state.current='u';state.users.u={cash:900,sex:[10,20],date:Array(30).fill(0),dateExact:Array(30).fill(0),dateAfter:Array(30).fill(0),weightBefore:Array(SipeWeight.SIZE).fill(0),weightExact:Array(SipeWeight.SIZE).fill(0),weightAfter:Array(SipeWeight.SIZE).fill(0)};user().date[0]=30;user().date[29]=3;user().dateExact[14]=60;user().dateAfter[18]=90;user().weightBefore[1]=131;user().weightExact[65]=262;user().weightAfter[129]=393;state.users.other={sex:[999,999],date:[]}");
 return {run,elements};
}

test('market sections show only the signed-in user’s holdings and live values across all contract types',()=>{
 const {run,elements}=app();
 run('renderMarketPositions()');
 const sex=elements.get('sexPositions').innerHTML,date=elements.get('datePositions').innerHTML,weight=elements.get('weightPositions').innerHTML;
 assert.match(sex,/Boy/);assert.match(sex,/Girl/);assert.match(sex,/§5\.00/);assert.match(sex,/§10\.00/);
 assert.doesNotMatch(sex,/999|Jan|lb/);
 assert.match(date,/On or before Jan 13/);assert.match(date,/Exact day Jan 27/);assert.match(date,/On or after Jan 31/);
 assert.match(date,/§1\.00/);assert.match(date,/§2\.00/);assert.match(date,/§36\.00/);
 assert.match(weight,/4 lb 0 oz or less/);assert.match(weight,/8 lb 0 oz exactly/);assert.match(weight,/12 lb 0 oz or more/);
 assert.match(weight,/§2\.00/);assert.match(weight,/§6\.00/);
 assert.equal((sex.match(/>Sell<\/button>/g)||[]).length,2);
 assert.equal((date.match(/>Sell<\/button>/g)||[]).length,4);
 assert.equal((weight.match(/>Sell<\/button>/g)||[]).length,3);
 run("settlementPreview={sex:1,birth:'2027-01-31',weight:192};renderMarketPositions()");
 assert.equal(elements.get('sexPositions').innerHTML,sex);
 run('state.sexQ=[1000*Math.log(.75),1000*Math.log(.25)];renderMarketPositions()');
 assert.match(elements.get('sexPositions').innerHTML,/§7\.50/);
 run('user().sex=[0,0];renderMarketPositions()');
 assert.match(elements.get('sexPositions').innerHTML,/No open positions/);
 assert.doesNotMatch(elements.get('sexPositions').innerHTML,/<button/);
 run('state.current=null;renderMarketPositions()');
 for(const market of ['sex','date','weight'])assert.doesNotMatch(elements.get(market+'Positions').innerHTML,/<button/);
});

test('each sell button opens the matching owned contract with a valid full-position quote',()=>{
 const {run,elements}=app();
 const positions=run('sellPositions()');
 for(const p of positions){
  run('renderMarketPositions()');
  const html=elements.get(p.market+'Positions').innerHTML;
  const action=`openPositionSell('${p.market}','${p.type}',${p.index})`;
  assert.ok(html.includes(`onclick="${action}"`));
  run(action);
  assert.equal(run('tradeMarket'),p.market);
  assert.equal(run('tradeMode'),'sell');
  assert.equal(run('tradeContractType'),p.type);
  assert.equal(elements.get('tradeOutcome').value,String(p.index));
  assert.equal(run('sellMaxFullShares'),run('selectedTradeHoldings()'));
  assert.equal(elements.get('confirmTrade').disabled,false);
  assert.match(elements.get('quote').textContent,/shares sold.*proceeds/);
 }
});

test('selling retains fractional shares precisely and ignores positions no longer held',()=>{
 const {run,elements}=app();
 run("user().sex[1]=0.000123456789;openPositionSell('sex','sex',1)");
 assert.equal(run('sellMaxFullShares'),0.000123456789);
 assert.equal(elements.get('confirmTrade').disabled,false);
 elements.get('tradeOverlay').classList.add('hidden');
 run("user().sex[1]=0;openPositionSell('sex','sex',1)");
 assert.equal(elements.get('tradeOverlay').classList.contains('hidden'),true);
});


test('open positions show unrealized gains and losses against each contract’s average purchase cost',()=>{
 const {run,elements}=app();
 run("acquisitionCosts={u:{sex:[.2,.7],date:Array(30).fill(.1)}};user().dateExactBasis=Array(30).fill(.01);user().dateAfterBasis=Array(30).fill(.5);user().weightBeforeBasis=Array(SipeWeight.SIZE).fill(.01);user().weightExactBasis=Array(SipeWeight.SIZE).fill(.02);user().weightAfterBasis=Array(SipeWeight.SIZE).fill(.01);renderMarketPositions()");
 const html=market=>elements.get(market+'Positions').innerHTML;
 const pnl=(market,style,value)=>assert.ok(html(market).includes('market-position-pnl '+style+'" title="Unrealized gain or loss versus average purchase cost for shares still held">Unrealized '+value));
 pnl('sex','up','+§3.00');pnl('sex','down','-§4.00');
 pnl('date','down','-§2.00');pnl('date','up','+§1.40');pnl('date','down','-§9.00');
 pnl('weight','up','+§0.69');pnl('weight','down','-§3.24');pnl('weight','up','+§2.07');
 // Only shares still held contribute; simulated settlement must not change live P&L.
 run("user().sex[0]=5;settlementPreview={sex:1,birth:'2027-01-27',weight:128};renderMarketPositions()");
 pnl('sex','up','+§1.50');
 run('state.sexQ=[1000*Math.log(.75),1000*Math.log(.25)];renderMarketPositions()');
 pnl('sex','up','+§2.75');
});

test('unknown basis stays neutral, zero basis is valid, and sub-cent changes round to zero',()=>{
 const {run,elements}=app();
 run('renderMarketPositions()');
 assert.match(elements.get('sexPositions').innerHTML,/market-position-pnl neutral.*Average purchase cost is unavailable.*Unrealized —/);
 run('acquisitionCosts={u:{sex:[0,.50001]}};renderMarketPositions()');
 assert.match(elements.get('sexPositions').innerHTML,/market-position-pnl up.*Unrealized \+§5\.00/);
 assert.match(elements.get('sexPositions').innerHTML,/market-position-pnl neutral.*Unrealized §0\.00/);
 for(const basis of [null,undefined,NaN,Infinity,-1]){
  run('acquisitionCosts.u.sex[0]='+String(basis)+';renderMarketPositions()');
  assert.match(elements.get('sexPositions').innerHTML,/market-position-pnl neutral.*Average purchase cost is unavailable.*Unrealized —/);
 }
});

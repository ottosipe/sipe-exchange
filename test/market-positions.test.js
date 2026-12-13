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

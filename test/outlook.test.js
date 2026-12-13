const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Pricing=require('../pricing');

function app(){
 const elements=new Map(['sexOutlook','sexOutlookValue','sexOutlookOther','dateOutlookValue'].map(id=>[id,{textContent:'',setAttribute(key,value){this[key]=value}}]));
 const context=vm.createContext({SipeWeight:require('../weight'),SipePricing:Pricing,document:{getElementById:id=>elements.get(id)}});
 vm.runInContext(fs.readFileSync(require.resolve('../app-part1.js'),'utf8'),context);
 return {elements,run:code=>vm.runInContext(code,context)};
}

test('outlook chooses Boy at 50%, then updates to the leading sex and complementary odds',()=>{
 const {run,elements}=app();
 run('renderMarketOutlook()');
 assert.equal(elements.get('sexOutlookValue').textContent,'50% Boy');
 assert.equal(elements.get('sexOutlookOther').textContent,'50% Girl');
 run('state.sexQ=[1000*Math.log(.25),1000*Math.log(.75)];renderMarketOutlook()');
 assert.equal(elements.get('sexOutlookValue').textContent,'75% Girl');
 assert.equal(elements.get('sexOutlookOther').textContent,'25% Boy');
 assert.equal(elements.get('sexOutlook')['data-outcome'],'girl');
 run('state.sexQ=[1000*Math.log(.62),1000*Math.log(.38)];renderMarketOutlook()');
 assert.equal(elements.get('sexOutlookValue').textContent,'62% Boy');
});

test('expected birthday weights daily probabilities rather than choosing the most likely day',()=>{
 const {run,elements}=app();
 // 75% Jan 27 and 25% Jan 31 average to Jan 28.
 run('state.dateQ=Array(31).fill(-Infinity);state.dateQ[14]=1000*Math.log(.75);state.dateQ[18]=1000*Math.log(.25);renderMarketOutlook()');
 assert.equal(run('marketOutlook().expectedDate'),Date.UTC(2027,0,28));
 assert.equal(elements.get('dateOutlookValue').textContent,'Jan 28, 2027');
 // Selection, timeline and settlement previews do not change the live outlook.
 run("cutoff=1;dateContractType='after';activityRange='all';settlementPreview={sex:1,birth:'2027-02-10'};renderMarketOutlook()");
 assert.equal(elements.get('dateOutlookValue').textContent,'Jan 28, 2027');
 assert.equal(elements.get('sexOutlookValue').textContent,'50% Boy');
});

test('expected birthday includes both end buckets and is stable across time zones',()=>{
 const {run}=app();
 run('state.dateQ=Array(31).fill(0)');
 assert.equal(run('marketOutlook().expectedDate'),Date.UTC(2027,0,28));
 run('state.dateQ=Array(31).fill(-Infinity);state.dateQ[0]=0');
 assert.equal(run('marketOutlook().expectedDate'),Date.UTC(2027,0,13));
 run('state.dateQ=Array(31).fill(-Infinity);state.dateQ[30]=0');
 assert.equal(run('marketOutlook().expectedDate'),Date.UTC(2027,1,12));
});

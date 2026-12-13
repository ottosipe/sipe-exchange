(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.SipeWeight=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 // One bucket per whole ounce, with separate open-ended tails.
 const MIN=64,MAX=192,SIZE=MAX-MIN+3;
 // Selectable reference range, not medical safety limits. Keep settlement indices stable.
 const SELECT_MIN=88,SELECT_MAX=141;
 // Rounded normal prior from CDC 2024 all-birth weight bands (see README).
 const PRIOR_MEAN=114,PRIOR_SD=21,PRIOR_VERSION=1;
 function normalCDF(z){
  // Abramowitz-Stegun normal-tail approximation; absolute error below 8e-8.
  const x=Math.abs(z),t=1/(1+0.2316419*x);
  const tail=Math.exp(-x*x/2)/Math.sqrt(2*Math.PI)*t*(0.319381530+t*(-0.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
  return z>=0?1-tail:tail;
 }
 function initialProbabilities(){
  return Array.from({length:SIZE},(_,i)=>{
   const low=i===0?0:normalCDF((MIN+i-1.5-PRIOR_MEAN)/PRIOR_SD);
   const high=i===SIZE-1?1:normalCDF((MIN+i-0.5-PRIOR_MEAN)/PRIOR_SD);
   return high-low;
  });
 }
 function initialInventory(liquidity){
  if(!Number.isFinite(liquidity)||liquidity<=0)throw new Error('Invalid weight liquidity');
  const probabilities=initialProbabilities(),peak=Math.max(...probabilities);
  return probabilities.map(p=>liquidity*Math.log(p/peak));
 }
 function initializeOdds(state,liquidity){
  if(state.weightPriorVersion||(state.weightTrades||[]).length)return false;
  if(Object.values(state.users||{}).some(u=>types.some(type=>(u[key(type)]||[]).some(n=>Number(n)!==0))))return false;
  // A flat inventory is the old untouched market. Never reprice existing odds.
  if(state.weightQ&&(!Array.isArray(state.weightQ)||state.weightQ.length!==SIZE||!state.weightQ.every(q=>Number.isFinite(q)&&Math.abs(q-state.weightQ[0])<1e-8)))return false;
  state.weightQ=initialInventory(liquidity);
  state.weightPriorVersion=PRIOR_VERSION;
  return true;
 }
 const types=['before','exact','after'];
 const key=type=>'weight'+({before:'Before',exact:'Exact',after:'After'}[type]);
 const ounces=index=>MIN+index-1;
 const index=ounces=>Math.max(0,Math.min(SIZE-1,Math.round(ounces)-MIN+1));
 const selectable=k=>Number.isInteger(k)&&k>=index(SELECT_MIN)&&k<=index(SELECT_MAX);
 const label=ounces=>Math.floor(ounces/16)+' lb '+(ounces%16)+' oz';
 const typeLabel=type=>({before:'Or less',exact:'Exactly',after:'Or more'}[type]);
 function indices(type,k){
  if(!types.includes(type)||!Number.isInteger(k)||k<1||k>SIZE-2)throw new Error('Choose a weight between 4 lb 0 oz and 12 lb 0 oz');
  return type==='exact'?[k]:type==='before'?Array.from({length:k+1},(_,i)=>i):Array.from({length:SIZE-k},(_,i)=>k+i);
 }
 function wins(type,k,actualOunces){
  const actual=index(actualOunces);
  return type==='exact'?actual===k:type==='before'?actual<=k:actual>=k;
 }
 function positions(user){
  return Object.fromEntries(types.flatMap(type=>{
   const field=key(type);
   return [[field,Array.from({length:SIZE},(_,i)=>Number(user[field]?.[i]||0))],
    [field+'Basis',Array.from({length:SIZE},(_,i)=>Number.isFinite(user[field+'Basis']?.[i])?user[field+'Basis'][i]:null)]];
  }));
 }
 return {MIN,MAX,SIZE,SELECT_MIN,SELECT_MAX,selectable,PRIOR_MEAN,PRIOR_SD,initialProbabilities,initialInventory,initializeOdds,types,key,ounces,index,label,typeLabel,indices,wins,positions};
});

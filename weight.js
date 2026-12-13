(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.SipeWeight=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 // One bucket per whole ounce, with separate open-ended tails.
 const MIN=64,MAX=192,SIZE=MAX-MIN+3;
 const types=['before','exact','after'];
 const key=type=>'weight'+({before:'Before',exact:'Exact',after:'After'}[type]);
 const ounces=index=>MIN+index-1;
 const index=ounces=>Math.max(0,Math.min(SIZE-1,Math.round(ounces)-MIN+1));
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
 return {MIN,MAX,SIZE,types,key,ounces,index,label,typeLabel,indices,wins,positions};
});

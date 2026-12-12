(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.SipeActivity=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const MINUTE=60000,DAY=86400000;
 function inRange(trade,start,end){
  const at=Date.parse(trade.createdAt);
  return Number.isFinite(at)&&at>=start&&at<=end;
 }
 function bucketStart(at,interval){return Math.floor(at/interval)*interval}
 function buckets(trades,market,start,end,interval){
  const first=bucketStart(start,interval),last=bucketStart(end,interval);
  const result=Array.from({length:Math.floor((last-first)/interval)+1},(_,i)=>({at:first+i*interval,sp:[0,0],shares:[0,0]}));
  for(const trade of trades){
   if(trade.market!==market||!inRange(trade,start,end))continue;
   const outcome=market==='sex'?Number(trade.outcome):0;
   if(outcome!==0&&outcome!==1)continue;
   const bucket=result[Math.floor((Date.parse(trade.createdAt)-first)/interval)];
   bucket.sp[outcome]+=Math.abs(Number(trade.points)||0);
   bucket.shares[outcome]+=Math.abs(Number(trade.shares)||0);
  }
  return result;
 }
 // Preserve the price already in effect at the start of a rolling window.
 function priceWindow(points,start,end){
  const valid=points.filter(p=>Number.isFinite(p.at)&&Number.isFinite(p.boy)).sort((a,b)=>a.at-b.at);
  if(!valid.length)return [];
  const prior=valid.filter(p=>p.at<=start).at(-1)||valid[0];
  const visible=valid.filter(p=>p.at>start&&p.at<=end);
  return [{...prior,at:start},...visible,{...(visible.at(-1)||prior),at:end}];
 }
 return {MINUTE,DAY,inRange,bucketStart,buckets,priceWindow};
});

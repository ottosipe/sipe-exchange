let weightCutoff=SipeWeight.index(SipeWeight.PRIOR_MEAN),weightContractType='exact';
function weightPrice(k,type='exact'){
 const prices=softmax(state.weightQ);
 return SipeWeight.indices(type,k).reduce((sum,i)=>sum+prices[i],0);
}
function weightContractLabel(type,k){return SipeWeight.label(SipeWeight.ounces(k))+' '+SipeWeight.typeLabel(type).toLowerCase()}
function selectWeightType(type){if(!SipeWeight.types.includes(type))return;weightContractType=type;render()}
function setWeightCutoff(k){if(!SipeWeight.selectable(k))return;weightCutoff=k;render()}
function rebuildWeightOutcomeOptions(previous){
 const held=user()?.[SipeWeight.key(tradeContractType)]||[];
 $('tradeOutcome').innerHTML=Array.from({length:SipeWeight.SIZE-2},(_,i)=>{
  const k=i+1,shares=Number(held[k]||0),disabled=tradeMode==='sell'&&shares<=1e-7;
  if(tradeMode==='buy'&&!SipeWeight.selectable(k))return '';
  if(tradeMode==='sell'&&!SipeWeight.selectable(k)&&disabled)return '';
  return '<option value="'+k+'"'+(disabled?' disabled':'')+'>'+SipeWeight.label(SipeWeight.ounces(k))+(tradeMode==='sell'?' · '+asShares(shares)+' shares':'')+'</option>';
 }).join('');
 const available=Array.from($('tradeOutcome').options).filter(o=>!o.disabled).map(o=>o.value),wanted=String(previous??weightCutoff);
 $('tradeOutcome').value=available.includes(wanted)?wanted:available.includes(String(weightCutoff))?String(weightCutoff):available[0]||'';
}
function weightPortfolio(u,sim=null){
 const prices=sim?null:softmax(state.weightQ);
 return SipeWeight.types.reduce((total,type)=>total+(u[SipeWeight.key(type)]||[]).reduce((sum,n,k)=>{
  if(!n)return sum;
  const price=sim?(SipeWeight.wins(type,k,sim.weight)?1:0):SipeWeight.indices(type,k).reduce((sum,i)=>sum+prices[i],0);
  return sum+Number(n)*price;
 },0),0);
}
function weightTotals(type=null,k=null){
 const spent=(state.weightTrades||[]).filter(t=>t.side==='buy'&&(!type||t.contractType===type)&&(k===null||Number(t.outcome)===k)).reduce((sum,t)=>sum+Number(t.points||0),0);
 const held=Object.values(state.users||{}).reduce((sum,u)=>sum+(type?[type]:SipeWeight.types).reduce((sum,t)=>sum+(u[SipeWeight.key(t)]||[]).reduce((sum,n,i)=>sum+(k===null||i===k?Number(n||0):0),0),0),0);
 return {spent,held};
}
function renderWeightMarket(){
 const selected=SipeWeight.label(SipeWeight.ounces(weightCutoff));
 $('weightSelected').textContent=selected;$('weightExactValue').textContent=selected;
 $('weightCutoff').min=SipeWeight.index(SipeWeight.SELECT_MIN);$('weightCutoff').max=SipeWeight.index(SipeWeight.SELECT_MAX);
 $('weightCutoff').value=weightCutoff;$('weightCutoff').setAttribute('aria-valuetext',selected);
 for(const [type,suffix] of [['before','Before'],['exact','Exact'],['after','After']]){
  const price=weightPrice(weightCutoff,type),button=$('weightType'+suffix);
  $('weightPrice'+suffix).textContent=priceTag(price);$('weightPayout'+suffix).textContent=payoutRatio(price);
  button.classList.toggle('active',type===weightContractType);button.setAttribute('aria-pressed',String(type===weightContractType));
 }
 const current=weightTotals(weightContractType,weightCutoff),total=weightTotals();
 $('weightSummary').textContent='⚖️ '+weightContractLabel(weightContractType,weightCutoff)+' · '+summarySpentShares(current.spent,current.held);
 $('weightMarketTotal').textContent='Market total: '+summarySpentShares(total.spent,total.held);
 const prices=softmax(state.weightQ),mean=prices.reduce((sum,p,i)=>sum+p*SipeWeight.ounces(i),0);
 $('weightOutlookValue').textContent=SipeWeight.label(Math.round(mean));
 const first=SipeWeight.index(SipeWeight.SELECT_MIN),last=SipeWeight.index(SipeWeight.SELECT_MAX),visible=prices.slice(first,last+1);
 const max=Math.max(...visible,.01),chart=$('weightChart');
 chart.innerHTML='<path d="M10 135H490" stroke="#2a3c59"/>'+visible.map((p,i)=>{
  const k=first+i,x=10+480*i/(last-first),y=135-120*p/max;
  return '<circle cx="'+x+'" cy="'+y+'" r="'+(k===weightCutoff?5:2)+'" fill="'+(k===weightCutoff?'#f1f6ff':'#64a1ff')+'"><title>'+SipeWeight.label(SipeWeight.ounces(k))+' · '+(p*100).toFixed(2)+'%</title></circle>';
 }).join('');
 chart.onclick=event=>{const rect=chart.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width*500;setWeightCutoff(Math.max(first,Math.min(last,first+Math.round((x-10)/480*(last-first)))))};
 drawActivityVolume('weight');
}

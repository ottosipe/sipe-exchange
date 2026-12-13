
const START=SipePricing.SIGNUP_CREDITS,dates=Array.from({length:30},(_,i)=>new Date(Date.UTC(2027,0,13+i)).toISOString().slice(0,10));const $=id=>document.getElementById(id);let state={users:{},current:null,sexQ:[0,0],dateQ:Array(30).fill(0),weightQ:SipeWeight.initialInventory(1000),weightTrades:[],history:[],liquidity:1000,economy:{participants:0,issuedSP:0}};let selectedSex=null,cutoff=14,dateContractType='exact',tradeContractType='exact',tradeMarket='sex',tradeMode='buy',sellMaxFullShares=null;let dateExtraTrades=[],dateExtraPositions={};let settlementPreview=null;const f=n=>'§'+Math.round(n).toLocaleString();const label=s=>new Date(s+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});const safe=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const user=()=>state.users[state.current];
function marketLiquidity(){return Number(state.liquidity)||SipePricing.marketLiquidity(Number(state.economy?.issuedSP||1000))}function softmax(q){return SipePricing.softmax(q,marketLiquidity())}function cost(q){return SipePricing.cost(q,marketLiquidity())}function datePrice(k,type='before'){const dp=softmax(state.dateQ);return dp.reduce((sum,v,i)=>sum+((type==='exact'?i===k:type==='after'?i>=k:i<=k)?v:0),0)}
function marketOutlook(){
 const sex=softmax(state.sexQ),birthday=softmax(state.dateQ);
 const leading=sex[0]>=.5?0:1;
 // Daily buckets start January 13. Represent the open-ended tails by
 // January 13 and February 12, so the displayed mean is an approximation.
 const meanDay=birthday.reduce((sum,probability,index)=>sum+probability*index,0);
 return {sex,leading,expectedDate:Date.UTC(2027,0,13+Math.round(meanDay))};
}
function renderMarketOutlook(){
 const outlook=marketOutlook(),names=['Boy','Girl'];
 const percent=value=>(value*100).toLocaleString('en-US',{maximumFractionDigits:1})+'%';
 $('sexOutlook').setAttribute('data-outcome',names[outlook.leading].toLowerCase());
 $('sexOutlookValue').textContent=percent(outlook.sex[outlook.leading])+' '+names[outlook.leading];
 $('sexOutlookOther').textContent=percent(outlook.sex[1-outlook.leading])+' '+names[1-outlook.leading];
 $('dateOutlookValue').textContent=new Date(outlook.expectedDate).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
}
function extraDateVolume(k){const result=emptyVolume();for(const trade of dateExtraTrades){if(Number(trade.outcome)!==k)continue;result.spTraded+=Number(trade.points)||0;result.sharesTraded+=Number(trade.shares)||0;if(trade.side==='buy'){result.buySP+=Number(trade.points)||0;result.buyShares+=Number(trade.shares)||0}else{result.sellSP+=Number(trade.points)||0;result.sellShares+=Number(trade.shares)||0}}return result}
function selectDateType(type){if(!['before','after','exact'].includes(type))return;dateContractType=type;render()}
function dateTypeLabel(type){return type==='after'?'On or after':type==='exact'?'Exact day':'On or before'}
function extraSharesHeld(type,k){return Object.values(state.users||{}).reduce((sum,u)=>sum+Number((type==='after'?u.dateAfter:u.dateExact)?.[k]||0),0)}
function mergeExtraPositions(){for(const [id,positions] of Object.entries(dateExtraPositions)){if(state.users?.[id])Object.assign(state.users[id],positions)}}
async function loadDateExtras(){try{const r=await fetch('/api/date-contract',{cache:'no-store'});if(!r.ok)throw Error('Birthday positions unavailable');const data=await r.json();dateExtraPositions=data.positions||{};dateExtraTrades=data.trades||[];mergeExtraPositions();render();renderTrade()}catch(e){console.warn('Could not load new birthday contracts',e)}}
function rebuildDateOutcomeOptions(previous){
 if(tradeMarket==='weight')return rebuildWeightOutcomeOptions(previous);
 if(tradeMarket!=='date')return;
 const start=tradeContractType==='before'?0:1;
 const last=tradeContractType==='before'&&tradeMode==='sell'&&Number(user()?.date?.[29]||0)>0?29:28;
 const held=tradeContractType==='before'?user()?.date:tradeContractType==='exact'?user()?.dateExact:user()?.dateAfter;
 const html=dates.slice(start,last+1).map((d,i)=>{
  const index=i+start,shares=Number(held?.[index]||0),disabled=tradeMode==='sell'&&shares<=1e-7;
  return '<option value="'+index+'"'+(disabled?' disabled':'')+'>'+label(d)+(tradeMode==='sell'?' · '+asShares(shares)+' shares':'')+'</option>';
 }).join('');
 $('tradeOutcome').innerHTML=html;
 const wanted=String(previous??'');
 const available=Array.from($('tradeOutcome').options).filter(o=>!o.disabled).map(o=>o.value);
 $('tradeOutcome').value=available.includes(wanted)?wanted:(available.includes(String(cutoff))?String(cutoff):available[0]||'');
}
function chooseTradeDateType(type){
 if(!['before','after','exact'].includes(type))return;
 if(tradeMode==='sell'&&!availableSellTypes().has(type))return;
 if(tradeMarket==='weight'){tradeContractType=type;weightContractType=type;rebuildWeightOutcomeOptions($('tradeOutcome').value);sellMaxFullShares=null;if(tradeMode==='sell')$('tradeAmount').value='';render();renderTrade();return}
 tradeContractType=type;dateContractType=type;
 if(type!=='before'&&cutoff<1)cutoff=1;
 rebuildDateOutcomeOptions($('tradeOutcome').value);
 sellMaxFullShares=null;if(tradeMode==='sell')$('tradeAmount').value='';
 render();renderTrade();
}
function portfolio(u){let sp=softmax(state.sexQ),dp=softmax(state.dateQ);const before=u.date.reduce((a,n,i)=>a+n*dp.slice(0,i+1).reduce((x,y)=>x+y,0),0);const after=(u.dateAfter||[]).reduce((a,n,i)=>a+n*dp.slice(i).reduce((x,y)=>x+y,0),0);const exact=(u.dateExact||[]).reduce((a,n,i)=>a+n*(dp[i]||0),0);return u.cash+u.sex.reduce((a,n,i)=>a+n*sp[i],0)+before+after+exact+weightPortfolio(u)}
function holdingsValue(u){return Math.max(0,portfolio(u)-Number(u.cash||0))}
function spExact(n){return "§"+Number(n||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}
function signedSP(n){return (n<0?"-":n>0?"+":"")+"§"+Math.abs(Number(n)||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}
function participantName(name,relationship){return safe(name||"Player")+(relationship?" ("+safe(relationship)+")":"")}
function positionSummary(emoji,market,shares,average){
 const paid=average!==null&&average!==undefined&&Number.isFinite(Number(average))?priceTag(Number(average)):'—';
 return emoji+' '+safe(market)+' · '+asShares(shares)+' shares · '+paid;
}
function renderHoldingRows(u,basis,sim=null,showPerformance=false){
 const rows=[];
 const add=(emoji,market,shares,average,currentPrice)=>{
  if(!(Number(shares)>0.0001))return;
  const main='<div class="holding-compact"><span class="holding-compact-label">'+positionSummary(emoji,market,shares,average)+'</span><strong class="holding-compact-value">'+spExact(shares*currentPrice)+'</strong></div>';
  if(!showPerformance){rows.push(main);return;}
  const paid=average===null||average===undefined?NaN:Number(average);
  const hasBasis=Number.isFinite(paid)&&paid>=0;
  const change=hasBasis?(currentPrice-paid)*shares:NaN;
  const nearZero=hasBasis&&Math.abs(change)<0.005;
  const changeText=!hasBasis?'—':nearZero?'§0.00':signedSP(change);
  const changeStyle=!hasBasis||nearZero?'neutral':change>0?'up':'down';
  rows.push('<div class="position-with-pnl">'+main
   +'<div class="position-pnl-row"><span>'+(sim?'Settlement ':'Current ')+priceTag(currentPrice)+'</span>'
   +'<strong class="position-pnl-value '+changeStyle+'" title="'+(sim?'Simulated settlement gain or loss':'Unrealized gain or loss')+' versus average cost paid">'+changeText+'</strong></div></div>');
 };
 const prices=softmax(state.sexQ);
 for(let j=0;j<2;j++)add(j===0?'💙':'🩷',j===0?'Boy':'Girl',Number(u.sex?.[j]||0),basis?.sex?.[j],sim?(sim.sex===j?1:0):prices[j]);
 for(let j=0;j<(u.date?.length||0);j++)add('📅','On or before '+label(dates[j]),Number(u.date[j]||0),basis?.date?.[j],sim?(sim.birth<=dates[j]?1:0):datePrice(j));
 for(let j=0;j<(u.dateAfter?.length||0);j++)add('📅','On or after '+label(dates[j]),Number(u.dateAfter[j]||0),u.dateAfterBasis?.[j],sim?(sim.birth>=dates[j]?1:0):datePrice(j,'after'));
 for(let j=0;j<(u.dateExact?.length||0);j++)add('📅','Exactly '+label(dates[j]),Number(u.dateExact[j]||0),u.dateExactBasis?.[j],sim?(sim.birth===dates[j]?1:0):datePrice(j,'exact'));
 for(const type of SipeWeight.types){const key=SipeWeight.key(type);for(let j=1;j<SipeWeight.SIZE-1;j++)if(Number(u[key]?.[j])>0.0001)add('⚖️',weightContractLabel(type,j),Number(u[key]?.[j]||0),u[key+'Basis']?.[j],sim?(SipeWeight.wins(type,j,sim.weight)?1:0):weightPrice(j,type));}
 return rows.join('')||'<div class="position-list-empty">No shares held</div>';
}function initial(){return {cash:START,sex:[0,0],date:Array(29).fill(0)}}
let loginEmail=null,loginBusy=false,loginRetryAt=0,loginTimer=null,authRevision=0;
function openAccount(){if(user())openUserTrades(state.current);else openLogin()}
function openLogin(){closeTrade();closeUserTrades();$('gate').classList.remove('hidden');$('email').focus()}
function closeLogin(){if(loginBusy)return;$('email').value='';resetLogin();$('gate').classList.add('hidden');$('account').focus()}

function updateLoginButtons(){
 const remaining=Math.max(0,Math.ceil((loginRetryAt-Date.now())/1000));
 $('registerButton').disabled=loginBusy||(!loginEmail&&remaining>0);
 $('registerButton').textContent=loginBusy?'Please wait…':loginEmail?'Verify & enter →':remaining?'Try again in '+remaining+'s':'Email me a code →';
 $('resendButton').disabled=loginBusy||remaining>0;
 $('resendButton').textContent=remaining?'Resend in '+remaining+'s':'Resend code';
 $('changeEmailButton').disabled=loginBusy;$('closeLoginButton').disabled=loginBusy;
 if(!remaining&&loginTimer){clearInterval(loginTimer);loginTimer=null}
}
function loginCooldown(seconds){
 loginRetryAt=Date.now()+Math.max(0,Number(seconds)||0)*1000;
 if(loginTimer)clearInterval(loginTimer);
 loginTimer=setInterval(updateLoginButtons,1000);updateLoginButtons();
}
function resetLogin(){
 if(loginBusy)return;
 loginEmail=null;loginRetryAt=0;
 if(loginTimer)clearInterval(loginTimer);loginTimer=null;
 $('email').readOnly=false;$('loginCode').value='';$('loginCode').required=false;
 $('name').value='';$('relationship').value='';$('otherRel').value='';
 for(const id of ['profileFields','customRel','codeField','codeActions'])$(id).classList.add('hidden');
 $('gateTitle').textContent='Join the market';
 $('gateDescription').textContent="We'll email you a six-digit code to sign in. Your email stays private.";
 $('gateError').textContent='';updateLoginButtons();$('email').focus();
}
async function sendLoginCode(){
 const email=$('email').value.trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email.');
 const res=await fetch('/api/market',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'request-code',email})});
 const data=await res.json();
 if(data.retryAfter)loginCooldown(data.retryAfter);
 if(!res.ok)throw Error(data.error||'Could not send your code');
 loginEmail=email;$('email').value=email;$('email').readOnly=true;
 $('loginCode').value='';$('loginCode').required=true;
 $('codeField').classList.remove('hidden');$('codeActions').classList.remove('hidden');
 $('gateTitle').textContent='Check your email';
 $('gateDescription').textContent='Enter the code we sent to '+email+'.';
 $('loginCode').focus();
}
async function resendLoginCode(){
 if(loginBusy||Date.now()<loginRetryAt)return;
 loginBusy=true;$('gateError').textContent='';updateLoginButtons();
 try{await sendLoginCode()}catch(e){$('gateError').textContent=e.message}
 finally{loginBusy=false;updateLoginButtons()}
}
async function register(){
 if(loginBusy)return;
 loginBusy=true;$('gateError').textContent='';updateLoginButtons();
 try{
  if(!loginEmail){await sendLoginCode();return}
  const code=$('loginCode').value.trim(),name=$('name').value.trim();
  let relationship=$('relationship').value;if(relationship==='Other')relationship=$('otherRel').value.trim();
  if(!/^\d{6}$/.test(code))throw Error('Enter the six-digit code from your email.');
  const res=await fetch('/api/market',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'verify-code',code,name,relationship})});
  const data=await res.json();
  if(!res.ok){
   if(data.needsProfile){$('profileFields').classList.remove('hidden');$('name').focus()}
   throw Error(data.error||'Could not sign in');
  }
  authRevision++;state=data;loginBusy=false;closeLogin();
  mergeExtraPositions();render();loadDateExtras();loadRecentTrades();fetchHistoricalOdds();
 }catch(e){$('gateError').textContent=e.message}
 finally{loginBusy=false;updateLoginButtons()}
}
function chooseSex(s){selectedSex=s;render()}function setCutoff(k){cutoff=k;render()}function asShares(n){return Number(n||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}function priceTag(v){return "§"+Number(v).toFixed(3)}function payoutRatio(v){return Number.isFinite(v)&&v>0?'1:'+(1/v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' payout':'1:∞ payout'}let volumeMetric={sex:'sp',date:'sp',weight:'sp'},activityRange='24h',activityData=null,activityError=false,selectedBucket=null;
function setVolumeMetric(market,metric){
 if(!['sex','date','weight'].includes(market)||!['sp','shares'].includes(metric))return;
 volumeMetric[market]=metric;
 drawSexVolume();drawDateVolume();drawActivityVolume('weight');
}
function updateVolumeToggles(){
 for(const market of ['sex','date','weight']){
  $(market+'MetricSP').classList.toggle('active',volumeMetric[market]==='sp');
  $(market+'MetricShares').classList.toggle('active',volumeMetric[market]==='shares');
  $(market+'MetricSP').setAttribute('aria-pressed',String(volumeMetric[market]==='sp'));
  $(market+'MetricShares').setAttribute('aria-pressed',String(volumeMetric[market]==='shares'));
 }
}
function drawDateDots(){
 const vals=softmax(state.dateQ).slice(0,29);
 const peak=Math.min(1,Math.max(.08,...vals)*1.16);
 const x=i=>10+480*i/28,y=p=>140-130*Math.min(1,Math.max(0,p/peak));
 let svg='<path d="M0 10H500 M0 75H500 M0 140H500" stroke="#2a3c59" stroke-dasharray="4 6" fill="none"/>';
 svg+='<text x="490" y="9" font-size="10" text-anchor="end" fill="#91a8c9">'+(peak*100).toFixed(1)+'% scale</text>';
 svg+='<path d="M'+x(cutoff).toFixed(2)+' 11V143" stroke="#7099d0" stroke-dasharray="3 5" opacity=".5"/>';
 for(let i=0;i<vals.length;i++){
  const p=vals[i],cx=x(i),cy=y(p),current=i===cutoff;
  const day=i===0?'On '+label(dates[i])+' or earlier':'Born on '+label(dates[i]);
  const title=day+' · '+(p*100).toFixed(2)+'% daily chance · '+(i===0&&dateContractType!=='before'?'Jan 14 is the earliest selectable day for this contract':priceTag(datePrice(i,dateContractType))+' '+dateTypeLabel(dateContractType).toLowerCase()+' price');
  svg+='<circle cx="'+cx.toFixed(2)+'" cy="'+cy.toFixed(2)+'" r="'+(current?5.5:3.8)+'" fill="'+(current?'#b3d5ff':'#64a1ff')+'" stroke="'+(current?'#f6fbff':'#182947')+'" stroke-width="'+(current?'2':'1')+'" pointer-events="none"/>';
  svg+='<circle class="chart-dot-select" cx="'+cx.toFixed(2)+'" cy="'+cy.toFixed(2)+'" r="9" fill="transparent" tabindex="0" role="button" aria-label="'+safe(title)+'" onclick="setCutoff('+i+')" onkeydown="if(event.key===&#39;Enter&#39;||event.key===&#39; &#39;){event.preventDefault();setCutoff('+i+')}"><title>'+safe(title)+'</title></circle>';
 }
 $('dateChart').innerHTML=svg;
}
function setActivityRange(range){
 if(!['24h','all'].includes(range)||range===activityRange)return;
 activityRange=range;activityData=null;activityError=false;selectedBucket=null;
 updateActivityViews();loadRecentTrades();
}
function activityInterval(){return activityRange==='24h'?SipeActivity.MINUTE:SipeActivity.DAY}
function activityBounds(){
 const end=activityData?.end??Date.now();
 if(activityRange==='24h')return [activityData?.start??end-SipeActivity.DAY,end];
 const times=(activityData?.trades||[]).map(t=>Date.parse(t.createdAt)).filter(Number.isFinite);
 const history=(historicalOdds?.points||[]).map(p=>p.at).filter(at=>Number.isFinite(at)&&at<=end);
 const first=[...times,...history].reduce((earliest,at)=>Math.min(earliest,at),end);
 return [SipeActivity.bucketStart(first,SipeActivity.DAY),end];
}
function activityTime(ms){
 return activityRange==='24h'?historicalTime(ms):new Date(ms).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
}
function activityBuckets(market){
 const [start,end]=activityBounds();
 return SipeActivity.buckets(activityData?.trades||[],market,start,end,activityInterval());
}
function bucketCenter(at){
 const [start,end]=activityBounds();
 return (Math.max(start,at)+Math.min(end,at+activityInterval()))/2;
}
function activityX(at){const [start,end]=activityBounds();return 10+480*(at-start)/Math.max(1,end-start)}
function selectBucket(at){
 const [start,end]=activityBounds(),interval=activityInterval();
 selectedBucket=SipeActivity.bucketStart(Math.min(end,Math.max(start,at)),interval);
 drawHistoricalOdds();drawSexVolume();
}
function chartBucketAtEvent(event,svg){
 const bounds=svg.getBoundingClientRect();
 if(!bounds.width)return;
 const x=(event.clientX-bounds.left)*500/bounds.width;
 const fraction=Math.max(0,Math.min(1,(x-10)/480));
 const [start,end]=activityBounds();
 selectBucket(start+fraction*(end-start));
}
function selectedBucketSummary(){
 const out=$('sexHourSummary');if(!out)return;
 if(!activityData){out.textContent=activityError?'Trading activity unavailable.':'Loading trading activity…';return}
 const [startBound,endBound]=activityBounds(),interval=activityInterval();
 const first=SipeActivity.bucketStart(startBound,interval),last=SipeActivity.bucketStart(endBound,interval);
 const start=selectedBucket===null?last:Math.max(first,Math.min(last,selectedBucket));
 if(selectedBucket!==null)selectedBucket=start;
 const bucket=activityBuckets('sex').find(v=>v.at===start);
 const cutoff=Math.min(endBound,start+interval-1);
 const points=(historicalOdds?.points||[]).filter(p=>Number.isFinite(p.at)&&p.at<=cutoff);
 const boy=points.length?Number(points[points.length-1].boy):historicalOdds?.points?.[0]?.boy??softmax(state.sexQ)[0];
 out.textContent=activityTime(start)+(activityRange==='all'?' UTC':'')+' · Boy '+priceTag(boy)+' / Girl '+priceTag(1-boy)+' · Boy volume '+formatSP(bucket?.sp?.[0])+' ('+asShares(bucket?.shares?.[0])+' shares) · Girl volume '+formatSP(bucket?.sp?.[1])+' ('+asShares(bucket?.shares?.[1])+' shares)';
}
function drawDateVolume(){drawActivityVolume('date')}
function drawSexVolume(){drawActivityVolume('sex');selectedBucketSummary()}
function drawActivityVolume(market){
 const metric=volumeMetric[market],svgEl=$(market+'VolumeChart');
 const [start,end]=activityBounds(),interval=activityInterval(),minute=activityRange==='24h';
 $(market+'VolumeTitle').textContent=minute?'Trading volume by minute':'Trading volume by day';
 $(market+'VolumeCaption').textContent='Buy + sell volume'+(market==='date'?' · all birthday contract types':market==='weight'?' · all weight contract types':'')+' · '+(minute?'last 24 hours, including zero-trade minutes':'all time, including zero-trade days (UTC)');
 svgEl.setAttribute('aria-label',(minute?'Minute':'Daily')+' trading volume'+(market==='sex'?' by Boy and Girl':market==='weight'?' for all weight contracts':' for all birthday contracts')+', including buys and sells');
 $(market+'VolumeFirst').textContent=activityTime(start);
 $(market+'VolumeLast').textContent=activityTime(end);
 updateVolumeToggles();
 if(!activityData){svgEl.innerHTML='<text x="250" y="60" text-anchor="middle" font-size="12" fill="#8da5c6">'+(activityError?'Volume unavailable':'Loading volume…')+'</text>';svgEl.onclick=null;return}
 const buckets=activityBuckets(market);
 const value=(v,i)=>Math.max(0,Number(metric==='sp'?v.sp[i]:v.shares[i])||0);
 const max=buckets.reduce((peak,v)=>Math.max(peak,value(v,0)+value(v,1)),1);
 const baseline=100,scale=88/max;
 let svg='<path d="M0 100H500 M0 56H500 M0 12H500" stroke="#293b57" stroke-dasharray="4 6" fill="none"/>';
 svg+='<text x="492" y="10" font-size="10" text-anchor="end" fill="#8da5c6">'+(metric==='sp'?formatSP(max):asShares(max)+' shares')+' max</text>';
 for(const bucket of buckets){
  const cx=activityX(bucketCenter(bucket.at)),slot=480*(Math.min(end,bucket.at+interval)-Math.max(start,bucket.at))/Math.max(1,end-start);
  const width=Math.min(22,Math.max(.25,slot*.85)),boy=value(bucket,0),girl=value(bucket,1);
  if(boy+girl===0)continue;
  const boyH=boy*scale,girlH=girl*scale;
  const title=activityTime(bucket.at)+(minute?'':' UTC')+' · '+formatSP(bucket.sp[0]+bucket.sp[1])+' traded · '+asShares(bucket.shares[0]+bucket.shares[1])+' shares';
  svg+='<g><title>'+safe(title)+'</title>';
  if(boyH>0)svg+='<rect x="'+(cx-width/2).toFixed(2)+'" y="'+(baseline-boyH).toFixed(2)+'" width="'+width.toFixed(2)+'" height="'+Math.max(.75,boyH).toFixed(2)+'" fill="#64a1ff"/>';
  if(girlH>0)svg+='<rect x="'+(cx-width/2).toFixed(2)+'" y="'+(baseline-boyH-girlH).toFixed(2)+'" width="'+width.toFixed(2)+'" height="'+Math.max(.75,girlH).toFixed(2)+'" fill="#e58ac4"/>';
  svg+='</g>';
 }
 if(market==='sex'&&selectedBucket!==null)svg+='<path d="M'+activityX(bucketCenter(selectedBucket)).toFixed(2)+' 12V102" stroke="#f5f8ff" stroke-width="2" stroke-dasharray="3 3" pointer-events="none"/>';
 if(!buckets.some(v=>value(v,0)+value(v,1)>0))svg+='<text x="250" y="60" text-anchor="middle" font-size="12" fill="#8da5c6">'+(minute?'No trades in the last 24 hours':'No trades yet')+'</text>';
 svgEl.innerHTML=svg;
 svgEl.onclick=market==='sex'?event=>chartBucketAtEvent(event,svgEl):null;
}
function updateActivityViews(){
 for(const range of ['24h','all']){
  const button=$('activityRange'+(range==='24h'?'24h':'All'));
  button.classList.toggle('active',activityRange===range);
  button.setAttribute('aria-pressed',String(activityRange===range));
 }
 $('historyHint').textContent='Price history · tap anywhere to inspect a '+(activityRange==='24h'?'minute':'day');
 drawHistoricalOdds();drawSexVolume();drawDateVolume();drawActivityVolume('weight');renderRecentTrades();
}

let historicalOdds=null,historyBusy=false;
const historicalTime=ms=>new Date(ms).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});


const {Pool}=require('pg');
const crypto=require('crypto');
const Pricing=require('../pricing');
const Weight=require('../weight');
const Liquidity=require('./liquidity');
const Auth=require('../lib/auth');
const Public=require('../lib/public-data');
const LEGACY_B=180;
const pool=new Pool({connectionString:process.env.POSTGRES_URL||process.env.DATABASE_URL,max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:9000});
function initial(){return {users:{},sexQ:[0,0],dateQ:Array(31).fill(0),dateWindowVersion:2,weightQ:Array(Weight.SIZE).fill(0),history:[]}}
const economy=Liquidity.economy;
const liquidity=Liquidity.liquidity;
function visible(s,id){
 const env=economy(s),b=liquidity(s);
 const users={};
 for(const [key,u] of Object.entries(s.users))users[key]={...Public.user(u),...Weight.positions(u)};
 return {users,current:id,sexQ:s.sexQ,dateQ:s.dateQ,weightQ:s.weightQ,weightTrades:(s.weightTrades||[]).map(t=>Public.trade(t,s.users)),history:(s.history||[]).map(Public.history),liquidity:b,economy:env};
}
function fail(message,status=400){const e=new Error(message);e.status=status;throw e}
function recordMarketState(state,event){
 const b=liquidity(state);
 state.history.push({sex:Pricing.boyProbability(state.sexQ,b),date:Pricing.softmax(state.dateQ,b).slice(0,15).reduce((a,b)=>a+b,0),liquidity:b,event});
 if(state.history.length>500)state.history=state.history.slice(-500);
}
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','no-store, max-age=0');
 let client,inTransaction=false;
 try{
  if(req.method!=='GET'&&req.method!=='POST')fail('Method not allowed',405);
  if(req.method==='POST')Auth.assertSameOrigin(req);
  const body=req.body&&typeof req.body==='object'?req.body:{};
  if(req.method==='POST'&&!['request-code','verify-code','logout','trade'].includes(body.action))fail('Please request an email code to sign in.',400);
  client=await pool.connect();
  await Auth.ensureSchema(client);
  if(req.method==='POST'&&body.action==='request-code'){
   const sent=await Auth.requestCode(client,req,body.email);
   res.setHeader('Set-Cookie',sent.cookie);
   return res.status(200).json(sent.body);
  }
  const verified=req.method==='POST'&&body.action==='verify-code'?await Auth.checkCode(client,req,body.code):null;
  let responseCookies;
  await client.query('BEGIN');inTransaction=true;
  await client.query('CREATE TABLE IF NOT EXISTS babymarket_state (id integer PRIMARY KEY, data jsonb NOT NULL)');
  await client.query('CREATE TABLE IF NOT EXISTS babymarket_trades (id bigserial PRIMARY KEY, user_id text NOT NULL, market text NOT NULL, outcome integer NOT NULL, side text NOT NULL, shares double precision NOT NULL, points double precision NOT NULL, created_at timestamptz NOT NULL DEFAULT now())');
  await client.query('INSERT INTO babymarket_state(id,data) VALUES(1,$1) ON CONFLICT DO NOTHING',[JSON.stringify(initial())]);
  const result=await client.query('SELECT data FROM babymarket_state WHERE id=1 FOR UPDATE');
  const state=result.rows[0].data;
  let changed=false;
  if(!state.weightQ){state.weightQ=Array(Weight.SIZE).fill(0);changed=true;}
  if(state.dateWindowVersion!==2){
   if(!Array.isArray(state.dateQ)||state.dateQ.length!==30)fail('Date market version mismatch',500);
   const oldQ=state.dateQ;
   const first=oldQ[0]+LEGACY_B*Math.log(0.5);
   state.dateQ=[first,first,...oldQ.slice(1)];
   for(const u of Object.values(state.users)){
    const oldHold=Array.isArray(u.date)?u.date:Array(29).fill(0);
    if(oldHold.length!==29)fail('Date position length mismatch',500);
    u.date=[0,...oldHold];
   }
   await client.query("UPDATE babymarket_trades SET outcome=outcome+1 WHERE market='date'");
   state.dateWindowVersion=2;changed=true;
  }
  if(await Liquidity.synchronizeLiquidity(state,client))changed=true;
  if(Weight.initializeOdds(state,liquidity(state)))changed=true;
  let id=await Auth.sessionUser(client,req);
  if(req.method==='POST'){
   const b=body;
   if(b.action==='verify-code'){
    const email=verified.email;
    await Auth.consumeCode(client,req,verified);
    id=Object.keys(state.users).find(key=>state.users[key].email===email);
    if(!id){
     const name=String(b.name||'').trim().slice(0,45),relationship=String(b.relationship||'').trim().slice(0,35);
     if(!name||!relationship)throw Object.assign(new Error('Add your name and relationship to finish joining.'),{status:400,needsProfile:true});
     const normalizedRole=relationship.toLowerCase();
     if(normalizedRole==='mom'||normalizedRole==='dad'){
      if(Object.values(state.users).some(user=>(user.relationship||'').trim().toLowerCase()===normalizedRole))
       throw Object.assign(new Error((normalizedRole==='mom'?'Mom':'Dad')+' is already taken. Choose another relationship.'),{status:409,needsProfile:true});
     }
     id=crypto.randomUUID();
     state.users[id]={email,name,relationship:normalizedRole==='mom'?'Mom':normalizedRole==='dad'?'Dad':relationship,joinedAt:new Date().toISOString(),cash:Pricing.SIGNUP_CREDITS,sex:[0,0],date:Array(30).fill(0)};
     state.additionalIssuedSP=Number(state.additionalIssuedSP||0)+Pricing.SIGNUP_CREDITS-Pricing.SP_PER_PARTICIPANT;
     changed=true;await Liquidity.synchronizeLiquidity(state,client);recordMarketState(state,'signup');
    }
    responseCookies=await Auth.createSession(client,req,id);
   }else if(b.action==='logout'){
    await Auth.logout(client,req);
    responseCookies=[Auth.setCookie('__Host-bm_session','',0),Auth.setCookie('__Host-bm_login','',0)];id=null;
   }else if(b.action==='trade'){
    if(!id||!state.users[id])fail('Sign in first',401);
    const market=b.market,mode=b.mode,index=Number(b.outcome),amount=Number(b.amount);
    if(!['sex','date'].includes(market)||!['buy','sell'].includes(mode)||!Number.isInteger(index)||index<0||index>=(market==='sex'?2:30)||!Number.isFinite(amount)||amount<=0||amount>1000000)
     fail('Invalid trade');
    if(market==='date'&&mode==='buy'&&index===29)fail('This legacy date contract is sell-only',400);
    const user=state.users[id],q=market==='sex'?state.sexQ:state.dateQ,hold=market==='sex'?user.sex:user.date,indices=market==='sex'?[index]:Array.from({length:index+1},(_,i)=>i);
    const depth=liquidity(state);
    let shares;
    if(mode==='buy'){
     if(amount>user.cash+1e-8)fail('Insufficient Sipe Points');
     let lo=0,hi=1;while(Pricing.delta(q,indices,hi,depth)<amount&&hi<10000000)hi*=2;
     for(let i=0;i<48;i++){const mid=(lo+hi)/2;if(Pricing.delta(q,indices,mid,depth)>amount)hi=mid;else lo=mid}
     shares=lo;
    }else{
     if(amount>hold[index]+1e-7)fail('Not enough shares');
     shares=-amount;
    }
    const points=Pricing.delta(q,indices,shares,depth);
    if(!Number.isFinite(points)||!Number.isFinite(shares)||user.cash-points< -1e-6)fail('Trade could not be completed');
    indices.forEach(i=>q[i]+=shares);
    hold[index]=Math.max(0,hold[index]+shares);
    user.cash=Math.max(0,user.cash-points);
    recordMarketState(state,'trade');
    await client.query('INSERT INTO babymarket_trades(user_id,market,outcome,side,shares,points) VALUES($1,$2,$3,$4,$5,$6)',[id,market,index,mode,Math.abs(shares),Math.abs(points)]);
    changed=true;
   }else fail('Unknown action');
  }
  if(changed)await client.query('UPDATE babymarket_state SET data=$1 WHERE id=1',[JSON.stringify(state)]);
  await client.query('COMMIT');inTransaction=false;
  if(responseCookies)res.setHeader('Set-Cookie',responseCookies);
  res.status(200).json(visible(state,id&&state.users[id]?id:null));
 }catch(e){
  if(inTransaction&&client)await client.query('ROLLBACK').catch(()=>{});
  if(!e.status)console.error('Sipe Exchange API error:',e.message);
  if(e.retryAfter)res.setHeader('Retry-After',String(e.retryAfter));
  res.status(e.status||500).json({error:e.status?e.message:'Database service unavailable',...(e.retryAfter?{retryAfter:e.retryAfter}:{}),...(e.needsProfile?{needsProfile:true}:{})});
 }finally{if(client)client.release()}
};

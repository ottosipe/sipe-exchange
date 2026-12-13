const {Pool}=require('pg');
const crypto=require('crypto');
const Pricing=require('../pricing');
const Liquidity=require('./liquidity');
const Auth=require('../lib/auth');
const pool=new Pool({connectionString:process.env.POSTGRES_URL||process.env.DATABASE_URL,max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:9000});
const Weight=require('../weight');
const SIZE=Weight.SIZE;
function fail(message,status=400){const e=new Error(message);e.status=status;throw e}
function quote(q,ix,mode,amount,held,b){
 if(mode==='sell'){
  if(amount>held+1e-7)fail('You cannot sell more shares than you hold');
  const shares=Math.min(amount,held),points=-Pricing.delta(q,ix,-shares,b);
  if(!Number.isFinite(points)||points<0)fail('Invalid sale quote');
  return {shares,points};
 }
 let lo=0,hi=1;
 while(Pricing.delta(q,ix,hi,b)<amount&&hi<1e7)hi*=2;
 if(hi>=1e7)fail('Trade is too large');
 for(let k=0;k<50;k++){const mid=(lo+hi)/2;if(Pricing.delta(q,ix,mid,b)>amount)hi=mid;else lo=mid}
 const shares=lo,points=Pricing.delta(q,ix,shares,b);
 if(!Number.isFinite(shares)||!Number.isFinite(points)||shares<=0||points<=0)fail('Trade cannot be quoted');
 return {shares,points};
}
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','no-store, private');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Method not allowed'})}
 let client;
 try{
  Auth.assertSameOrigin(req);
  client=await pool.connect();
  const userId=await Auth.sessionUser(client,req);
  if(!userId)fail('Please sign in',401);
  const body=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  const type=body.contractType,mode=body.mode,outcome=Number(body.outcome),amount=Number(body.amount);
  if(!Weight.types.includes(type))fail('Choose Or less, Exactly, or Or more');
  if(!['buy','sell'].includes(mode))fail('Choose Buy or Sell');
  if(!Number.isInteger(outcome)||outcome<1||outcome>SIZE-2)fail('Invalid weight contract');
  if(mode==='buy'&&!Weight.selectable(outcome))fail('Choose a weight between '+Weight.label(Weight.SELECT_MIN)+' and '+Weight.label(Weight.SELECT_MAX));
  if(!Number.isFinite(amount)||amount<=0||amount>1000000)fail('Invalid amount');
  await client.query('BEGIN');
  const result=await client.query('SELECT data FROM babymarket_state WHERE id=1 FOR UPDATE');
  const s=result.rows[0]?.data;
  if(!s||!Array.isArray(s.weightQ)||s.weightQ.length!==SIZE||!s.users?.[userId])fail('Market unavailable',409);
  await Liquidity.synchronizeLiquidity(s,client);
  const depth=Liquidity.liquidity(s);
  Weight.initializeOdds(s,depth);
  const u=s.users[userId],ix=Weight.indices(type,outcome),key=Weight.key(type),basisKey=key+'Basis';
  if(!Array.isArray(u[key]))u[key]=Array(SIZE).fill(0);
  if(!Array.isArray(u[basisKey]))u[basisKey]=Array(SIZE).fill(null);
  const held=Number(u[key][outcome]||0),cash=Number(u.cash||0);
  if(mode==='buy'&&amount>cash+1e-7)fail('Not enough available balance');
  if(mode==='sell'&&held<amount-1e-7)fail('Not enough shares to sell');
  const trade=quote(s.weightQ,ix,mode,amount,held,depth);
  if(mode==='buy'){
    const oldBasis=Number(u[basisKey][outcome]||0);
    u[basisKey][outcome]=(oldBasis*held+trade.points)/(held+trade.shares);
    u[key][outcome]=held+trade.shares;
    u.cash=cash-trade.points;
  }else{
    u[key][outcome]=Math.max(0,held-trade.shares);
    if(u[key][outcome]<1e-8){u[key][outcome]=0;u[basisKey][outcome]=null}
    u.cash=cash+trade.points;
  }
  for(const i of ix)s.weightQ[i]+=(mode==='buy'?1:-1)*trade.shares;
  if(!Array.isArray(s.weightTrades))s.weightTrades=[];
  const record={id:crypto.randomUUID(),userId,market:'weight',contractType:type,outcome:outcome,side:mode,shares:trade.shares,points:trade.points,createdAt:new Date().toISOString()};
  s.weightTrades.push(record);
  await client.query('UPDATE babymarket_state SET data=$1::jsonb WHERE id=1',[JSON.stringify(s)]);
  await client.query('COMMIT');
  return res.status(200).json({ok:true,trade:record,cash:u.cash});
 }catch(e){
  if(client)try{await client.query('ROLLBACK')}catch{}
  console.error('Weight contract error',e.message);
  return res.status(e.status||500).json({error:e.status?e.message:'Could not process weight trade'});
 }finally{if(client)client.release()}
};


const {Pool}=require('pg');
const Auth=require('../lib/auth');
const Activity=require('../activity');
const pool=new Pool({connectionString:process.env.POSTGRES_URL||process.env.DATABASE_URL,max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:9000});
module.exports=async function(req,res){
 res.setHeader('Cache-Control','no-store, max-age=0');
 if(req.method!=='GET')return res.status(405).json({error:'Method not allowed'});
 let client;
 try{
   client=await pool.connect();
   const userId=await Auth.sessionUser(client,req);
   if(!userId)return res.status(401).json({error:'Sign in required'});
   const result=await client.query('SELECT data FROM babymarket_state WHERE id=1');
   if(!result.rowCount)return res.status(503).json({error:'Market unavailable'});
   const users=result.rows[0].data.users||{};
   if(!users[userId])return res.status(401).json({error:'Sign in to see trades'});
   let trades,hasMore=false;
   const queryUser=typeof req.query.user==='string'?req.query.user:null;
   if(queryUser!==null){
     if(!users[queryUser])return res.status(404).json({error:'User not found'});
     const offset=Number(req.query.offset||0);
     if(!Number.isInteger(offset)||offset<0||offset>100000)return res.status(400).json({error:'Invalid offset'});
     const rows=await client.query(
       'SELECT id,user_id,market,outcome,side,shares,points,created_at FROM babymarket_trades WHERE user_id=$1 ORDER BY id DESC LIMIT 51 OFFSET $2',
       [queryUser,offset]
     );
     hasMore=rows.rows.length>50;trades=rows.rows.slice(0,50);
   }else{
     const range=req.query.range||'24h';
     if(!['24h','all'].includes(range))return res.status(400).json({error:'Invalid time range'});
     const end=Date.now(),start=range==='24h'?end-Activity.DAY:0;
     const rows=await client.query(
       'SELECT id,user_id,market,outcome,side,shares,points,created_at FROM babymarket_trades WHERE created_at >= $1 AND created_at <= $2 ORDER BY created_at DESC,id DESC',
       [new Date(start).toISOString(),new Date(end).toISOString()]
     );
     const entries=rows.rows.map(t=>({id:String(t.id),userId:t.user_id,name:String(users[t.user_id]?.name||'Player'),market:t.market,outcome:t.outcome,side:t.side,shares:t.shares,points:t.points,createdAt:t.created_at}));
     entries.push(...[...(result.rows[0].data.dateNewTrades||[]),...(result.rows[0].data.weightTrades||[])].filter(t=>Activity.inRange(t,start,end)));
     entries.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
     return res.status(200).json({trades:entries,range,start,end,hasMore:false});
   }
   res.status(200).json({
     trades:trades.map(t=>({
       id:String(t.id),
       userId:t.user_id,
       name:String(users[t.user_id]?.name||'Player'),
       market:t.market,outcome:t.outcome,side:t.side,
       shares:t.shares,points:t.points,createdAt:t.created_at
     })),
     hasMore
   });
 }catch(e){
   console.error('Sipe Exchange trade activity error',e.message);
   res.status(500).json({error:'Could not load trade history'});
 }finally{if(client)client.release();}
};

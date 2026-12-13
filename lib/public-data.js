
'use strict';
// Explicit response fields: never spread a stored user, history entry, or trade.
const number=value=>Number.isFinite(Number(value))?Number(value):0;
const numbers=value=>Array.isArray(value)?value.map(number):[];
const text=value=>typeof value==='string'?value:'';
function user(u){return {name:text(u.name),relationship:text(u.relationship),joinedAt:text(u.joinedAt)||null,cash:number(u.cash),sex:numbers(u.sex),date:numbers(u.date)}}
function trade(t,users={}){
 const userId=text(t.userId??t.user_id);
 return {id:String(t.id??''),userId,name:text(users[userId]?.name)||'Player',market:text(t.market),
  ...(typeof t.contractType==='string'?{contractType:t.contractType}:{}),outcome:number(t.outcome),side:text(t.side),
  shares:number(t.shares),points:number(t.points),createdAt:(t.createdAt??t.created_at) instanceof Date?(t.createdAt??t.created_at).toISOString():text(t.createdAt??t.created_at)};
}
function history(entry){return {sex:number(entry.sex),date:number(entry.date),liquidity:number(entry.liquidity),event:text(entry.event)}}
module.exports={user,trade,history};

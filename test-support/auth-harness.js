'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createRequire}=require('node:module');
const {PGlite}=require('@electric-sql/pglite');
const ROOT=path.join(__dirname,'..');
async function createHarness(){
 const db=new PGlite(),emails=[],errors=[];
 await db.waitReady;
 const env={RESEND_API_KEY:'local-test-only',RESEND_EMAIL_DOMAIN:'example.test'};
 let deliveryFails=false,tail=Promise.resolve();
 const query=async(sql,args)=>{const r=await db.query(sql,args);return {...r,rowCount:r.rowCount??r.affectedRows}};
 class Pool{async connect(){
  const previous=tail;let release;tail=new Promise(resolve=>{release=resolve});await previous;
  return {query,release};
 }}
 const modules=new Map();
 function load(relative){
  const filename=path.join(ROOT,relative);
  if(modules.has(filename))return modules.get(filename);
  const nativeRequire=createRequire(filename);
  const sandbox={module:{exports:{}},console:{error(...args){errors.push(args)}},process:{env},Buffer,URL,AbortSignal,
   async fetch(url,options){
    if(url!=='https://api.resend.com/emails')throw Error('Unexpected outbound request');
    if(deliveryFails)return {ok:false,status:503};
    const email=JSON.parse(options.body);emails.push({...email,headers:options.headers,code:email.text.match(/code is (\d{6})/)[1]});
    return {ok:true,status:200};
   },require(name){
    if(name==='pg')return {Pool};
    if(name==='../lib/auth')return load('lib/auth.js');
    return nativeRequire(name);
   }};
  vm.runInNewContext(fs.readFileSync(filename,'utf8'),sandbox,{filename});
  modules.set(filename,sandbox.module.exports);return sandbox.module.exports;
 }
 async function request(body,options={}){
  const headers={host:'sipe.exchange',origin:'https://sipe.exchange','content-type':'application/json',cookie:options.cookie||'',...options.headers};
  const req={method:options.method||(body?'POST':'GET'),body,headers,query:options.query||{},socket:{remoteAddress:options.ip||'127.0.0.1'}};
  const res={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(value){this.body=value;return this}};
  await load('api/'+(options.route||'market')+'.js')(req,res);return res;
 }
 async function send(email='player@example.test',options={}){
  const response=await request({action:'request-code',email},options);
  return {response,cookie:response.headers['Set-Cookie']?.split(';')[0],code:emails.at(-1)?.code};
 }
 async function signIn(email='player@example.test',profile={name:'Player',relationship:'Friend'}){
  const sent=await send(email);
  const response=await request({action:'verify-code',code:sent.code,...profile},{cookie:sent.cookie});
  return {...sent,response,session:response.headers['Set-Cookie']?.[0].split(';')[0]};
 }
 return {db,query,emails,errors,env,request,send,signIn,failDelivery(value=true){deliveryFails=value},close:()=>db.close()};
}
module.exports={createHarness};

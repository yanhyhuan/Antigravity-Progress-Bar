import test from 'node:test';
import assert from 'node:assert/strict';
import {MetricsStore} from '../store.mjs';

test('manual quota refresh uses the host forceRefresh field while automatic polling keeps its cache',async t=>{
 const calls=[];
 const client={resetTrajectories(){},async call(method,body){
  if(method==='GetUserStatus')return {userStatus:{email:'quota-fixture@example.test'}};
  assert.equal(method,'RetrieveUserQuotaSummary');calls.push(body);
  return {response:{groups:[{displayName:'Gemini 4 Argon',buckets:[{bucketId:'gemini-argon-wtu-weekly',window:'weekly',remainingFraction:.4}]}]}};
 }};
 const store=new MetricsStore(client,{history:{},background:null,transcripts:{reset(){}}});t.after(()=>store.dispose());
 await store.refreshQuota();await store.refreshQuota();assert.deepEqual(calls,[{}]);
 await Promise.all([store.refreshQuota(true),store.refreshQuota(true)]);
 assert.deepEqual(calls,[{},{forceRefresh:true}]);
 assert.equal(store.quota[0].windows.weekly.remaining,.4);assert.equal(store.quota[0].windows['5h'].available,false);
});

test('hover quotaRefresh forces quota RPC while keeping fresh session cache intact',async t=>{
 const quotaCalls=[],id='11111111-1111-1111-1111-111111111111';let trajectoryCalls=0;
 const client={resetTrajectories(){},async discover(){return {pid:1};},
  async trajectory(cid){trajectoryCalls++;return {trajectory:{cascadeId:cid,steps:[],generatorMetadata:[]}};},
  async call(method,body){
   if(method==='GetUserStatus')return {userStatus:{email:'quota-fixture@example.test'}};
   assert.equal(method,'RetrieveUserQuotaSummary');quotaCalls.push(body);
   return {response:{groups:[{displayName:'Gemini',buckets:[{bucketId:'gemini-5h',window:'5h',remainingFraction:.8}]}]}};
  }};
 const store=new MetricsStore(client,{history:{load:async()=>null,save:async()=>({savedAt:'2026-11-15T00:00:00Z'})},background:null,transcripts:null});
 t.after(()=>store.dispose());
 await store.snapshot({conversationId:id});
 await store.snapshot({conversationId:id,quotaRefresh:true});
 assert.deepEqual(quotaCalls,[{},{forceRefresh:true}]);
 assert.equal(trajectoryCalls,1);
});

test('in-process account switch is detected within the 60s quota TTL without hammering quota RPCs',async t=>{
 let email='account-a@example.test',statusCalls=0,quotaCalls=0;
 const scopesSeen=[];
 const id='22222222-2222-2222-2222-222222222222';
 const client={
  resetTrajectories(){},
  async discover(){return {pid:1};},
  async trajectory(cid){return {trajectory:{cascadeId:cid,steps:[],generatorMetadata:[{chatModel:{modelDisplayName:'Gemini',usage:{responseId:'r-'+scopesSeen.length,inputTokens:10,outputTokens:10}}}]}};},
  async call(method){
   if(method==='GetUserStatus'){statusCalls++;return {userStatus:{email}};}
   assert.equal(method,'RetrieveUserQuotaSummary');quotaCalls++;
   return {response:{groups:[{displayName:'Gemini',buckets:[{bucketId:'gemini-5h',window:'5h',remainingFraction:email.startsWith('account-a')?0.9:0.2}]}]}};
  },
 };
 const store=new MetricsStore(client,{
  history:{load:async()=>null,save:async()=>({savedAt:'2026-11-28T00:00:00Z'})},
  background:null,transcripts:null,identityTtlMs:15,
  onTrajectory:async scope=>{scopesSeen.push(scope);},
 });
 t.after(()=>store.dispose());

 await store.snapshot({conversationId:id});
 const acctA=store.identity,epochA=store.epoch;
 assert.equal(statusCalls,1);assert.equal(quotaCalls,1);
 assert.equal(store.quota[0].windows['5h'].remaining,0.9);
 assert.deepEqual(scopesSeen,[acctA]);

 // Same account after identityTtlMs but within 60s quota TTL: probes GetUserStatus, skips RetrieveUserQuotaSummary.
 await new Promise(r=>setTimeout(r,25));
 await store.refreshQuota(false);
 assert.equal(statusCalls,2);assert.equal(quotaCalls,1,'Same account must keep 60s quota cache');
 assert.equal(store.epoch,epochA);

 // User switches account in-process (same PID) within 60s quota TTL.
 email='account-b@example.test';
 await new Promise(r=>setTimeout(r,25));
 await store.snapshot({conversationId:id});
 assert.notEqual(store.identity,acctA,'Account switch must be detected within identityTtlMs');
 assert.ok(store.epoch>epochA,'Account switch must increment store.epoch to invalidate stale guards');
 assert.equal(quotaCalls,2,'Account switch must refresh quota immediately for the new account');
 assert.equal(store.quota[0].windows['5h'].remaining,0.2);
 assert.equal(scopesSeen.at(-1),store.identity,'Trajectory after switch must be attributed to the new account');
});

test('concurrent refreshQuota and refreshIdentity share one GetUserStatus RPC without spurious epoch failures',async t=>{
 let email='account-a@example.test',statusCalls=0,quotaCalls=0;
 const client={
  resetTrajectories(){},
  async call(method){
   if(method==='GetUserStatus'){
    statusCalls++;
    await new Promise(r=>setTimeout(r,20));
    return {userStatus:{email}};
   }
   assert.equal(method,'RetrieveUserQuotaSummary');quotaCalls++;
   return {response:{groups:[{displayName:'Gemini',buckets:[{bucketId:'gemini-5h',window:'5h',remainingFraction:email.startsWith('account-b')?0.3:0.8}]}]}};
  },
 };
 const store=new MetricsStore(client,{history:{load:async()=>null,save:async()=>null},background:null,transcripts:null});
 t.after(()=>store.dispose());

 await store.refreshQuota(true);
 const acctA=store.identity;
 assert.equal(statusCalls,1);assert.equal(quotaCalls,1);

 // Switch account and trigger refreshQuota(true) + refreshIdentity({force:true}) concurrently.
 email='account-b@example.test';
 const [quotaRes,idChanged]=await Promise.all([store.refreshQuota(true),store.refreshIdentity({force:true})]);
 assert.equal(quotaRes,undefined);
 assert.equal(idChanged,true);
 assert.equal(statusCalls,2,'Concurrent refreshQuota + refreshIdentity must share one GetUserStatus call');
 assert.equal(quotaCalls,2);
 assert.notEqual(store.identity,acctA);
 assert.equal(store.quota[0].windows['5h'].remaining,0.3);
});

test('transient empty GetUserStatus response preserves signed-in identity and active epoch',async t=>{
 let reply={userStatus:{email:'steady@example.test'}};
 const client={
  resetTrajectories(){},
  async call(method){
   if(method==='GetUserStatus')return reply;
   return {response:{groups:[]}};
  },
 };
 const store=new MetricsStore(client,{history:{load:async()=>null,save:async()=>null},background:null,transcripts:null,identityTtlMs:0});
 t.after(()=>store.dispose());
 await store.refreshIdentity({force:true});
 const signedIn=store.identity,epochBefore=store.epoch;
 assert.ok(signedIn);

 // Transient empty {} response must not wipe signed-in identity or bump epoch.
 reply={};
 assert.equal(await store.refreshIdentity({force:true}),false);
 assert.equal(store.identity,signedIn);
 assert.equal(store.epoch,epochBefore);

 // Explicit sign-out (userStatus present without email) still clears identity.
 reply={userStatus:{}};
 assert.equal(await store.refreshIdentity({force:true}),true);
 assert.equal(store.identity,null);
 assert.equal(store.epoch,epochBefore+1);
});

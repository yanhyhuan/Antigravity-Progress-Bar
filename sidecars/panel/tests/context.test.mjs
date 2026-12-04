import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actualPromptTokens, contextMetrics, safeContext, formatModelName, modelContextReference, modelContextCapacity, modelCompressionLimit } from '../context.mjs';
import { trajectoryMetrics } from '../metrics.mjs';
import { DiskStatistics } from '../disk-statistics.mjs';
import { SessionHistory, safeMetrics } from '../history.mjs';
import { MetricsStore } from '../store.mjs';

const id='11111111-1111-1111-1111-111111111111',scope='a'.repeat(64);
const raw=(used,max=256000,n=1,{estimated=used,cacheRead=0,cacheWrite=0}={})=>({trajectory:{cascadeId:id,generatorMetadata:Array.from({length:n},(_,i)=>({chatModel:{modelDisplayName:'Model A',usage:{messageId:String(i),inputTokens:String(used),...(cacheRead?{cacheReadTokens:String(cacheRead)}:{}),...(cacheWrite?{cacheWriteTokens:String(cacheWrite)}:{}),responseOutputTokens:'100',apiProvider:'API_PROVIDER_GOOGLE_GEMINI'},streamingDuration:'2s',chatStartMetadata:{contextWindowMetadata:{estimatedTokensUsed:estimated,maxContextTokens:max,tokenBreakdown:{prompt:'DO NOT SAVE'}}}}}))}});

test('context is latest request estimate, never accumulated tokens; 0 and over-capacity remain honest',()=>{
  const result=trajectoryMetrics(raw(112000,256000,3));
  assert.equal(result.context.usedTokens,112000);assert.equal(result.context.usedFraction,.4375);
  assert.equal(result.context.remainingTokens,144000);
  assert.equal(contextMetrics({estimatedTokensUsed:0,maxContextTokens:100}).usedFraction,0);
  const over=contextMetrics({estimatedTokensUsed:120,maxContextTokens:100});
  assert.equal(over.usedFraction,1.2);assert.equal(over.remainingTokens,0);
});
test('missing, invalid and unsafe counters cannot produce invented capacities or percentages',()=>{
  for(const estimatedTokensUsed of [-1,Infinity,'wrong',true,{},Number.MAX_SAFE_INTEGER+1])assert.equal(contextMetrics({estimatedTokensUsed,maxContextTokens:100}),null);
  assert.equal(contextMetrics({maxContextTokens:100}),null);
  for(const maxContextTokens of [undefined,0,-1,Infinity,'',true]){
    const value=contextMetrics({estimatedTokensUsed:20,maxContextTokens});
    assert.equal(value.usedTokens,20);assert.equal(value.maxTokens,null);assert.equal(value.usedFraction,null);
  }
});
test('latest model with absent context cannot inherit prior-model capacity',()=>{
  const first=raw(40,100).trajectory.generatorMetadata[0];
  const data=trajectoryMetrics({trajectory:{generatorMetadata:[first,{chatModel:{modelDisplayName:'Model B'}}]}});
  assert.equal(data.context,null);
});
test('only numeric context and sampled model/time enter history; lower usage survives compaction and restart',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'ag-context-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const history=new SessionHistory(directory);
  await history.save(scope,id,trajectoryMetrics(raw(80000,100000,3)));
  await history.save(scope,id,trajectoryMetrics(raw(20000,100000,1)));
  const restored=await new SessionHistory(directory).load(scope,id);
  assert.equal(restored.metrics.context.usedTokens,20000);assert.equal(restored.metrics.requests,3);
  const text=await readFile(history.file(scope,id),'utf8');assert.ok(!text.includes('DO NOT SAVE'));assert.ok(!text.includes('tokenBreakdown'));
  const clean=safeMetrics({...trajectoryMetrics(raw(20,100)),context:{usedTokens:20,maxTokens:100,usedFraction:999,credential:'secret'}},id);
  assert.equal(clean.context.usedFraction,.2);assert.ok(!JSON.stringify(clean).includes('secret'));
});
test('context-only records can persist while old v0.4 records without context still load',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'ag-context-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const history=new SessionHistory(directory);
  const data=trajectoryMetrics({trajectory:{generatorMetadata:[{chatModel:{chatStartMetadata:{contextWindowMetadata:{estimatedTokensUsed:0,maxContextTokens:100}}}}]}});
  await history.save(scope,id,data);assert.equal((await history.load(scope,id)).metrics.context.usedFraction,0);
  const old=trajectoryMetrics(raw(20));delete old.context;await history.save(scope,id,old);
  assert.equal((await history.load(scope,id)).metrics.tps,50);
});
test('live lower context updates even when cumulative TPS history is protected',async()=>{
  let n=3,used=80;
  const history={load:async()=>null,save:async()=>({savedAt:'2026-10-09T00:00:00Z'})};
  const store=new MetricsStore({trajectory:async()=>raw(used,100,n)},{history});store.identity=scope;
  await store.session(id,true);n=1;used=20;
  const current=await store.session(id,true);
  assert.equal(current.requests,3);assert.equal(current.context.usedFraction,.2);assert.equal(current.contextRestored,false);
});

test('provider references never override a valid host capacity or infer compaction', () => {
  assert.equal(modelContextCapacity('gemini-3.8-flash-n'), 1048576);
  assert.equal(modelContextCapacity('Gemini 3.8 Flash (High)'), 1048576);
  assert.equal(modelContextReference('Claude Sonnet 5.5 (Thinking)').label, '1M');
  assert.equal(modelContextReference('Claude Sonnet 4.6 (Thinking)').label, '1M');
  assert.equal(modelContextCapacity('Claude Sonnet 5.5 (Thinking)'), null,'Do not invent an exact number from the inspected 1M label');
  assert.equal(modelContextCapacity('GPT-OSS 120B (Medium)'), 131072);
  assert.equal(modelContextCapacity('unknown-model'), null);

  for(const model of ['gemini-3.8-flash-n','MODEL_PLACEHOLDER_M318','claude-sonnet-5.5','claude-sonnet-4-6','gpt-oss-120b'])assert.equal(modelCompressionLimit(model),null);

  assert.equal(formatModelName('gemini-3.8-flash-n'), 'Gemini 3.8 Flash');
  assert.equal(formatModelName('MODEL_PLACEHOLDER_M318'), 'Gemini 3.8 Flash (High)');
  assert.equal(formatModelName('MODEL_PLACEHOLDER_M319'), 'Gemini 3.8 Flash (Medium)');
  assert.equal(formatModelName('MODEL_PLACEHOLDER_M320'), 'Gemini 3.8 Flash (Low)');
  assert.equal(formatModelName('MODEL_PLACEHOLDER_M317'), 'MODEL_PLACEHOLDER_M317');

  const result = contextMetrics(
    { estimatedTokensUsed: 128000, maxContextTokens: 256000 },
    { model: 'gemini-3.8-flash-n' }
  );
  assert.equal(result.usedTokens, 128000);
  assert.equal(result.maxTokens, 256000);
  assert.equal(result.providerMaxTokens,1048576);
  assert.equal(result.capacitySource,'host-reported');
  assert.equal(result.compressionLimit,null);
  assert.equal(result.usedFraction,.5);
  assert.equal(result.compressionFraction,null);
  assert.equal(result.model, 'Gemini 3.8 Flash');
});
test('80% host occupancy stays 80% while the larger provider input reference is displayed separately',()=>{
 const result=contextMetrics({estimatedTokensUsed:80000,maxContextTokens:100000},{model:'Gemini 3.8 Flash (High)'});
 assert.equal(result.usedFraction,.8);assert.equal(result.remainingTokens,20000);assert.equal(result.providerMaxTokens,1048576);
});
test('equivalent model IDs normalize identically without changing versions or inventing effort',()=>{
 for(const family of ['sonnet','opus'])for(const version of ['4.6','5.5']){
  const dot=`claude-${family}-${version}`,dash=dot.replace('.', '-');
  assert.equal(formatModelName(dot),formatModelName(dash));assert.deepEqual(modelContextReference(dot),modelContextReference(dash));
  assert.equal(modelContextReference(dot).label,'1M');assert.ok(!formatModelName(dot).includes('Thinking'));
  assert.match(formatModelName(`Claude ${family} ${version} (Thinking)`),/\(Thinking\)$/);
 }
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M35'),'Claude Sonnet 4.6 (Thinking)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M26'),'Claude Opus 4.6 (Thinking)');
 assert.equal(formatModelName('MODEL_OPENAI_GPT_OSS_120B_MEDIUM'),'GPT-OSS 120B (Medium)');
 assert.equal(formatModelName('Claude Opus 5.5 (Max)'),'Claude Opus 5.5 (Max)');
 assert.equal(formatModelName('Claude Sonnet 5.5 (XHigh)'),'Claude Sonnet 5.5 (XHigh)');
 assert.equal(modelContextReference('Claude Opus 5.5 (Max)')?.label,'1M');
 assert.equal(formatModelName('Gemini 3.8 Flash (XHigh)'),'Gemini 3.8 Flash (XHigh)');
 assert.equal(modelContextCapacity('Gemini 3.8 Flash (XHigh)'),1048576);
 // Antigravity 2.35.0 model slugs and verified clientModelConfigs placeholders:
 assert.equal(formatModelName('claude-opus-5-5-low'),'Claude Opus 5.5 (Low)');
 assert.equal(formatModelName('claude-opus-5-5-medium'),'Claude Opus 5.5 (Medium)');
 assert.equal(formatModelName('claude-opus-5-5-high'),'Claude Opus 5.5 (High)');
 assert.equal(formatModelName('claude-sonnet-5-5-low'),'Claude Sonnet 5.5 (Low)');
 assert.equal(formatModelName('claude-sonnet-5-5-medium'),'Claude Sonnet 5.5 (Medium)');
 assert.equal(formatModelName('claude-sonnet-5-5-high'),'Claude Sonnet 5.5 (High)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M400'),'Claude Opus 5.5 (Low)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M402'),'Claude Opus 5.5 (High)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M405'),'Claude Sonnet 5.5 (High)');
 assert.equal(modelContextReference('MODEL_PLACEHOLDER_M402')?.label,'1M');
 assert.equal(modelContextReference('MODEL_PLACEHOLDER_M405')?.label,'1M');
 assert.equal(formatModelName('gemini-4-neon-xhigh'),'Gemini 4 Neon (XHigh)');
 assert.equal(formatModelName('gemini-4-carbon-high'),'Gemini 4 Carbon (High)');
 assert.equal(formatModelName('gemini-4-argon-medium'),'Gemini 4 Argon (Medium)');
 assert.equal(formatModelName('gemini-4-hydrogen-low'),'Gemini 4 Hydrogen (Low)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M535'),'Gemini 4 Neon (XHigh)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M427'),'Gemini 4 Carbon (High)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M417'),'Gemini 4 Argon (High)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M528'),'Gemini 4 Hydrogen (XHigh)');
 assert.equal(modelContextReference('gemini-4-carbon-high'),null);
 assert.equal(formatModelName('gemini-pro-orchestrator'),'Orchestrator (Carbon)');
 assert.equal(formatModelName('gemini-pro-orchestrator-argon'),'Orchestrator (Argon)');
 assert.equal(formatModelName('gemini-pro-orchestrator-neon'),'Orchestrator (Neon)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M667'),'Orchestrator (Carbon)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M681'),'Orchestrator (Argon)');
 assert.equal(formatModelName('MODEL_PLACEHOLDER_M537'),'Orchestrator (Neon)');
 assert.equal(modelContextReference('gemini-pro-orchestrator'),null);
 assert.equal(formatModelName('gpt-oss-120b-maas'),'GPT-OSS 120B');
 assert.equal(modelContextCapacity('gpt-oss-120b-maas'),131072);
});
test('unknown/family/specialized model names never inherit another model reference',()=>{
 for(const model of ['Gemini','gemini-3.8-flash-tts','gemini-3.8-flash-lite','Claude','claude-sonnet-4-5','claude-sonnet-4','claude-sonnet-5-5-custom','gpt-oss','gpt-oss-20b','MODEL_PLACEHOLDER_M317','MODEL_PLACEHOLDER_M421','user-gemini-3.8-flash-custom']){
  assert.equal(modelContextReference(model),null,model);assert.equal(formatModelName(model),model);
 }
 for(const model of [undefined,null,123,'',' \n\t'])assert.equal(modelContextReference(model),null);
});
test('known provider capacity cannot fabricate a missing, zero or invalid host denominator',()=>{
 for(const maxContextTokens of [undefined,0,-1,Infinity,'',true,{},Number.MAX_SAFE_INTEGER+1]){
  const value=contextMetrics({estimatedTokensUsed:20,maxContextTokens},{model:'Gemini 3.8 Flash (High)'});
  assert.equal(value.maxTokens,null);assert.equal(value.usedFraction,null);assert.equal(value.providerMaxTokens,1048576);
 }
});
test('saved derived fields and arbitrary reference/threshold data are never trusted',()=>{
 const value=safeContext({usedTokens:80000,maxTokens:100000,model:'Gemini 3.8 Flash (High)',usedFraction:.01,remainingTokens:999999,
  providerMaxTokens:999999999,providerCapacityLabel:'PRIVATE',providerCapacitySource:'https://example.com/private',compressionLimit:200000,compressionFraction:4,credential:'secret',breakdown:{private:'PRIVATE'}});
 assert.equal(value.usedFraction,.8);assert.equal(value.remainingTokens,20000);assert.equal(value.providerMaxTokens,1048576);
 assert.equal(value.compressionLimit,null);assert.equal(value.compressionFraction,null);assert.ok(!JSON.stringify(value).includes('PRIVATE'));assert.ok(!JSON.stringify(value).includes('secret'));
 assert.equal(safeContext({usedTokens:Infinity,maxTokens:100}),null);
});
test('provider reference and unknown threshold survive numeric history round trips',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'ag-context-reference-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const history=new SessionHistory(directory),response=raw(128000,256000);
 response.trajectory.generatorMetadata[0].chatModel.modelDisplayName='Gemini 3.8 Flash (High)';
 await history.save(scope,id,trajectoryMetrics(response));const restored=(await history.load(scope,id)).metrics.context;
 assert.equal(restored.usedFraction,.5);assert.equal(restored.maxTokens,256000);assert.equal(restored.providerMaxTokens,1048576);assert.equal(restored.compressionLimit,null);
 const saved=JSON.parse(await readFile(history.file(scope,id),'utf8'));assert.equal(saved.metrics.context.providerCapacitySource,'https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash');
});

test('API-reported prompt tokens take precedence over inflated host estimates while keeping host maxContextTokens',()=>{
 assert.equal(actualPromptTokens({inputTokens:12000,cacheReadTokens:392134,cacheWriteTokens:0}),404134);
 assert.equal(actualPromptTokens({inputTokens:'1000',cacheReadTokens:'2000',cacheWriteTokens:'500'}),3500);
 assert.equal(actualPromptTokens({inputTokens:1000}),1000);
 for(const bad of [null,undefined,[],{},{inputTokens:-1},{inputTokens:100,cacheReadTokens:'bad'},{inputTokens:100,cacheWriteTokens:-5}])assert.equal(actualPromptTokens(bad),null);

 const reported=trajectoryMetrics({trajectory:{cascadeId:id,generatorMetadata:[{chatModel:{
  modelDisplayName:'Gemini 4 Hydrogen (High)',
  usage:{messageId:'m1',inputTokens:'12000',cacheReadTokens:'392134',cacheWriteTokens:'0',outputTokens:'800',apiProvider:'API_PROVIDER_GOOGLE_GEMINI'},
  chatStartMetadata:{createdAt:'2026-12-01T10:00:00Z',contextWindowMetadata:{estimatedTokensUsed:595635,maxContextTokens:512000}},
 }}]}});
 assert.equal(reported.context.usedTokens,404134);
 assert.equal(reported.context.maxTokens,512000);
 assert.equal(reported.context.remainingTokens,512000-404134);
 assert.equal(reported.context.usedFraction,404134/512000);
 assert.equal(reported.context.estimated,false);
 assert.equal(reported.context.source,'Antigravity request usage');
 assert.equal(reported.context.hostEstimatedTokens,595635);

 const withWrite=contextMetrics({estimatedTokensUsed:150000,maxContextTokens:256000},{usage:{inputTokens:10000,cacheReadTokens:80000,cacheWriteTokens:12400}});
 assert.equal(withWrite.usedTokens,102400);
 assert.equal(withWrite.usedFraction,.4);
 assert.equal(withWrite.estimated,false);
 assert.equal(withWrite.hostEstimatedTokens,150000);
});

test('in-flight, malformed, and zero-input follow-ups safely fall back to host estimates; usage without metadata never invents capacity',()=>{
 const inFlight=trajectoryMetrics({trajectory:{cascadeId:id,generatorMetadata:[{chatModel:{
  modelDisplayName:'Gemini 4 Neon (High)',
  chatStartMetadata:{contextWindowMetadata:{estimatedTokensUsed:302673,maxContextTokens:512000}},
 }}]}});
 assert.equal(inFlight.context.usedTokens,302673);
 assert.equal(inFlight.context.estimated,true);
 assert.equal(inFlight.context.source,'Antigravity context window metadata');
 assert.equal(inFlight.context.hostEstimatedTokens,302673);

 const zeroInputFollowup=contextMetrics(
  {estimatedTokensUsed:400000,maxContextTokens:512000},
  {usage:{inputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,outputTokens:0}}
 );
 assert.equal(zeroInputFollowup.usedTokens,400000);
 assert.equal(zeroInputFollowup.estimated,true);
 assert.equal(zeroInputFollowup.source,'Antigravity context window metadata');

 const genuineZero=contextMetrics({estimatedTokensUsed:0,maxContextTokens:512000},{usage:{inputTokens:0,cacheReadTokens:0}});
 assert.equal(genuineZero.usedTokens,0);
 assert.equal(genuineZero.estimated,false);

 const malformedCache=contextMetrics({estimatedTokensUsed:120000,maxContextTokens:256000},{usage:{inputTokens:10000,cacheReadTokens:'bad'}});
 assert.equal(malformedCache.usedTokens,120000);
 assert.equal(malformedCache.estimated,true);

 const usageOnly=contextMetrics(null,{usage:{inputTokens:1000,cacheReadTokens:9000},model:'Gemini 3.8 Flash (High)'});
 assert.equal(usageOnly.usedTokens,10000);
 assert.equal(usageOnly.maxTokens,null);
 assert.equal(usageOnly.usedFraction,null);
 assert.equal(usageOnly.estimated,false);
 assert.equal(usageOnly.hostEstimatedTokens,null);
});

test('safeContext and history round-trips preserve actual usage and host estimate comparison while rejecting spoofed fields',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'ag-context-actual-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const history=new SessionHistory(directory);
 const live=trajectoryMetrics(raw(12000,512000,2,{estimated:595635,cacheRead:392134}));
 await history.save(scope,id,live);
 const restored=(await new SessionHistory(directory).load(scope,id)).metrics.context;
 assert.equal(restored.usedTokens,404134);
 assert.equal(restored.maxTokens,512000);
 assert.equal(restored.estimated,false);
 assert.equal(restored.source,'Antigravity request usage');
 assert.equal(restored.hostEstimatedTokens,595635);

 const spoofed=safeContext({
  usedTokens:404134,maxTokens:512000,estimated:false,source:'https://evil.example/source',
  hostEstimatedTokens:'not-a-number',usedFraction:0.01,remainingTokens:1,credential:'secret',
 });
 assert.equal(spoofed.estimated,false);
 assert.equal(spoofed.source,'Antigravity request usage');
 assert.equal(spoofed.hostEstimatedTokens,null);
 assert.equal(spoofed.usedFraction,404134/512000);
 assert.equal(JSON.stringify(spoofed).includes('evil'),false);
 assert.equal(JSON.stringify(spoofed).includes('secret'),false);

 // Legacy saved context without hostEstimatedTokens restores as estimated.
 const legacy=safeContext({usedTokens:112000,maxTokens:256000,estimated:true,source:'Antigravity context window metadata'});
 assert.equal(legacy.estimated,true);
 assert.equal(legacy.hostEstimatedTokens,112000);
 assert.equal(legacy.usedFraction,112000/256000);
});

test('failed trailing quota-limit attempt does not override prior API-reported context when not running (Issue #36)',async t=>{
 const completed={
  stepIndices:[1],
  chatModel:{
   modelDisplayName:'Gemini 4 Neon (High)',
   usage:{messageId:'m1',inputTokens:'6000',cacheReadTokens:'400000',cacheWriteTokens:'0',outputTokens:'500',responseOutputTokens:'500',apiProvider:'API_PROVIDER_GOOGLE_GEMINI'},
   streamingDuration:'3s',
   chatStartMetadata:{createdAt:'2026-12-04T06:00:00Z',contextWindowMetadata:{estimatedTokensUsed:580000,maxContextTokens:512000}},
  },
 };
 const failedAttempt={
  chatModel:{
   modelDisplayName:'Gemini 4 Neon (High)',
   chatStartMetadata:{createdAt:'2026-12-04T06:05:00Z',contextWindowMetadata:{estimatedTokensUsed:600500,maxContextTokens:512000}},
  },
 };
 const zeroUsageFailed={
  chatModel:{
   modelDisplayName:'Gemini 4 Neon (High)',
   usage:{inputTokens:'0',cacheReadTokens:'0',cacheWriteTokens:'0',outputTokens:'0'},
   chatStartMetadata:{createdAt:'2026-12-04T06:06:00Z',contextWindowMetadata:{estimatedTokensUsed:600500,maxContextTokens:512000}},
  },
 };

 for(const status of ['CASCADE_RUN_STATUS_IDLE','CASCADE_RUN_STATUS_FAILED','CASCADE_RUN_STATUS_CANCELLED',null]){
  const res=trajectoryMetrics({status,trajectory:{cascadeId:id,generatorMetadata:[completed,failedAttempt]}});
  assert.equal(res.context.usedTokens,406000,`status=${status}`);
  assert.equal(res.context.maxTokens,512000);
  assert.equal(res.context.estimated,false);
  assert.equal(res.context.source,'Antigravity request usage');
  assert.equal(res.context.hostEstimatedTokens,580000);
  assert.equal(res.context.sampledAt,'2026-12-04T06:00:00.000Z');
 }

 // Zero-input empty failed attempt must also fall back to prior completed usage when idle.
 const afterZero=trajectoryMetrics({status:'CASCADE_RUN_STATUS_IDLE',trajectory:{cascadeId:id,generatorMetadata:[completed,zeroUsageFailed]}});
 assert.equal(afterZero.context.usedTokens,406000);
 assert.equal(afterZero.context.estimated,false);

 // Actively RUNNING trailing request still shows host pre-request estimate until usage arrives.
 const running=trajectoryMetrics({status:'CASCADE_RUN_STATUS_RUNNING',trajectory:{cascadeId:id,generatorMetadata:[completed,failedAttempt]}});
 assert.equal(running.context.usedTokens,600500);
 assert.equal(running.context.estimated,true);
 assert.equal(running.context.source,'Antigravity context window metadata');

 // If no completed request ever produced usage, keep falling back to the host estimate even when idle.
 const firstOnly=trajectoryMetrics({status:'CASCADE_RUN_STATUS_IDLE',trajectory:{cascadeId:id,generatorMetadata:[failedAttempt]}});
 assert.equal(firstOnly.context.usedTokens,600500);
 assert.equal(firstOnly.context.estimated,true);

 // DiskStatistics background worker path must match foreground trajectoryMetrics.
 const directory=await mkdtemp(join(tmpdir(),'ag-context-disk-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const disk=new DiskStatistics({file:join(directory,'stats.sqlite'),conversationId:id});
 try{
  disk.addStep(0,{type:'CORTEX_STEP_TYPE_USER_INPUT'});
  disk.addStep(1,{type:'CORTEX_STEP_TYPE_PLANNER_RESPONSE'});
  disk.addGenerator(0,completed);
  disk.addGenerator(1,failedAttempt);
  const {metrics:diskMetrics}=disk.finish({status:'CASCADE_RUN_STATUS_IDLE',numTotalSteps:2,numTotalGeneratorMetadata:2});
  assert.equal(diskMetrics.context.usedTokens,406000);
  assert.equal(diskMetrics.context.estimated,false);
  assert.deepEqual(diskMetrics.contextTrend.points,[{usedTokens:406000,maxTokens:512000}]);
 }finally{
  disk.close();
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as settle} from 'node:timers/promises';
import {transcriptRows} from '../src/components/phone/transcript.js';
import {allowsNightEnd} from '../gateway/src/services/phone/overnight.js';
import {createPhoneStore} from '../gateway/src/services/phone/store.js';

test('played fragments stay in one reply, with their real samples and message order',()=>{
 const lines=[
  {id:'b:1',message_id:3,turn_id:'reply',role:'assistant',text:'吗？',start_ms:1,end_ms:300,score:[{at:300,volume:.2}]},
  {id:'u',message_id:1,role:'user',text:'我醒了',start_ms:0,end_ms:100},
  {id:'a:2',message_id:2,turn_id:'reply',role:'assistant',text:'要结束',start_ms:100,end_ms:200,score:[{at:200,volume:.1}]},
  {id:'c:1',message_id:4,turn_id:'another',role:'assistant',text:'下一轮',start_ms:301,end_ms:400},
 ];
 const rows=transcriptRows(lines);
 assert.deepEqual(rows.map(r=>r.text),['我醒了','要结束吗？','下一轮']);
 assert.deepEqual(rows[1].score.map(s=>s.at),[200,300]);
 assert.equal(lines.length,4);assert.equal(lines[2].text,'要结束');
});

test('legacy fragments join only nearby adjacent played pieces',()=>{
 const rows=transcriptRows([
  {id:'one:1',role:'assistant',text:'在',start_ms:0,end_ms:100},
  {id:'two:1',role:'assistant',text:'呢。',start_ms:100,end_ms:200},
  {id:'three:1',role:'assistant',text:'新一句',start_ms:9000,end_ms:9500},
  {id:'user',role:'user',text:'嗯',start_ms:9500,end_ms:9600},
  {id:'four:1',role:'assistant',text:'好',start_ms:9600,end_ms:9700},
 ]);
 assert.deepEqual(rows.map(r=>r.text),['在呢。','新一句','嗯','好']);
});

test('ending confirmation uses the complete heard question and rejects a different reply',()=>{
 const call={connected_at:'2026-06-04T00:00:00Z',overnight:{watchAt:'2026-06-04T00:00:00Z'},lines:[
  {role:'assistant',text:'结束同眠',turn_id:'question',end_ms:100},
  {role:'assistant',text:'好吗？',turn_id:'question',end_ms:200},
  {role:'user',text:'好',id:'answer',end_ms:300},
 ]};
 assert.equal(allowsNightEnd(call,'answer'),true);
 call.lines[1].turn_id='different';assert.equal(allowsNightEnd(call,'answer'),false);
 call.lines[1].turn_id='question';call.lines[2].text='不要挂';assert.equal(allowsNightEnd(call,'answer'),false);
});

test('durable local writes return while canonical sync waits; later receipts are drained',async()=>{
 const writes=[];let release,drains=0;
 const blocked=new Promise(resolve=>{release=resolve;});
 const store=createPhoneStore({canonicalSyncEnabled:()=>true,
  callWorker:async(kind,payload)=>{writes.push({kind,...payload});return {outcome:'saved'};},
  drainPendingKiwiCanonicalSyncs:async()=>{if(++drains===1)await blocked;},
  drainPendingKiwiInvalidations:async()=>{}});
 try{
  for(const op of ['played','user','nightResume']){
   assert.deepEqual(await Promise.race([store({op,id:'synthetic'}),new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('sync blocked reply')),200);t.unref();})]),{outcome:'saved'});
  }
  assert.deepEqual(writes.map(p=>p.op),['played','user','nightResume']);
  assert.ok(writes.every(p=>p.canonical_sync_required));assert.equal(drains,1);
 }finally{release();await settle();}
 assert.equal(drains,2);
});

test('failed sync can retry; replayed calls do not trigger a drain; deletion keeps invalidation',async()=>{
 let drains=0,invalidated=false,replayed=false;
 const store=createPhoneStore({canonicalSyncEnabled:()=>true,
  callWorker:async()=>({outcome:replayed?'replayed':'saved'}),
  drainPendingKiwiCanonicalSyncs:async()=>{if(++drains===1)throw Error('synthetic outage');},
  drainPendingKiwiInvalidations:async()=>{invalidated=true;}});
 await store({op:'user'});await settle();
 await store({op:'played'});await settle();assert.equal(drains,2);
 replayed=true;await store({op:'nightResume'});await settle();assert.equal(drains,2);
 await store({op:'delete'});assert.equal(invalidated,true);
});

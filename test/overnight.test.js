import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleNight, exampleLibrary, sampleTone} from '../example/night.js';
import {summarizeSleep} from '../gateway/src/services/nightRecords/report.js';
import {wakeInput,handoff} from '../gateway/src/services/phone/overnight.js';

test('cross-midnight sleep, microphone coverage and heart trends use separate evidence', () => {
  const n = exampleNight();
  assert.equal(n.endedAt-n.startedAt, 480*60000);
  assert.equal(n.coverage.reduce((sum,r)=>sum+r.end-r.start,0), 459*60000);
  assert.equal(n.sleep.actualSleepMs,412*60000);
  assert.equal(n.sleep.stages.find(s=>s.id==='deep').durationMs,98*60000);
  assert.equal(n.heart.count,82);
  assert.equal(n.heart.average,61.4);
  assert.equal(n.heart.basis,'sleep');
  assert.ok(n.heart.chart.slice(1).some(point=>!point.connected));
  assert.equal(n.heart.count,n.heart.trend.reduce((sum,r)=>sum+r.count,0));
});

test('device absent or reports only a session', () => {
  const n = exampleNight(false);
  assert.equal(n.sleep.status,'pending');
  assert.equal(n.sleep.actualSleepMs,null);
  assert.equal(n.heart.basis,'call');
  assert.equal(n.heart.average,null);
  const unstaged = summarizeSleep([{start_time:new Date(n.startedAt).toISOString(),end_time:new Date(n.endedAt).toISOString()}]);
  assert.equal(unstaged.status,'unstaged');
  assert.equal(unstaged.actualSleepMs,null);
});

test('second wake keeps its new utterance and increment without repeating its first event', () => {
  const start='2026-06-03T17:00:00Z', at=Date.parse(start)+60000;
  const call={overnight:{startedAt:start,watchAt:start}};
  const text='你还在吗？';
  const wake=wakeInput({kind:'speech',wakeId:'second',epoch:2,text});
  const raw={counts:{rustle:1,speech:1},events:[
    {id:'first',kind:'rustle',seq:1,at:start},
    {id:'second',kind:'speech',seq:2,at:new Date(at).toISOString(),transcript:text}],
    coverage:[{start,end:new Date(at).toISOString()}],gaps:[{start,end:start}],through:2};
  const first=handoff(call,{...raw,events:raw.events.slice(0,1),through:1},null,at,0);
  const next=handoff(call,raw,first.asOf,at,first.through,wake.text);
  assert.equal(wake.text,text);
  assert.deepEqual(next.events.map(e=>e.id),['second']);
  assert.equal(next.events[0].observedTranscript,undefined);
  assert.equal(next.counts.rustle,1);
  assert.equal(next.gaps.length,1);
  assert.equal(handoff(call,null,first.asOf,at).available,false);
});

test('example clip references survive candidate deletion and retries',async () => {
  const night=exampleNight(), library=exampleLibrary(()=>night);
  const base='/api/nights/'+night.id+'/clips/sample-tone';
  const options={method:'POST',body:JSON.stringify({requestId:'one-action'})};
  for(const action of ['collect','share','share']) assert.equal((await library.request(base+'/'+action,options)).status,200);
  await library.request(base,{method:'DELETE'});
  assert.equal((await library.request(base+'/audio')).status,404);
  assert.equal(library.shared.size,1);
  for(const saved of [library.saved.get('sample-tone'), library.shared.get('one-action')]){
    assert.equal(saved.size,sampleTone().size);
    assert.equal((await saved.slice(0,4).text()),'RIFF');
  }
});

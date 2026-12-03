import {summarizeSleep,summarizeHeart} from '../gateway/src/services/nightRecords/report.js';
import {exampleText} from './copy.js';

const minute=60_000;
const iso=t=>new Date(t).toISOString();
export function exampleNight(device=true) {
  const startedAt=Date.parse('2026-06-03T22:30:00+08:00');
  const endedAt=startedAt+480*minute;
  let cursor=startedAt+15*minute;
  const stages=[['awake',9],['light',30],['deep',57],['light',45],['rem',38],['light',52],['deep',41],['rem',31],['awake',12],['light',58],['rem',60],['awake',17]]
    .map(([stage,length])=>{
      const start=cursor; cursor+=length*minute;
      return {stage,start_time:iso(start),end_time:iso(cursor)};
    });
  const sleep=summarizeSleep(device?[{start_time:stages[0].start_time,end_time:iso(cursor),value_json:{stages}}]:[]);
  const ranges=device?sleep.ranges:[{start:startedAt,end:endedAt}];
  const samples=[];
  if(device) for(let i=0;i<438;i+=5) {
    if(i>=180 && i<210) continue;
    samples.push({at:ranges[0].start+i*minute,bpm:Math.round(61+4*Math.cos(i/21)+2*Math.sin(i/7)),source:'health_connect'});
  }
  const heart=summarizeHeart(samples,ranges,device?'sleep':'call',{includeChart:true});
  const id='example-night';
  const at=startedAt+93*minute;
  const clip={callId:id,clipId:'sample-tone',kind:'rustle',at,window:'main',durationMs:600,available:true,title:exampleText('zh-CN','tone')};
  return {id,window:'main',startedAt,endedAt,sleep,heart,counts:{rustle:1},coverage:[
    {start:startedAt+6*minute,end:startedAt+245*minute},{start:startedAt+260*minute,end:endedAt}],
    gaps:[{start:startedAt,end:startedAt+6*minute},{start:startedAt+245*minute,end:startedAt+260*minute}],
    events:[{id:'example-event',kind:'rustle',uncertain:true,at,clip}],
    lines:[{id:'sample-line',role:'user',text:exampleText('zh-CN','opening'),connected_at:iso(startedAt),start_ms:800}]};
}
export function localizeExampleNight(night,locale) {
  if(locale==='zh-CN')return night;
  return {...night,
    events:night.events.map(event=>({...event,clip:{...event.clip,title:exampleText(locale,'tone')}})),
    lines:night.lines.map(line=>({...line,text:exampleText(locale,'opening')})),
  };
}
export function sampleTone() {
  const count=4800;
  const buffer=new ArrayBuffer(44+2*count),v=new DataView(buffer);
  for(const [at,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
    for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));
  for(const [at,n] of [[4,36+2*count],[16,16],[24,8000],[28,16000],[40,count*2]])v.setUint32(at,n,true);
  for(const [at,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(at,n,true);
  for(let i=0;i<count;i++)v.setInt16(44+2*i,1200*Math.sin(2*Math.PI*220*i/8000)*Math.sin(Math.PI*i/count)**2,true);
  return new Blob([buffer],{type:'audio/wav'});
}
export function exampleLibrary(readRow, reportForDisplay = row => row) {
  const saved=new Map(),shared=new Map();
  const json=(v,status=200)=>Response.json(v,{status});
  return {saved,shared,async request(path,options={}) {
    const row=readRow(), base='/api/nights/'+row.id;
    const url=path.split('?')[0], method=options.method || 'GET';
    if(method==='GET' && url===base) return json({night:reportForDisplay(row)});
    if(url==='/api/keepsakes/status') return json({enabled:true});
    const audio=base+'/clips/sample-tone';
    const clip=row.events[0].clip;
    if(url===audio && method==='DELETE'){clip.available=false;return json({});}
    if(!clip.available)return json({},404);
    if(url===audio+'/request')return json({available:true});
    if(url===audio+'/audio')return new Response(sampleTone(),{headers:{'Content-Type':'audio/wav'}});
    if(method==='POST' && [audio+'/collect',audio+'/share'].includes(url)){
      const {requestId}=JSON.parse(options.body);
      const target=url.endsWith('/collect')?saved:shared;
      target.set(url.endsWith('/collect')?clip.clipId:requestId,sampleTone());
      return json({outcome:'saved'});
    }
    return json({},404);
  }};
}

import { summarizeSleep, summarizeHeart } from './report.js';
import { nightRecordStore } from '../dukouStore.js';
import { readEffectiveWakeupSettings } from '../wakeupSettings.js';
import { getLatestHealthRecord, readLinkedSleepRecords, readNightHeartPoints } from '../healthStore.js';
import { getHeartCloudService } from '../heartCloud/service.js';
import { inspectWav } from '../voiceMessages/audio.js';
import { EventEmitter } from 'node:events';

export const pendingNightTransfers = async () => (await nightRecordStore('pending-transfers')).requests;
export const beginNight = (callId, window, startedAt) => nightRecordStore('begin',{callId,window,startedAt});
export async function endNight(callId,endedAt,{morning=true,heardGreeting=false}={}) {
  return nightRecordStore('end',{callId,endedAt,enabled:(await readEffectiveWakeupSettings()).enabled,
    suppress:!morning,heardGreeting});
}
async function hydrateHealth(callId,links) {
  if(!links.sleepIds.length)return [];
  const records=await readLinkedSleepRecords(links.sleepIds,links.startedAt,links.endedAt || Date.now());
  // A concurrent permission withdrawal or reassignment removes the link between these reads.
  const current=await nightRecordStore('sleep-links',{callId});
  const allowed=new Set(current.sleepIds);
  return records.filter(record=>allowed.has(record.record_id));
}

export async function readNightRecord(callId,options) {
  const {night}=await nightRecordStore('read',{callId});
  const health=await hydrateHealth(callId,night).catch(()=>null);
  const sleep=summarizeSleep(health || []);
  if (!health) sleep.status='unavailable';
  const basis=sleep.ranges.length ? 'sleep' : 'call';
  const ranges=sleep.ranges.length ? sleep.ranges : [{start:night.startedAt,end:night.endedAt || Date.now()}];
  let heart;
  try {
    const points=await readNightHeartPoints(ranges[0].start,ranges.at(-1).end);
    heart=summarizeHeart(points,ranges,basis,options);
  } catch { heart={status:'unavailable',basis,ranges}; }
  const {sleepIds,...record}=night;
  return {night:{...record,health:health || [],sleep,heart}};
}

export async function readNightSleepRows(callId) {
  const links=await nightRecordStore('sleep-links',{callId});
  return hydrateHealth(callId,links);
}

export async function readNightHealth(callId) {
  const [health,heart] = await Promise.all([
    readNightSleepRows(callId),readRecentHeart().catch(()=>null)]);
  const observations=health.map(r=>({source:'health_connect',start:r.start_time,end:r.end_time,
    meaning:'设备睡眠记录区间',stagesAvailable:Boolean(r.value_json?.stages?.length),
    confirmedSleepMinutes:confirmedSleepMinutes(r)}));
  if(heart)observations.push(heart);
  return observations.length ? observations : null;
}

// Use only an already-authorized, recent sample. Reading local status never schedules a sync.
async function readRecentHeart() {
  const status=await getHeartCloudService().status();
  const stamp=Date.parse(status.latestSampleAt),age=Date.now()-stamp;
  if(!status.connected || !status.enabled || !Number.isFinite(age) || age<0 || age>15*60000)return null;
  const latest=await getLatestHealthRecord('HeartRateRecord');
  if(!['xiaomi_cloud','combined'].includes(latest?.source))return null;
  const point=latest.value_json?.samples?.find(p=>Date.parse(p.time)===stamp);
  const current=await getHeartCloudService().status();
  if(!current.connected || !current.enabled || !Number.isFinite(point?.bpm))return null;
  return {source:latest.source,meaning:'设备最近一次已同步心率',at:point.time,bpm:point.bpm};
}

function confirmedSleepMinutes(record) {
  const summary=summarizeSleep([record]);
  return summary.confirmedSleepMs === null ? null : Math.round(summary.confirmedSleepMs/60000);
}

const transfers = new EventEmitter();
// Wait only for the requested file. No autonomous message is queued if the device is offline.
export async function obtainNightAudio(ref) {
  const key=JSON.stringify([ref.callId,ref.clipId]);
  let wake;
  const arrived=new Promise(resolve=>{wake=resolve;});
  transfers.on(key,wake);
  let timer;
  try {
    if ((await nightRecordStore('request',ref)).available)return;
    transfers.emit('request',{callId:ref.callId,clipId:ref.clipId});
    const received=await Promise.race([arrived.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),4000);})]);
    if(!received)throw Error('night_audio_local');
  } finally {clearTimeout(timer);transfers.off(key,wake);}
}

export function onNightTransfer(notify) {
  transfers.on('request',notify);
  return ()=>transfers.off('request',notify);
}
export async function uploadNightAudio(ref,bytes) {
  const {durationMs,waveform}=inspectWav(bytes);
  const result=await nightRecordStore('upload',{...ref,audio:bytes.toString('base64'),durationMs,waveform});
  transfers.emit(JSON.stringify([ref.callId,ref.clipId]));
  return result;
}

export function requestLocalCollection(ref) {
  return nightRecordStore('local-collect',ref).then(result=>{
    if(result.outcome==='pending') transfers.emit('request',{localCollection:true});
    return result;
  });
}

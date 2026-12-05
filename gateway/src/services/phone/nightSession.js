import {createHash} from 'node:crypto';
import {readEffectiveWakeupSettings} from '../wakeupSettings.js';
import {phoneStore} from '../dukouStore.js';
import {beginNight, endNight, readNightHealth} from '../nightRecords/service.js';
import {overnightPreferences, handoff, wakeInput, COMFORT_COOLDOWN_MS, heardMorningGreeting} from './overnight.js';

export async function archiveNight(call) {
  await startNightRecord(call);
  await endNight(call.id,call.ended_at,{morning:call.state==='ended',heardGreeting:heardMorningGreeting(call)});
  await phoneStore({op:'nightArchived',id:call.id});
}

export const startNightRecord = call => beginNight(call.id,call.window_tag,call.overnight.startedAt);

function serialize(s, work) {
  const next=(s.nightQueue || Promise.resolve()).then(work);
  s.nightQueue=next.catch(()=>{});
  return next;
}

async function currentHealth(callId) {
  let timer;
  try {
    return await Promise.race([readNightHealth(callId).catch(()=>null), new Promise(resolve=>{
      timer=setTimeout(()=>resolve(null),450);
    })]);
  } finally {clearTimeout(timer);}
}

export function nightControls({now,alive,openMedia,releaseMedia,emit,replyToWake,stopComfort}) {
  async function enable(s,prefs) {
    const preferences=overnightPreferences(prefs);
    return serialize(s,async()=>{
      if(!alive(s) || s.ending)throw Error('phone_closed');
      const isNew=!s.call.overnight;
      s.call=await phoneStore({op:'nightSettings',id:s.call.id,settings:s.settings,preferences});
      // A concurrent ending cannot be undone by an earlier settings write.
      if(!alive(s)||s.ending)throw Error('phone_closed');
      await startNightRecord(s.call);
      if(preferences.comfort===false)await stopComfort(s);
      if(isNew)s.lastActivity=now();
      emit(s);
      return s.call;
    });
  }

  function watch(s,{forced=false}={}) {
    if (!s.call.overnight || !alive(s)) return Promise.reject(Error('phone_closed'));
    if (s.watchPending) return s.watchPending;
    if (!forced && (s.busy || s.playing || s.connecting || s.deciding || s.resuming || s.accepting || s.transcribing)) return Promise.reject(Error('phone_busy'));
    if (s.call.overnight.phase==='watch' && !s.resuming) return Promise.resolve(s.call);
    s.suspending=true;
    // Stop the provider immediately even while a network disconnect races opening a recognizer.
    releaseMedia(s);
    const pending=serialize(s,async()=>{
      if(!alive(s)||s.ending) throw Error('phone_closed');
      s.call=await phoneStore({op:'nightWatch',id:s.call.id,at:new Date(now()).toISOString(),reason:forced?'connection':'quiet'});
      s.lastActivity=now();
      emit(s);
      return s.call;
    });
    s.watchPending=pending.finally(()=>{s.watchPending=null;s.suspending=false;});
    return s.watchPending;
  }

  function resume(s,input) {
    const receivedAt=performance.now();
    const wake=wakeInput(input), digest=createHash('sha256').update(JSON.stringify(wake)).digest('hex');
    return serialize(s,async()=>{
      if(!alive(s)||s.ending||s.hangingUp||!s.call.overnight)throw Error('phone_closed');
      const at=now(), payload={...wake,id:s.call.id,digest,at:new Date(at).toISOString(),atMs:Math.max(0,at-s.connected),
        cooldownBefore:new Date(at-COMFORT_COOLDOWN_MS).toISOString()};
      const checked=await phoneStore({...payload,op:'nightCheck'});
      if(checked.outcome==='replayed')return s.call;
      if(wake.kind==='morning' && (heardMorningGreeting(s.call) || !(await readEffectiveWakeupSettings()).enabled))throw Error('phone_morning_unavailable');
      if(!s.listener || s.suspending)throw Error('phone_not_attached');
      if(s.muted)throw Error('phone_muted');
      const context=handoff(s.call,input.summary,checked.lastWakeAt,at,checked.lastSeq,wake.text);
      if(wake.kind==='comfort' && (!context.available || !context.events.some(event=>event.kind===wake.concern)))throw Error('phone_concern_missing');
      s.resuming=true;
      try {
        const [,health]=await Promise.all([openMedia(s),currentHealth(s.call.id)]);
        context.health=health;
        if(wake.kind==='morning')context.sleepReportEndedAt=new Date(checked.sleepEndedAt).toISOString();
        if(!alive(s)||!s.listener||s.ending||s.suspending||s.muted)throw Error('phone_stale');
        if(wake.kind==='morning'){
          if(!(await readEffectiveWakeupSettings()).enabled)throw Error('phone_morning_unavailable');
          payload.at=new Date(now()).toISOString();
          payload.expectedSleepEnd=checked.sleepEndedAt;
        }
        s.call=await phoneStore({...payload,op:'nightResume'});
        if(!alive(s)||!s.listener||s.ending||s.suspending||s.muted)throw Error('phone_stale');
        s.audioSequence=0;s.captureMs=payload.atMs;s.segmentStart=payload.atMs;s.deviceClosing=false;s.lastMediaAt=undefined;
        s.lastActivity=at;
        emit(s);
        // Never put the wake transcript through online STT again. Its one canonical user line
        // was saved with the receipt. A retried request cannot dispatch another model turn.
        replyToWake(s,wake,context,receivedAt);
        return s.call;
      } catch(error) {
        releaseMedia(s);
        if(alive(s) && !s.ending && s.call.overnight.phase==='conversation') {
          s.call=await phoneStore({op:'nightWatch',id:s.call.id,at:new Date(now()).toISOString()});
          emit(s);
        }
        throw error;
      } finally {s.resuming=false;}
    });
  }

  function reconnect(s) {
    return serialize(s,async()=>{
      if(!alive(s)||s.ending||s.hangingUp||!s.call.overnight||!s.listener)throw Error('phone_closed');
      if(s.call.overnight.phase==='conversation')return s.call;
      if(s.call.overnight.watchReason!=='connection')throw Error('phone_stale');
      s.resuming=true;
      try{
        await openMedia(s);
        if(!alive(s)||s.ending||s.suspending||!s.listener)throw Error('phone_stale');
        s.call=await phoneStore({op:'nightReconnect',id:s.call.id});
        if(!alive(s)||s.ending||s.hangingUp||s.suspending||!s.listener)throw Error('phone_stale');
        // A transport epoch is not a new night handoff. Carry an interrupted handoff
        // forward so the next real user turn can acknowledge it, without replaying a reply.
        if(s.nightHandoff)s.nightHandoff={...s.nightHandoff,epoch:s.call.overnight.epoch};
        s.audioSequence=0;s.captureMs=Math.max(0,now()-s.connected);s.segmentStart=s.captureMs;s.deviceClosing=false;s.lastMediaAt=undefined;
        s.lastActivity=now();emit(s);return s.call;
      }catch(error){releaseMedia(s);throw error;}
      finally{s.resuming=false;}
    });
  }
  return {enable,watch,resume,reconnect};
}

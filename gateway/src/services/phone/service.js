import {randomUUID} from 'node:crypto';
import {phoneStore,phoneAcoustics,insertStoredMessage,nightRecordStore} from '../dukouStore.js';
import {pcmToWav} from '../voiceMessages/audio.js';
import {createCallSoundSession} from './bodySound.js';
import {localDeviceManager, LOCAL_DEVICE_LEASE_MS} from '../localDeviceService.js';
import {WATCH_AFTER_MS, DETACHED_LIMIT_MS, overnightPreferences, allowsNightEnd, heardMorningGreeting} from './overnight.js';
import {readEffectiveWakeupSettings} from '../wakeupSettings.js';
import {archiveNight, nightControls, startNightRecord} from './nightSession.js';
import {authorizedNightInvitation} from '../nightInvites/index.js';
import {phoneReply} from './brain.js';
import {speechTranscript} from '../voiceMessages/expression.js';
export const isBackchannel=text=>/^(嗯+|恩+|对+|好[的啊呀]?|是[的啊]?|哦+|噢+|啊+|ok)[。！!，,\s]*$/iu.test(text.trim());
export function createPhoneService({provider,reply=phoneReply,now=Date.now,trainingActive=()=>false}={}) {
  let active=null,creating=false;
  function session(call,settings) {
    return {call,settings,connected:now(),lastActivity:now(),lastContact:now(),lastSilence:null,
      busy:false,playing:false,muted:call.muted===true,buffer:[],bufferBytes:0,captureMs:0,segmentStart:0,
      overlap:false,clean:true,overflow:false,sequence:0,utterance:0,mediaEpoch:0,queue:Promise.resolve(),
      ingress:Promise.resolve(),media:new AbortController()};
  }
  const alive=(s,g)=>active===s&&s.call.state==='active'&&(g===undefined||g===s.call.generation);
  const snapshot=s=>s?{...s.call,...(s.sounds?{bodySoundEnabled:true,bodySounds:s.sounds.rows}:{}),muted:s.muted,phase:s.call.overnight?.phase==='watch'?'watch':s.playing?'speaking':s.busy?'thinking':'listening'}:null;
  const publish=(s,event)=>s.listener?.({...event,callId:s.call.id});
  const emit=s=>publish(s,{type:'state',call:snapshot(s)});
  const night=nightControls({now,alive,emit,openMedia,releaseMedia,replyToWake,stopComfort});
  const initialized=provider.ready?phoneStore({op:'recover'}).then(async ({retained,archives})=>{
    if(retained){
      active=session(retained.call,retained.settings);
      active.connected=Date.parse(active.call.connected_at);
      active.lastContact=Math.max(Date.parse(active.call.overnight.watchAt),Date.parse(retained.lastContact)||0);
      await startNightRecord(active.call);
      if(now()-active.lastContact>DETACHED_LIMIT_MS)await end(active,'interrupted',false,new Date(active.lastContact).toISOString());
    }
    for(const call of archives || [])await archiveNight(await phoneStore({op:'get',id:call.id}));
  }):Promise.resolve();
  const time=s=>Math.max(0,Math.round(now()-s.connected));
  const requireCall=id=>{if(active?.call.id!==id)throw Error('phone_missing');return active;};
  async function refresh(s){s.call=await phoneStore({op:'get',id:s.call.id});publish(s,{type:'state',call:snapshot(s)});}
  function owner(s, deviceGeneration=localDeviceManager.phoneGeneration, mediaEpoch=s.mediaEpoch, userSegment){
    const g=s.call.generation;
    const device=s.call.window_tag==='bed' && alive(s,g) && s.call.overnight?.phase!=='watch' ? {
      id:s.call.id, generation:deviceGeneration,
      live:()=>alive(s,g) && !s.deviceClosing && s.mediaEpoch===mediaEpoch,
      mediaLive:()=>now()-s.lastMediaAt<LOCAL_DEVICE_LEASE_MS,
    } : null;
    return {device,execute:async args=>{
    if(args.window&&args.window!==s.call.window_tag)return {outcome:'rejected',reason:'phone_window_invalid'};
    if(args.action==='dial') {
      if(active)return {outcome:'rejected',reason:'phone_busy'};
      try{return {outcome:'ringing',id:(await create({window:s.call.window_tag,settings:s.settings,requestId:randomUUID()},'incoming',s.call.intent)).id};}
      catch(e){return {outcome:'rejected',reason:e.message};}
    }
    if(active!==s||s.ending||(s.call.overnight && (s.suspending||s.call.overnight.phase==='watch'||g!==s.call.generation)))return {outcome:'rejected',reason:'phone_stale'};
    if(args.action==='accept'&&s.call.direction==='outgoing'&&s.call.state==='ringing'){await connect(s);return {outcome:'connected'};}
    if(args.action==='decline'&&s.call.state==='ringing'){await end(s,'declined');return {outcome:'declined'};}
    if(args.action==='hangup'){
      if(s.call.overnight && !allowsNightEnd(s.call,userSegment)) return {outcome:'rejected',reason:'phone_needs_waking_evidence'};
      await hangup(s,'ended');return {outcome:'ended'};}
    return {outcome:'rejected',reason:'phone_state_invalid'};
  }};}
  // A stop receipt saves the heard prefix before generation invalidation. No guessed tail.
  async function stopPlayback(s){
    if(s.stopping)return s.stopping;
    if(!s.pending?.size)return;
    s.stopping=new Promise((resolve,reject)=>{
      const token=randomUUID();
      const timer=setTimeout(()=>{s.stopAck=null;reject(Error('phone_stop_timeout'));},3000);timer.unref();
      s.stopAck={token,finish:()=>{clearTimeout(timer);s.stopAck=null;resolve();}};
      publish(s,{type:'stop',token});
    });
    try{await s.stopping;}finally{s.stopping=null;}
  }
  async function interrupt(s){
    s.abort?.abort();s.deciding?.abort();
    await stopPlayback(s);
    if(!alive(s))return;
    s.pending=null;s.playing=false;clearTimeout(s.pauseTimer);
    s.call=await phoneStore({op:'interrupt',id:s.call.id});publish(s,{type:'interrupt',generation:s.call.generation});s.lastActivity=now();
  }
  async function morningReportCurrent(s,endedAt){
    if(!(await readEffectiveWakeupSettings()).enabled)return false;
    const report=await nightRecordStore('voice-morning-claimed',{callId:s.call.id,at:new Date(now()).toISOString()});
    return report.sleepEndedAt===Date.parse(endedAt);
  }
  async function speak(s,text,g,signal,morningEnd,receivedAt){
    if(!alive(s,g)||signal.aborted)return;
    const utterance=++s.utterance,turnId=randomUUID();
    const pending=new Map();s.pending=pending;
    let checkFirstAudio=Boolean(morningEnd);
    s.playing=true;publish(s,{type:'state',call:snapshot(s)});
    try{for await(const chunk of provider.speak(text,signal)){
      // Current chunk plus two ahead. Playback receipts still own persistence,
      // but no longer force a network round trip between every pair of chunks.
      while(pending.size>=3&&!signal.aborted)await pending.values().next().value.done;
      if(!alive(s,g)||signal.aborted)return;
      if(checkFirstAudio){
        if(!await morningReportCurrent(s,morningEnd) || !alive(s,g) || signal.aborted || s.accepting)return;
        checkFirstAudio=false;
      }
      const segment=(morningEnd?'morning.':'')+randomUUID();
      const score=[];for(let at=0;at<chunk.pcm.length;at+=6400){const end=Math.min(at+6400,chunk.pcm.length);let sum=0;for(let i=at;i<end;i+=2)sum+=(chunk.pcm.readInt16LE(i)/32768)**2;score.push({at:end/32,volume:Math.sqrt(sum/((end-at)/2))});}
      await phoneStore({op:'stage',id:s.call.id,generation:g,segment,turnId,text:chunk.text,ends:chunk.ends,duration:chunk.duration,score});
      if(!alive(s,g)||signal.aborted)return;
      let finish;
      const done=new Promise((resolve,reject)=>{
        const queuedDuration=[...pending.values()].reduce((n,p)=>n+p.duration,0);
        const timer=setTimeout(()=>reject(Error('phone_playback_timeout')),queuedDuration+chunk.duration+30000);timer.unref();
        finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',finish);resolve();};
        signal.addEventListener('abort',finish,{once:true});
      });
      done.catch(()=>{}); // A receipt may time out while the provider is still streaming.
      pending.set(segment,{segment,g,utterance,duration:chunk.duration,finish,done});
      publish(s,{type:'audio',generation:g,segment,pcm:chunk.pcm.toString('base64'),duration:chunk.duration,text:chunk.text,ends:chunk.ends});
    }
    await Promise.all([...pending.values()].map(p=>p.done));
    }catch(error){
      // A synthesis failure is not a quiet night. Stop queued audio, keep the microphone available.
      if(alive(s,g)&&!signal.aborted){
        try{await stopPlayback(s);}catch{}
        if(alive(s,g)){s.call=await phoneStore({op:'interrupt',id:s.call.id});publish(s,{type:'interrupt',generation:s.call.generation});}
      }
      throw error;
    }finally{for(const p of pending.values())p.finish();if(alive(s)&&s.pending===pending&&!signal.aborted){s.playing=false;s.pending=null;s.lastActivity=now();publish(s,{type:'state',call:snapshot(s)});}}
  }
  async function decide(s,internal){
    const c=new AbortController();s.deciding=c;const g=s.call.generation;
    try{
      const text=await reply({call:s.call,settings:s.settings,internal,cues:s.sounds?.takeCues(),signal:c.signal,owner:owner(s)});
      if(!c.signal.aborted&&alive(s,g)&&text)await speak(s,text,g,c.signal);
      // An ended call must not leak a delayed reply into another call or the chat.
    }catch{if(active===s&&!c.signal.aborted)await end(s,'interrupted');}
    finally{if(s.deciding===c)s.deciding=null;}
  }
  async function create(input,direction='outgoing',intent='user:'+input.requestId){
    if(!provider.ready)throw Error('phone_closed');await initialized;
    if(input.invitationId && (input.mode!=='overnight'||!await authorizedNightInvitation(input.invitationId,input.window,input.requestId)))throw Error('phone_forbidden');
    const prefs=input.mode==='overnight'?overnightPreferences(input):null;
    if(active && prefs && active.call.overnight && active.call.id===input.requestId && active.call.window_tag===input.window && active.call.intent===intent)return snapshot(active);
    if(creating && prefs && creating.id===input.requestId && creating.window===input.window && creating.intent===intent)return creating.result;
    if(creating||active||trainingActive())throw Error('phone_busy');
    if(!['main','bed'].includes(input.window)||!/^[\w-]{1,100}$/.test(input.requestId||'')||!input.settings?.model)throw Error('phone_invalid');
    const settings={model:input.settings.model,temperature:input.settings.temperature,max_tokens:input.settings.max_tokens};
    const result=phoneStore({op:'create',id:input.requestId,window:input.window,direction,intent,overnight:prefs,settings}).then(call=>{
      if(call.state!=='ringing')return call;
      const s=session(call,settings);active=s;
      s.ringTimer=setTimeout(()=>void end(s,'missed',true),45000);s.ringTimer.unref();return snapshot(s);
    });
    creating={id:input.requestId,window:input.window,intent,result};
    try{return await result;}finally{creating=false;}
  }
  async function connect(s){
    if(active!==s||s.call.state!=='ringing'||s.connecting)throw Error('phone_state_invalid');
    if(!s.listener)throw Error('phone_not_attached');s.connecting=true;
    try{
      await openMedia(s);
      if(active!==s){s.stt?.close();return;}
      clearTimeout(s.ringTimer);s.call=await phoneStore({op:'connect',id:s.call.id});s.connected=now();s.lastActivity=now();
      if(s.call.overnight)await startNightRecord(s.call);
      emit(s);
    }catch(e){await end(s,'interrupted');throw e;}finally{s.connecting=false;}
  }
  function mediaFailure(s) {
    if(active!==s||s.ending)return;
    if(alive(s) && s.call.overnight) void night.watch(s,{forced:true}).catch(()=>{});
    else void end(s,'interrupted');
  }
  async function openMedia(s) {
    const controller=new AbortController();s.media=controller;
    if(s.sounds && s.call.overnight?.phase==='watch'){
      await s.sounds.close();
      enableBodySounds(s,s.call.overnight.epoch+1);
    }
    // Native abandons an unanswered wake. Do not retain a recognizer handshake past that window.
    const timeout=s.call.overnight?setTimeout(()=>controller.abort(),8500):null;
    let stt;
    try{stt=await provider.listen(e=>{
      if(s.media!==controller||controller.signal.aborted||s.suspending||s.call.overnight?.phase==='watch')return;
      void transcription(s,e).catch(()=>mediaFailure(s));
    },controller.signal,Boolean(s.sounds));}
    finally{clearTimeout(timeout);}
    if(controller.signal.aborted||active!==s||s.ending){stt.close();throw Error('phone_stale');}
    s.stt=stt;
  }
  function releaseMedia(s) {
    s.media.abort();s.stt?.close();s.stt=null;s.mediaEpoch++;
    s.abort?.abort();s.deciding?.abort();s.stopAck?.finish();clearTimeout(s.pauseTimer);
    s.busy=false;s.deciding=null;s.pending=null;s.playing=false;s.sounds?.mute(true);
    s.buffer=[];s.bufferBytes=0;s.overlap=false;s.overflow=false;s.clean=true;
    stopDevices(s);
  }
  function enableBodySounds(s,epoch) {
    const id=s.call.id;
    // The device and the new STT segment both restart their sample clock at zero. Keep the
    // clock used for confidence/alignment independent from persisted whole-call event identity.
    s.sounds=createCallSoundSession({
      callId:id,now,initialRows:s.call.bodySounds || [],
      save:events=>phoneStore({op:'bodySounds',id,events:epoch?events.map(e=>({...e,eventId:epoch+':'+e.eventId})):events}),
      accepted:events=>{emit(s);publish(s,{type:'bodySound',eventId:events[0].eventId});},
      unavailable:()=>publish(s,{type:'soundUnavailable'}),
    });
  }
  function stopDevices(s) {
    if (s.call.window_tag!=='bed' || s.deviceClosing) return;
    s.deviceClosing=true;
    // Halt is dispatched before waiting for a heard-prefix receipt. If the bridge
    // is unreachable its lease expires; audio packets may no longer renew it.
    s.deviceStop=localDeviceManager.stopCall(s.call.id).catch(()=>{});
  }
  async function hangup(s,state,notify=false,endedAt) {
    s.hangingUp=true;stopDevices(s);
    s.abort?.abort();s.deciding?.abort();
    try { await stopPlayback(s); }
    catch (error) {
      // A missing receipt cannot keep the call open or authorize an unheard tail.
      if (error.message!=='phone_stop_timeout') throw error;
    }
    return end(s,state,notify,endedAt);
  }
  async function end(s,state='ended',notify=false,endedAt){
    if(active!==s||s.ending)return s.call;s.ending=true;stopDevices(s);
    clearTimeout(s.ringTimer);clearTimeout(s.pauseTimer);s.abort?.abort();s.deciding?.abort();s.media.abort();s.stt?.close();s.stopAck?.finish();
    await s.sounds?.close();
    s.call=await phoneStore({op:'end',id:s.call.id,state,endedAt});active=null;s.buffer=[];s.pending=null;
    publish(s,{type:'state',call:s.call});
    if(notify&&s.call.direction==='incoming'&&['missed','declined'].includes(state)){
      // Same contact intent survives missed/declined attempts. Never an autonomous timer.
      const c=new AbortController();
      void reply({call:s.call,settings:s.settings,internal:'这次电话'+(state==='declined'?'被拒接':'未接')+'。可重拨、发文字或等待；同一意图最多15次。',signal:c.signal,owner:owner(s)}).then(async text=>{if(!active&&text)await insertStoredMessage({windowTag:s.call.window_tag,role:'assistant',content:speechTranscript(text)});}).catch(()=>{});
    }
    await s.deviceStop;
    if(s.call.overnight && s.call.connected_at) await archiveNight(s.call);
    return s.call;
  }
  function replyFailure(s,error){
    if(!alive(s)||s.ending||s.suspending)return;
    s.lastActivity=now();s.busy=false;
    publish(s,{type:'nightNotice',message:'这次语音回复未完成，可以继续说话。'});
    emit(s);
  }
  function enqueue(s,work){s.queue=s.queue.then(work).catch(error=>replyFailure(s,error));return s.queue;}
  function receive(s,input){
    const beforeMorningAudio=Boolean(s.morningController && !heardMorningGreeting(s.call));
    const turn={deviceGeneration:localDeviceManager.phoneGeneration,mediaEpoch:s.mediaEpoch,beforeMorningAudio,receivedAt:performance.now(),...input};
    s.accepting=(s.accepting||0)+1;
    const work=s.ingress.then(()=>acceptText(s,turn)).finally(()=>{s.accepting--;});s.ingress=work.catch(()=>{});return work;
  }
  async function acceptText(s,{text,segment,start,end:stop,cues=[],score=[],deviceGeneration,mediaEpoch,beforeMorningAudio,receivedAt}){
    if(!alive(s)||s.suspending||s.call.overnight?.phase==='watch'||mediaEpoch!==s.mediaEpoch && s.call.overnight)throw Error('phone_closed');
    const result=await phoneStore({op:'user',id:s.call.id,segment,text,start,end:stop,score,description:cues[0] || ''});
    if(result.outcome==='replayed')return result;
    await refresh(s);
    if(s.hangingUp||s.suspending||s.call.overnight?.phase==='watch')return result;
    if(!beforeMorningAudio && (s.playing||s.busy)&&isBackchannel(text)){publish(s,{type:'resume'});return result;}
    // Cancel immediately, before joining the queue that may still be waiting on the old LLM.
    await interrupt(s);const g=s.call.generation;
    void enqueue(s,async()=>{
      if(s.hangingUp||!alive(s,g))return;const c=new AbortController();s.abort=c;s.busy=true;publish(s,{type:'state',call:snapshot(s)});
      try{
        const latest=s.call.lines.find(l=>l.id===segment), handover=s.nightHandoff;
        let nightContext=handover?.context;
        if(nightContext?.sleepReportEndedAt && !await morningReportCurrent(s,nightContext.sleepReportEndedAt).catch(()=>false)){
          nightContext={...nightContext,health:null};
          delete nightContext.sleepReportEndedAt;
        }
        if(c.signal.aborted || !alive(s,g))return;
        const textOut=await reply({call:s.call,settings:s.settings,nightContext,userMessage:{id:latest.message_id,window_tag:s.call.window_tag,role:'user',content:text,created_at:latest.created_at,sound_observation:latest.description},cues:s.sounds?.takeCues(),signal:c.signal,owner:owner(s,deviceGeneration,mediaEpoch,segment)});
        if(alive(s,g)&&!c.signal.aborted&&textOut)await speak(s,textOut,g,c.signal,undefined,receivedAt);
        if(alive(s,g)&&!c.signal.aborted)await acknowledgeHandoff(s,handover);
      }catch(error){
        if(!c.signal.aborted)throw error;
      }finally{if(alive(s,g)){s.busy=false;s.lastActivity=now();publish(s,{type:'state',call:snapshot(s)});}}
    });return result;
  }
  async function transcription(s,e){
    if(!alive(s))return;if(e.type==='error')return mediaFailure(s);if(s.muted)return;
    if(e.type==='soundCoverage'){if(s.sounds)publish(s,e);return;}
    const text=e.text.trim();
    if(e.type==='partial_transcript'){
      if(!text)return;s.lastActivity=now();publish(s,{type:'partial',text});
      if(s.playing&&!isBackchannel(text)){publish(s,{type:'pause'});clearTimeout(s.pauseTimer);s.pauseTimer=setTimeout(()=>{if(alive(s))publish(s,{type:'resume'});},1800);s.pauseTimer.unref();}return;
    }
    if(e.type!=='committed_transcript'||!text||s.muted)return;
    const receivedAt=performance.now();
    s.lastActivity=now();s.transcribing=(s.transcribing||0)+1;
    const previous=s.transcriptWork || Promise.resolve();let releaseTranscript;
    s.transcriptWork=new Promise(resolve=>{releaseTranscript=resolve;});
    try{
    const deviceGeneration=localDeviceManager.phoneGeneration, mediaEpoch=s.mediaEpoch;
    const bytes=Buffer.concat(s.buffer),stop=s.captureMs,clean=s.clean&&!s.overlap&&!s.overflow;
    let start=s.segmentStart;
    s.buffer=[];s.bufferBytes=0;s.segmentStart=stop;s.overlap=false;s.clean=true;s.overflow=false;publish(s,{type:'partial',text:''});
    const segment=s.call.overnight?'speech-'+s.call.overnight.epoch+'-'+(++s.sequence):'speech-'+(++s.sequence);let cues=[],score=[];
    // A capped buffer contains only the tail; anchor its samples to that tail.
    if(bytes.length>=32000&&bytes.length<=640000){try{const measured=await phoneAcoustics({audio:pcmToWav(bytes).toString('base64'),source:'call',sourceId:s.call.id,segmentId:segment,window:s.call.window_tag,recordedAt:new Date().toISOString(),text,clean});cues=measured.cues;score=(measured.score||[]).map(v=>({...v,at:stop-bytes.length/32+v.at}));
      // Silence since the previous commit belongs to neither this sentence nor its score.
      const first=score.findIndex(p=>p.volume>.008),last=score.findLastIndex(p=>p.volume>.008);
      if(first>=0){score=score.slice(Math.max(0,first-1),last+2);start=Math.max(start,score[0].at-200);}
    }catch{/* No guessed sample or cue. */}}
    await previous;
    if(alive(s) && !s.suspending && (!s.call.overnight||s.call.overnight.phase==='conversation' && mediaEpoch===s.mediaEpoch))await receive(s,{text,segment,start,end:stop,cues,score,deviceGeneration,mediaEpoch,receivedAt});
    }finally{releaseTranscript();s.transcribing--;s.lastActivity=now();}
  }
  async function acknowledgeHandoff(s, entry) {
    if(!entry || s.nightHandoff!==entry || s.call.overnight?.epoch!==entry.epoch)return;
    await phoneStore({op:'nightAck',id:s.call.id,at:entry.context.asOf,through:entry.context.through||0,epoch:entry.epoch});
    if(s.nightHandoff===entry)s.nightHandoff=null;
  }
  async function stopComfort(s,includeMorning=false) {
    const controller=s.comfortController || (includeMorning && s.morningController);
    if(!controller)return;
    controller.abort();
    try{await stopPlayback(s);}catch{ /* A missing receipt must still silence this turn. */ }
    if(s.abort===controller && alive(s)){
      s.playing=false;s.pending=null;
      if(!s.hangingUp && !s.ending)void night.watch(s).catch(()=>{});
    }
  }
  function replyToWake(s,wake,context,receivedAt) {
    const epoch=s.call.overnight.epoch, g=s.call.generation;
    const handover={context,epoch};s.nightHandoff=handover;
    s.busy=true;
    void enqueue(s,async()=>{
      if(!alive(s,g)||s.hangingUp||s.suspending||s.call.overnight.epoch!==epoch)return;
      const controller=new AbortController();s.abort=controller;
      const morning=wake.kind==='morning';
      if(wake.kind==='comfort')s.comfortController=controller;
      if(morning)s.morningController=controller;
      const line=s.call.lines.find(l=>l.id==='wake-'+wake.wakeId);
      const userMessage=line?{id:line.message_id,window_tag:s.call.window_tag,role:'user',content:line.text,created_at:line.created_at,sound_observation:line.description}:undefined;
      try{
        const text=await reply({call:s.call,settings:s.settings,userMessage,nightContext:context,comfort:wake.kind==='comfort',morning,
          internal:wake.kind==='comfort'?'守夜主动安抚已获允许。结合当前事件决定是否轻声关心；证据不足请输出<wait>。':morning?'手表同步了一段刚结束的睡眠记录，用户未必已经起床。结合当晚资料决定是否在当前电话里轻声问候；不合适就输出<wait>。':undefined,
          signal:controller.signal,owner:owner(s,undefined,s.mediaEpoch,line?.id)});
        if(morning && (controller.signal.aborted || !await morningReportCurrent(s,context.sleepReportEndedAt) || s.accepting))return;
        if(!alive(s,g)||controller.signal.aborted||s.muted||s.suspending)return;
        if(text && (wake.kind!=='comfort'||s.call.overnight.comfort))await speak(s,text,g,controller.signal,morning ? context.sleepReportEndedAt : undefined,receivedAt);
        if(morning && !text)await phoneStore({op:'nightMorningQuiet',id:s.call.id});
        if(alive(s,g)&&!controller.signal.aborted && !(morning && text && !heardMorningGreeting(s.call)))await acknowledgeHandoff(s,handover);
      }catch(error){if(!controller.signal.aborted)replyFailure(s,error);}
      finally{
        if(s.comfortController===controller)s.comfortController=null;
        if(s.morningController===controller)s.morningController=null;
        if(alive(s,g)){s.busy=false;s.lastActivity=now();emit(s);
          if(!s.hangingUp && !s.ending && !s.suspending && (wake.kind==='comfort'||(morning&&!s.playing&&!heardMorningGreeting(s.call))))void night.watch(s).catch(()=>{});}
      }
    });
  }
  async function tick(){
    const s=active;
    if(s?.call.overnight && alive(s)){
      if(!s.listener && now()-s.lastContact>=DETACHED_LIMIT_MS){await end(s,'interrupted',false,new Date(s.lastContact).toISOString());return;}
      if(!s.ending&&!s.hangingUp&&!s.suspending&&!s.resuming&&!s.busy&&!s.playing&&!s.transcribing&&!s.accepting&&!s.deciding&&s.call.overnight.phase==='conversation'&&now()-s.lastActivity>=WATCH_AFTER_MS)await night.watch(s).catch(()=>{});
      return;
    }
    if(!s||s.hangingUp||!alive(s)||s.busy||s.playing||s.deciding||now()-s.lastActivity<45000||s.lastSilence!==null&&now()-s.lastSilence<120000)return;
    s.lastSilence=now();s.busy=true;
    try{await decide(s,'双方连续安静至少45秒，没有播放或工具处理。可以继续等待或主动说话；这不是用户新发言。');}
    finally{if(active===s){s.busy=false;s.lastActivity=now();}}
  }
  const timer=setInterval(()=>void tick(),1000);timer.unref();
  return {enabled:provider.ready,ready:initialized,status:()=>snapshot(active),hasActive:()=>Boolean(active||creating),create,tick,
    attach(id,listener,soundCapable=false){const s=requireCall(id);if(s.listener)throw Error('phone_attached');s.listener=listener;
      s.lastContact=now();
      if(soundCapable && !s.sounds && s.call.window_tag==='bed')enableBodySounds(s,s.call.overnight?.epoch || 0);
      emit(s);
      if(s.call.direction==='outgoing'&&s.call.state==='ringing'){
        if(s.call.overnight)void connect(s).catch(()=>{});
        else void decide(s,'用户打来电话，可以用phone接受或拒绝，也可以不接。');
      }
      return()=>{if(s.listener!==listener)return;s.listener=null;s.lastContact=now();mediaFailure(s);};},
    overnight(id,prefs){return night.enable(requireCall(id),prefs);},
    watch(id){return night.watch(requireCall(id));},
    resume(id,input){return night.resume(requireCall(id),input);},
    reconnect(id){return night.reconnect(requireCall(id));},
    async pollWatch(id) {
      const s=active;
      if(s?.call.id!==id || !s.call.overnight)return null;
      s.lastContact=now();
      if(s.call.overnight.phase==='watch' && (!s.persistedContact || now()-s.persistedContact>15*60_000)){
        await phoneStore({op:'nightLease',id,at:new Date(s.lastContact).toISOString()});
        s.persistedContact=s.lastContact;
      }
      if(s.call.overnight.phase==='watch' && s.call.overnight.watchReason!=='connection' && !s.muted && !heardMorningGreeting(s.call)){
        try {
          const offer=await nightRecordStore('voice-morning',{callId:id,at:new Date(now()).toISOString()});
          if(offer.sleepEndedAt && (await readEffectiveWakeupSettings()).enabled && alive(s) && !s.muted && s.call.overnight.phase==='watch')
            return {...snapshot(s),morningGreeting:true};
        } catch { /* An unavailable sleep report can wait for the next ordinary heartbeat. */ }
      }
      return snapshot(s);
    },
    async accept(id){const s=requireCall(id);if(s.call.direction!=='incoming')throw Error('phone_forbidden');await connect(s);return snapshot(s);},
    async end(id,state,deviceEndedAt){
      if(active?.call.id===id){
        if(state==='interrupted' && !active.call.overnight)throw Error('phone_invalid');
        let endedAt;
        if(active.call.overnight && deviceEndedAt != null){
          const value=Date.parse(deviceEndedAt);
          if(!Number.isFinite(value))throw Error('phone_invalid');
          const earliest=Date.parse(active.call.connected_at||active.call.created_at);
          endedAt=new Date(Math.max(earliest,Math.min(now(),value))).toISOString();
        }
        return hangup(active,state,true,endedAt);
      }
      const stored=await phoneStore({op:'get',id});
      if(stored?.overnight && stored.ended_at)return stored;
      throw Error('phone_missing');
    },
    async typed(id,window,text,requestId){const s=requireCall(id);if(window!==s.call.window_tag||typeof text!=='string'||!text.trim()||text.length>12000||!/^[\w-]{1,100}$/.test(requestId||''))throw Error('phone_invalid');
      if(s.call.overnight){
        const first=s.call.lines.find(line=>line.id==='wake-'+requestId);
        if(first){if(first.text!==text.trim())throw Error('phone_conflict');return {outcome:'replayed'};}
      }
      if(s.call.overnight?.phase==='watch')return night.resume(s,{wakeId:requestId,kind:'speech',epoch:s.call.overnight.epoch,text});
      return receive(s,{text,segment:'text-'+requestId,start:time(s),end:time(s)});},
    async played(id,input){const s=requireCall(id),pending=s.pending?.get(input.segment);const result=await phoneStore({op:'played',id,segment:input.segment,ms:input.ms,at:time(s)});if(result.outcome==='saved'){if(input.ms>0&&pending)s.sounds?.played(pending.utterance);await refresh(s);}if(pending&&input.ms>=pending.duration-1){s.pending?.delete(input.segment);pending.finish();}return result;},
    stopped(id,token){const s=requireCall(id);if(s.stopAck?.token!==token)throw Error('phone_stale');s.stopAck.finish();return {ok:true};},
    async mute(id,value){const s=requireCall(id);s.muted=value===true;if(s.call.overnight){s.call=await phoneStore({op:'nightMute',id,muted:s.muted});if(s.muted)await stopComfort(s,true);}s.sounds?.mute(s.muted);s.buffer=[];s.bufferBytes=0;s.segmentStart=s.captureMs;s.clean=true;s.overlap=false;s.overflow=false;publish(s,{type:'partial',text:''});publish(s,{type:'state',call:snapshot(s)});return {muted:s.muted};},
    audio(id,bytes,{sequence,clean=false,sounds,epoch}={}){const s=requireCall(id);
      if(s.call.overnight && (s.suspending||s.call.overnight.phase==='watch'||!s.stt||((s.call.overnight.epoch>0||epoch!==undefined)&&epoch!==s.call.overnight.epoch)))return {accepted:false};
      if(!alive(s)||!Buffer.isBuffer(bytes)||bytes.length<2||bytes.length>16000||bytes.length%2||!Number.isInteger(sequence)||sequence<0)throw Error('phone_audio_invalid');if(sequence!==(s.audioSequence||0))throw Error('phone_audio_order');if(sequence===0){s.captureMs=Math.max(0,time(s)-bytes.length/32);s.segmentStart=s.captureMs;}s.audioSequence=sequence+1;
      if(s.call.window_tag==='bed' && !s.deviceClosing){
        const at=now();
        if(s.lastMediaAt!==undefined && at-s.lastMediaAt>=LOCAL_DEVICE_LEASE_MS){
          s.mediaEpoch++;
          void localDeviceManager.stopCall(id).catch(()=>{});
        }
        s.lastMediaAt=at;
        localDeviceManager.phoneAudio(id);
      }
      s.captureMs+=bytes.length/32;s.clean&&=clean===true;const pcm=s.muted?Buffer.alloc(bytes.length):bytes;s.stt.write(pcm);s.sounds?.audio(bytes.length,s.captureMs,s.muted,sounds);let energy=0;for(let i=0;i<pcm.length;i+=2)energy+=(pcm.readInt16LE(i)/32768)**2;const rms=Math.sqrt(energy/(pcm.length/2));if(rms>.008)s.lastActivity=now();if(s.playing)s.overlap=true;s.buffer.push(pcm);s.bufferBytes+=pcm.length;while(s.bufferBytes>640000){s.bufferBytes-=s.buffer.shift().length;s.overflow=true;}publish(s,{type:'level',rms,at:s.captureMs});return {accepted:true};},
    chatOwner(window,head,settings){return {execute:async(args,meta)=>{if(args.action!=='dial'||args.window&&args.window!==window||!head||!['user_chat','phone'].includes(meta.source))return {outcome:'rejected',reason:'phone_forbidden'};try{return {outcome:'ringing',id:(await create({window,requestId:randomUUID(),settings},'incoming','chat:'+head)).id};}catch(e){return {outcome:'rejected',reason:e.message};}}};},
    async close(){clearInterval(timer);await initialized;const s=active;if(!s)return;
      if(s.call.overnight && alive(s)){await night.watch(s,{forced:true});if(active===s)active=null;}
      else await end(s,'interrupted');},
  };
}

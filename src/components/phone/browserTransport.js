import {phoneRequest,sendPhoneAudio,streamPhone} from './gateway.js';
import {createPhonePlayback} from './playback.js';
// App-owned transport; no recording archive, a bounded playback queue in memory.
export async function startBrowserPhone(id,onEvent,onError){
  const controller=new AbortController();let context,stream,node,source,playback,sequence=0,pendingUploads=0,uploads=Promise.resolve(),closed=false,muted=false,preparing=null,audioEpoch=0,wantPause=false,terminalCall=null,ending=false;
  let readyResolve,readyReject;const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  const request=(action,body)=>phoneRequest(`/${id}/${action}`,body,{signal:controller.signal});
  function close(){if(closed)return;closed=true;audioEpoch++;controller.abort();playback?.close();node?.disconnect();source?.disconnect();stream?.getTracks().forEach(t=>t.stop());if(context?.state!=='closed')void context?.close();}
  function fail(){if(closed)return;readyReject(new Error('无法连接通话。'));close();onError('通话已中断，已确认听到的内容仍保留。');}
  async function capture(){
    if(context)return;
    stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
    if(closed){stream.getTracks().forEach(t=>t.stop());return;}
    context=new AudioContext({sampleRate:16000});await context.resume();await context.audioWorklet.addModule(new URL('./capture.worklet.js',import.meta.url));if(closed)return;
    if(context.sampleRate!==16000)throw Error('unsupported_sample_rate');
    playback=createPhonePlayback(context,body=>request('played',body),fail);
    if(wantPause)playback.pause();
    source=context.createMediaStreamSource(stream);node=new AudioWorkletNode(context,'phone-capture');const silent=context.createGain();silent.gain.value=0;source.connect(node);node.connect(silent).connect(context.destination);
    const settings=stream.getAudioTracks()[0].getSettings();const clean=settings.echoCancellation===true&&settings.noiseSuppression===true;
    node.port.onmessage=({data})=>{if(closed)return;if(++pendingUploads>5){fail();return;}const seq=sequence++;const pcm=muted?new ArrayBuffer(data.byteLength):data;uploads=uploads.then(()=>sendPhoneAudio(id,seq,pcm,clean,controller.signal)).catch(fail).finally(()=>{pendingUploads--;});};
  }
  async function event(e){
    if(closed)return;
    if(e.type==='state'){
      readyResolve();
      muted=e.call.muted===true;
      if(e.call.state==='active'&&!preparing){preparing=capture();void preparing.catch(fail);}
      onEvent(e);if(!['active','ringing'].includes(e.call.state)){terminalCall=e.call;close();}return;
    }
    if(e.type==='audio'){
      const epoch=audioEpoch;void (async()=>{await preparing;if(closed||ending||epoch!==audioEpoch)return;if(!playback)throw Error('phone_audio_order');playback.add(e);})().catch(fail);
    }else if(e.type==='pause'){wantPause=true;await playback?.pause();}
    else if(e.type==='resume'&&!ending){wantPause=false;playback?.resume();}
    else if(e.type==='stop'){audioEpoch++;wantPause=true;await playback?.stop();await request('stopped',{token:e.token});}
    else if(e.type==='interrupt'){audioEpoch++;wantPause=false;await playback?.stop();if(!ending)playback?.resume();}
    onEvent(e);
  }
  void streamPhone(id,event,controller.signal).catch(fail);
  await ready;
  return {close,async end(state='ended'){try{ending=true;playback?.pause(false);return await request('end',{state});}catch(error){
    // The terminal event can arrive before the HTTP response and closes their shared transport.
    if(controller.signal.aborted&&terminalCall?.state===state)return terminalCall;
    throw error;
  }finally{close();}},async mute(value){await request('mute',{muted:value});muted=value;},async speaker(){throw Error('浏览器不能切换听筒，请使用设备音频输出设置。');}};
}

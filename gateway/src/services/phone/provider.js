import {prepareSpeech,createSpeechAlignmentFilter} from '../voiceMessages/expression.js';
import {createPhoneChunkAligner} from './alignment.js';
// Official REST/WebSocket transport only; constructing a closed provider is inert.
export function createPhoneProvider({allowPaidCalls=false,apiKey=process.env.ELEVENLABS_API_KEY,voiceId=process.env.ELEVENLABS_VOICE_ID,modelId=process.env.ELEVENLABS_MODEL_ID,fetchImpl=globalThis.fetch,WebSocketImpl=globalThis.WebSocket}={}) {
  const ready=Boolean(allowPaidCalls&&apiKey&&voiceId&&modelId);
  async function post(path,body,signal) {
    if(!ready)throw Error('phone_provider_closed');
    const r=await fetchImpl('https://api.elevenlabs.io/v1/'+path,{method:'POST',headers:{'xi-api-key':apiKey,'content-type':'application/json'},body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(90000)]):AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('phone_provider_failed');return r;
  }
  return {ready,
    async listen(onEvent,signal,timed=false) {
      if(!ready)throw Error('phone_provider_closed');
      if(signal?.aborted)throw Error('phone_cancelled');
      const url=new URL('wss://api.elevenlabs.io/v1/speech-to-text/realtime');
      for(const [key,value] of Object.entries({model_id:'scribe_v2_realtime',audio_format:'pcm_16000',commit_strategy:'vad',...(timed?{include_timestamps:'true'}:{filter_background_audio:'true'}),keepalive_interval_ms:'5000'}))url.searchParams.set(key,value);
      // Gateway already owns the credential. Node 24's WebSocket supports server
      // handshake headers; client-only temporary tokens add an unnecessary RTT.
      const socket=new WebSocketImpl(url,{headers:{'xi-api-key':apiKey}});let closed=false,cancelOpening;
      const close=()=>{if(closed)return;closed=true;signal?.removeEventListener('abort',close);cancelOpening?.();socket.close();};
      if(signal?.aborted){close();throw Error('phone_cancelled');}
      signal?.addEventListener('abort',close,{once:true});
      await new Promise((resolve,reject)=>{
        const finish=error=>{
          clearTimeout(timeout);cancelOpening=null;
          socket.removeEventListener('open',opened);socket.removeEventListener('error',fail);socket.removeEventListener('close',ended);
          if(error){close();reject(error);}else resolve();
        };
        const opened=()=>finish(),fail=()=>finish(Error('phone_stt_failed')),ended=()=>finish(Error('phone_stt_closed'));
        const timeout=setTimeout(fail,15000);
        cancelOpening=()=>finish(Error('phone_cancelled'));
        socket.addEventListener('open',opened,{once:true});
        socket.addEventListener('error',fail,{once:true});
        socket.addEventListener('close',ended,{once:true});
      });
      socket.addEventListener('message',event=>{
        if(closed)return;
        try{const data=JSON.parse(event.data);if(data.message_type==='committed_transcript_with_timestamps'){
          if(timed && Array.isArray(data.words)) {
            const words=data.words.filter(w=>w?.type==='word' && typeof w.text==='string' && w.text.trim()
              && Number.isFinite(w.start) && Number.isFinite(w.end) && w.start>=0 && w.end>w.start)
              .map(w=>({start:Math.round(w.start*1000),end:Math.round(w.end*1000),text:w.text}));
            if(words.length)onEvent({type:'soundCoverage',words});
          }
          return;
        }
        if(['partial_transcript','committed_transcript'].includes(data.message_type))onEvent({type:data.message_type,text:String(data.text||'')});else if(data.message_type!=='session_started'&&data.message_type!=='warning')onEvent({type:'error'});}
        catch{onEvent({type:'error'});}
      });
      socket.addEventListener('close',()=>{signal?.removeEventListener('abort',close);if(!closed)onEvent({type:'error'});});
      return {write(bytes){if(socket.readyState!==1||socket.bufferedAmount>64000)throw Error('phone_stt_backpressure');socket.send(JSON.stringify({message_type:'input_audio_chunk',audio_base_64:bytes.toString('base64')}));},close};
    },
    async *speak(text,signal) {
      if(typeof text!=='string'||!text.trim()||text.length>3000)throw Error('phone_reply_invalid');
      text=prepareSpeech(text,modelId);
      if(!text)throw Error('phone_reply_invalid');
      const response=await post(`text-to-speech/${encodeURIComponent(voiceId)}/stream/with-timestamps?output_format=pcm_16000`,{text,model_id:modelId},signal);
      const reader=response.body.getReader(),decoder=new TextDecoder();let pending='',total=0;
      const alignment=createSpeechAlignmentFilter();
      const timing=createPhoneChunkAligner();
      function parse(line){
        const data=JSON.parse(line),pcm=Buffer.from(data.audio_base64||'','base64'),a=data.normalized_alignment||data.alignment;
        const chunk=timing.push(pcm,a);
        return chunk?alignment.push(chunk):null;
      }
      try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>4000000)throw Error('phone_audio_limit');pending+=decoder.decode(value,{stream:true});if(pending.length>3000000)throw Error('phone_audio_limit');let at;while((at=pending.indexOf('\n'))>=0){const line=pending.slice(0,at).trim();pending=pending.slice(at+1);if(line){const chunk=parse(line);if(chunk)yield chunk;}}}pending+=decoder.decode();if(pending.trim()){const chunk=parse(pending);if(chunk)yield chunk;}const timedTail=timing.finish();if(timedTail){const chunk=alignment.push(timedTail);if(chunk)yield chunk;}const tail=alignment.finish();if(tail)yield tail;}
      finally{await reader.cancel().catch(()=>{});}
    }
  };
}

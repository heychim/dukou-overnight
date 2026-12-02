import {useEffect} from 'react';
import {getBackendGatewaySettings} from '../../store/settings.js';
import {backendGatewayFetch} from '../../api/backendGatewayRequest.js';
import {phone,onAndroid,post,nightFetch,ensureAudio} from './api.js';
import {collectLocalClip} from './collection.js';

// Mounted in the Android WebView. Model requests only name actual file IDs, never paths or URLs.
export default function NightLocalCollections() {
  useEffect(()=>{
    if(!onAndroid())return;
    let controller, retry, generation=0, processing=false, again=false;
    async function collectPending() {
      if(processing){again=true;return;}
      processing=true;
      try {
        do {
          again=false;
          const {requests}=await (await nightFetch('/local-collections')).json();
          for(const task of requests) {
            if(document.hidden)break;
            let status;
            try {status=await collectLocalClip(task.clip,'assistant',task.requestId);}
            catch(error) {if(error.status===404)status='unavailable';else continue;}
            await nightFetch('/local-collections/'+encodeURIComponent(task.requestId)+'/ack',post({status}));
          }
        } while(again && !document.hidden);
      } finally {processing=false;}
    }
    async function listen() {
      controller?.abort();clearTimeout(retry);
      const current=++generation;
      if(document.hidden)return;
      const c=new AbortController();controller=c;
      try {
        const {baseUrl,adminToken}=getBackendGatewaySettings();if(!baseUrl||!adminToken)return;
        await phone.syncNights({baseUrl,token:adminToken}).then(()=>{if(!c.signal.aborted)window.dispatchEvent(new Event('dukou:night-records'));}).catch(()=>{});
        if(c.signal.aborted)return;
        const res=await nightFetch('/',{signal:c.signal});
        const {nights}=await res.json();
        if(!nights.length||c.signal.aborted)return;
        const stream=await backendGatewayFetch('/api/nights/transfers',{headers:{Accept:'text/event-stream'},signal:c.signal});
        if(!stream.ok)return;
        void collectPending().catch(()=>{});
        const reader=stream.body.getReader(),decoder=new TextDecoder();
        let buffer='';
        try {
          while(!c.signal.aborted) {
            const {done,value}=await reader.read();if(done)break;
            buffer+=decoder.decode(value,{stream:true});if(buffer.length>16000)break;
            let at;
            while((at=buffer.indexOf('\n\n'))>=0) {
              const frame=buffer.slice(0,at);buffer=buffer.slice(at+2);
              if(!frame.startsWith('data: '))continue;
              const event=JSON.parse(frame.slice(6));
              if(event.localCollection)void collectPending().catch(()=>{});
              else if(event.callId && event.clipId)void ensureAudio(event).catch(()=>{});
            }
          }
        } finally {await reader.cancel().catch(()=>{});}
      } catch(error){if(error.status===404)return;}
      if(current===generation&&!document.hidden)retry=setTimeout(listen,15000);
    }
    // Phone emits history events throughout active speech; only reopen on actual visible transitions.
    const afterNight=()=>{if(!document.hidden && !controller?.signal.aborted)void collectPending().catch(()=>{});};
    document.addEventListener('visibilitychange',listen);
    window.addEventListener('dukou:settings-changed',listen);
    window.addEventListener('dukou:night-session-changed',listen);
    window.addEventListener('dukou:night-records',afterNight);
    void listen();
    return ()=>{generation++;clearTimeout(retry);controller?.abort();
      document.removeEventListener('visibilitychange',listen);window.removeEventListener('dukou:settings-changed',listen);
      window.removeEventListener('dukou:night-session-changed',listen);window.removeEventListener('dukou:night-records',afterNight);};
  },[]);
  return null;
}

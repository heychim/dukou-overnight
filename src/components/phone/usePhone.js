import {useEffect,useRef,useState} from 'react';
import {getModelSettings} from '../../store/settings.js';
import {nightPreferences,saveNightPreferences} from '../overnight/preferences.js';
import {backendGatewayFetch} from '../../api/backendGatewayRequest.js';
import {phoneRequest,phoneStatus} from './gateway.js';
import {startPhoneTransport,nativePhone,currentNight,prepareNight,updateNightName,wakeNightText,notifyIncoming,clearIncoming} from './nativeTransport.js';
export default function usePhone(){
  const [call,setCall]=useState(null),[enabled,setEnabled]=useState(false),[open,setOpen]=useState(false),[records,setRecords]=useState([]),[selected,setSelected]=useState(null),[error,setError]=useState(''),[partial,setPartial]=useState(''),[level,setLevel]=useState(0),[speaker,setSpeaker]=useState(false);
  const [soundPulse,setSoundPulse]=useState(null),[soundUnavailable,setSoundUnavailable]=useState(false);
  const [nightNotice,setNightNotice]=useState('');
  const active=useRef(null),transport=useRef(null),starting=useRef(null),mounted=useRef(true),lastWindow=useRef('main'),textAttempt=useRef(null);
  function updateCall(c){
    const night = c?.overnight;
    if(c?.phase==='speaking')setNightNotice('');
    if (night && (c.muted || night.offline || night.phase === 'watch' || active.current?.overnight?.epoch !== night.epoch)) setPartial('');
    if(c&&active.current?.id!==c.id){setSelected(null);setNightNotice('');setSoundPulse(null);setSoundUnavailable(false);setError('');setPartial('');setLevel(0);setSpeaker(false);}active.current=['ringing','active'].includes(c?.state)?c:null;setCall(active.current);}
  function remember(c){
    const previous=active.current;
    if(c?.state!=='ringing')clearIncoming();
    updateCall(c);
    const hadNight=previous?.overnight && previous.state==='active';
    const hasNight=active.current?.overnight && active.current.state==='active';
    if(Boolean(hadNight)!==Boolean(hasNight))window.dispatchEvent(new Event('dukou:night-session-changed'));
    const finishedNight=c?.overnight || (previous?.id===c?.id && previous?.overnight);
    if(c && finishedNight && (c.connected_at || previous?.connected_at) && ['ended','interrupted'].includes(c.state)){
      window.dispatchEvent(new CustomEvent('dukou:night-ended',{detail:{id:c.id,
        startedAt:Date.parse(finishedNight.startedAt || c.connected_at),endedAt:Date.parse(c.ended_at)}}));
      setOpen(false);
    }
    if(!active.current && c){setSelected(c);setPartial('');void history();}
    window.dispatchEvent(new CustomEvent('dukou:phone-history',{detail:{window:c?.window_tag}}));
  }
  async function history(){try{const data=await phoneRequest('/history');if(mounted.current)setRecords(data.calls.filter(record=>!['ringing','active'].includes(record.state)));}catch(e){if(mounted.current)setError(e.message);}}
  async function attach(c,attachOnly=false){
    if(transport.current?.id===c.id)return transport.current.value;
    if(starting.current)return starting.current;
    transport.current?.value.close();transport.current=null;
    starting.current=(async()=>{
      const value=await startPhoneTransport(c.id,e=>{
        if(!mounted.current)return;
        if(e.type==='state')remember(e.call);
        if(active.current?.id===c.id && active.current?.window_tag==='bed'){
          if(e.type==='bodySound')setSoundPulse(prev=>prev?.id===e.eventId?prev:{id:e.eventId,callId:c.id,until:Date.now()+1300});
          if(e.type==='soundUnavailable')setSoundUnavailable(true);
        }
        if(e.type==='nightNotice')setNightNotice(String(e.message||''));
        if(e.type==='partial' && active.current?.id===c.id && !active.current.muted && active.current.overnight?.phase!=='watch' && !active.current.overnight?.offline)setPartial(e.text);
        if(e.type==='level')setLevel(e.rms);
      },message=>{if(mounted.current){setError(message);setCall(null);active.current=null;}transport.current?.value.close();transport.current=null;},attachOnly);
      if(!mounted.current||active.current?.id!==c.id){value.close();return value;}transport.current={id:c.id,value};return value;
    })();try{return await starting.current;}finally{starting.current=null;}
  }
  useEffect(()=>{
    mounted.current=true;let busy=false;const c=new AbortController();
    const poll=async()=>{
      if(busy || document.hidden)return;
      busy=true;
      try {
        const local=await currentNight();
        if(c.signal.aborted)return;
        if(local.call?.overnight){
          updateCall(local.call);
          if(transport.current?.id!==local.call.id)await attach(local.call,true);
          return;
        }
        const status=await phoneStatus(c.signal);
        if(c.signal.aborted)return;
        setEnabled(status.enabled);
        const incoming=status.call;
        if(incoming?.overnight && (incoming.id===local.endedId || incoming.state==='active')){
          // A stale Gateway reservation grants no permission to restart the microphone.
          if(active.current?.id===incoming.id && !starting.current){remember(null);transport.current?.value.close();transport.current=null;}
          return;
        }
        if(incoming){
          const previous=active.current;
          updateCall(incoming);
          if(previous?.id!==incoming.id && incoming.state==='ringing'){
            setOpen(true);
            if(incoming.direction==='incoming')notifyIncoming(incoming.id,incoming.created_at);
          }
          if(incoming.state==='active'&&transport.current?.id!==incoming.id)await attach(incoming);
        } else if(active.current && !starting.current){
          clearIncoming();remember(null);transport.current?.value.close();transport.current=null;void history();
        }
      }catch(e){if(!c.signal.aborted && active.current)setError(e.message);}
      finally{busy=false;}
    };
    const changed=()=>{if(nativePhone() && active.current)void updateNightName().catch(()=>{});void poll();};
    void poll();const timer=setInterval(poll,5000);
    window.addEventListener('dukou:settings-changed',changed);document.addEventListener('visibilitychange',poll);
    return()=>{mounted.current=false;c.abort();clearInterval(timer);window.removeEventListener('dukou:settings-changed',changed);document.removeEventListener('visibilitychange',poll);transport.current?.value.close();};
  },[]);
  useEffect(()=>{const show=e=>{void phoneRequest('/'+e.detail).then(c=>{setSelected(c);setOpen(true);}).catch(e=>setError(e.message));};window.addEventListener('dukou:open-call',show);return()=>window.removeEventListener('dukou:open-call',show);},[]);
  async function attempt(work){setError('');try{return await work();}catch(e){setError(e.message);return false;}}
  async function dial(windowTag,mode,requestId=crypto.randomUUID(),invitationId) {
    const model=getModelSettings();
    const c=await phoneRequest('',{window:windowTag,requestId,
      ...(mode==='overnight'?{mode,...nightPreferences(),invitationId}:{}),
      settings:{model:model.model,temperature:model.temperature,max_tokens:model.maxTokens}});
    if(!['active','ringing'].includes(c.state))throw Error('这次通话已结束。');
    remember(c);setOpen(true);await attach(c);
  }
  async function answerNightInvite(id,windowTag,decision) {
    if(decision==='accepted'){
      if(active.current)throw Error('请先结束当前通话。');
      await prepareNight();
    }
    const response=await backendGatewayFetch('/api/night-invites/'+encodeURIComponent(id),{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({window:windowTag,decision})});
    if(!response.ok)throw Error(response.status===409?'邀请已处理或已过期。':'暂时无法响应邀请，请稍后重试。');
    if(decision==='accepted') await dial(windowTag,'overnight',(await response.json()).callId,id);
  }
  return {call,nightNotice,answerNightInvite,soundPulse,soundUnavailable,enabled,open,records,selected,error,partial,level,speaker,native:nativePhone(),
    trackWindow(window){if(['main','bed'].includes(window))lastWindow.current=window;},
    show(window){if(window)lastWindow.current=window;setSelected(null);setOpen(true);if(enabled)void history();},hide(){setOpen(false);},
    showRecord(id){void attempt(async()=>{setSelected(await phoneRequest('/'+id));setOpen(true);});},
    showHistory(){setSelected(null);void history();},
    select(record){setSelected(record);},back(){setSelected(null);},
    dial(){return attempt(()=>dial(lastWindow.current));},
    dialNight(){return attempt(async()=>{await prepareNight();await dial(lastWindow.current,'overnight');});},
    configureNight(patch){
      return attempt(async()=>{
        const c=active.current;
        if(!c||c.state!=='active')return false;
        if(!c.overnight)await prepareNight();
        const options=patch||nightPreferences();
        if(c.overnight){
          await updateNightName(options);
          if(active.current?.id===c.id)updateCall({...active.current,overnight:{...active.current.overnight,...options}});
        }else{
          const updated=await phoneRequest('/'+c.id+'/overnight',options);
          if(active.current?.id===c.id && updated.id===c.id)remember(updated);
        }
        saveNightPreferences(options);
        return true;
      });
    },
    accept(){return attempt(async()=>{const c=active.current;if(!c)return;await attach(c);remember(await phoneRequest('/'+c.id+'/accept',{}));});},
    hangup(){return attempt(async()=>{const c=active.current;if(!c)return;const state=c.state==='ringing'?'declined':'ended';const ended=transport.current?.id===c.id ? await transport.current.value.end(state) : await phoneRequest('/'+c.id+'/end',{state});
      if(ended?.state===state&&ended.id===active.current?.id)remember(ended);});},
    mute(){return attempt(()=>transport.current?.value.mute(!active.current?.muted));},
    toggleSpeaker(){return attempt(async()=>{await transport.current?.value.speaker(!speaker);setSpeaker(!speaker);});},
    sendText(window,text,requestId){return attempt(async()=>{const c=active.current;if(!c||c.window_tag!==window||c.state!=='active')return false;const previous=textAttempt.current;const key=previous?.callId===c.id&&previous.window===window&&previous.text===text?previous.requestId:requestId;textAttempt.current={callId:c.id,window,text,requestId:key};if(c.overnight?.phase==='watch' && nativePhone())await wakeNightText({id:c.id,text,requestId:key});else await phoneRequest('/'+c.id+'/text',{window,text,requestId:key});textAttempt.current=null;return true;});},
    remove(id){return attempt(async()=>{await phoneRequest('/'+id,undefined,{method:'DELETE'});setSelected(null);await history();window.dispatchEvent(new CustomEvent('dukou:phone-history'));});},
  };
}

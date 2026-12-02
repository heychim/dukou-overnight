import {backendGatewayFetch} from '../../api/backendGatewayRequest.js';
export async function phoneRequest(path='',body,options={}){
  const response=await backendGatewayFetch('/api/phone'+path,{...options,...(body!==undefined?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!response.ok){const code=(await response.json().catch(()=>({}))).error?.message;throw Error(code==='phone_closed'?'电话尚未开启。':code==='phone_attempt_limit'?'这次联系已达到拨号次数上限。':code==='phone_busy'||code==='phone_attached'?'已有通话正在进行。':'电话连接中断，请检查连接后再试。');}return response.json();
}
export async function phoneStatus(signal){const r=await backendGatewayFetch('/api/phone/status',{signal});if(r.status===404)return {enabled:false,call:null};if(!r.ok)throw Error('暂时无法读取电话状态。');return r.json();}
export async function streamPhone(id,onEvent,signal){
  const r=await backendGatewayFetch(`/api/phone/${id}/events`,{headers:{Accept:'text/event-stream'},signal});if(!r.ok)throw Error('无法连接通话。');
  const reader=r.body.getReader(),decoder=new TextDecoder();let pending='';
  try{while(true){const {done,value}=await reader.read();if(done)break;pending+=decoder.decode(value,{stream:true});if(pending.length>3000000)throw Error('通话数据异常。');let i;while((i=pending.indexOf('\n\n'))>=0){const frame=pending.slice(0,i);pending=pending.slice(i+2);if(frame.startsWith('data: '))await onEvent(JSON.parse(frame.slice(6)));}}if(!signal.aborted)throw Error('通话连接已断开。');}
  finally{await reader.cancel().catch(()=>{});}
}
export async function sendPhoneAudio(id,sequence,pcm,clean,signal){const r=await backendGatewayFetch(`/api/phone/${id}/audio?sequence=${sequence}&clean=${clean}`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:pcm,signal});if(!r.ok)throw Error('收音连接已中断。');}

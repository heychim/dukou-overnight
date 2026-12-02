import { Capacitor, registerPlugin } from '@capacitor/core';
import { getBackendGatewaySettings } from '../../store/settings.js';
import { backendGatewayFetch } from '../../api/backendGatewayRequest.js';

export const phone = registerPlugin('AndroidPhone');
export const onAndroid = () => Capacitor.getPlatform()==='android';
export const clipPath = clip => '/'+encodeURIComponent(clip.callId)+'/clips/'+encodeURIComponent(clip.clipId);
export const messageQuery = clip => clip.messageId ? '?messageId='+encodeURIComponent(clip.messageId) : '';
export const post = value => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
export async function nightFetch(path,options) {
  const res=await backendGatewayFetch('/api/nights'+path,{cache:'no-store',...options});
  if(!res.ok) {
    const code=(await res.json().catch(()=>({}))).error?.message;
    const message=res.status===404?'原始录音或记录已不可用。':code==='night_audio_local'?'录音仍在原手机上，请稍后重试，或在录音的手机上打开应用。':'暂时无法读取同眠记录，请检查连接。';
    throw Object.assign(new Error(message),{status:res.status,code});
  }
  return res;
}
export async function nativeClip(clip) {
  const {audio}=await phone.nightClip({baseUrl:getBackendGatewaySettings().baseUrl,callId:clip.callId,clipId:clip.clipId});
  if(typeof audio!=='string' || audio.length>2600000)throw Error('原始录音不可用。');
  return new Blob([Uint8Array.from(atob(audio),c=>c.charCodeAt(0))],{type:'audio/wav'});
}
export async function loadClip(clip, signal) {
  if(!clip.messageId && clip.available===false)throw Error('这段拾音已不可用。');
  const path=clipPath(clip)+'/audio'+messageQuery(clip);
  try {return await (await nightFetch(path,{signal})).blob();}
  catch(error) {
    if(error.code!=='night_audio_local'||clip.messageId)throw error;
    if(onAndroid())return nativeClip(clip);
    await ensureAudio(clip);
    return (await nightFetch(path,{signal})).blob();
  }
}
export async function ensureAudio(clip) {
  const base=clipPath(clip);
  const local=onAndroid();
  const status=await (await nightFetch(base+'/request'+messageQuery(clip),post({waitForDevice:!local}))).json();
  if(status.available)return;
  await nightFetch(base+'/audio',{method:'POST',headers:{'Content-Type':'audio/wav'},body:await nativeClip(clip)});
}
export const labelOf = key => ({speech:'人声',snore:'鼾声',breath:'呼吸声',cough:'咳嗽',cry:'哭声',rustle:'摩擦声',unknown:'未辨明的声音',conversation:'夜间交流'})[key] || '未辨明的声音';
export const clock = ms => new Date(ms).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});

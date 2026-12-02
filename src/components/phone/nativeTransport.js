import {Capacitor,registerPlugin} from '@capacitor/core';
import {getBackendGatewaySettings} from '../../store/settings.js';
import {assistantName} from '../overnight/preferences.js';
import {startBrowserPhone} from './browserTransport.js';
const Phone=registerPlugin('AndroidPhone');
export const nativePhone=()=>Capacitor.getPlatform()==='android';
export function observeNightMeter(id, onLevels) {
  if (!nativePhone()) return () => {};
  let closed = false;
  const listener = Phone.addListener('nightMeter', event => {
    if (!closed && event.id === id && !document.hidden) onLevels(event.levels);
  });
  const visibility = () => {
    if (document.hidden) onLevels(null);
    void Phone.showNightMeter({id, visible: !document.hidden}).catch(() => {});
  };
  void listener.then(() => { if (!closed) visibility(); }).catch(() => {});
  document.addEventListener('visibilitychange', visibility);
  return () => {
    closed = true;
    document.removeEventListener('visibilitychange', visibility);
    void Phone.showNightMeter({id, visible: false}).catch(() => {});
    void listener.then(handle => handle.remove()).catch(() => {});
  };
}
export async function prepareNight() {
  if (!nativePhone()) throw Error('请在 Android 手机开启同眠。');
  let permission = await Phone.checkPermissions();
  if (permission.microphone !== 'granted') permission = await Phone.requestPermissions({permissions:['microphone']});
  if (permission.microphone !== 'granted') throw Error('同眠需要麦克风权限。');
  await Phone.prepareNightNotice();
}
export const currentNight = () => nativePhone() ? Phone.currentNight().catch(()=>({})) : Promise.resolve({});
export const updateNightName = (preferences={}) => nativePhone() && Phone.configureNight({assistantName:assistantName(),...preferences});
export const wakeNightText = payload => Phone.wakeText(payload);
export async function startPhoneTransport(id,onEvent,onError,attachOnly=false){
  if(!nativePhone())return startBrowserPhone(id,onEvent,onError);
  let readyResolve,readyReject;let timeout;const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  ready.catch(()=>{});
  const listener=await Phone.addListener('phoneEvent',event=>{if(event.callId!==id)return;if(event.type==='state')readyResolve();if(event.type==='error'){readyReject(Error('电话连接已中断。'));onError('通话已中断，已确认听到的内容仍保留。');}else onEvent(event);});
  try{const {baseUrl,adminToken}=getBackendGatewaySettings();await Phone.start({id,baseUrl,token:adminToken,assistantName:assistantName(),attachOnly});timeout=setTimeout(()=>readyReject(Error('电话连接超时。')),15000);await ready;}
  catch(error){ready.catch(()=>{});await listener.remove();throw error;}finally{clearTimeout(timeout);}
  return {close(){void listener.remove();},end(state='ended'){return Phone.end({state});},mute(muted){return Phone.mute({muted});},speaker(enabled){return Phone.speaker({enabled});}};
}

export function notifyIncoming(id,createdAt){if(nativePhone())void Phone.incoming({id,expiresAt:Date.parse(createdAt)+45000}).catch(()=>{});}
export function clearIncoming(){if(nativePhone())void Phone.clearIncoming().catch(()=>{});}

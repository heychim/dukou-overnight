import {backendGatewayFetch} from '../../api/backendGatewayRequest.js';
import {getBackendGatewaySettings} from '../../store/settings.js';
import {nightFetch,clipPath,messageQuery,ensureAudio,post} from './api.js';

export function collectLocalClip(clip,actor='user',requestId) {
  const {saveLocalPickup}=getBackendGatewaySettings();
  if (!saveLocalPickup) throw Error('请接入应用的本地音频收藏，或启用 Gateway 收藏。');
  return saveLocalPickup(clip, actor, requestId);
}
export async function collectClip(clip,requestId) {
  const res=await backendGatewayFetch('/api/keepsakes/status');
  if (!res.ok) throw Error('暂时无法确认收藏位置。');
  const {enabled}=await res.json();
  if (enabled===false) return collectLocalClip(clip,'user',requestId);
  if (enabled!==true) throw Error('暂时无法确认收藏位置。');
  await ensureAudio(clip);
  await nightFetch(clipPath(clip)+'/collect'+messageQuery(clip),post({window:clip.window,requestId}));
}

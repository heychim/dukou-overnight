import {useState} from 'react';
import {getBackendGatewaySettings} from '../../store/settings.js';
import NightPickupCard from './NightPickupCard.jsx';
import {nightFetch,clipPath,ensureAudio,onAndroid,phone,clock,labelOf,post} from './api.js';
export default function NightEventRow({entry,onUpdated,inline=false}) {
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const [request]=useState(()=>crypto.randomUUID());
  const clip=entry.clip;
  async function act(kind) {
    setBusy(true);setNotice('');
    try {
      if(kind==='share') {
        await ensureAudio(clip);await nightFetch(clipPath(clip)+'/share',post({requestId:request}));
        setNotice('已发送到'+(clip.window==='bed'?'床':'我们')+'窗口');window.dispatchEvent(new Event('dukou:phone-history'));
      } else {
        await nightFetch(clipPath(clip),{method:'DELETE'});
        if(onAndroid()) {
          await phone.deleteNightClip({baseUrl:getBackendGatewaySettings().baseUrl,callId:clip.callId,clipId:clip.clipId});
          await nightFetch(clipPath(clip)+'/unavailable',post({}));
        }
        await onUpdated();
      }
    } catch(error){setNotice(error.message||'操作未完成。');}
    finally{setBusy(false);}
  }
  return <li className={inline && clip?'report-clip-row':undefined} id={'night-event-'+entry.id} tabIndex={-1}>{(!inline || !clip) && <time>{clock(entry.at)}</time>}<div>{(!inline || !clip) && <>{entry.uncertain?'疑似':''}{labelOf(entry.kind)}</>}
    {entry.transcript && <p>{entry.transcript}</p>}
    {clip && <><NightPickupCard clip={clip} compact={inline}/>{clip.available && <div className="night-actions">
      <button disabled={busy} onClick={()=>act('share')}>发到聊天</button>
      <button disabled={busy} onClick={()=>act('delete')}>删除候选录音</button></div>}</>}
    {notice && <small role="status">{notice}</small>}</div></li>;
}

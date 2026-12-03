import {useState} from 'react';
import {getBackendGatewaySettings} from '../../store/settings.js';
import NightPickupCard from './NightPickupCard.jsx';
import {nightFetch,clipPath,ensureAudio,onAndroid,phone,post} from './api.js';
import {useOvernightLocale} from '../../i18n/overnight.js';
export default function NightEventRow({entry,onUpdated,inline=false}) {
  const {t,clock,sound,error}=useOvernightLocale();
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(null);
  const [request]=useState(()=>crypto.randomUUID());
  const clip=entry.clip;
  async function act(kind) {
    setBusy(true);setNotice(null);
    try {
      if(kind==='share') {
        await ensureAudio(clip);await nightFetch(clipPath(clip)+'/share',post({requestId:request}));
        setNotice({key:'sentToChat'});window.dispatchEvent(new Event('dukou:phone-history'));
      } else {
        await nightFetch(clipPath(clip),{method:'DELETE'});
        if(onAndroid()) {
          await phone.deleteNightClip({baseUrl:getBackendGatewaySettings().baseUrl,callId:clip.callId,clipId:clip.clipId});
          await nightFetch(clipPath(clip)+'/unavailable',post({}));
        }
        await onUpdated();
      }
    } catch(failure){setNotice({key:'actionError',failure});}
    finally{setBusy(false);}
  }
  return <li className={inline && clip?'report-clip-row':undefined} id={'night-event-'+entry.id} tabIndex={-1}>{(!inline || !clip) && <time>{clock(entry.at)}</time>}<div>{(!inline || !clip) && <>{entry.uncertain?t('possible'):''}{sound(entry.kind)}</>}
    {entry.transcript && <p>{entry.transcript}</p>}
    {clip && <><NightPickupCard clip={clip} compact={inline}/>{clip.available && <div className="night-actions">
      <button disabled={busy} onClick={()=>act('share')}>{t('sendToChat')}</button>
      <button disabled={busy} onClick={()=>act('delete')}>{t('deleteClip')}</button></div>}</>}
    {notice && <small role="status">{error(notice.failure,notice.key)}</small>}</div></li>;
}

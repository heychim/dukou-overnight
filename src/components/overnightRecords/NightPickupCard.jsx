import {useState,useEffect,useRef} from 'react';
import {loadClip} from './api.js';
import {collectClip} from './collection.js';
import {useOvernightLocale} from '../../i18n/overnight.js';
import './night.css';

export default function NightPickupCard({clip,selectable=false,loadAudio=loadClip,inCollection=false,compact=false}) {
  const {t,clock,sound,error}=useOvernightLocale();
  const [src,setSrc]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(null);
  const control=useRef(),url=useRef(''),request=useRef('');
  useEffect(()=>{setSrc('');setNotice(null);setBusy(false);request.current='';
    return ()=>{control.current?.abort();URL.revokeObjectURL(url.current);url.current='';};
  },[clip?.callId,clip?.clipId,clip?.messageId,clip?.available]);
  if(!clip)return null;
  async function play() {
    const controller=new AbortController();control.current=controller;setBusy(true);setNotice(null);
    try {const blob=await loadAudio(clip,controller.signal);
      if(!controller.signal.aborted){url.current=URL.createObjectURL(blob);setSrc(url.current);}
    } catch(e){if(!controller.signal.aborted)setNotice({key:'playError',failure:e});}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  async function collect() {
    setBusy(true);setNotice(null);request.current ||= crypto.randomUUID();
    try {await collectClip(clip,request.current);setNotice({key:'savedClip'});request.current='';}
    catch(e){setNotice({key:'saveError',failure:e});}finally{setBusy(false);}
  }
  const title=clip.title || (clip.uncertain?t('possible'):'')+sound(clip.kind);
  return <section className={compact?"night-pickup report-pickup":"night-pickup"} aria-label={t('rawAudio')}>
    {(!compact || src) && <><small>{t('pickup')} · <time>{clock(clip.at)}</time></small><strong>{title}</strong></>}
    {src && clip.available!==false ? <audio controls autoPlay src={src} aria-label={t('playClip',title)}/> :
      <button type="button" disabled={busy||selectable||clip.available===false} onClick={play} aria-label={t('playClip',title)}>
        <span aria-hidden="true">▶</span>{compact && <span className="report-play-title">{title} <time>{clock(clip.at)}</time></span>}{clip.waveform?.length>0 && <svg viewBox="0 0 160 28" aria-hidden="true">{clip.waveform.map((v,i)=><line key={i} x1={i*5+2} x2={i*5+2} y1={14-Math.max(1,Math.min(13,v*60))} y2={14+Math.max(1,Math.min(13,v*60))}/>)}</svg>}<span>{clip.available===false?t('clipUnavailable'):Math.ceil(clip.durationMs/1000)+'″'}</span>
      </button>}
    <footer><span>{t('rawAudio')}</span>{!inCollection && <button disabled={selectable||busy||clip.available===false} onClick={collect}>{t('saveClip')}</button>}</footer>
    {notice && <small role="status">{error(notice.failure,notice.key)}</small>}
  </section>;
}

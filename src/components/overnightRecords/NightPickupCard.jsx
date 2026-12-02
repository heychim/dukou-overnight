import {useState,useEffect,useRef} from 'react';
import {clock, labelOf,loadClip} from './api.js';
import {collectClip} from './collection.js';
import './night.css';

export default function NightPickupCard({clip,selectable=false,loadAudio=loadClip,inCollection=false,compact=false}) {
  const [src,setSrc]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const control=useRef(),url=useRef(''),request=useRef('');
  useEffect(()=>{setSrc('');setNotice('');setBusy(false);request.current='';
    return ()=>{control.current?.abort();URL.revokeObjectURL(url.current);url.current='';};
  },[clip?.callId,clip?.clipId,clip?.messageId,clip?.available]);
  if(!clip)return null;
  async function play() {
    const controller=new AbortController();control.current=controller;setBusy(true);setNotice('');
    try {const blob=await loadAudio(clip,controller.signal);
      if(!controller.signal.aborted){url.current=URL.createObjectURL(blob);setSrc(url.current);}
    } catch(e){if(!controller.signal.aborted)setNotice(e.message);}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  async function collect() {
    setBusy(true);setNotice('');request.current ||= crypto.randomUUID();
    try {await collectClip(clip,request.current);setNotice('已收藏');request.current='';}
    catch(e){setNotice(e.message);}finally{setBusy(false);}
  }
  const title=clip.title || (clip.uncertain?'疑似':'')+labelOf(clip.kind);
  return <section className={compact?"night-pickup report-pickup":"night-pickup"} aria-label="原始环境录音">
    {(!compact || src) && <><small>昨夜拾音 · <time>{clock(clip.at)}</time></small><strong>{title}</strong></>}
    {src && clip.available!==false ? <audio controls autoPlay src={src} aria-label={'播放'+title}/> :
      <button type="button" disabled={busy||selectable||clip.available===false} onClick={play} aria-label={'播放'+title}>
        <span aria-hidden="true">▶</span>{compact && <span className="report-play-title">{title} <time>{clock(clip.at)}</time></span>}{clip.waveform?.length>0 && <svg viewBox="0 0 160 28" aria-hidden="true">{clip.waveform.map((v,i)=><line key={i} x1={i*5+2} x2={i*5+2} y1={14-Math.max(1,Math.min(13,v*60))} y2={14+Math.max(1,Math.min(13,v*60))}/>)}</svg>}<span>{clip.available===false?'片段已不可用':Math.ceil(clip.durationMs/1000)+'″'}</span>
      </button>}
    <footer><span>原始环境录音</span>{!inCollection && <button disabled={selectable||busy||clip.available===false} onClick={collect}>收藏</button>}</footer>
    {notice && <small role="status">{notice}</small>}
  </section>;
}

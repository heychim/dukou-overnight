import {transcriptRows} from '../phone/transcript.js';
import {useEffect,useRef,useState} from 'react';
import ReportSleep from './ReportSleep.jsx';
import {getSettings} from '../../store/settings.js';
import {nightFetch} from './api.js';
import {useOvernightLocale} from '../../i18n/overnight.js';
import NightEventRow from './NightEventRow.jsx';
import './summary.css';

const range=(r,clock)=>clock(r.start)+' – '+clock(r.end);

function HeartFigure({heart}) {
  const {t,clock}=useOvernightLocale();
  const start=heart.ranges[0].start,end=heart.ranges.at(-1).end;
  const span=Math.max(1,end-start);
  const x=at=>23+275*(at-start)/span;
  const min=heart.min.bpm,max=heart.max.bpm;
  const bpmStep=5*Math.max(1,Math.ceil((max-min)/20));
  const low=Math.floor((min===max?min-5:min)/bpmStep)*bpmStep;
  const high=Math.ceil((min===max?max+5:max)/bpmStep)*bpmStep;
  const y=bpm=>84-76*(bpm-low)/(high-low);
  const levels=[];
  for(let bpm=low;bpm<=high;bpm+=bpmStep)levels.push(bpm);
  const points=heart.chart ?? heart.trend.map((b,i)=>{
    const prev=heart.trend[i-1];
    return {...b,connected:prev?.end===b.start && !heart.gaps.some(g=>g.start<b.at && g.end>prev.at)};
  });
  const line=points.map(p=>(p.connected?'L':'M')+x(p.at)+' '+y(p.average)).join(' ');
  const hour=3600000,step=Math.max(1,Math.ceil(span/(4*hour)))*hour;
  const midnight=new Date(start).setHours(0,0,0,0);
  const ticks=[start];
  for(let t=midnight+Math.ceil((start-midnight)/step)*step;t<end;t+=step){
    if(t-start>span*.14 && end-t>span*.14)ticks.push(t);
  }
  if(end>start)ticks.push(end);
  return <figure><svg viewBox="0 0 300 91" role="img" aria-label={t(heart.chart?'fiveMinuteHeart':'hourlyHeart')}>
    {levels.map(bpm=><g key={bpm}><path d={'M23 '+y(bpm)+'H298'} className="report-rule"/>
      <text x="17" y={y(bpm)} dy=".32em" textAnchor="end" className="report-heart-scale">{bpm}</text></g>)}
    <path d={line} className="report-heart-line"/>
    {points.map((p,i)=>!p.connected && !points[i+1]?.connected && <circle key={p.at} cx={x(p.at)} cy={y(p.average)} r="1.35"><title>{clock(p.at)} · {p.average} {t('bpm')}</title></circle>)}
  </svg><figcaption className="report-clock">{ticks.map(t=><time key={t} style={{left:x(t)/3+'%'}}>{clock(t)}</time>)}</figcaption></figure>;
}

function Heart({heart}) {
  const {t,clock,list}=useOvernightLocale();
  if(!heart || heart.status==='unavailable')return <p>{t('heartUnavailable')}</p>;
  const {count,trend,gaps}=heart;
  return <>
    {heart.basis==='call' && <small>{t('callRange')} · {list(heart.ranges.map(r=>range(r,clock)))}</small>}
    {count ? <>
      <div className="report-pulse"><div role="group" aria-label={t('averageHeart')}><strong>{heart.average}</strong><small>{t('bpm')}</small></div>
        <dl><div><dt>{t('low')}</dt><dd>{heart.min.bpm} <time>{clock(heart.min.at)}</time></dd></div>
        <div><dt>{t('high')}</dt><dd>{heart.max.bpm} <time>{clock(heart.max.at)}</time></dd></div></dl></div>
      <HeartFigure heart={heart}/>
      <small>{t('samples',count)} · {list(heart.sources.map(s=>s==='health_connect'?'Health Connect':s==='xiaomi_cloud'?t('xiaomiCloud'):s))}</small>
      <details><summary>{t('hourlyAverage')}</summary>{trend.map(b=><p key={b.start}>{range(b,clock)} · {b.average} {t('bpm')} · {t('samples',b.count)}</p>)}</details>
    </> : <p>{t('heartEmpty')}</p>}
    {gaps.length>0 && <details><summary>{t('missingSamples',gaps.length)}</summary>{gaps.map(g=><p key={g.start}>{range(g,clock)}</p>)}</details>}
    {count>0 && <small>{t('gapRule')}</small>}
  </>;
}

function Journal({night,refresh,selected}) {
  const {t,clock,sound}=useOvernightLocale();
  const names=getSettings().ui;
  return <>
    <section><h2>{t('nightSounds')}</h2>
      <p>{Object.entries(night.counts).map(([key,n])=>sound(key)+' '+n).join(' · ') || t('noSoundEvents')}</p>
      <ol className="report-events">{night.events.filter(e=>e.id!==selected?.id).map(e=><NightEventRow key={e.id} entry={e} onUpdated={refresh}/>)}</ol>
    </section>
    <section><h2>{t('listeningLog')}</h2>
      <details><summary>{t('listeningPeriods',night.coverage.length)}</summary>{night.coverage.map(r=><p key={r.start}>{range(r,clock)}</p>)}</details>
      {night.gaps.length ? <details><summary>{t('listeningGaps',night.gaps.length)}</summary>{night.gaps.map(r=><p key={r.start}>{range(r,clock)}</p>)}</details> : <p>{t('noListeningGaps')}</p>}
    </section>
    <section><h2>{t('conversation')}</h2>
      {night.lines.length ? <ol className="report-events">{transcriptRows(night.lines).map(l=><li key={l.id}><time>{clock(Date.parse(l.connected_at)+l.start_ms)}</time>
        <div><small>{l.role==='user'?(names.userName || t('you')):l.role==='assistant'?(names.assistantName || t('companion')):t('soundEvent')}</small><p>{l.text}</p>
        {l.description && <small>{t('soundObservation')} · {l.description}</small>}</div></li>)}</ol> : <p>{t('noConversation')}</p>}
    </section>
  </>;
}

export default function NightSummary({initial,onClose,onShown,languageControl}) {
  const {locale,t,clock,date}=useOvernightLocale();
  const [night,setNight]=useState(null),[error,setError]=useState(null),[revision,setRevision]=useState(0);
  const dialog=useRef(null);
  const acknowledged=useRef(false);
  const [selectedId,setSelectedId]=useState(null);
  const selected=night?.events.find(e=>e.id===selectedId);
  const refresh=()=>setRevision(r=>r+1);
  useEffect(()=>{
    const el=dialog.current;el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    const visible=()=>{
      if(document.hidden || !dialog.current?.open || acknowledged.current || !initial.endedAt)return;
      acknowledged.current=true;
      onShown(initial);
    };
    visible();document.addEventListener('visibilitychange',visible);
    return ()=>document.removeEventListener('visibilitychange',visible);
  },[initial,onShown]);
  useEffect(()=>{
    const back=e=>{e.preventDefault();e.stopImmediatePropagation();onClose();};
    window.addEventListener('dukou:back',back,true);
    return ()=>window.removeEventListener('dukou:back',back,true);
  },[onClose]);
  useEffect(()=>{
    const c=new AbortController();
    (async()=>{
      try {
        const data=await (await nightFetch('/'+encodeURIComponent(initial.id)+'?chart=1',{signal:c.signal})).json();
        if(!c.signal.aborted){setNight(data.night);setError(null);}
      } catch(e){if(!c.signal.aborted)setError(e);}
    })();
    return ()=>c.abort();
  },[initial.id,revision,locale]);
  useEffect(()=>{
    const visible=()=>{if(!document.hidden)refresh();};
    for(const event of ['online','dukou:night-records','dukou:android-health-sync'])window.addEventListener(event,visible);
    document.addEventListener('visibilitychange',visible);
    return ()=>{
      for(const event of ['online','dukou:night-records','dukou:android-health-sync'])window.removeEventListener(event,visible);
      document.removeEventListener('visibilitychange',visible);
    };
  },[]);
  useEffect(()=>{
    if(!initial.endedAt || night?.endedAt)return;
    const timers=[1500,5000,15000].map(delay=>setTimeout(refresh,delay));
    return ()=>timers.forEach(clearTimeout);
  },[initial.endedAt,night?.endedAt]);
  const start=night?.startedAt || initial.startedAt,end=night?.endedAt || initial.endedAt;
  return <dialog className="night-report" ref={dialog} aria-labelledby="night-report-title" onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="report-body">
      <nav><button autoFocus onClick={onClose} aria-label={t('closeReport')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg></button>
        <time>{date(start)}</time>
        <div className="report-nav-actions">{languageControl}<button onClick={refresh} aria-label={t('refresh')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 10a7.7 7.7 0 1 0-.8 6M20 4v6h-6"/></svg></button></div></nav>
      <header className="report-mast"><h1 id="night-report-title">{t('reportTitle')}</h1><p>{clock(start)} <span>—</span> {end?clock(end):t('inProgress')}</p></header>
      <ReportSleep night={night} start={start} end={end || Date.now()} selected={selected} onSelect={setSelectedId} refresh={refresh}/>
      {initial.endedAt && night && !night.endedAt && <p role="status">{t('syncingReport')}</p>}
      {error && <p role="status">{locale==='zh-CN' && error.message ? error.message+' ' : ''}{t('reportError')}</p>}
      {night ? <><section className="report-heart"><h2>{t('heartRate')}</h2><Heart heart={night.heart}/></section><Journal night={night} refresh={refresh} selected={selected}/></> :
        !error && <p role="status">{t('loadingReport')}</p>}
    </div>
  </dialog>;
}

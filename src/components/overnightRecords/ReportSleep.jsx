import {useState} from 'react';
import SleepStageChart from '../function/health/SleepStageChart.jsx';
import NightEventRow from './NightEventRow.jsx';
import {useOvernightLocale} from '../../i18n/overnight.js';

const order=['awake','rem','light','deep','sleeping','unknown'];


function Duration({ms}) {
  const {t}=useOvernightLocale();
  if(!Number.isFinite(ms) || ms<0) return '—';
  const total=Math.round(ms/60000);
  const hours=Math.floor(total/60),minutes=total%60;
  const showMinutes=minutes>0 || hours===0;
  const label=t('duration',hours,minutes,showMinutes);
  return <time className="report-duration" dateTime={'PT'+total+'M'} aria-label={label}>
    {hours>0 && <>{hours}<span className="report-unit">h</span></>}
    {hours>0 && showMinutes && ' '}
    {showMinutes && <>{minutes}<span className="report-unit">m</span></>}
  </time>;
}

export default function ReportSleep({night,start,end,selected,onSelect,refresh}) {
  const {t,clock,list,sound}=useOvernightLocale();
  const [showSource,setShowSource]=useState(false);
  const sleep=night?.sleep;
  const ranges=sleep?.ranges || [];
  const from=Math.min(start,ranges[0]?.start ?? start);
  const until=Math.max(end,ranges.at(-1)?.end ?? end);
  const ratio=t=>Math.max(0,Math.min(1,(t-from)/Math.max(1,until-from)));
  const segments=(sleep?.segments || []).map(s=>({...s,startRatio:ratio(s.start),endRatio:ratio(s.end)}));
  const covered=night?.coverage.reduce((sum,r)=>sum+r.end-r.start,0);
  const events=night?.events || [];
  const legend=order.map(id=>sleep?.stages?.find(s=>s.id===id)).filter(s=>s && s.durationMs!==null && (s.durationMs>0 || order.indexOf(s.id)<4));
  const step=Math.max(1,Math.ceil((until-from)/3600000/4))*3600000;
  const ticks=[from];
  for(let t=Math.ceil(from/step)*step;t<until;t+=step){
    if(ratio(t)>.14 && ratio(t)<.86)ticks.push(t);
  }
  ticks.push(until);
  return <section className="report-sleep-surface" aria-label={t('sleepTimeline')}>
    <div className="report-main-stat"><div><h2>{t('timeAsleep')}</h2><div className="report-hours"><Duration ms={sleep?.actualSleepMs}/></div></div>
      {ranges.length>0 && <button className="report-source" aria-label={t('deviceSource')} aria-expanded={showSource} onClick={()=>setShowSource(!showSource)}>Health Connect <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7.4v3.3M8 4.9v.4"/></svg></button>}
    </div>
    <div className="report-secondary"><span>{t('overnight')} <b><Duration ms={end-start}/></b></span><span>{t('listening')} <b><Duration ms={covered}/></b></span></div>
    {sleep?.status==='pending' && <p className="report-message">{t('devicePending')}</p>}
    {sleep?.status==='unavailable' && <p>{t('deviceUnavailable')}</p>}
    {sleep?.status==='unstaged' && <p>{t('noStages')}</p>}
    {sleep?.actualSleepMs===null && sleep?.confirmedSleepMs>0 && <p>{t('confirmedSleep')} <Duration ms={sleep.confirmedSleepMs}/></p>}
    {showSource && ranges.length>0 && <p className="report-method">{t('deviceRange',list(ranges.map(r=>clock(r.start)+'–'+clock(r.end))))}</p>}
    {night && <figure className="report-night-chart">
      {segments.length>0 && <div className="report-stage-plot"><SleepStageChart stages={segments} compact axisLabel={t('stageChart')}/>
        {selected && <i aria-hidden="true" style={{left:100*ratio(selected.at)+'%'}}/>}</div>}
      <figcaption className="report-clock">{ticks.map((t,i)=><time key={i} style={{left:100*ratio(t)+'%'}}>{clock(t)}</time>)}</figcaption>
    </figure>}
    {legend.length>0 && <dl className="report-stages" aria-label={t('stageBreakdown')}>{legend.map(s=><div key={s.id} className={'is-'+s.id}>
      <dt>{t(s.id==='unknown'?'unknownStage':s.id)}</dt><dd><span className="report-bar"><i style={{width:s.percentage+'%'}}/></span><span><Duration ms={s.durationMs}/></span><small>{s.percentage}%</small></dd>
    </div>)}</dl>}
    {night && <>
      <div className="report-sounds-label"><span>{t('pickups')}</span><small>{t('eventsCount',events.length)}</small></div>
      <div className="report-track">
        {night.coverage.map(r=><i key={r.start} style={{left:100*ratio(r.start)+'%',width:100*(ratio(r.end)-ratio(r.start))+'%'}}/>)}
        {events.map(e=><button key={e.id} type="button" aria-pressed={selected?.id===e.id} style={{left:100*ratio(e.at)+'%'}}
          aria-label={clock(e.at)+' '+(e.uncertain?t('possible'):'')+sound(e.kind)} onClick={()=>onSelect(selected?.id===e.id?null:e.id)}/>)}
      </div>
    </>}
    {selected && <ol className="report-events report-selected"><NightEventRow key={selected.id} entry={selected} inline onUpdated={refresh}/></ol>}
  </section>;
}

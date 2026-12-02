import {useState} from 'react';
import SleepStageChart from '../function/health/SleepStageChart.jsx';
import NightEventRow from './NightEventRow.jsx';
import {clock,labelOf} from './api.js';

const order=['awake','rem','light','deep','sleeping','unknown'];
const labels={awake:'清醒',rem:'REM',light:'浅睡',deep:'深睡',sleeping:'已睡 · 未细分',unknown:'未知'};

function Duration({ms}) {
  if(!Number.isFinite(ms) || ms<0) return '—';
  const total=Math.round(ms/60000);
  const hours=Math.floor(total/60),minutes=total%60;
  const showMinutes=minutes>0 || hours===0;
  const label=(hours ? hours+'小时' : '')+(showMinutes ? minutes+'分钟' : '');
  return <time className="report-duration" dateTime={'PT'+total+'M'} aria-label={label}>
    {hours>0 && <>{hours}<span className="report-unit">h</span></>}
    {hours>0 && showMinutes && ' '}
    {showMinutes && <>{minutes}<span className="report-unit">m</span></>}
  </time>;
}

export default function ReportSleep({night,start,end,selected,onSelect,refresh}) {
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
  return <section className="report-sleep-surface" aria-label="睡眠与声音时间轴">
    <div className="report-main-stat"><div><h2>实际睡眠</h2><div className="report-hours"><Duration ms={sleep?.actualSleepMs}/></div></div>
      {ranges.length>0 && <button className="report-source" aria-label="设备来源与统计口径" aria-expanded={showSource} onClick={()=>setShowSource(!showSource)}>Health Connect <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7.4v3.3M8 4.9v.4"/></svg></button>}
    </div>
    <div className="report-secondary"><span>同眠 <b><Duration ms={end-start}/></b></span><span>监听 <b><Duration ms={covered}/></b></span></div>
    {sleep?.status==='pending' && <p className="report-message">等待设备同步</p>}
    {sleep?.status==='unavailable' && <p>设备记录暂时无法读取，请稍后刷新。</p>}
    {sleep?.status==='unstaged' && <p>设备没有提供细分睡眠分期。</p>}
    {sleep?.actualSleepMs===null && sleep?.confirmedSleepMs>0 && <p>分期不完整，已确认睡着 <Duration ms={sleep.confirmedSleepMs}/>。</p>}
    {showSource && ranges.length>0 && <p className="report-method">设备区间 {ranges.map(r=>clock(r.start)+'–'+clock(r.end)).join('、')}。比例按设备覆盖时长计算，含清醒和未知。</p>}
    {night && <figure className="report-night-chart">
      {segments.length>0 && <div className="report-stage-plot"><SleepStageChart stages={segments} compact/>
        {selected && <i aria-hidden="true" style={{left:100*ratio(selected.at)+'%'}}/>}</div>}
      <figcaption className="report-clock">{ticks.map((t,i)=><time key={i} style={{left:100*ratio(t)+'%'}}>{clock(t)}</time>)}</figcaption>
    </figure>}
    {legend.length>0 && <dl className="report-stages" aria-label="睡眠分期时长和占比">{legend.map(s=><div key={s.id} className={'is-'+s.id}>
      <dt>{labels[s.id]}</dt><dd><span className="report-bar"><i style={{width:s.percentage+'%'}}/></span><span><Duration ms={s.durationMs}/></span><small>{s.percentage}%</small></dd>
    </div>)}</dl>}
    {night && <>
      <div className="report-sounds-label"><span>夜间拾音</span><small>{events.length} 个事件</small></div>
      <div className="report-track">
        {night.coverage.map(r=><i key={r.start} style={{left:100*ratio(r.start)+'%',width:100*(ratio(r.end)-ratio(r.start))+'%'}}/>)}
        {events.map(e=><button key={e.id} type="button" aria-pressed={selected?.id===e.id} style={{left:100*ratio(e.at)+'%'}}
          aria-label={clock(e.at)+' '+(e.uncertain?'疑似':'')+labelOf(e.kind)} onClick={()=>onSelect(selected?.id===e.id?null:e.id)}/>)}
      </div>
    </>}
    {selected && <ol className="report-events report-selected"><NightEventRow key={selected.id} entry={selected} inline onUpdated={refresh}/></ol>}
  </section>;
}

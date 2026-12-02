import {useEffect,useRef,useState} from 'react';
import ReportSleep from './ReportSleep.jsx';
import {getSettings} from '../../store/settings.js';
import {clock,labelOf,nightFetch} from './api.js';
import NightEventRow from './NightEventRow.jsx';
import './summary.css';

const range=r=>clock(r.start)+' – '+clock(r.end);
const sources={health_connect:'Health Connect',xiaomi_cloud:'小米云'};

function HeartFigure({heart}) {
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
  return <figure><svg viewBox="0 0 300 91" role="img" aria-label={heart.chart?'五分钟采样平均心率趋势':'每小时采样平均心率趋势'}>
    {levels.map(bpm=><g key={bpm}><path d={'M23 '+y(bpm)+'H298'} className="report-rule"/>
      <text x="17" y={y(bpm)} dy=".32em" textAnchor="end" className="report-heart-scale">{bpm}</text></g>)}
    <path d={line} className="report-heart-line"/>
    {points.map((p,i)=>!p.connected && !points[i+1]?.connected && <circle key={p.at} cx={x(p.at)} cy={y(p.average)} r="1.35"><title>{clock(p.at)} · {p.average} 次/分</title></circle>)}
  </svg><figcaption className="report-clock">{ticks.map(t=><time key={t} style={{left:x(t)/3+'%'}}>{clock(t)}</time>)}</figcaption></figure>;
}

function Heart({heart}) {
  if(!heart || heart.status==='unavailable')return <p>心率暂时无法读取。</p>;
  const {count,trend,gaps}=heart;
  return <>
    {heart.basis==='call' && <small>按同眠起止时间 · {heart.ranges.map(range).join('、')}</small>}
    {count ? <>
      <div className="report-pulse"><div role="group" aria-label="平均心率"><strong>{heart.average}</strong><small>次/分</small></div>
        <dl><div><dt>最低</dt><dd>{heart.min.bpm} <time>{clock(heart.min.at)}</time></dd></div>
        <div><dt>最高</dt><dd>{heart.max.bpm} <time>{clock(heart.max.at)}</time></dd></div></dl></div>
      <HeartFigure heart={heart}/>
      <small>{count} 个样本 · {heart.sources.map(s=>sources[s]).join('、')}</small>
      <details><summary>分时平均</summary>{trend.map(b=><p key={b.start}>{range(b)}　{b.average} 次/分 · {b.count} 个样本</p>)}</details>
    </> : <p>这段时间没有心率样本。</p>}
    {gaps.length>0 && <details><summary>无采样时段 · {gaps.length} 段</summary>{gaps.map(g=><p key={g.start}>{range(g)}</p>)}</details>}
    {count>0 && <small>连续 15 分钟无样本记为缺口。</small>}
  </>;
}

function Journal({night,refresh,selected}) {
  const names=getSettings().ui;
  return <>
    <section><h2>夜间声音</h2>
      <p>{Object.entries(night.counts).map(([key,n])=>labelOf(key)+' '+n).join(' · ') || '暂无声音事件'}</p>
      <ol className="report-events">{night.events.filter(e=>e.id!==selected?.id).map(e=><NightEventRow key={e.id} entry={e} onUpdated={refresh}/>)}</ol>
    </section>
    <section><h2>监听记录</h2>
      <details><summary>实际监听 · {night.coverage.length} 段</summary>{night.coverage.map(r=><p key={r.start}>{range(r)}</p>)}</details>
      {night.gaps.length ? <details><summary>监听缺口 · {night.gaps.length} 段</summary>{night.gaps.map(r=><p key={r.start}>{range(r)}</p>)}</details> : <p>暂无已记录的监听缺口</p>}
    </section>
    <section><h2>当晚交流</h2>
      {night.lines.length ? <ol className="report-events">{night.lines.map(l=><li key={l.id}><time>{clock(Date.parse(l.connected_at)+l.start_ms)}</time>
        <div><small>{l.role==='user'?(names.userName || '你'):l.role==='assistant'?(names.assistantName || '对方'):'声音事件'}</small><p>{l.text}</p>
        {l.description && <small>声学观察 · {l.description}</small>}</div></li>)}</ol> : <p>暂无交流记录</p>}
    </section>
  </>;
}

export default function NightSummary({initial,onClose,onShown}) {
  const [night,setNight]=useState(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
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
        if(!c.signal.aborted){setNight(data.night);setError('');}
      } catch(e){if(!c.signal.aborted)setError(e.message);}
    })();
    return ()=>c.abort();
  },[initial.id,revision]);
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
      <nav><button autoFocus onClick={onClose} aria-label="关闭同眠总结"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg></button>
        <time>{new Date(start).toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}</time>
        <button onClick={refresh} aria-label="刷新"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 10a7.7 7.7 0 1 0-.8 6M20 4v6h-6"/></svg></button></nav>
      <header className="report-mast"><h1 id="night-report-title">昨夜，同眠</h1><p>{clock(start)} <span>—</span> {end?clock(end):'进行中'}</p></header>
      <ReportSleep night={night} start={start} end={end || Date.now()} selected={selected} onSelect={setSelectedId} refresh={refresh}/>
      {initial.endedAt && night && !night.endedAt && <p role="status">同眠已结束，手机记录正在同步。</p>}
      {error && <p role="status">{error} 可稍后刷新。</p>}
      {night ? <><section className="report-heart"><h2>夜间心率</h2><Heart heart={night.heart}/></section><Journal night={night} refresh={refresh} selected={selected}/></> :
        !error && <p role="status">正在读取当晚记录…</p>}
    </div>
  </dialog>;
}

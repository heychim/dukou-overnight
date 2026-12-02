import { useState,useEffect } from 'react';
import {nightFetch,clock} from './api.js';
const date=ms=>new Date(ms).toLocaleDateString('zh-CN',{month:'short',day:'numeric'});
export default function NightHistory() {
  const [rows,setRows]=useState([]),[key,setKey]=useState(''),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const refresh=()=>setRevision(r=>r+1);
  useEffect(()=>{
    const c=new AbortController();
    (async()=>{try {
      const {nights}=await (await nightFetch('/',{signal:c.signal})).json();if(c.signal.aborted)return;
      setRows(nights);setKey(current=>nights.some(n=>n.id===current)?current:nights[0]?.id||'');setError('');
    }catch(e){if(!c.signal.aborted && e.status!==404)setError(e.message);}})();
    return ()=>c.abort();
  },[revision]);
  useEffect(()=>{
    const show=()=>{if(!document.hidden)refresh();};
    window.addEventListener('focus',show);window.addEventListener('dukou:night-records',show);
    return ()=>{window.removeEventListener('focus',show);window.removeEventListener('dukou:night-records',show);};
  },[]);
  if(!rows.length && !error)return null;
  const night=rows.find(row=>row.id===key);
  return <section className="night-record-list">
    <header><h3>同眠记录</h3>{rows.length>0 && <select aria-label="选择同眠记录" value={key} onChange={e=>setKey(e.target.value)}>{rows.map(n=><option key={n.id} value={n.id}>{date(n.startedAt)} · {clock(n.startedAt)}</option>)}</select>}</header>
    {error && <button onClick={refresh}>{error} 重试</button>}
    {night && <button className="night-report-link" onClick={()=>window.dispatchEvent(new CustomEvent('dukou:open-night-report',{detail:night}))}>
      {night.endedAt?'查看「昨夜，同眠」':'查看进行中的记录'} <span aria-hidden="true">↗</span>
    </button>}
  </section>;
}

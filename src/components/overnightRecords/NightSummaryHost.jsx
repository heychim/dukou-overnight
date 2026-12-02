import { useEffect, useRef, useState } from 'react';
import { getBackendGatewaySettings } from '../../store/settings.js';
import { nightFetch, onAndroid, phone, post } from './api.js';
import NightSummary from './NightSummary.jsx';

function readShown(key) {
  try {
    const ids=JSON.parse(localStorage.getItem(key));
    return new Set(Array.isArray(ids) ? ids : []);
  } catch { return new Set(); }
}

// Only persist identities of displayed reports. Health, audio and conversation stay in their stores.
export default function NightSummaryHost({ busy }) {
  const [record,setRecord] = useState(null);
  const [ended,setEnded]=useState(null);
  const sessionSeen=useRef(new Set());
  function shown(row) {
    if(!row.endedAt)return;
    const key='dukou:night-reports-shown:'+getBackendGatewaySettings().baseUrl;
    sessionSeen.current.add(key+'|'+row.id);
    const saved=readShown(key);
    if(!saved.has(row.id)){
      saved.add(row.id);
      try { localStorage.setItem(key,JSON.stringify([...saved])); } catch { /* Session receipt still applies. */ }
    }
    void nightFetch('/'+encodeURIComponent(row.id)+'/summary-shown',post({})).catch(()=>{});
  }
  useEffect(()=>{
    const manual=e=>setRecord({...e.detail,manual:true});
    window.addEventListener('dukou:open-night-report',manual);
    return ()=>window.removeEventListener('dukou:open-night-report',manual);
  },[]);
  useEffect(()=>{
    const finish=e=>setEnded(e.detail);
    window.addEventListener('dukou:night-ended',finish);
    return ()=>window.removeEventListener('dukou:night-ended',finish);
  },[]);
  useEffect(() => {
    if (busy) {
      if (record && !record.manual) setRecord(null);
      return;
    }
    if (record) return;
    const controller = new AbortController();
    const {baseUrl} = getBackendGatewaySettings();
    const key = 'dukou:night-reports-shown:'+baseUrl;
    const saved=readShown(key);
    const seen=id=>saved.has(id) || sessionSeen.current.has(key+'|'+id);
    let opened=false;
    function open(row) {
      if (!row?.id || opened || document.hidden || controller.signal.aborted) return false;
      if (seen(row.id)) return false;
      opened=true;
      setRecord(row);
      return true;
    }

    let checking=false;
    let checkAgain=false;
    async function check() {
      if (document.hidden || opened || controller.signal.aborted) return;
      if (checking) { checkAgain=true; return; }
      checking=true;
      try {
        if(open(ended)) return;
        if(onAndroid()) {
          const recent=await phone.recentNightEnd({baseUrl}).catch(()=>null);
          if(open(recent)) return;
        }
        while(!opened && !document.hidden && !controller.signal.aborted) {
          const {pending}=await (await nightFetch('/pending-summary',{signal:controller.signal})).json();
          if(!pending || document.hidden || controller.signal.aborted) break;
          if(!seen(pending.id)) { open(pending); break; }
          await nightFetch('/'+encodeURIComponent(pending.id)+'/summary-shown',post({}));
        }
      } catch { /* Recheck on foreground, reconnect, or native archive sync. */ }
      finally {
        checking=false;
        if (checkAgain) { checkAgain=false; void check(); }
      }
    }
    window.addEventListener('dukou:night-records',check);
    window.addEventListener('online',check);
    document.addEventListener('visibilitychange',check);
    void check();
    return ()=>{
      controller.abort();
      window.removeEventListener('dukou:night-records',check);
      window.removeEventListener('online',check);
      document.removeEventListener('visibilitychange',check);
    };
  },[busy,record,ended]);
  return record && (!busy || record.manual) ? <NightSummary key={record.id} initial={record} onShown={shown} onClose={()=>setRecord(null)}/> : null;
}

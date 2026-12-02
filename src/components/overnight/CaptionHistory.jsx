import {useId, useLayoutEffect, useRef} from 'react';

import AttachLens from '../chatImages/AttachLens.jsx';
import {chatPanelStyle} from '../appearance/useChatPanelStyle.js';

const glass = chatPanelStyle(null, 'dark', 1);
const captionGroup = line => line.role === 'assistant' ? line.id.split(':')[0] : line.id;

export function captionRows(lines = []) {
  const result = [];
  for (const line of lines) {
    if (!line.text || !['assistant','user'].includes(line.role)) continue;
    const previous = result.at(-1);
    const id = captionGroup(line);
    if (line.role === 'assistant' && previous?.role === line.role && previous.id === id) { previous.text += line.text; previous.lastId=line.id; }
    else result.push({id, lastId:line.id, role:line.role, text:line.text});
  }
  return result;
}

export default function CaptionHistory({rows, name, onDismiss}) {
  const dialog = useRef(null);
  const list = useRef(null);
  const following = useRef(true);
  const lensId = useId();
  useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    function back(event) { event.preventDefault(); event.stopImmediatePropagation(); onDismiss(); }
    window.addEventListener('dukou:back', back, true);
    return () => window.removeEventListener('dukou:back', back, true);
  }, [onDismiss]);
  useLayoutEffect(() => {
    if (following.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows]);
  return <><dialog ref={dialog} className="night-history" style={{...glass, backdropFilter:`url("#${lensId}")`}} aria-label="本次通话字幕" onCancel={e=>{e.preventDefault();onDismiss();}}>
    <header><h3>本次通话字幕</h3><button type="button" onClick={onDismiss}>收起</button></header>
    <div className="night-history-lines" ref={list} tabIndex={0} onScroll={({currentTarget:el})=>{
      following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
    }}>
      {rows.map(row=><p key={row.role+':'+row.id}><span>{row.role==='user'?'你':name}</span>{row.text}</p>)}
    </div>
  </dialog><AttachLens id={lensId} sheet={dialog}/></>;
}

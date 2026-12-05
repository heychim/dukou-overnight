import {useId, useLayoutEffect, useRef} from 'react';

import AttachLens from '../chatImages/AttachLens.jsx';
import {chatPanelStyle} from '../appearance/useChatPanelStyle.js';

const glass = chatPanelStyle(null, 'dark', 1);
import {transcriptRows} from '../phone/transcript.js';

export const captionRows = transcriptRows;

import {useOvernightLocale} from '../../i18n/overnight.js';

export default function CaptionHistory({rows, name, onDismiss}) {
  const {t}=useOvernightLocale();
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
  return <><dialog ref={dialog} className="night-history" style={{...glass, backdropFilter:`url("#${lensId}")`}} aria-label={t('callCaptions')} onCancel={e=>{e.preventDefault();onDismiss();}}>
    <header><h3>{t('callCaptions')}</h3><button type="button" onClick={onDismiss}>{t('closeCaptions')}</button></header>
    <div className="night-history-lines" ref={list} tabIndex={0} onScroll={({currentTarget:el})=>{
      following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
    }}>
      {rows.map(row=><p key={row.role+':'+row.id}><span>{row.role==='user'?t('you'):name}</span>{row.text}</p>)}
    </div>
  </dialog><AttachLens id={lensId} sheet={dialog}/></>;
}

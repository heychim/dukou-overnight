import {useEffect, useState} from 'react';
import OvernightPanel from './OvernightPanel.jsx';
import {useOvernightLocale} from '../../i18n/overnight.js';
import './callView.css';

export default function OvernightCallView({phone, call, elapsed, onBack, chatLabel, languageControl}) {
  const {t}=useOvernightLocale();
  const backLabel=chatLabel ?? t('chat');
  const [toolbar, setToolbar] = useState(null);
  useEffect(() => {
    function back(event) {
      if (event.defaultPrevented || document.querySelector('.night-history[open]')) return;
      event.preventDefault();
      onBack();
    }
    window.addEventListener('dukou:back', back);
    return () => window.removeEventListener('dukou:back', back);
  }, [onBack]);
  return <section className="phone-preview phone-live night-active" data-reference="false" aria-label={t('call')}>
    <div className="phone-canvas">
      <OvernightPanel key={call.id} toolbar={toolbar} phone={phone} call={call} elapsed={elapsed}/>
    </div>
    <div className="phone-live-top">
      <button type="button" onClick={onBack} aria-label={t('backTo',backLabel)}>
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.8 5.2 Q11.1 8.4 7.2 12 Q10.8 15.3 14.5 18.8 M7.8 12 Q13.4 11.6 20.2 12.1" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>
        <span>{backLabel}</span>
      </button>
      <div className="overnight-tools" ref={setToolbar}>{languageControl}</div>
    </div>
  </section>;
}

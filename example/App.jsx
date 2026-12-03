import React, {useEffect, useMemo, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {configureOvernight, NightSummary, OvernightCallView} from '../src/index.js';
import {OvernightLocale} from '../src/i18n/overnight.js';
import {exampleLibrary, exampleNight, localizeExampleNight} from './night.js';
import {exampleText} from './copy.js';
import {WATCH_AFTER_MS} from '../gateway/src/services/phone/overnight.js';
import './example.css';

const languageKey = 'dukou:overnight-demo-language';
function initialLocale() {
  try {
    const saved = localStorage.getItem(languageKey);
    if (saved === 'en' || saved === 'zh-CN') return saved;
  } catch { /* The demo also works without storage. */ }
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

let demoLocale = initialLocale();
let night = exampleNight();
const library = exampleLibrary(() => night, row => localizeExampleNight(row,demoLocale));
configureOvernight({gateway:{request:library.request}});
const initialLines = [
  {id:'opening', role:'user', phrase:'opening'},
  {id:'answer', role:'assistant', phrase:'answer'},
];

function observeExampleMeter(_id, receive) {
  let frame = 0;
  const timer = setInterval(() => {
    frame++;
    receive(Array.from({length:48}, (_, i) => 400 + 360 * Math.sin(frame / 6 + i / 4)));
  }, 150);
  return () => clearInterval(timer);
}

function LanguageButton({locale,onChange}) {
  const english = locale === 'en';
  const next = english ? 'zh-CN' : 'en';
  return <button type="button" className="example-language" lang={next}
    aria-label={english ? '切换到中文' : 'Switch to English'} onClick={() => onChange(next)}>
    {english ? '中文' : 'EN'}
  </button>;
}

function DemoCall({locale,languageControl,finish}) {
  const t = key => exampleText(locale,key);
  const [started] = useState(Date.now);
  const [now, setNow] = useState(started);
  const [minimized, setMinimized] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [call, setCall] = useState({id:'demo-call', phase:'listening', muted:false,
    overnight:{phase:'talk',epoch:0}, lines:initialLines});
  const lines = useMemo(() => call.lines.map(line => ({
    ...line,text:exampleText(locale,line.phrase),
  })),[call.lines,locale]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const watching = call.overnight.phase === 'watch';
  useEffect(() => {
    if (watching) return;
    const timer = setTimeout(() => {
      setCall(previous => ({...previous, overnight:{...previous.overnight,phase:'watch'}}));
    },WATCH_AFTER_MS);
    return () => clearTimeout(timer);
  },[watching]);
  function toggleWatch() {
    setCall(previous => {
      const resumed = previous.overnight.phase === 'watch';
      const epoch = previous.overnight.epoch + 1;
      const pair = [{id:'wake-'+epoch,role:'user',phrase:'resume'},
        {id:'reply-'+epoch,role:'assistant',phrase:'reply'}];
      return {...previous, lines:resumed ? [...previous.lines,...pair] : previous.lines,
        overnight:{...previous.overnight,epoch,phase:resumed ? 'talk' : 'watch'}};
    });
  }
  const phone = {
    speaker, observeNightMeter:observeExampleMeter,
    mute:() => setCall(previous => ({...previous,muted:!previous.muted})),
    hangup:finish, toggleSpeaker:() => setSpeaker(value=>!value),
    configureNight:async prefs => {
      setCall(previous => ({...previous,overnight:{...previous.overnight,...prefs}}));
      return true;
    },
  };
  if (minimized) return <main className="example-home">
    <header><h1>{t('chat')}</h1>{languageControl}</header>
    <div className="example-actions">
      <button onClick={() => setMinimized(false)}>{t('returnToCall')}</button>
      <button onClick={() => {toggleWatch(); setMinimized(false);}}>{t(watching?'simulateWake':'simulateWatch')}</button>
    </div>
  </main>;
  return <OvernightCallView phone={phone} call={{...call,lines}} elapsed={now-started}
    onBack={()=>setMinimized(true)} languageControl={languageControl}/>;
}

function AudioRef({blob,label}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  },[blob]);
  return url && <audio controls aria-label={label} src={url}/>;
}

function App() {
  const [locale,setLocale] = useState(demoLocale);
  const [view,setView] = useState('report');
  const t = key => exampleText(locale,key);
  useEffect(() => {
    document.documentElement.lang=locale;
    document.title=exampleText(locale,'title');
  },[locale]);
  function changeLocale(next) {
    demoLocale=next;
    setLocale(next);
    try {localStorage.setItem(languageKey,next);} catch { /* The choice still applies to this tab. */ }
  }
  function report(device) {
    night = exampleNight(device);
    setView('report');
  }
  const languageControl = <LanguageButton locale={locale} onChange={changeLocale}/>;
  return <OvernightLocale.Provider value={locale}>
    {view === 'call' ? <DemoCall locale={locale} languageControl={languageControl} finish={() => report(true)}/> :
      <main className="example-home">
        <header><h1>{t('sample')}</h1>{languageControl}</header>
        <p>{t('description')}</p>
        <div className="example-actions"><button onClick={() => setView('report')}>{t('reopenReport')}</button>
          <button onClick={() => report(false)}>{t('noDevice')}</button>
          <button onClick={() => report(true)}>{t('fullExample')}</button>
          <button onClick={() => setView('call')}>{t('simulateCall')}</button></div>
        {[[library.saved,'saved'],[library.shared,'chat']].map(([items,key])=>
          items.size>0 && <section key={key}><h2>{t(key)}</h2>
            {[...items].map(([id,blob]) => <AudioRef key={id} blob={blob} label={t('sampleAudio')}/>)}</section>)}
        {view==='report' && <NightSummary initial={night} onShown={()=>{}} onClose={() => setView('home')}
          languageControl={languageControl}/>}
      </main>}
  </OvernightLocale.Provider>;
}

createRoot(document.getElementById('root')).render(<App/>);

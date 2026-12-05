import {useCallback,useEffect,useMemo,useState} from 'react';
import {createPortal} from 'react-dom';
import {assistantName} from './preferences.js';
import CaptionHistory, {captionRows} from './CaptionHistory.jsx';
import NightWave from './NightWave.jsx';
import {useOvernightLocale} from '../../i18n/overnight.js';
import './fonts/type.css';
import './overnight.css';

export default function OvernightPanel({phone,call,elapsed,toolbar}) {
  const {t,locale}=useOvernightLocale();
  const night = call.overnight;
  const watch = night.phase === 'watch';
  const [editing,setEditing] = useState(false);
  const [keyword,setKeyword] = useState('');
  const [saving,setSaving] = useState(false);
  const [comfort,setComfort] = useState(false);
  const [history,setHistory] = useState(false);
  const rows = useMemo(()=>captionRows(call.lines),[call.lines]);
  const closeHistory = useCallback(()=>setHistory(false),[]);
  const name = assistantName();
  const spokenName = locale==='en' && name==='机' ? 'Ji' : name;
  const seconds = Math.max(0,Math.floor(elapsed / 1000));
  const duration = [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
    .map(n=>String(n).padStart(2,'0')).join(':');
  const phase = call.muted ? t('micMuted') : night.recovering || night.watchReason==='connection' && watch ? t('recoveringCall') : watch ? t('keepingWatch',spokenName) :
    call.phase==='speaking' ? t('speaking',spokenName) : call.phase==='thinking' ? t('thinking',spokenName) : '';
  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try { if (await phone.configureNight({keyword:keyword.trim(),comfort})) setEditing(false); }
    finally { setSaving(false); }
  }
  return <div className={'overnight-panel'+(watch?' is-watch':'')}>
    <header className="overnight-heading">
      <h2>{t('overnight')}</h2>
      <time className="overnight-duration">{duration}</time>
    </header>
    {toolbar && createPortal(<>
      {rows.length > 0 && <button type="button" className="night-history-open" aria-label={t('openCaptionHistory')} onClick={()=>setHistory(true)}>{t('captionHistory')}</button>}
      <button type="button" className="overnight-settings" onClick={()=>{
        setKeyword(night.keyword||'');setComfort(night.comfort===true);setEditing(true);
      }} aria-label={t('nightSettings')}><ControlIcon kind="settings"/></button>
    </>,toolbar)}
    <div className="overnight-listening">
      {phase && <p className="night-phase" role="status">{phase}</p>}
      <NightWave observe={phone.observeNightMeter} id={call.id} active={!editing && !history && !call.muted && call.phase!=='speaking'} />
      {night.offline && <small role="status">{t('offline')}</small>}
      {night.soundUnavailable && <small role="status">{t('soundUnavailable')}</small>}
      {phone.nightNotice && <small role="status">{phone.nightNotice}</small>}
      {!watch && !night.offline && <NightCaption key={night.epoch} rows={rows} name={spokenName} muted={call.muted} partial={phone.partial} />}
    </div>
    {history && <CaptionHistory rows={rows} name={spokenName} onDismiss={closeHistory}/>}
    <footer>
      <div className="overnight-controls">
        <button onClick={phone.mute} aria-pressed={call.muted}><ControlIcon kind="mic"/>{t('mute')}</button>
        <button onClick={phone.hangup} className="overnight-end"><ControlIcon kind="end"/>{t('hangUp')}</button>
        <button onClick={phone.toggleSpeaker} aria-pressed={phone.speaker}><ControlIcon kind="speaker"/>{t('speaker')}</button>
      </div>
    </footer>
    {editing&&<form className="overnight-sheet" onSubmit={save}>
      <h3>{t('nightSettings')}</h3>
      {Number.isFinite(night.firstAudioMs) && <small>{t('recovery',(night.firstAudioMs/1000).toFixed(1))}</small>}
      <label>{t('wakePhrase')}<input value={keyword} maxLength={64} placeholder={spokenName} onChange={e=>setKeyword(e.target.value)} /></label>
      <button type="button" onClick={()=>setKeyword('')}>{t('resetWakePhrase')}</button>
      <label className="overnight-toggle"><input type="checkbox" checked={comfort} onChange={e=>setComfort(e.target.checked)} />{t('proactiveComfort')}</label>
      <div><button type="button" onClick={()=>setEditing(false)}>{t('cancel')}</button><button disabled={saving}>{t('save')}</button></div>
    </form>}
  </div>;
}

function NightCaption({rows, name, muted, partial}) {
  const {t}=useOvernightLocale();
  const lastId = rows.at(-1)?.lastId;
  const [draft, setDraft] = useState(null);
  const [reading, setReading] = useState(null);
  useEffect(() => {
    if (muted) { setDraft(null); return; }
    if (partial) setDraft({text: partial, before:lastId, at:Date.now()});
  }, [partial, muted]);
  const recent = rows.slice(-16).reverse();
  if (!muted && draft && draft.before===lastId && Date.now()-draft.at<9000) {
    recent.unshift({id:'partial',role:'user',text:draft.text});
  }
  if (!recent.length) return null;
  return <div className="overnight-caption" role="region" aria-label={t('recentCaptions')} tabIndex={0}
    onScroll={({currentTarget})=>setReading(prev=>currentTarget.scrollTop>4 ? prev || recent : null)}>
    {(reading || recent).map(row=><p key={row.role+':'+row.id} data-current={row.id===recent[0].id && row.text===recent[0].text}><span className="night-caption-speaker" title={row.role==='user'?t('you'):name}>{row.role==='user'?t('you'):name}</span><span>{row.text}</span></p>)}
  </div>;
}

function ControlIcon({kind}) {
  return <span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    {kind==='settings' && <path d="M3 8h5m4 0h9M3 16h11m4 0h3 M8 5v6m9 2v6"/>}
    {kind==='mic' && <><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M6 11a6 6 0 0 0 12 0m-6 6v4m-3 0h6"/></>}
    {kind==='speaker' && <path d="M3 9h4l5-4v14l-5-4H3z M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>}
    {kind==='end' && <path fill="currentColor" stroke="none" d="M2.5 11.5c4.9-5.6 14.1-5.6 19 0 .9 1 1.1 2.2.4 3.3l-1 1.4c-.4.5-1 .6-1.6.3l-3.5-1.8c-.5-.2-.8-.7-.7-1.2l.2-1.9a12 12 0 0 0-6.6 0l.2 1.9c.1.5-.2 1-.7 1.2l-3.5 1.8c-.6.3-1.2.2-1.6-.3l-1-1.4c-.7-1.1-.5-2.3.4-3.3z"/>}
  </svg></span>;
}

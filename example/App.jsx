import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {configureOvernight, NightSummary, OvernightCallView} from '../src/index.js';
import {exampleLibrary, exampleNight} from './night.js';
import {WATCH_AFTER_MS} from '../gateway/src/services/phone/overnight.js';
import './example.css';

let night = exampleNight();
const library = exampleLibrary(() => night);
configureOvernight({gateway:{request:library.request}});
const initialLines = [
  {id:'opening', role:'user', text:'窗外的雨停了。'},
  {id:'answer', role:'assistant', text:'那我们再听一会儿。'},
];

function observeExampleMeter(_id, receive) {
  let frame = 0;
  const timer = setInterval(() => {
    frame++;
    receive(Array.from({length:48}, (_, i) => 400 + 360 * Math.sin(frame / 6 + i / 4)));
  }, 150);
  return () => clearInterval(timer);
}

function DemoCall({finish}) {
  const [started] = useState(Date.now);
  const [now, setNow] = useState(started);
  const [minimized, setMinimized] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [call, setCall] = useState({id:'demo-call', phase:'listening', muted:false,
    overnight:{phase:'talk',epoch:0}, lines:initialLines});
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
      const pair = [{id:'wake-'+epoch,role:'user',text:'你还在吗？'},
        {id:'reply-'+epoch,role:'assistant',text:'在，刚听见你说话了。'}];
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
    <h1>示例聊天</h1>
    <div className="example-actions">
      <button onClick={() => setMinimized(false)}>返回同眠</button>
      <button onClick={() => {toggleWatch(); setMinimized(false);}}>{watching?'模拟唤回':'模拟守夜'}</button>
    </div>
  </main>;
  return <OvernightCallView phone={phone} call={call} elapsed={now-started} onBack={()=>setMinimized(true)}/>;
}

function AudioRef({blob}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  },[blob]);
  return url && <audio controls aria-label="示例音频" src={url}/>;
}

function App() {
  const [view,setView] = useState('report');
  function report(device) {
    night = exampleNight(device);
    setView('report');
  }
  if (view === 'call') return <DemoCall finish={() => report(true)}/>;
  return <main className="example-home">
    <h1>同眠示例</h1>
    <p>虚构的一晚，包含合成心率和一段提示音。通话演示使用模拟字幕与声波。</p>
    <div className="example-actions"><button onClick={() => setView('report')}>重看昨夜总结</button>
      <button onClick={() => report(false)}>体验无设备数据</button>
      <button onClick={() => report(true)}>载入完整示例</button>
      <button onClick={() => setView('call')}>模拟同眠通话</button></div>
    {[[library.saved,'示例收藏'],[library.shared,'示例聊天']].map(([items,title])=>
      items.size>0 && <section key={title}><h2>{title}</h2>
        {[...items].map(([id,blob]) => <AudioRef key={id} blob={blob}/>)}</section>)}
    {view==='report' && <NightSummary initial={night} onShown={()=>{}} onClose={() => setView('home')}/>}
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);

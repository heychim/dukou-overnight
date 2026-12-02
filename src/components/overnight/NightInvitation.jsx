import {useState} from 'react';
import './overnight.css';

export default function NightInvitation({message,phone,onRefresh,windowTag=message.chatSpaceId ?? 'main'}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const invite = message.nightInvite;
  if (!invite) return null;
  const expired = Date.parse(invite.expiresAt) <= Date.now();
  async function answer(decision) {
    if (busy) return;
    setBusy(true);setError('');
    try { await phone.answerNightInvite(invite.id,windowTag,decision); }
    catch (e) { setError(e.message); }
    finally { setBusy(false);onRefresh(); }
  }
  return <article className="overnight-invite" aria-label="同眠邀请">
    <strong>☾　同眠邀请</strong><p>{message.content}</p>
    {(invite.status==='pending' || invite.canStart) && !expired ? <div>
      <button disabled={busy} onClick={()=>void answer('accepted')}>{invite.canStart?'继续接通':'一起睡吧'}</button>
      {invite.status==='pending'&&<button disabled={busy} onClick={()=>void answer('declined')}>暂时不要</button>}
    </div> : <small>{({accepted:'已接受',declined:'已婉拒'})[invite.status] || '邀请已过期'}</small>}
    {error&&<small role="alert">{error}</small>}
  </article>;
}

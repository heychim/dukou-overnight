// Candidate contract. A future phone session owns one instance and supplies its capture clock.
const labels = new Map(Object.entries({
  pant: '喘息声', moan: '呻吟声', vibration: '震动声', squish: '黏湿声', slap: '拍打声',
}));
export function describeBodySound(event) {
  const cue = '〔听到了' + labels.get(event.label) + (event.continuing ? '，还在继续' : '') + '〕';
  return {eventId:event.eventId, timestamp:event.timestamp, kind:'body_sound', cue, text:'♡ ' + cue + ' ♡'};
}

export function createBodySoundBatch({callId, windowTag, now, onBatch}) {
  let live = false, closed = false, earliest = 0, due = null;
  let roundStart = now(), playedTurn = -1;
  const pending = new Map(), latest = new Map(), reported = new Map(), round = new Set();

  function flush() {
    const at = now();
    if (!live || due === null || at < due) return;
    if (at - roundStart >= 40000) { round.clear(); roundStart = at; }
    const batch = [];
    for (const event of pending.values()) {
      if (round.size >= 2) break;
      if (round.has(event.label) || at - (reported.get(event.label) ?? -Infinity) < 8000) continue;
      round.add(event.label);
      reported.set(event.label, at);
      batch.push(event);
    }
    pending.clear();
    due = null;
    if (batch.length) onBatch(batch);
  }
  return {
    capture({active, recording, muted, captureMs}) {
      const enabled = !closed && windowTag === 'bed' && active === true && recording === true
        && muted === false && Number.isSafeInteger(captureMs) && captureMs >= 0;
      if (live === enabled) return;
      live = enabled;
      earliest = captureMs;
      pending.clear(); due = null;
    },
    candidate(input, captureMs) {
      if (!live || !input || input.callId !== callId || input.windowTag !== windowTag
          || input.source !== 'yamnet' || !labels.has(input.label)) return false;
      const {eventId, timestamp, label, score, continuing} = input;
      if (!Number.isSafeInteger(timestamp) || timestamp - 975 < earliest
          || !Number.isSafeInteger(captureMs) || timestamp > captureMs || captureMs - timestamp > 5000
          || eventId !== callId + ':' + timestamp + ':' + label || typeof continuing !== 'boolean'
          || !Number.isFinite(score) || score <= 0 || score > 1
          || timestamp <= (latest.get(label) ?? -1)) return false;
      flush();
      latest.set(label, timestamp);
      if (!pending.has(label)) pending.set(label, Object.freeze({
        eventId, callId, windowTag, timestamp, label, score, source: 'yamnet', continuing,
      }));
      due ??= now() + 1200;
      return true;
    },
    // Called once actual playback advances to a new assistant utterance, not per TTS chunk.
    played(utteranceNumber) {
      if (closed || !Number.isSafeInteger(utteranceNumber) || utteranceNumber <= playedTurn) return;
      flush();
      playedTurn = utteranceNumber; roundStart = now(); round.clear();
    },
    get deadline() { return due; },
    flush,
    close() { closed = true; live = false; pending.clear(); due = null; },
  };
}

// The mic and Scribe share sample zero. The score paper uses time since connection instead.
export function createCallSoundSession({callId, now, save, accepted, unavailable, initialRows=[]}) {
  let samples = 0, offset = 0, open = true, timer, writes = Promise.resolve(), cues = [];
  const rows = [...initialRows];
  const batch = createBodySoundBatch({callId,windowTag:'bed',now,onBatch(events) {
    const facts = events.map(e=>({...e,...describeBodySound(e),at:offset+e.timestamp}));
    writes = writes.then(async()=>{
      const {events:saved} = await save(facts);
      if (!open || !saved.length) return;
      rows.push(...saved);
      cues = [...cues, ...saved.map(e=>({cue:e.cue,at:now()}))].slice(-2);
      accepted(saved);
    }).catch(()=>{ if (open) unavailable(); });
  }});
  function schedule() {
    if (timer || batch.deadline === null) return;
    timer = setTimeout(()=>{timer=null;batch.flush();schedule();},Math.max(1,batch.deadline-now()));
    timer.unref();
  }
  return {
    rows,
    audio(bytes, callMs, muted, header) {
      const before = Math.floor(samples/16);
      if (!samples) offset = Math.round(callMs - bytes/32);
      samples += bytes/2;
      batch.capture({active:true,recording:true,muted,captureMs:before});
      if (muted || !header || header.length > 4096) return;
      let list;
      try { list=JSON.parse(header); } catch { return; }
      if (!Array.isArray(list) || list.length > 8) return;
      for (const event of list) batch.candidate(event,Math.floor(samples/16));
      schedule();
    },
    mute(muted) { batch.capture({active:true,recording:samples>0,muted,captureMs:Math.floor(samples/16)}); },
    played(turn) { batch.played(turn); },
    takeCues() { const recent=cues.filter(c=>now()-c.at<60000).map(c=>c.cue); cues=[]; return recent; },
    async close() { open=false; batch.close(); clearTimeout(timer); await writes; },
  };
}

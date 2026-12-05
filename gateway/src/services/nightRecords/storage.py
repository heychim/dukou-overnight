"""Night observations and on-demand audio. Published messages and collections own their copies."""
from . import morning_voice
import base64
import hashlib
import json
import re
import time
from datetime import datetime, timezone
from autonomousEvents import storage as autonomy

WEEK = 7 * 86400000


def exists(db, table):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def setup(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS night_sessions (
        id TEXT PRIMARY KEY, window_tag TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER,
        coverage TEXT NOT NULL DEFAULT '[]', gaps TEXT NOT NULL DEFAULT '[]', counts TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE IF NOT EXISTS night_pending_summaries (call_id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS night_events (
        call_id TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL,
        uncertain INTEGER NOT NULL, transcript TEXT NOT NULL, clip_id TEXT, duration INTEGER NOT NULL,
        PRIMARY KEY(call_id,id), UNIQUE(call_id,clip_id));
      CREATE TABLE IF NOT EXISTS night_audio (
        call_id TEXT NOT NULL, clip_id TEXT NOT NULL, unavailable INTEGER NOT NULL DEFAULT 0,
        requested_until INTEGER NOT NULL DEFAULT 0, audio BLOB, waveform TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY(call_id,clip_id));
      CREATE TABLE IF NOT EXISTS night_shares (
        message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        call_id TEXT NOT NULL, clip_id TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE,
        audio BLOB, metadata TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS night_share_delete AFTER UPDATE OF lifecycle_status ON messages
        WHEN NEW.lifecycle_status='deleted' BEGIN UPDATE night_shares SET audio=NULL WHERE message_id=NEW.id; END;
      CREATE TABLE IF NOT EXISTS night_pending_removals (
        call_id TEXT NOT NULL, clip_id TEXT NOT NULL, PRIMARY KEY(call_id,clip_id));
      CREATE TABLE IF NOT EXISTS night_local_collections (
        request_id TEXT PRIMARY KEY, call_id TEXT NOT NULL, clip_id TEXT NOT NULL, message_id INTEGER,
        status TEXT NOT NULL, requested INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS night_health (
        record_id TEXT PRIMARY KEY, call_id TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS night_health_call ON night_health(call_id);
    """)


def require(value, error='night_invalid'):
    if not value:
        raise ValueError(error)


def ident(value):
    require(isinstance(value,str) and re.fullmatch(r'[a-zA-Z0-9_.:-]{1,128}', value))
    return value


def stamp(value):
    if isinstance(value,str):
        try:
            dt = datetime.fromisoformat(value.replace('Z','+00:00'))
            require(dt.tzinfo is not None)
            value = dt.timestamp()*1000
        except (ValueError, OverflowError):
            raise ValueError('night_invalid') from None
    require(type(value) in (int,float) and 0 < value <= 4102444800000)
    return int(value)


def iso(ms):
    return datetime.fromtimestamp(ms/1000,timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')


def merged_ranges(before, incoming):
    require(isinstance(incoming,list) and len(incoming)<=4096)
    intervals = [(r['start'],r['end']) for r in before]
    for r in incoming:
        require(isinstance(r,dict))
        a,b = stamp(r.get('start')),stamp(r.get('end'))
        require(a<=b)
        intervals.append((a,b))
    merged=[]
    for a,b in sorted(intervals):
        if merged and merged[-1]['end'] >= a:
            merged[-1]['end'] = max(merged[-1]['end'], b)
        else:
            merged.append(dict(start=a,end=b))
    return merged


def event_clip(db, call, clip_id, with_audio=True):
    column='a.audio' if with_audio else 'NULL AS audio'
    return db.execute(f"""SELECT e.*,{column},a.unavailable,a.requested_until,a.waveform,s.window_tag FROM night_events e
      JOIN night_audio a ON a.call_id=e.call_id AND a.clip_id=e.clip_id
      JOIN night_sessions s ON s.id=e.call_id WHERE e.call_id=? AND e.clip_id=?""",(call,clip_id)).fetchone()


def clip_metadata(row, now):
    return dict(callId=row['call_id'],clipId=row['clip_id'],window=row['window_tag'],at=row['at'],
                kind=row['kind'],uncertain=bool(row['uncertain']),durationMs=row['duration'],
                transcript=row['transcript'],waveform=json.loads(row['waveform']),
                available=not row['unavailable'] and row['at']+WEEK>now)


def retained(db, call, clip_id, message_id):
    return db.execute("""SELECT n.audio,n.metadata FROM night_shares n JOIN messages m ON m.id=n.message_id
      WHERE n.call_id=? AND n.clip_id=? AND n.message_id=? AND m.lifecycle_status='active' AND n.audio IS NOT NULL""",
                      (call,clip_id,message_id)).fetchone()


def summary(db,row, detail=False):
    result = dict(id=row['id'],window=row['window_tag'],startedAt=row['started'],endedAt=row['ended'],
                  counts=json.loads(row['counts']))
    if not detail:
        return result
    result.update(coverage=json.loads(row['coverage']),gaps=json.loads(row['gaps']))
    result['sleepIds']=sleep_ids(db,row['id'])
    now=int(time.time()*1000)
    entries=[]
    for e in db.execute('SELECT * FROM night_events WHERE call_id=? ORDER BY at,id',(row['id'],)):
        clip=event_clip(db,row['id'],e['clip_id'],False) if e['clip_id'] else None
        entries.append(dict(id=e['id'],at=e['at'],kind=e['kind'],uncertain=bool(e['uncertain']),
                            transcript=e['transcript'],clip=clip_metadata(clip,now) if clip else None))
    result['events']=entries
    result['lines']=[]
    if exists(db,'phone_lines'):
        connected=db.execute("SELECT connected_at FROM phone_calls WHERE id=?", (row['id'],)).fetchone()
        if connected and connected[0]:
            cutoff=max(0,row['started']-stamp(connected[0]))
            columns={r[1] for r in db.execute('PRAGMA table_info(phone_lines)')}
            description='description' if 'description' in columns else "''"
            turn_id='turn_id' if 'turn_id' in columns else "''"
            result['lines']=[dict(r) for r in db.execute(f"""SELECT id,role,text,{description} AS description,
                {turn_id} AS turn_id,message_id,end_ms,? AS connected_at,start_ms FROM phone_lines WHERE call_id=? AND end_ms>=?
                ORDER BY message_id,rowid""",(connected[0],row['id'],cutoff))]
    return result


def project(db,value):
    if not exists(db,'night_shares'):
        return value
    def attach(v):
        if isinstance(v,list):
            return [attach(i) for i in v]
        if not isinstance(v,dict):
            return v
        result={k:attach(i) for k,i in v.items()}
        if v.get('message_type')=='night_pickup' and v.get('lifecycle_status')!='deleted':
            r=db.execute('SELECT metadata FROM night_shares WHERE message_id=? AND audio IS NOT NULL',(v.get('id'),)).fetchone()
            if r:
                result['pickup']={**json.loads(r[0]),'messageId':v['id'],'available':True}
        return result
    return attach(value)


def discard_old_stages(db):
    # Early development builds cached the HC payload here. Keep only the link.
    if any(row['name']=='payload' for row in db.execute('PRAGMA table_info(night_health)')):
        db.execute('ALTER TABLE night_health DROP COLUMN payload')


def sleep_ids(db,call):
    return [r[0] for r in db.execute('SELECT record_id FROM night_health WHERE call_id=? ORDER BY record_id',(call,))]


def attach_health(db, record):
    if not exists(db,'night_sessions'):
        return None
    discard_old_stages(db)
    start,end=stamp(record['start_time']),stamp(record['end_time'])
    # Largest actual overlap wins for split nights; avoid calendar-day joins.
    row=db.execute("""SELECT n.*,MIN(COALESCE(ended,?),?)-MAX(started,?) AS overlap FROM night_sessions n
      WHERE started<? AND COALESCE(ended,?)>? ORDER BY overlap DESC,started DESC LIMIT 1""",
        (end,end,start,end,end,start)).fetchone()
    if not row:
        db.execute("DELETE FROM night_health WHERE record_id=?",(record['record_id'],))
        return None
    db.execute("INSERT OR REPLACE INTO night_health(record_id,call_id) VALUES(?,?)",(record['record_id'],row['id']))
    return row


def morning(db,night,enabled,now,suppress=False,heard_greeting=False):
    # Same Shanghai noon boundary as invitations; independent of the entry window.
    lower=morning_voice.day_start(night['started'])
    upper=lower+morning_voice.DAY_MS
    suppress = suppress or morning_voice.chose_silence(db,night['started'])
    owner=db.execute('''SELECT n.* FROM night_sessions n JOIN autonomous_events e ON e.id='night:'||n.id
      WHERE n.started>=? AND n.started<? AND
        (e.wakeup_id IS NOT NULL OR json_extract(e.facts_json,'$[0].heard_greeting')=1)
      ORDER BY n.started LIMIT 1''',
      (lower,upper)).fetchone()
    if owner:
        night=owner
    key='night:'+night['id']
    old=db.execute('SELECT * FROM autonomous_events WHERE id=?',(key,)).fetchone()
    facts=[dict(kind='overnight_ended',call_id=night['id'],window=night['window_tag'],started_at=iso(night['started']),ended_at=iso(night['ended']))]
    if old:
        heard_greeting = heard_greeting or json.loads(old['facts_json'])[0].get('heard_greeting',False)
    if heard_greeting:
        facts[0]['heard_greeting']=True
        suppress=True
    prior_opportunity=False
    linked=db.execute('''SELECT h.record_id,h.call_id FROM night_health h JOIN night_sessions n ON n.id=h.call_id
        WHERE n.started>=? AND n.started<? AND n.ended IS NOT NULL ORDER BY n.started,h.record_id''',
        (lower,upper)).fetchall()
    for call_id in dict.fromkeys(r['call_id'] for r in linked):
        facts.append(dict(kind='sleep_ended',call_id=call_id,meaning='sleep_session_record_ended'))
    from autonomousEvents.sleep import has_sleep_opportunity, sleep_facts
    for r in linked:
        record_id=r['record_id']
        prior='sleep:'+hashlib.sha256(record_id.encode()).hexdigest()
        receipt = db.execute('SELECT * FROM autonomous_events WHERE id=?', (prior,)).fetchone()
        if receipt and (receipt['wakeup_id'] or any(has_sleep_opportunity(db, f) for f in sleep_facts(receipt))):
            prior_opportunity=True
    if old:
        # A late HC report may contribute a user's explicit condition to the same queued opportunity.
        # Never consume a condition after the existing opportunity has already run.
        matches=json.loads(old['matched_json'])
        pending=old['wakeup_id'] and db.execute("SELECT 1 FROM self_wakeups WHERE id=? AND status='scheduled'",(old['wakeup_id'],)).fetchone()
        if enabled and pending and any(f['kind']=='sleep_ended' for f in facts):
            for rule in db.execute("SELECT * FROM autonomous_conditions WHERE kind='sleep_ended' AND status='active' AND created_at<=?",(iso(night['ended']),)).fetchall():
                if any(m['id']==rule['id'] for m in matches):
                    continue
                matches.append(dict(rule))
                if rule['mode']=='once':
                    db.execute("UPDATE autonomous_conditions SET status='consumed',updated_at=? WHERE id=?",(iso(now),rule['id']))
        if heard_greeting:
            db.execute('UPDATE autonomous_events SET preset=0 WHERE id=?',(key,))
            if old['wakeup_id'] and not matches:
                # Unsent default greetings can also be waiting for the device to come online.
                db.execute("""UPDATE self_wakeups SET status='missed',error_type='night_already_greeted',updated_at=?
                  WHERE id=? AND status IN ('scheduled','waiting_device')""",(iso(now),old['wakeup_id']))
        db.execute("UPDATE autonomous_events SET facts_json=?,matched_json=? WHERE id=?",(json.dumps(facts[:20]),json.dumps(matches),key))
        return
    autonomy.register(db,dict(id=key,source='overnight',happened_at=iso(night['ended']),received_at=iso(now),
                     current=0<=now-night['ended']<2*3600000 and not suppress and not prior_opportunity,facts=facts[:20]),enabled)


def save_sync(db,night,p):
    call=night['id']
    counts=json.loads(night['counts'])
    incoming=p.get('counts') or {}
    require(isinstance(incoming,dict) and len(incoming)<=50)
    for kind,n in incoming.items():
        require(isinstance(kind,str) and 0<len(kind)<=40 and type(n) is int and 0<=n<=1000000)
        counts[kind]=max(n,counts.get(kind,0))
    coverage=merged_ranges(json.loads(night['coverage']),p.get('coverage',[]))
    gaps=merged_ranges(json.loads(night['gaps']),p.get('gaps',[]))
    entries=p.get('events',[])
    require(isinstance(entries,list) and len(entries)<=4096)
    for e in entries:
        require(isinstance(e,dict))
        key,at=ident(e.get('id')),stamp(e.get('at'))
        kind=e.get('kind')
        require(isinstance(kind,str) and 0<len(kind)<=40)
        segment=ident(e['clipId']) if e.get('clipId') else None
        duration=e.get('durationMs',0)
        require(type(duration) is int and (0<duration<=60000 if segment else 0<=duration<=60000))
        transcript=e.get('transcript') or ''
        require(isinstance(transcript,str) and len(transcript)<=1000)
        db.execute("""INSERT INTO night_events VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(call_id,id) DO NOTHING""",
                   (call,key,at,kind,int(e.get('uncertain') is True),transcript,segment,duration))
        if segment:
            db.execute("INSERT OR IGNORE INTO night_audio(call_id,clip_id) VALUES(?,?)",(call,segment))
    for r in db.execute("SELECT kind,COUNT(*) FROM night_events WHERE call_id=? GROUP BY kind",(call,)):
        counts[r[0]]=max(r[1],counts.get(r[0],0))
    db.execute('UPDATE night_sessions SET coverage=?,gaps=?,counts=? WHERE id=?',
               (json.dumps(coverage),json.dumps(gaps),json.dumps(counts),call))


def action(db,p,insert):
    op=p['op']
    if op in ('voice-morning','voice-morning-claimed'):
        state='pending' if op=='voice-morning' else 'claimed'
        return {'sleepEndedAt':morning_voice.report_end(db,ident(p['callId']),stamp(p['at']),state)}
    if op=='pending-summary':
        if not exists(db,'night_pending_summaries'):
            return {'pending':None}
        row=db.execute('SELECT n.id,n.started,n.ended FROM night_pending_summaries p JOIN night_sessions n ON n.id=p.call_id ORDER BY n.ended LIMIT 1').fetchone()
        return {'pending': dict(id=row[0],startedAt=row[1],endedAt=row[2]) if row else None}
    if op=='pending-transfers':
        if not exists(db,'night_audio'):
            return {'requests':[]}
        now=int(time.time()*1000)
        rows=db.execute('''SELECT a.call_id,a.clip_id FROM night_audio a JOIN night_events e
          ON e.call_id=a.call_id AND e.clip_id=a.clip_id WHERE a.requested_until>? AND e.at>? AND
          a.unavailable=0 AND a.audio IS NULL ORDER BY a.requested_until LIMIT 30''',(now,now-WEEK))
        return {'requests':[{'callId':r[0],'clipId':r[1]} for r in rows]}
    setup(db)
    if op=='end':
        autonomy.setup(db)
    db.execute("BEGIN IMMEDIATE")
    discard_old_stages(db)
    now=int(time.time()*1000)
    db.execute("""UPDATE night_audio SET audio=NULL,requested_until=0,unavailable=1 WHERE unavailable=0 AND EXISTS(
      SELECT 1 FROM night_events e WHERE e.call_id=night_audio.call_id AND e.clip_id=night_audio.clip_id AND e.at<=?)""",(now-WEEK,))
    if op=='local-pending':
        pending=[]
        for task in db.execute("SELECT * FROM night_local_collections WHERE status='pending' ORDER BY requested LIMIT 40"):
            e=event_clip(db,task['call_id'],task['clip_id'],False)
            clip=clip_metadata(e,now) if e else None
            share=retained(db,task['call_id'],task['clip_id'],task['message_id']) if task['message_id'] else None
            if share:
                clip={**json.loads(share['metadata']),'messageId':task['message_id'],'available':True}
            if not clip or not clip['available']:
                db.execute("UPDATE night_local_collections SET status='unavailable' WHERE request_id=?",(task['request_id'],))
            else:
                pending.append({'requestId':task['request_id'],'clip':clip})
        return {'requests':pending}
    if op=='local-ack':
        require(p.get('status') in ('saved','unavailable'))
        db.execute("UPDATE night_local_collections SET status=? WHERE request_id=? AND status='pending'",(p['status'],p['requestId']))
        return {'outcome':'acknowledged'}
    if op=='list':
        return {'nights':[summary(db,r) for r in db.execute("SELECT * FROM night_sessions ORDER BY started DESC LIMIT 60")]}
    if op=='begin':
        require(p['window'] in ('main','bed'))
        db.execute("INSERT OR IGNORE INTO night_sessions(id,window_tag,started) VALUES(?,?,?)",(ident(p['callId']),p['window'],stamp(p['startedAt'])))
        return {'outcome':'opened'}
    call=ident(p.get('callId'))
    night=db.execute('SELECT * FROM night_sessions WHERE id=?',(call,)).fetchone()
    require(night,'night_missing')
    if op=='summary-shown':
        db.execute('DELETE FROM night_pending_summaries WHERE call_id=?',(call,))
        return {'outcome':'acknowledged'}
    if op=='read':
        return {'night':summary(db,night,True)}
    if op=='sleep-links':
        return {'sleepIds':sleep_ids(db,call),'startedAt':night['started'],'endedAt':night['ended']}
    if op=='sync':
        save_sync(db,night,p)
        return {'deletions':[{'clipId':r[0]} for r in db.execute('SELECT clip_id FROM night_pending_removals WHERE call_id=?',(call,))],
                'requests':[{'clipId':r[0]} for r in db.execute("""SELECT clip_id FROM night_audio WHERE call_id=?
          AND requested_until>? AND unavailable=0 AND audio IS NULL LIMIT 10""",(call,now))]}
    if op=='end':
        if night['ended'] is None:
            db.execute('INSERT OR IGNORE INTO night_pending_summaries VALUES(?)',(call,))
        ended=max(night['started'],stamp(p['endedAt']))
        db.execute('UPDATE night_sessions SET ended=COALESCE(ended,?) WHERE id=?',(ended,call))
        night=db.execute('SELECT * FROM night_sessions WHERE id=?',(call,)).fetchone()
        morning(db,night,p.get('enabled') is True,now,p.get('suppress') is True,p.get('heardGreeting') is True)
        return {'outcome':'archived'}
    cid=ident(p.get('clipId'))
    row=event_clip(db,call,cid)
    require(row,'night_clip_missing')
    stored=retained(db,call,cid,p['messageId']) if p.get('messageId') else None
    if p.get('messageId'):
        require(stored,'night_clip_missing')
    if op=='delete' or op=='unavailable':
        if op=='delete':
            db.execute('INSERT OR IGNORE INTO night_pending_removals VALUES(?,?)',(call,cid))
        else:
            db.execute('DELETE FROM night_pending_removals WHERE call_id=? AND clip_id=?',(call,cid))
        db.execute("UPDATE night_audio SET unavailable=1,audio=NULL,requested_until=0 WHERE call_id=? AND clip_id=?",(call,cid))
        return {'outcome':'removed'}
    if op=='share' and p.get('requestId'):
        replay=db.execute('''SELECT s.*,m.window_tag,m.role FROM night_shares s JOIN messages m ON m.id=s.message_id
            WHERE request_id=?''',(p['requestId'],)).fetchone()
        if replay:
            require(replay['call_id']==call and replay['clip_id']==cid and replay['role']==p.get('role')
                    and replay['window_tag']==(p.get('window') or night['window_tag'])
                    and json.loads(replay['metadata']).get('title','')==(p.get('title') or ''),'night_conflict')
            require(replay['audio'],'night_clip_missing')
            return {'outcome':'shared','messageId':replay['message_id']}
    require(stored or (not row['unavailable'] and row['at']+WEEK>now),'night_clip_missing')
    clip=clip_metadata(row,now)
    if op=='local-collect':
        rid=ident(p['requestId'])
        db.execute("INSERT OR IGNORE INTO night_local_collections VALUES(?,?,?,?,'pending',?)",(rid,call,cid,p.get('messageId'),now))
        task=db.execute("SELECT * FROM night_local_collections WHERE request_id=?",(rid,)).fetchone()
        require(task['call_id']==call and task['clip_id']==cid,'night_conflict')
        return {'outcome':task['status'],'requestId':rid}
    if op=='request':
        if not row['audio']:
            db.execute("UPDATE night_audio SET requested_until=? WHERE call_id=? AND clip_id=?",(now+20*60000,call,cid))
        return {'available':bool(row['audio'] or stored)}
    if op=='upload':
        require(row['requested_until']>=now or row['audio'],'night_not_requested')
        raw=base64.b64decode(p['audio'],validate=True)
        require(abs(row['duration']-p['durationMs'])<=250,'night_clip_mismatch')
        if row['audio']:
            require(row['audio']==raw,'night_conflict')
        db.execute("UPDATE night_audio SET audio=?,waveform=?,requested_until=0 WHERE call_id=? AND clip_id=?",
                   (raw,json.dumps(p['waveform']),call,cid))
        return {'outcome':'available'}
    raw=stored['audio'] if stored else row['audio']
    require(raw,'night_audio_local')
    if stored:
        clip=json.loads(stored['metadata'])
    if op=='inspect':
        # Pure feature extraction only. The telephone inspection wrapper may ingest training samples.
        from voiceLearning.acoustic import analyze
        observations={}
        if clip['kind'] in ('speech','conversation','cry') and 32044<=len(raw)<=640044:
            measured=analyze(raw,clip['transcript'])
            features=measured['features']
            observations['rms']=features['volume']
            if measured['usable']:
                observations.update({k:features[k] for k in ('pitch','pitch_spread','internal_pause','speech_rate') if k in features})
        return {'clip':clip,'acoustics':observations}
    if op=='audio':
        return {'audio':base64.b64encode(raw).decode(),'clip':clip}
    require(op=='share' and p.get('role') in ('user','assistant'))
    title=p.get('title') or ''
    require(isinstance(title,str) and len(title)<=120 and isinstance(p.get('requestId'),str) and 0<len(p['requestId'])<=280)
    target=p.get('window') or night['window_tag']
    require(target in ('main','bed'))
    msg=insert(db,dict(window_tag=target,message_type='night_pickup',memory_candidate=False),p['role'],title or '昨夜拾音')
    metadata={**clip,'available':True,'title':title}
    db.execute("INSERT INTO night_shares VALUES(?,?,?,?,?,?)",(msg['id'],call,cid,p['requestId'],raw,json.dumps(metadata)))
    return {'outcome':'shared','messageId':msg['id']}

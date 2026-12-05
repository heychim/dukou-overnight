"""Call receipts share message authority. Never store whole-call audio or unplayed text as history."""
import json
from datetime import datetime, timezone


def exists(db):
    return bool(db.execute("SELECT 1 FROM sqlite_master WHERE name='phone_calls'").fetchone())


def schema(db):
    from voiceLearning.storage import schema as learning_schema
    learning_schema(db)
    db.executescript('''
    CREATE TABLE IF NOT EXISTS phone_calls(id TEXT PRIMARY KEY,window_tag TEXT NOT NULL,direction TEXT NOT NULL,intent TEXT NOT NULL,state TEXT NOT NULL,created_at TEXT NOT NULL,connected_at TEXT,ended_at TEXT,generation INTEGER NOT NULL DEFAULT 0,record_message_id INTEGER);
    CREATE TABLE IF NOT EXISTS phone_overnight (
      call_id TEXT PRIMARY KEY,phase TEXT NOT NULL,started_at TEXT NOT NULL,watch_at TEXT,epoch INTEGER NOT NULL DEFAULT 0,
      comfort INTEGER NOT NULL DEFAULT 0,keyword TEXT NOT NULL DEFAULT '',muted INTEGER NOT NULL DEFAULT 0,
      settings TEXT NOT NULL,last_contact TEXT,ack_at TEXT,ack_seq INTEGER NOT NULL DEFAULT 0,last_comfort TEXT,archive_pending INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS phone_night_wakes (
      call_id TEXT NOT NULL,wake_id TEXT NOT NULL,epoch INTEGER NOT NULL,digest TEXT NOT NULL,
      PRIMARY KEY(call_id,wake_id));
    CREATE TRIGGER IF NOT EXISTS phone_night_removed AFTER DELETE ON phone_calls BEGIN
      DELETE FROM phone_overnight WHERE call_id=OLD.id;
      DELETE FROM phone_night_wakes WHERE call_id=OLD.id;
    END;
    CREATE TABLE IF NOT EXISTS phone_attempts(intent TEXT PRIMARY KEY,count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS phone_body_sounds(call_id TEXT NOT NULL,event_id TEXT NOT NULL,at_ms INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(call_id,event_id));
    CREATE TRIGGER IF NOT EXISTS phone_sounds_removed AFTER DELETE ON phone_calls BEGIN
      DELETE FROM phone_body_sounds WHERE call_id=OLD.id;
    END;
    CREATE TABLE IF NOT EXISTS phone_lines(call_id TEXT NOT NULL,id TEXT NOT NULL,role TEXT NOT NULL,text TEXT NOT NULL,start_ms INTEGER NOT NULL,end_ms INTEGER NOT NULL,score TEXT NOT NULL,message_id INTEGER NOT NULL,description TEXT NOT NULL DEFAULT '',PRIMARY KEY(call_id,id));
    CREATE TABLE IF NOT EXISTS phone_pending(call_id TEXT NOT NULL,generation INTEGER NOT NULL,id TEXT NOT NULL,text TEXT NOT NULL,ends TEXT NOT NULL,duration_ms INTEGER NOT NULL,played_ms INTEGER NOT NULL DEFAULT 0,saved_chars INTEGER NOT NULL DEFAULT 0,score TEXT NOT NULL,PRIMARY KEY(call_id,id));
    CREATE TRIGGER IF NOT EXISTS phone_source_deleted AFTER UPDATE OF lifecycle_status ON messages WHEN NEW.lifecycle_status='deleted' BEGIN
      INSERT OR IGNORE INTO voice_learning_removed SELECT 'source','call:'||id FROM phone_calls WHERE record_message_id=NEW.id OR id IN(SELECT call_id FROM phone_lines WHERE message_id=NEW.id);
      DELETE FROM voice_learning_models WHERE EXISTS(SELECT 1 FROM voice_learning_samples s JOIN json_each(voice_learning_models.payload,'$.sampleVersions') m ON m.key=s.id WHERE s.source_id IN(SELECT id FROM voice_learning_removed WHERE kind='source'));
      DELETE FROM voice_learning_samples WHERE source_id IN(SELECT id FROM voice_learning_removed WHERE kind='source');
      DELETE FROM phone_lines WHERE message_id=NEW.id;
      DELETE FROM phone_pending WHERE call_id IN(SELECT id FROM phone_calls WHERE record_message_id=NEW.id);
      DELETE FROM phone_lines WHERE call_id IN(SELECT id FROM phone_calls WHERE record_message_id=NEW.id);
      DELETE FROM phone_calls WHERE record_message_id=NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS phone_source_removed BEFORE DELETE ON messages BEGIN
      INSERT OR IGNORE INTO voice_learning_removed SELECT 'source','call:'||id FROM phone_calls WHERE record_message_id=OLD.id OR id IN(SELECT call_id FROM phone_lines WHERE message_id=OLD.id);
      DELETE FROM voice_learning_models WHERE EXISTS(SELECT 1 FROM voice_learning_samples s JOIN json_each(voice_learning_models.payload,'$.sampleVersions') m ON m.key=s.id WHERE s.source_id IN(SELECT id FROM voice_learning_removed WHERE kind='source'));
      DELETE FROM voice_learning_samples WHERE source_id IN(SELECT id FROM voice_learning_removed WHERE kind='source');
      DELETE FROM phone_lines WHERE message_id=OLD.id;
      DELETE FROM phone_pending WHERE call_id IN(SELECT id FROM phone_calls WHERE record_message_id=OLD.id);
      DELETE FROM phone_calls WHERE record_message_id=OLD.id;
    END;
    ''')


def snapshot(db, id):
    row=db.execute('SELECT * FROM phone_calls WHERE id=?',(id,)).fetchone()
    if not row:raise ValueError('phone_missing')
    sounds = [json.loads(r[0]) for r in db.execute('SELECT payload FROM phone_body_sounds WHERE call_id=? ORDER BY at_ms,event_id',(id,))] if row['window_tag']=='bed' else []
    night = db.execute('SELECT * FROM phone_overnight WHERE call_id=?',(id,)).fetchone()
    extra = {'overnight':{'phase':night['phase'],'startedAt':night['started_at'],'watchAt':night['watch_at'],
                          'epoch':night['epoch'],'comfort':bool(night['comfort']),'keyword':night['keyword'],
                          'watchReason':night['watch_reason']},
             'muted':bool(night['muted'])} if night else {}
    return {**dict(row),**extra,'bodySounds':sounds,'lines':[dict(r,score=json.loads(r['score'])) for r in db.execute('SELECT l.*,m.created_at FROM phone_lines l JOIN messages m ON m.id=l.message_id WHERE l.call_id=? ORDER BY l.message_id,l.rowid',(id,))]}


def project(db,value):
    if not exists(db):return value
    if isinstance(value,list):return [project(db,v) for v in value]
    if not isinstance(value,dict):return value
    result={k:project(db,v) for k,v in value.items()}
    if value.get('id') and 'content' in value:
        if value.get('role')=='user':
            line=db.execute("SELECT description FROM phone_lines WHERE message_id=? AND role='user'",(value['id'],)).fetchone()
            if line and line['description']:result['sound_observation']=line['description']
        row=db.execute('SELECT id,state,connected_at,ended_at FROM phone_calls WHERE record_message_id=?',(value['id'],)).fetchone()
        if row:
            duration=max(0,round((datetime.fromisoformat(row['ended_at'])-datetime.fromisoformat(row['connected_at'])).total_seconds()*1000)) if row['connected_at'] and row['ended_at'] else 0
            result['call']={'id':row['id'],'state':row['state'],'durationMs':duration,'connected':bool(row['connected_at'])}
    return result


def action(db,p,*,insert,enqueue,invalidate,refresh,now):
    op=p['op']
    if op in ('list','get') and not exists(db):return {'calls':[]} if op=='list' else None
    schema(db);db.execute('BEGIN IMMEDIATE')
    # Check and migrate under the writer lock, including concurrent first requests on an old DB.
    # Original heard receipts stay unchanged; new chunks identify their spoken turn.
    for table, column, definition in [('phone_lines','turn_id',"TEXT NOT NULL DEFAULT ''"),
                                      ('phone_pending','turn_id',"TEXT NOT NULL DEFAULT ''"),
                                      ('phone_overnight','watch_reason',"TEXT NOT NULL DEFAULT 'quiet'")]:
        if column not in {r[1] for r in db.execute('PRAGMA table_info('+table+')')}:
            db.execute('ALTER TABLE '+table+' ADD COLUMN '+column+' '+definition)
    if 'description' not in {r[1] for r in db.execute('PRAGMA table_info(phone_lines)')}:
        db.execute("ALTER TABLE phone_lines ADD COLUMN description TEXT NOT NULL DEFAULT ''")
    def record(id,window):
        row=insert(db,{'window_tag':window,'memory_candidate':False,'excluded_from_context':True,'read_by_user':False},'assistant','通话记录')
        db.execute('UPDATE phone_calls SET record_message_id=? WHERE id=?',(row['id'],id))
    def line(call,id,role,text,start,end,score,description='',turn_id=''):
        old=db.execute('SELECT * FROM phone_lines WHERE call_id=? AND id=?',(call['id'],id)).fetchone()
        if old:
            if old['text']!=text:raise ValueError('phone_conflict')
            return dict(old)
        row=insert(db,{'window_tag':call['window_tag'],'read_by_user':True,'read_by_assistant':True},role,text)
        db.execute('INSERT INTO phone_lines(call_id,id,role,text,start_ms,end_ms,score,message_id,description,turn_id) VALUES(?,?,?,?,?,?,?,?,?,?)',(call['id'],id,role,text,start,end,json.dumps(score),row['id'],description,turn_id))
        enqueue(db,call['window_tag'],[row],p.get('canonical_sync_required'));refresh(db,call['window_tag'])
        return dict(row)
    if op=='list':
        return {'calls':[snapshot(db,r['id']) for r in db.execute('SELECT id FROM phone_calls ORDER BY created_at DESC LIMIT 100')]}
    if op=='recover':
        retained = None
        for r in db.execute("SELECT id,window_tag,state FROM phone_calls WHERE state IN ('ringing','active')").fetchall():
            night = db.execute('SELECT * FROM phone_overnight WHERE call_id=?',(r['id'],)).fetchone()
            if r['state']=='active' and night:
                if night['phase']!='watch':
                    db.execute("UPDATE phone_overnight SET phase='watch',epoch=epoch+1,watch_at=?,watch_reason='connection' WHERE call_id=?",(now(),r['id']))
                db.execute('UPDATE phone_calls SET generation=generation+1 WHERE id=?',(r['id'],))
                retained={'call':snapshot(db,r['id']),'settings':json.loads(night['settings']),'lastContact':night['last_contact']}
                continue
            db.execute("UPDATE phone_calls SET state='interrupted',ended_at=? WHERE id=?",(now(),r['id']))
            record(r['id'],r['window_tag'])
        db.execute('DELETE FROM phone_pending')
        archives=[dict(r) for r in db.execute('SELECT c.id,c.ended_at,c.state FROM phone_calls c JOIN phone_overnight n ON c.id=n.call_id WHERE n.archive_pending=1')]
        return {'outcome':'recovered','retained':retained,'archives':archives}
    if op=='create':
        old=db.execute('SELECT * FROM phone_calls WHERE id=?',(p['id'],)).fetchone()
        if old:
            if old['window_tag']!=p['window'] or old['direction']!=p['direction'] or old['intent']!=p['intent']:raise ValueError('phone_conflict')
            return snapshot(db,p['id'])
        if p['window'] not in ('main','bed') or p['direction'] not in ('incoming','outgoing'):raise ValueError('phone_invalid')
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='chat_rest'").fetchone() and db.execute("SELECT 1 FROM chat_rest").fetchone():
            raise ValueError('phone_sleeping')
        if db.execute("SELECT 1 FROM phone_calls WHERE state IN ('ringing','active')").fetchone():raise ValueError('phone_busy')
        # Caller owns intent identity; the model cannot invent or reset it.
        db.execute('INSERT OR IGNORE INTO phone_attempts VALUES(?,0)',(p['intent'],))
        if db.execute('SELECT count FROM phone_attempts WHERE intent=?',(p['intent'],)).fetchone()[0]>=15:raise ValueError('phone_attempt_limit')
        db.execute('UPDATE phone_attempts SET count=count+1 WHERE intent=?',(p['intent'],))
        db.execute('INSERT INTO phone_calls(id,window_tag,direction,intent,state,created_at) VALUES(?,?,?,?,?,?)',(p['id'],p['window'],p['direction'],p['intent'],'ringing',now()))
        if p.get('overnight') is not None:
            prefs=p['overnight']
            db.execute("INSERT INTO phone_overnight(call_id,phase,started_at,comfort,keyword,settings) VALUES(?,'conversation',?,?,?,?)",
                       (p['id'],now(),bool(prefs.get('comfort')),prefs.get('keyword',''),json.dumps(p['settings'])))
        return snapshot(db,p['id'])
    call=snapshot(db,p['id'])
    if p.get('window') and p['window']!=call['window_tag']:raise ValueError('phone_missing')
    if op=='get':return call
    if op=='nightArchived':
        db.execute('UPDATE phone_overnight SET archive_pending=0 WHERE call_id=?',(p['id'],))
        return {'outcome':'archived'}
    if op=='nightSettings':
        if call['state']!='active':raise ValueError('phone_closed')
        prefs=p['preferences']
        previous=call.get('overnight') or {}
        db.execute('''INSERT INTO phone_overnight(call_id,phase,started_at,comfort,keyword,settings) VALUES(?,'conversation',?,?,?,?)
          ON CONFLICT(call_id) DO UPDATE SET comfort=excluded.comfort,keyword=excluded.keyword''',
          (p['id'],now(),prefs.get('comfort',previous.get('comfort',False)),prefs.get('keyword',previous.get('keyword','')),json.dumps(p['settings'])))
        return snapshot(db,p['id'])
    if op.startswith('night'):
        night=db.execute('SELECT * FROM phone_overnight WHERE call_id=?',(p['id'],)).fetchone()
        if not night or call['state']!='active':raise ValueError('phone_closed')
        if op=='nightWatch':
            if night['phase']!='watch':
                reason=p.get('reason','quiet')
                if reason not in ('quiet','connection'):raise ValueError('phone_invalid')
                db.execute("UPDATE phone_overnight SET phase='watch',epoch=epoch+1,watch_at=?,watch_reason=? WHERE call_id=?",(p['at'],reason,p['id']))
                db.execute('UPDATE phone_calls SET generation=generation+1 WHERE id=?',(p['id'],))
                db.execute('DELETE FROM phone_pending WHERE call_id=?',(p['id'],))
        elif op=='nightReconnect':
            if night['phase']!='watch' or night['watch_reason']!='connection':raise ValueError('phone_stale')
            db.execute("UPDATE phone_overnight SET phase='conversation',epoch=epoch+1 WHERE call_id=?",(p['id'],))
        elif op=='nightLease':
            db.execute('UPDATE phone_overnight SET last_contact=? WHERE call_id=?',(p['at'],p['id']))
            return {'outcome':'renewed'}
        elif op=='nightMute':
            db.execute('UPDATE phone_overnight SET muted=? WHERE call_id=?',(p['muted'],p['id']))
        elif op=='nightMorningQuiet':
            from nightRecords import morning_voice
            morning_voice.set_state(db,p['id'],'claimed','silent')
        elif op=='nightCheck' or op=='nightResume':
            receipt=db.execute('SELECT digest FROM phone_night_wakes WHERE call_id=? AND wake_id=?',(p['id'],p['wakeId'])).fetchone()
            if receipt:
                if receipt['digest']!=p['digest']:raise ValueError('phone_conflict')
                return {'outcome':'replayed','call':call}
            if night['phase']!='watch' or night['epoch']!=p['epoch'] or night['muted']:raise ValueError('phone_stale')
            if p['kind']=='comfort' and (not night['comfort'] or (night['last_comfort'] and night['last_comfort']>p['cooldownBefore'])):
                raise ValueError('phone_comfort_disabled')
            sleep_end = None
            if p['kind']=='morning':
                from nightRecords import morning_voice
                sleep_end = morning_voice.report_end(db,p['id'],round(datetime.fromisoformat(p['at'].replace('Z','+00:00')).timestamp()*1000),'pending')
                if sleep_end is None:raise ValueError('phone_morning_unavailable')
                if op=='nightResume' and (sleep_end!=p.get('expectedSleepEnd') or not morning_voice.set_state(db,p['id'],'pending','claimed')):
                    raise ValueError('phone_morning_unavailable')
            if op=='nightCheck':return {'outcome':'ready','lastWakeAt':night['ack_at'],'lastSeq':night['ack_seq'],'sleepEndedAt':sleep_end}
            if p['kind']=='speech':
                line(call,'wake-'+p['wakeId'],'user',p['text'],p['atMs'],p['atMs'],[])
            db.execute('INSERT INTO phone_night_wakes VALUES(?,?,?,?)',(p['id'],p['wakeId'],p['epoch'],p['digest']))
            db.execute("UPDATE phone_overnight SET phase='conversation',epoch=epoch+1,last_comfort=CASE WHEN ?='comfort' THEN ? ELSE last_comfort END WHERE call_id=?",
                       (p['kind'],p['at'],p['id']))
        elif op=='nightAck':
            db.execute("UPDATE phone_overnight SET ack_at=?,ack_seq=MAX(ack_seq,?) WHERE call_id=? AND epoch=?",(p['at'],p.get('through',0),p['id'],p['epoch']))
        else:raise ValueError('phone_invalid')
        return snapshot(db,p['id'])
    if op=='bodySounds':
        if call['state']!='active' or call['window_tag']!='bed':raise ValueError('phone_closed')
        saved=[]
        for event in p['events']:
            if event['callId']!=call['id'] or event['windowTag']!='bed':raise ValueError('phone_invalid')
            inserted=db.execute('INSERT INTO phone_body_sounds VALUES(?,?,?,?) ON CONFLICT(call_id,event_id) DO NOTHING',
                (call['id'],event['eventId'],event['at'],json.dumps(event))).rowcount
            if inserted:saved.append(event)
        return {'events':saved}
    if op=='delete':
        if call['state'] in ('ringing','active'):raise ValueError('phone_busy')
        ids=[r['message_id'] for r in call['lines']]+([call['record_message_id']] if call['record_message_id'] else [])
        for id in ids:db.execute("UPDATE messages SET lifecycle_status='deleted',excluded_from_context=1,deleted_at=?,updated_at=? WHERE id=?",(now(),now(),id))
        invalidate(db,call['window_tag'],ids);refresh(db,call['window_tag'])
        db.execute('DELETE FROM phone_pending WHERE call_id=?',(call['id'],));db.execute('DELETE FROM phone_calls WHERE id=?',(call['id'],));return {'outcome':'deleted'}
    if op=='connect':
        if call['state']=='active':return call
        if call['state']!='ringing':raise ValueError('phone_closed')
        db.execute("UPDATE phone_calls SET state='active',connected_at=? WHERE id=?",(now(),call['id']))
        db.execute('UPDATE phone_overnight SET started_at=? WHERE call_id=?',(now(),call['id']))
    elif op=='end':
        if call['state'] not in ('ringing','active'):return call
        if p['state'] not in ('ended','declined','missed','interrupted'):raise ValueError('phone_invalid')
        db.execute('UPDATE phone_calls SET state=?,ended_at=? WHERE id=?',(p['state'],p.get('endedAt') or now(),call['id']))
        db.execute('DELETE FROM phone_pending WHERE call_id=?',(call['id'],))
        record(call['id'],call['window_tag'])
        if call['connected_at']:
            db.execute('UPDATE phone_overnight SET archive_pending=1 WHERE call_id=?',(call['id'],))
    elif op=='interrupt':
        if call['state']!='active':raise ValueError('phone_closed')
        db.execute('UPDATE phone_calls SET generation=generation+1 WHERE id=?',(call['id'],))
        db.execute('DELETE FROM phone_pending WHERE call_id=?',(call['id'],))
    elif op=='user':
        if call['state']!='active':raise ValueError('phone_closed')
        if not isinstance(p['text'],str) or not p['text'].strip() or len(p['text'])>12000:raise ValueError('phone_invalid')
        old=db.execute('SELECT text FROM phone_lines WHERE call_id=? AND id=?',(call['id'],p['segment'])).fetchone()
        if old:
            if old['text']!=p['text']:raise ValueError('phone_conflict')
            return {'outcome':'replayed'}
        line(call,p['segment'],'user',p['text'],p['start'],p['end'],p.get('score',[]),p.get('description',''))
        return {'outcome':'saved'}
    elif op=='stage':
        if call['state']!='active' or p['generation']!=call['generation']:raise ValueError('phone_stale')
        db.execute('INSERT INTO phone_pending(call_id,generation,id,text,ends,duration_ms,score,turn_id) VALUES(?,?,?,?,?,?,?,?)',(call['id'],p['generation'],p['segment'],p['text'],json.dumps(p['ends']),p['duration'],json.dumps(p.get('score',[])),p.get('turnId','')))
    elif op=='played':
        pending=db.execute('SELECT * FROM phone_pending WHERE call_id=? AND id=?',(call['id'],p['segment'])).fetchone()
        if not pending or pending['generation']!=call['generation'] or call['state']!='active':return {'outcome':'stale'}
        ms=p['ms']
        if type(ms) not in (int,float) or ms<0 or ms>pending['duration_ms']+30:raise ValueError('phone_invalid')
        if ms<=pending['played_ms']:return {'outcome':'replayed'}
        ends=json.loads(pending['ends']);count=sum(t<=ms for t in ends)
        if count>pending['saved_chars']:
            suffix=pending['text'][pending['saved_chars']:count]
            if suffix.strip():line(call,p['segment']+':'+str(count),'assistant',suffix,p['at']-ms+ends[pending['saved_chars']],p['at'],[dict(v,at=p['at']-ms+v['at']) for v in json.loads(pending['score']) if pending['played_ms']<v['at']<=ms],turn_id=pending['turn_id'])
        db.execute('UPDATE phone_pending SET played_ms=?,saved_chars=? WHERE call_id=? AND id=?',(ms,count,call['id'],p['segment']))
        return {'outcome':'saved'}
    else:raise ValueError('phone_invalid')
    return snapshot(db,call['id'])

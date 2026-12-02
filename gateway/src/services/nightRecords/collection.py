import hashlib
import time
import json
from datetime import datetime, timezone
from .storage import clip_metadata, event_clip, retained, exists


def pickup_snapshot(db, call, cid, message_id=None):
    row = event_clip(db,call,cid) if exists(db,'night_events') else None
    if not row:
        raise ValueError('keepsake_source_unavailable')
    source = retained(db,call,cid,message_id) if message_id else None
    clip = clip_metadata(row,int(time.time()*1000))
    if source:
        clip=json.loads(source['metadata'])
        clip['messageId']=message_id
    elif message_id or not clip['available'] or not row['audio']:
        raise ValueError('keepsake_source_unavailable')
    key='pickup-'+hashlib.sha256((call+'/'+cid).encode()).hexdigest()
    voice=dict(id=key,window=row['window_tag'],durationMs=clip['durationMs'],waveform=clip['waveform'],pickup=clip)
    return dict(id=key,backendId=message_id,role='assistant',content=clip.get('title') or '昨夜拾音',
                createdAt=datetime.fromtimestamp(clip['at']/1000,timezone.utc).isoformat(),
                windowTag=row['window_tag'],voice=voice,attachments=[])


def copy_audio(db,voice):
    clip=voice['pickup']
    source=retained(db,clip['callId'],clip['clipId'],clip['messageId']) if clip.get('messageId') else None
    if source:
        return source['audio']
    row=event_clip(db,clip['callId'],clip['clipId'])
    if not row or not clip_metadata(row,int(time.time()*1000))['available'] or not row['audio']:
        raise ValueError('keepsake_source_unavailable')
    return row['audio']

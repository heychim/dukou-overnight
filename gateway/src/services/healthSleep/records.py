"""Only Health Connect sleep sessions accept upstream revisions."""
import json
from datetime import datetime


def revision(value):
    stamp = (value or {}).get("modified_at")
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() if stamp else 0


def update_sleep(db, record, now):
    if record["type"] != "SleepSessionRecord" or record["source"] != "health_connect":
        return False
    old = db.execute("SELECT * FROM health_samples WHERE record_id=? AND type='SleepSessionRecord' AND source='health_connect'",
                     (record["record_id"],)).fetchone()
    if not old:
        return False
    value = record.get("value_json") or {}
    if revision(value) < revision(json.loads(old["value_json"] or "{}")):
        return False
    fields = (record["start_time"], record.get("end_time"), record.get("value_num"), json.dumps(value, ensure_ascii=False))
    if fields == tuple(old[key] for key in ("start_time", "end_time", "value_num", "value_json")):
        return False
    db.execute("UPDATE health_samples SET start_time=?,end_time=?,value_num=?,value_json=?,synced_at=? WHERE id=?",
               (*fields, now, old["id"]))
    return True


def read_linked(db,payload):
    ids=payload['record_ids']
    records=[]
    for i in range(0,len(ids),400):
        chunk=ids[i:i+400]
        marks=','.join('?' for _ in chunk)
        for row in db.execute(f'''SELECT record_id,start_time,end_time,value_num,value_json FROM health_samples
            WHERE record_id IN ({marks}) AND type='SleepSessionRecord' AND source='health_connect'
            AND start_time<? AND end_time>?''', [*chunk,payload['to'],payload['from']]):
            data=dict(row)
            data['value_json']={'stages':(json.loads(data['value_json'] or '{}')).get('stages',[])}
            records.append(data)
    return {'records':sorted(records,key=lambda r:r['start_time'])}

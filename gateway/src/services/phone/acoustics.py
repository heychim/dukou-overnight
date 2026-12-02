"""Same captured audio, conservative baseline clues; no emotion facts or second STT."""
import base64
import statistics
import json
import struct
import math
from voiceLearning.acoustic import analyze
from voiceLearning.training import predict
from voiceLearning.storage import action as learning_action, schema, accepted, labels


def describe(db, measured, source):
    if not measured['usable']:
        return ''
    features = measured['features']
    history = [json.loads(row[0]) for row in db.execute(
        "SELECT features FROM voice_learning_samples WHERE source_kind=? "
        "AND COALESCE(json_extract(annotation,'$.transcriptError'),0)=0 "
        "ORDER BY recorded_at DESC LIMIT 40", (source,))]
    def difference(key, floor):
        values = [h[key] for h in history if key in h]
        if len(values) < 5 or key not in features:
            return 0
        center = statistics.median(values)
        mad = statistics.median(abs(v-center) for v in values)
        delta = features[key] - center
        return delta if abs(delta) > max(3*mad, abs(center)*.35, floor) else 0

    phrases = []
    volume = difference('volume', .012)
    if volume:
        phrases.append('声音比平时轻' if volume < 0 else '声音比平时响')
    rate = difference('speech_rate', .8)
    if rate:
        phrases.append('说得比平时慢' if rate < 0 else '说得比平时快')
    elif 'speech_rate' in features and sum('speech_rate' in h for h in history) < 5:
        phrases.append(f"每秒大约说{round(features['speech_rate'])}个字")
    if difference('pitch_spread', 5) > 0 or features['pitch_spread'] > .12 * features['pitch']:
        phrases.append('音高起伏明显')
    if features.get('internal_pause'):
        phrases.append('中间有停顿')
    model = accepted(db)
    if model:
        taxonomy = {l['id']:l['name'] for l in labels(db) if l['active']}
        predicted = [taxonomy[i] for i in predict(model['parameters'], features) if i in taxonomy]
        if predicted:
            phrases = phrases[:2] + ['听起来可能带有' + '、'.join(predicted[:2]) + '的语气']
    return '，'.join(phrases[:3]) + '。' if phrases else ''


def inspect(db,p):
    audio=base64.b64decode(p['audio'],validate=True)
    measured=analyze(audio, p['text'])
    schema(db)
    description = ''
    if measured['usable'] and p.get('clean') is True:
        description = describe(db, measured, p['source'])
        learning_action(db,{'op':'ingest','speaker':'user','window':p['window'],'source':p['source'],'sourceId':p['sourceId'],'segmentId':p['segmentId'],'recordedAt':p['recordedAt'],'audio':p['audio'],'transcript':p['text'][:2000],'overlap':False,'noisy':False}, measured=measured)
    pcm=struct.unpack('<'+'h'*((len(audio)-44)//2),audio[44:])
    score=[{'at':min(i+3200,len(pcm))/16,'volume':math.sqrt(sum((n/32768)**2 for n in pcm[i:i+3200])/len(pcm[i:i+3200]))} for i in range(0,len(pcm),3200)]
    return {'score':score,'cues':[description] if description else [],'features':measured['features'],'usable':measured['usable']}

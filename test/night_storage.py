"""Run with python3 -B test/night_storage.py. All records live in RAM."""
import base64
import io
import sqlite3
import sys
import time
import unittest
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'gateway/src/services'))
from nightRecords import collection, storage


class NightRecordsTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("""CREATE TABLE messages (
            id INTEGER PRIMARY KEY, role TEXT, window_tag TEXT, lifecycle_status TEXT)""")
        self.start = int(time.time()*1000) - 8*3600000
        self.end = self.start + 8*3600000
        self.action('begin', window='main', startedAt=self.start)

    def action(self, op, **kwargs):
        def insert(db, meta, role, title):
            row = db.execute("INSERT INTO messages VALUES(NULL, ?, ?, 'active')", (role,meta['window_tag']))
            return {'id': row.lastrowid}
        with self.db:
            return storage.action(self.db, dict(op=op, callId='demo-night', **kwargs), insert)

    def test_once_and_delayed_health(self):
        self.action('end', endedAt=self.end)
        self.assertEqual(self.action('pending-summary')['pending']['id'], 'demo-night')
        self.action('summary-shown')
        self.action('end', endedAt=self.end)
        self.assertIsNone(self.action('pending-summary')['pending'])
        with self.db:
            storage.attach_health(self.db, {'record_id':'synthetic-sleep', 'start_time':self.start+60000, 'end_time':self.end-60000})
        self.assertEqual(self.action('read')['night']['sleepIds'], ['synthetic-sleep'])

    def test_audio_ownership(self):
        event = {'id':'event','kind':'rustle','at':self.start+60000,'clipId':'tone','durationMs':500}
        self.action('sync', events=[event])
        data = io.BytesIO()
        with wave.open(data,'wb') as audio:
            audio.setparams((1,2,16000,0,'NONE',''))
            audio.writeframes(bytes(16000))
        payload = data.getvalue()
        args = {'clipId':'tone'}
        self.action('request', **args)
        self.action('upload', **args, durationMs=500, waveform=[], audio=base64.b64encode(payload).decode())
        snapshot = collection.pickup_snapshot(self.db, 'demo-night', 'tone')
        favorite = collection.copy_audio(self.db, snapshot['voice'])
        share = dict(**args, requestId='example-share',role='user')
        msg = self.action('share', **share)['messageId']
        self.assertEqual(self.action('share', **share)['messageId'], msg)
        self.action('delete', **args)
        self.assertFalse(self.action('read')['night']['events'][0]['clip']['available'])
        self.assertEqual(favorite,payload)
        self.assertEqual(base64.b64decode(self.action('audio', **args,messageId=msg)['audio']),payload)
        with self.db:
            self.db.execute("UPDATE messages SET lifecycle_status='deleted' WHERE id=?", (msg,))
        self.assertIsNone(self.db.execute("SELECT audio FROM night_shares WHERE message_id=?", (msg,)).fetchone()[0])


if __name__ == '__main__':
    unittest.main()

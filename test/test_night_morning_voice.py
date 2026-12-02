"""Exercise watch-report admission with a private in-memory database."""
import sqlite3
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'gateway/src/services'))
from autonomousEvents import storage as events
from nightRecords import morning_voice, storage as nights

HOUR = 3600000
NOW = nights.stamp('2026-01-02T00:15:00Z')


class MorningVoiceTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute('CREATE TABLE messages (id INTEGER PRIMARY KEY,lifecycle_status TEXT)')
        self.db.execute('''CREATE TABLE self_wakeups (id TEXT PRIMARY KEY,window_tag TEXT,client_msg_id TEXT,
            message TEXT,wake_at TEXT,status TEXT,created_at TEXT,updated_at TEXT,error_type TEXT)''')
        with self.db:
            nights.action(self.db, dict(op='begin', callId='night', window='main', startedAt=NOW-6*HOUR), None)
        self.record = dict(record_id='watch', start_time=nights.iso(NOW-5*HOUR), end_time=nights.iso(NOW-HOUR//4))

    def sync(self, records, at=NOW, enabled=True, readable=True):
        with self.db:
            events.action(self.db, dict(op='observe-sleep', readable=readable, enabled=enabled,
                observed_at=nights.iso(at), now=nights.iso(at), sessions=records))

    def offer(self, at=NOW):
        return nights.action(self.db, dict(op='voice-morning', callId='night', at=at), None)['sleepEndedAt']

    def test_first_sync_is_a_baseline(self):
        self.sync([self.record]); self.sync([self.record])
        self.assertIsNone(self.offer())

    def test_outdated_or_unrelated_reports_do_not_wake(self):
        self.sync([], NOW-9*HOUR)
        self.sync([dict(self.record, end_time=nights.iso(NOW-2*HOUR)),
                   dict(self.record, record_id='earlier',start_time=nights.iso(NOW-8*HOUR),end_time=nights.iso(NOW-7*HOUR))])
        self.assertIsNone(self.offer())

    def test_latest_overlapping_revision_remains_bounded_and_can_be_revoked(self):
        self.sync([], NOW-7*HOUR)
        newer = dict(self.record,record_id='other',end_time=nights.iso(NOW-1000))
        self.sync([newer,self.record])
        self.assertEqual(self.offer(), NOW-1000)
        self.assertIsNone(self.offer(NOW+2*HOUR))
        self.sync([],NOW+2000,readable=False)
        self.sync([newer],NOW+3000)
        self.assertIsNone(self.offer())

    def test_disabling_autonomy_on_arrival_cannot_backfill_a_greeting(self):
        self.sync([], NOW-7*HOUR)
        self.sync([self.record],enabled=False)
        self.sync([self.record])
        self.assertIsNone(self.offer())

    def test_revoking_or_correcting_a_claim_cannot_restore_its_old_playback(self):
        self.sync([], NOW-7*HOUR)
        self.sync([self.record])
        with self.db:
            self.assertTrue(morning_voice.set_state(self.db,'night','pending','claimed'))
        def claimed():
            return nights.action(self.db,dict(op='voice-morning-claimed',callId='night',at=NOW),None)['sleepEndedAt']
        self.assertEqual(claimed(),nights.stamp(self.record['end_time']))
        self.sync([self.record])
        self.assertIsNotNone(claimed())
        self.sync([dict(self.record,end_time=nights.iso(NOW-1000))])
        self.assertIsNone(claimed())
        self.sync([],NOW+1000,readable=False)
        self.sync([self.record],NOW+2000)
        self.assertIsNone(claimed())
        self.assertIsNone(self.offer())


if __name__ == '__main__':
    unittest.main()

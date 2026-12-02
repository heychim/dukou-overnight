"""One in-call morning decision per overnight day, backed by an actual sleep report."""
DAY_MS = 86400000
NOON_UTC_MS = 4 * 3600000
MAX_AGE_MS = 2 * 3600000


def day_start(start):
    return (start - NOON_UTC_MS) // DAY_MS * DAY_MS + NOON_UTC_MS


def exists(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='night_morning_voice'").fetchone() is not None


def observe(db, night, record, end, eligible, first):
    if not (first and eligible) and not exists(db):
        return
    db.execute("""CREATE TABLE IF NOT EXISTS night_morning_voice (
        day INTEGER PRIMARY KEY, call_id TEXT NOT NULL, record_id TEXT NOT NULL,
        sleep_end INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending')""")
    day = day_start(night["started"])
    # A correction can update an outstanding offer, never create a second decision.
    db.execute("""UPDATE night_morning_voice SET state='withdrawn'
        WHERE day=? AND call_id=? AND record_id=? AND state='claimed' AND (sleep_end<>? OR ?=0)""",
        (day, night["id"], record, end, int(eligible)))
    db.execute("""UPDATE night_morning_voice SET sleep_end=?,state=?
        WHERE day=? AND call_id=? AND record_id=? AND state='pending'""",
        (end, 'pending' if eligible else 'expired', day, night["id"], record))
    if not first or not eligible:
        return
    prior = db.execute("""SELECT 1 FROM night_sessions n JOIN autonomous_events e ON e.id='night:'||n.id
        WHERE n.started>=? AND n.started<? AND
        (e.wakeup_id IS NOT NULL OR json_extract(e.facts_json,'$[0].heard_greeting')=1) LIMIT 1""",
        (day, day + DAY_MS)).fetchone()
    if not prior:
        db.execute("""INSERT INTO night_morning_voice(day,call_id,record_id,sleep_end) VALUES(?,?,?,?)
            ON CONFLICT(day) DO UPDATE SET call_id=excluded.call_id,record_id=excluded.record_id,
            sleep_end=excluded.sleep_end,state='pending' WHERE state IN ('pending','expired')
            AND (call_id<>excluded.call_id OR sleep_end<=excluded.sleep_end OR state='expired')""",
            (day, night["id"], record, end))


def report_end(db, call_id, now, state):
    if not exists(db):
        return None
    row = db.execute("""SELECT v.sleep_end FROM night_morning_voice v
        JOIN night_health h ON h.call_id=v.call_id AND h.record_id=v.record_id
        JOIN night_sessions n ON n.id=v.call_id
        WHERE v.call_id=? AND n.ended IS NULL AND v.state=?
        AND v.sleep_end<=? AND v.sleep_end>?""",(call_id, state, now, now - MAX_AGE_MS)).fetchone()
    return row[0] if row else None


def set_state(db, call_id, before, after):
    return db.execute("UPDATE night_morning_voice SET state=? WHERE call_id=? AND state=?",
                      (after, call_id, before)).rowcount == 1


def chose_silence(db, start):
    return exists(db) and db.execute("SELECT 1 FROM night_morning_voice WHERE day=? AND state='silent'",
                                     (day_start(start),)).fetchone() is not None

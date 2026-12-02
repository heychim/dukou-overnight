"""Sleep completion facts, independent from whether the companion is awake."""
import hashlib
import json
from datetime import datetime


# Match the existing overnight morning window; delayed imports are still stored.
EVENT_MAX_AGE_SECONDS = 2 * 60 * 60


def recent(happened, received):
    try:
        age = (datetime.fromisoformat(received.replace("Z", "+00:00")) -
               datetime.fromisoformat(happened.replace("Z", "+00:00"))).total_seconds()
        return 0 <= age < EVENT_MAX_AGE_SECONDS
    except (ValueError, TypeError):
        return False


def overlaps(left, right):
    return left["start_time"] < right["end_time"] and right["start_time"] < left["end_time"]


def sleep_facts(row):
    return [f for f in json.loads(row["facts_json"]) if f.get("kind") == "sleep_ended" and f.get("start_time") and f.get("end_time")]


def has_sleep_opportunity(db, fact):
    return any(overlaps(fact, old)
               for row in db.execute("SELECT facts_json FROM autonomous_events WHERE source='health_connect_sleep' AND wakeup_id IS NOT NULL")
               for old in sleep_facts(row))


def refresh_batches(db, changes):
    # Rebuild from all canonical receipts after the upload, so replay order and
    # old IDs cannot roll a merged fact back to an earlier partial version.
    current = [f for row in db.execute("SELECT facts_json FROM autonomous_events WHERE source='health_connect_sleep' AND id LIKE 'sleep:%'")
               for f in sleep_facts(row)]
    for row in db.execute("SELECT * FROM autonomous_events WHERE source='health_connect_sleep' AND id LIKE 'sleep-batch:%'").fetchall():
        facts = sleep_facts(row)
        changed = False
        for index, old in enumerate(facts):
            updates = [fact for previous, fact in changes if any(overlaps(old, before) for before in previous)]
            if updates:
                candidates = [f for f in current if overlaps(f, old) or any(overlaps(f, update) for update in updates)]
                facts[index] = max(candidates or updates, key=lambda f: (f["end_time"], f["start_time"]))
                changed = True
        if changed:
            db.execute("UPDATE autonomous_events SET happened_at=?,facts_json=? WHERE id=?",
                       (max(f["end_time"] for f in facts), json.dumps(facts), row["id"]))


def observe(db, payload, register):
    from nightRecords.storage import attach_health, exists, morning, stamp
    from nightRecords import morning_voice
    row = db.execute("SELECT state_json FROM autonomous_observations WHERE source='sleep'").fetchone()
    state = json.loads(row[0]) if row else {}
    observed = payload["observed_at"]
    if state.get("observed_at", "") > observed:
        return {"outcome": "stale"}
    now = payload["now"]
    readable = payload.get("readable") is True
    armed = state.get("armed_at") if state.get("readable") else None
    if not readable:
        if morning_voice.exists(db):
            db.execute("""UPDATE night_morning_voice SET state=CASE state WHEN 'pending' THEN 'expired' ELSE 'withdrawn' END
                WHERE state IN ('pending','claimed')""")
        if exists(db,"night_health"):
            db.execute("DELETE FROM night_health")
            for old in db.execute("SELECT id,facts_json,matched_json FROM autonomous_events WHERE source='overnight'").fetchall():
                facts=[f for f in json.loads(old["facts_json"]) if f["kind"]!="sleep_ended"]
                rules=[r for r in json.loads(old["matched_json"]) if r["kind"]!="sleep_ended"]
                db.execute("UPDATE autonomous_events SET facts_json=?,matched_json=? WHERE id=?",(json.dumps(facts),json.dumps(rules),old["id"]))
        db.execute("""UPDATE self_wakeups SET status='missed',error_type='event_source_revoked',updated_at=?
          WHERE status='scheduled' AND id IN (SELECT wakeup_id FROM autonomous_events WHERE source='health_connect_sleep')""", (now,))
        db.execute("UPDATE autonomous_events SET preset=0,matched_json='[]' WHERE source='health_connect_sleep'")
    else:
        # Raw receipt identities remain stable across retries. Only a batch owns
        # a new queue item; overlapping IDs describe one sleep, not more wakeups.
        known = {r["id"]: r for r in db.execute(
            "SELECT * FROM autonomous_events WHERE source='health_connect_sleep' AND id LIKE 'sleep:%'")}
        incoming = []
        changes = []
        for record in payload.get("sessions", []):
            end = record.get("end_time")
            if not end or end > now:
                continue
            ident = "sleep:" + hashlib.sha256(record["record_id"].encode()).hexdigest()
            fact = {"kind": "sleep_ended", "start_time": record["start_time"], "end_time": end,
                    "duration_hours": record.get("value_num"), "meaning": "sleep_session_record_ended"}
            linked = exists(db, "night_health") and db.execute(
                "SELECT 1 FROM night_health WHERE record_id=?", (record["record_id"],)).fetchone()
            night = attach_health(db, record)
            if night:
                if night["ended"] is not None:
                    morning(db, night, payload.get("enabled") is True, stamp(now))
                else:
                    eligible = bool(payload.get("enabled") is True and armed and end >= armed and recent(end, now))
                    first = not linked and ident not in known
                    if first and eligible and has_sleep_opportunity(db, fact):
                        eligible = False
                    morning_voice.observe(db, night, record["record_id"], stamp(end), eligible, first)
                continue
            previous = sleep_facts(known[ident]) if ident in known else []
            related = [f for row in known.values() for f in sleep_facts(row) if overlaps(f, fact)]
            changes.append((previous or related, fact))
            if ident in known:
                db.execute("UPDATE autonomous_events SET happened_at=?,facts_json=? WHERE id=?",
                           (end, json.dumps([fact]), ident))
            else:
                register(db, {"id": ident, "source": "health_connect_sleep", "happened_at": end,
                              "received_at": now, "facts": [fact], "current": False}, False)
                incoming.append((ident, fact, bool(related)))
        refresh_batches(db, changes)
        # Merge the whole upload before deciding eligibility; input order cannot
        # turn different revisions of one night into separate opportunities.
        groups = []
        for ident, fact, seen in sorted(incoming, key=lambda item: item[1]["start_time"]):
            if groups and fact["start_time"] < groups[-1]["end"]:
                group = groups[-1]
                group["end"] = max(group["end"], fact["end_time"])
                group["seen"] |= seen
                group["records"].append((ident, fact))
            else:
                groups.append({"end": fact["end_time"], "seen": seen, "records": [(ident, fact)]})
        fresh = []
        for group in groups:
            ident, fact = max(group["records"], key=lambda item: (item[1]["end_time"], item[0]))
            if not group["seen"] and armed and fact["end_time"] >= armed and recent(fact["end_time"], now):
                fresh.append((ident, fact))
        if fresh:
            key = hashlib.sha256(json.dumps(sorted(ident for ident, _ in fresh)).encode()).hexdigest()
            # The event contract allows twenty facts; all raw receipts and health
            # rows are retained even for unusually large imports.
            facts = sorted((fact for _, fact in fresh), key=lambda f: f["end_time"])[-20:]
            register(db, {"id": "sleep-batch:" + key, "source": "health_connect_sleep",
                          "happened_at": max(f["end_time"] for f in facts), "received_at": now,
                          "facts": facts, "current": True}, payload.get("enabled") is True)
    state = {"readable": readable, "observed_at": observed, "armed_at": (armed or observed) if readable else None}
    db.execute("INSERT OR REPLACE INTO autonomous_observations VALUES ('sleep',?)", (json.dumps(state),))
    return {"outcome": "observed"}

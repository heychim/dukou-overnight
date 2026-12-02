"""Observable event conditions share the existing one-shot self-wakeup queue."""
import hashlib
import json
from datetime import datetime

KINDS = {"sleep_ended", "heart_rate_update", "location_arrival", "location_departure"}
PRESETS = {"sleep_ended", "location_arrival", "location_departure"}


def setup(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS autonomous_conditions (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, place_id TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL, intent TEXT NOT NULL, status TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS autonomous_events (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, happened_at TEXT NOT NULL,
        received_at TEXT NOT NULL, facts_json TEXT NOT NULL, preset INTEGER NOT NULL,
        wakeup_id TEXT UNIQUE, matched_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS autonomous_observations (
        source TEXT PRIMARY KEY, state_json TEXT NOT NULL
      );
    """)


def require(ok, reason="event_condition_invalid"):
    if not ok:
        raise ValueError(reason)


def text(value, limit, optional=False):
    require(isinstance(value, str) and len(value) <= limit and (optional or value.strip()))
    return value.strip()


def public(row):
    return dict(row)


def condition_fields(value):
    require(isinstance(value, dict) and set(value) <= {"kind", "place_id", "mode", "intent"})
    require(value.get("kind") in KINDS and value.get("mode") in {"once", "every"})
    place = text(value.get("place_id", ""), 160, True)
    require(not place or value["kind"].startswith("location_"))
    return value["kind"], place, value["mode"], text(value.get("intent"), 400)


def register(db, event, enabled):
    ident = text(event.get("id"), 200)
    old = db.execute("SELECT * FROM autonomous_events WHERE id=?", (ident,)).fetchone()
    if old:
        return {"outcome": "replayed", "wakeup_id": old["wakeup_id"]}
    facts = event.get("facts")
    require(isinstance(facts, list) and 0 < len(facts) <= 20, "event_facts_invalid")
    require(all(isinstance(f, dict) and (f.get("kind") in KINDS or (event.get("source") == "overnight" and f.get("kind") == "overnight_ended")) for f in facts), "event_kind_invalid")
    encoded = json.dumps(facts, ensure_ascii=False)
    require(len(encoded) <= 8000, "event_facts_too_large")
    source = text(event.get("source"), 80)
    happened = text(event.get("happened_at"), 40)
    received = text(event.get("received_at"), 40)
    # Historical/backfilled facts remain facts and cannot masquerade as a new awakening.
    actionable = enabled and event.get("current") is True
    preset = actionable and (source == "overnight" or any(f["kind"] in PRESETS for f in facts))
    matches = []
    if actionable:
        event_time = datetime.fromisoformat(happened.replace("Z", "+00:00"))
        for rule in db.execute("SELECT * FROM autonomous_conditions WHERE status='active' ORDER BY created_at,id"):
            if datetime.fromisoformat(rule["created_at"].replace("Z", "+00:00")) > event_time:
                continue
            if any(f["kind"] == rule["kind"] and
                   (not rule["place_id"] or rule["place_id"] in f.get("place_ids", [])) for f in facts):
                matches.append(dict(rule))
    wakeup_id = None
    if preset or matches:
        wakeup_id = "self-wakeup-event-" + hashlib.sha256(ident.encode()).hexdigest()[:24]
        # One event and all matching conditions create one existing queue item in
        # the same transaction. Its normal owner handles sleep, silence and recovery.
        db.execute("""INSERT INTO self_wakeups
            (id,window_tag,client_msg_id,message,wake_at,status,created_at,updated_at)
            VALUES (?,'main',?,? ,?,'scheduled',?,?)""",
            (wakeup_id, "event:"+ident, "有新的现实事实可供了解；结合最新上下文自由决定本次活动。", received, received, received))
        for rule in matches:
            if rule["mode"] == "once":
                db.execute("UPDATE autonomous_conditions SET status='consumed',updated_at=? WHERE id=?", (received,rule["id"]))
    db.execute("INSERT INTO autonomous_events VALUES (?,?,?,?,?,?,?,?)",
               (ident,source,happened,received,encoded,int(preset),wakeup_id,json.dumps(matches,ensure_ascii=False)))
    return {"outcome": "scheduled" if wakeup_id else "recorded", "wakeup_id": wakeup_id, "matched_count": len(matches)}


def context(db, wakeup_id):
    row = db.execute("SELECT * FROM autonomous_events WHERE wakeup_id=?", (wakeup_id,)).fetchone()
    if not row:
        return {"event": None}
    active = []
    for rule in json.loads(row["matched_json"]):
        current = db.execute("SELECT * FROM autonomous_conditions WHERE id=?", (rule["id"],)).fetchone()
        if current and current["status"] != "cancelled" and all(current[k] == rule[k] for k in ("kind","place_id","mode","intent")):
            active.append({"id":rule["id"], "intent":rule["intent"]})
    return {"event": {"id":row["id"], "source":row["source"], "happened_at":row["happened_at"],
        "received_at":row["received_at"], "facts":json.loads(row["facts_json"]), "intentions":active,
        "eligible":bool(row["preset"] or active)}}


def action(db, payload):
    setup(db)
    op = payload.get("op")
    if op == "list":
        pending = set()
        for row in db.execute("SELECT e.matched_json FROM autonomous_events e JOIN self_wakeups w ON w.id=e.wakeup_id WHERE w.status IN ('scheduled','claimed','waiting_device')"):
            pending.update(r["id"] for r in json.loads(row[0]))
        return {"conditions":[dict(row,pending=row["id"] in pending) for row in db.execute("SELECT * FROM autonomous_conditions ORDER BY created_at,id")]}
    if op == "context":
        return context(db, payload.get("wakeup_id"))
    if op == "sleep-source":
        row = db.execute("SELECT state_json FROM autonomous_observations WHERE source='sleep'").fetchone()
        return json.loads(row[0]) if row else {"readable": False}
    db.execute("BEGIN IMMEDIATE")
    if op in {"create", "update"}:
        ident = text(payload.get("id"), 200)
        values = condition_fields(payload.get("condition"))
        require(payload.get("available") is True, "event_source_unavailable")
        stamp = text(payload.get("now"), 40)
        old = db.execute("SELECT * FROM autonomous_conditions WHERE id=?", (ident,)).fetchone()
        if op == "create" and old:
            require(tuple(old[k] for k in ("kind","place_id","mode","intent")) == values, "event_condition_conflict")
            result = {"outcome":"replayed", "condition":public(old)}
        else:
            if op == "update":
                require(old is not None, "event_condition_not_found")
                db.execute("UPDATE autonomous_conditions SET kind=?,place_id=?,mode=?,intent=?,status='active',updated_at=? WHERE id=?",
                           (*values,stamp,ident))
            else:
                db.execute("INSERT INTO autonomous_conditions VALUES (?,?,?,?,?,'active',?,?)",(ident,*values,stamp,stamp))
            result = {"outcome":"updated" if old else "created", "condition":public(db.execute("SELECT * FROM autonomous_conditions WHERE id=?",(ident,)).fetchone())}
    elif op == "cancel":
        ident = text(payload.get("id"), 200)
        changed = db.execute("UPDATE autonomous_conditions SET status='cancelled',updated_at=? WHERE id=?",
                             (text(payload.get("now"),40),ident)).rowcount
        result = {"outcome":"cancelled" if changed else "not_found"}
    elif op == "record":
        require(payload.get("available") is True, "event_source_unavailable")
        result = register(db,payload.get("event",{}),payload.get("enabled") is True)
    elif op == "observe-location":
        from autonomousEvents.location import observe
        row = db.execute("SELECT state_json FROM autonomous_observations WHERE source='location'").fetchone()
        state, event = observe(json.loads(row[0]) if row else {}, payload)
        db.execute("INSERT OR REPLACE INTO autonomous_observations VALUES ('location',?)",(json.dumps(state),))
        result = register(db,event,payload.get("enabled") is True) if event else {"outcome":"unchanged"}
    elif op == "observe-sleep":
        from autonomousEvents.sleep import observe
        result = observe(db, payload, register)
    elif op == "observe-heart":
        from autonomousEvents.sleep import recent
        latest = text(payload.get("latestSampleAt"), 40)
        received = text(payload.get("now"), 40)
        old = db.execute("SELECT state_json FROM autonomous_observations WHERE source='heart'").fetchone()
        previous = json.loads(old[0]).get("latest") if old else None
        if latest > received or previous and latest <= previous:
            result = {"outcome": "unchanged"}
        else:
            event = {"id": "cloud-heart:" + latest, "source": "xiaomi_cloud", "happened_at": latest,
                     "received_at": received, "current": bool(previous) and recent(latest, received),
                     "facts": [{"kind": "heart_rate_update", "latest_sample_at": latest,
                                "received_at": received, "sample_count": payload.get("sampleCount", 0)}]}
            result = register(db, event, payload.get("enabled") is True)
            db.execute("INSERT OR REPLACE INTO autonomous_observations VALUES ('heart',?)", (json.dumps({"latest": latest}),))
    elif op == "revoke-heart":
        db.execute("DELETE FROM autonomous_observations WHERE source='heart'")
        db.execute("""UPDATE self_wakeups SET status='missed',error_type='event_source_revoked',updated_at=?
          WHERE status='scheduled' AND id IN (SELECT wakeup_id FROM autonomous_events WHERE source='xiaomi_cloud')""", (payload["now"],))
        db.execute("UPDATE autonomous_events SET preset=0,matched_json='[]' WHERE source='xiaomi_cloud'")
        result = {"outcome": "revoked"}
    elif op == "revoke-location":
        db.execute("DELETE FROM autonomous_observations WHERE source='location'")
        db.execute("""UPDATE self_wakeups SET status='missed',error_type='event_source_revoked',updated_at=?
          WHERE status='scheduled' AND id IN (SELECT wakeup_id FROM autonomous_events WHERE source='android_location')""",(payload["now"],))
        db.execute("UPDATE autonomous_events SET preset=0,matched_json='[]' WHERE source='android_location'")
        result = {"outcome":"revoked"}
    else:
        raise ValueError("event_operation_invalid")
    if op in {"update", "cancel"}:
        # Detach old matches permanently. Editing back to the same words or
        # rearming a cancelled rule only applies to future facts.
        for row in db.execute("SELECT id,matched_json FROM autonomous_events WHERE wakeup_id IS NOT NULL").fetchall():
            matches = json.loads(row["matched_json"])
            kept = [rule for rule in matches if rule["id"] != ident]
            if len(kept) != len(matches):
                db.execute("UPDATE autonomous_events SET matched_json=? WHERE id=?",(json.dumps(kept,ensure_ascii=False),row["id"]))
        # A queued condition-only event must not run after its last rule is revoked.
        for row in db.execute("SELECT wakeup_id FROM autonomous_events WHERE preset=0 AND wakeup_id IS NOT NULL"):
            if not context(db,row["wakeup_id"])["event"]["eligible"]:
                db.execute("UPDATE self_wakeups SET status='missed',error_type='event_condition_cancelled' WHERE id=? AND status='scheduled'",(row["wakeup_id"],))
    db.commit()
    return result

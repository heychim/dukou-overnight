"""A chat invitation records consent. Only the user's phone can start capture."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4


def view(row, now):
    status = row["status"]
    if status == "pending" and row["expires_at"] <= now:
        status = "expired"
    return {"id": row["id"], "status": status, "expiresAt": row["expires_at"]}


def action(db, p, *, insert, now):
    stamp = now()
    window = p.get("window")
    if window not in ("main", "bed"):
        raise ValueError("night_window")
    db.execute("BEGIN IMMEDIATE")
    db.execute("""CREATE TABLE IF NOT EXISTS night_invites(
        id TEXT PRIMARY KEY, activity_id TEXT NOT NULL UNIQUE,
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        window_tag TEXT NOT NULL, night TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
        call_id TEXT NOT NULL, expires_at TEXT NOT NULL)""")
    if p["op"] == "propose":
        # A declined invitation must not turn into repeated prompts from the other window.
        instant = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        night = (instant.astimezone(timezone(timedelta(hours=8))) - timedelta(hours=12)).date().isoformat()
        old = db.execute("SELECT * FROM night_invites WHERE night=? OR activity_id=?",
                         (night, p["activity"])).fetchone()
        if old:
            return {"outcome": "already_invited"}
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='phone_calls'").fetchone() and db.execute(
            "SELECT 1 FROM phone_calls WHERE state IN ('ringing','active') LIMIT 1").fetchone():
            return {"outcome": "busy"}
        message = insert(db, {"window_tag": window, "message_type": "night_invite",
                              "excluded_from_context": True, "memory_candidate": False},
                         "assistant", p["text"])
        db.execute("INSERT INTO night_invites VALUES(?,?,?,?,?,'pending',?,?)",
                   (str(uuid4()), p["activity"], message["id"], window, night, str(uuid4()),
                    (instant + timedelta(hours=8)).isoformat(timespec="milliseconds").replace("+00:00","Z")))
        return {"outcome": "invited"}
    row = db.execute("""SELECT n.* FROM night_invites n JOIN messages m ON m.id=n.message_id
        WHERE n.id=? AND n.window_tag=? AND m.lifecycle_status='active'""",
                     (p.get("id"), window)).fetchone()
    if not row or row["expires_at"] <= stamp:
        return {"outcome": "unavailable"}
    if p["op"] == "authorize":
        return {"authorized": row["status"] == "accepted" and row["call_id"] == p.get("callId")}
    decision = p.get("decision")
    if p["op"] != "answer" or decision not in ("accepted", "declined"):
        raise ValueError("night_decision")
    if row["status"] not in ("pending", decision):
        return {"outcome": "unavailable"}
    db.execute("UPDATE night_invites SET status=? WHERE id=?", (decision, row["id"]))
    return {"outcome": decision, **({"callId": row["call_id"]} if decision == "accepted" else {})}


def project(db, value, now):
    if isinstance(value, list):
        return [project(db, item, now) for item in value]
    if not isinstance(value, dict):
        return value
    if value.get("message_type") == "night_invite" and value.get("id"):
        row = db.execute("SELECT * FROM night_invites WHERE message_id=?", (value["id"],)).fetchone()
        if row:
            invitation = view(row, now)
            if invitation["status"] == "accepted" and row["expires_at"] > now:
                has_calls = db.execute("SELECT 1 FROM sqlite_master WHERE name='phone_calls'").fetchone()
                invitation["canStart"] = not (has_calls and db.execute("SELECT 1 FROM phone_calls WHERE id=?", (row["call_id"],)).fetchone())
            return {**value, "nightInvite": invitation}
    return {key: project(db, item, now) for key, item in value.items()}

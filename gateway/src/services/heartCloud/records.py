"""Cloud supplement in health.db; existing Health Connect rows stay untouched."""
import json
import math
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("Asia/Shanghai")
TYPES = {"HeartRateRecord", "RestingHeartRateRecord"}


def setup(db):
    db.execute("""CREATE TABLE IF NOT EXISTS health_cloud_records (
      record_id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('HeartRateRecord','RestingHeartRateRecord')),
      start_time TEXT NOT NULL, end_time TEXT, value_num REAL NOT NULL,
      value_json TEXT NOT NULL, synced_at TEXT NOT NULL)""")


def parsed_time(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def day(value):
    return parsed_time(value).astimezone(ZONE).date()


def iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def samples(record):
    return record.get("value_json", {}).get("samples", [])


def unpack(row):
    record = dict(row)
    record["value_json"] = json.loads(record["value_json"] or "{}")
    return record


def sync_records(db, payload):
    records = payload.get("records")
    if not isinstance(records, list) or len(records) > 6:
        raise ValueError("cloud_heart_records_invalid")
    timestamp = iso(datetime.now(timezone.utc)); changed = 0
    db.execute("BEGIN IMMEDIATE")
    try:
        for record in records:
            kind = record.get("type")
            if kind not in TYPES:
                raise ValueError("cloud_heart_only")
            date = day(record["start_time"])
            expected = ("xiaomi-heart:" if kind == "HeartRateRecord" else "xiaomi-resting:") + str(date)
            if record.get("record_id") != expected:
                raise ValueError("cloud_heart_id_invalid")
            value = record["value_num"]
            if isinstance(value, bool) or not math.isfinite(value) or value <= 0:
                raise ValueError("cloud_heart_value_invalid")
            data = dict(record.get("value_json") or {})
            old_row = db.execute("SELECT * FROM health_cloud_records WHERE record_id=?", (expected,)).fetchone()
            old = unpack(old_row) if old_row else None
            if kind == "HeartRateRecord":
                incoming = data.get("samples")
                if not isinstance(incoming, list) or not incoming or len(incoming) > 86400:
                    raise ValueError("cloud_heart_samples_invalid")
                merged = {p["time"]: p for p in samples(old) if old} if old else {}
                for point in incoming:
                    bpm = point.get("bpm")
                    if day(point["time"]) != date or isinstance(bpm, bool) or not math.isfinite(bpm) or bpm <= 0:
                        raise ValueError("cloud_heart_sample_invalid")
                    moment = iso(parsed_time(point["time"]))
                    merged[moment] = {"time": moment, "bpm": bpm}
                data = {"unit": "bpm", "samples": [merged[t] for t in sorted(merged)]}
                value = sum(p["bpm"] for p in data["samples"]) / len(data["samples"])
            encoded = json.dumps(data, ensure_ascii=False)
            if old and old["value_json"] == data and old["value_num"] == value:
                continue
            db.execute("""INSERT INTO health_cloud_records VALUES(?,?,?,?,?,?,?)
              ON CONFLICT(record_id) DO UPDATE SET value_num=excluded.value_num,
              value_json=excluded.value_json,synced_at=excluded.synced_at""",
              (expected, kind, record["start_time"], record.get("end_time"), value, encoded, timestamp))
            changed += 1
        db.commit()
    except Exception:
        db.rollback(); raise
    return {"sync": {"received": len(records), "changed": changed}}


def overlay(db, record_type, from_time, to_time):
    if record_type not in TYPES:
        return None
    cloud = db.execute("SELECT *, 'xiaomi_cloud' AS source FROM health_cloud_records WHERE type=? AND start_time<? AND (end_time>? OR start_time>=?) ORDER BY start_time",
                       (record_type, to_time, from_time, from_time)).fetchall()
    if not cloud:
        return None
    existing = db.execute("SELECT * FROM health_samples WHERE type=? AND start_time<? AND (end_time>? OR start_time>=?) ORDER BY start_time,id",
                          (record_type, to_time, from_time, from_time)).fetchall()
    by_day = {}
    # Existing sources win at identical sample timestamps; cloud only fills gaps.
    for row in [*cloud, *existing]:
        record = unpack(row); date = day(record["start_time"])
        if record_type == "RestingHeartRateRecord":
            if from_time <= record["start_time"] < to_time:
                by_day[date] = record
            continue
        for point in samples(record):
            moment = iso(parsed_time(point["time"]))
            if not from_time <= moment < to_time:
                continue
            date = day(moment)
            entry = by_day.setdefault(date, {"points": {}, "sources": set(), "synced_at": record["synced_at"]})
            entry["points"][moment] = {"time": moment, "bpm": point["bpm"]}
            entry["sources"].add(record["source"])
            entry["synced_at"] = max(entry["synced_at"], record["synced_at"])
    result = []
    for date, entry in sorted(by_day.items()):
        if record_type == "RestingHeartRateRecord":
            result.append(entry); continue
        points = [entry["points"][t] for t in sorted(entry["points"])]
        start = datetime.combine(date, datetime.min.time(), ZONE)
        result.append({"record_id": f"combined-heart:{date}", "type": record_type,
                       "start_time": iso(start), "end_time": iso(start + timedelta(days=1)),
                       "value_num": sum(p["bpm"] for p in points) / len(points),
                       "value_json": {"unit": "bpm", "samples": points},
                       "source": next(iter(entry["sources"])) if len(entry["sources"]) == 1 else "combined",
                       "synced_at": entry["synced_at"]})
    return result


def query(db, payload):
    rows = overlay(db, payload["type"], payload["from"], payload["to"])
    if rows is None:
        return None
    aggregate = payload.get("aggregate")
    if aggregate:
        grouped = {}
        for row in rows:
            values = [p["bpm"] for p in samples(row)] if row["type"] == "HeartRateRecord" else [row["value_num"]]
            grouped.setdefault(str(day(row["start_time"])), []).extend(values)
        functions = {"sum": sum, "avg": lambda v: sum(v) / len(v), "min": min, "max": max, "duration": lambda v: 0}
        rows = [{"day": d, "value": round(functions[aggregate](v), 6), "sample_count": len(v)} for d, v in sorted(grouped.items())]
    return {"query": {"type": payload["type"], "from": payload["from"], "to": payload["to"],
                      "aggregate": aggregate or None, "rows": rows, "unit": "seconds" if aggregate == "duration" else None}}


def latest(db, record_type):
    if record_type not in TYPES:
        return None
    cloud = db.execute("SELECT MAX(start_time) FROM health_cloud_records WHERE type=?", (record_type,)).fetchone()[0]
    if not cloud:
        return None
    existing = db.execute("SELECT MAX(start_time) FROM health_samples WHERE type=?", (record_type,)).fetchone()[0]
    date = day(max(cloud, existing or cloud))
    start = datetime.combine(date, datetime.min.time(), ZONE)
    rows = overlay(db, record_type, iso(start), iso(start + timedelta(days=1)))
    if not rows:
        return None
    record = rows[-1]
    latest_time = samples(record)[-1]["time"] if record_type == "HeartRateRecord" and samples(record) else record["start_time"]
    record["age_minutes"] = round((datetime.now(timezone.utc) - parsed_time(latest_time)).total_seconds() / 60, 3)
    return {"latest": record}


def night_points(db, payload):
    # Daily cloud envelopes and HC batches can both start before the requested window.
    bounds = (payload['to'], payload['from'])
    points = {}
    for table, source, predicate in (
        ('health_cloud_records', 'xiaomi_cloud', ''),
        ('health_samples', 'health_connect', " AND source='health_connect'"),
    ):
        rows = db.execute(f"""SELECT value_json FROM {table} WHERE type='HeartRateRecord'
            AND start_time<? AND COALESCE(end_time,start_time)>=? {predicate}
            ORDER BY start_time,record_id""", bounds)
        for row in rows:
            data = json.loads(row['value_json'] or '{}')
            raw = data.get('samples') if isinstance(data, dict) else None
            for point in raw if isinstance(raw, list) else []:
                try:
                    bpm = point['bpm']
                    instant = parsed_time(point['time'])
                    if instant.tzinfo is None or type(bpm) not in (int, float) or not math.isfinite(bpm) or bpm <= 0:
                        continue
                    moment = iso(instant)
                    if payload['from'] <= moment < payload['to']:
                        at = round(parsed_time(moment).timestamp()*1000)
                        points[at] = dict(at=at, bpm=bpm, source=source)
                except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
                    continue
    return {'points': [points[t] for t in sorted(points)]}

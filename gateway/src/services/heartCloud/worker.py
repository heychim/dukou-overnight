"""Mi Fitness heart-only transport. Credentials never cross the stdout boundary."""
import json
import math
import os
from pathlib import Path
import sys
import time
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, HTTPRedirectHandler, build_opener
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).parent / "vendor"))
from mifit.auth.qr import request_qr_login, poll_qr_login, exchange_sts, new_device_id
from mifit.auth.session import load_session, save_session
from mifit.domains.heart_rate import fetch_heart_rate_window
from mifit.domains.heart_rate_daily import fetch_heart_rate_daily
from mifit.errors import AuthError, NotificationRequiredError
from mifit.region import SID
from mifit.transport import Transport

ZONE = ZoneInfo("Asia/Shanghai")


def official_url(url):
    p = urlsplit(url)
    return (p.scheme == "https" and p.port in (None, 443) and not p.username and not p.password
            and any(p.hostname == d or (p.hostname or "").endswith("." + d)
                    for d in ("xiaomi.com", "mi.com")))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class OfficialHttp:
    def __init__(self):
        self.opener = build_opener(NoRedirect())

    def get(self, url, *, params=None, headers=None, cookies=None, timeout=30, **_):
        if not official_url(url):
            raise ValueError("official_destination_required")
        if params:
            url += ("&" if "?" in url else "?") + urlencode(params)
        headers = dict(headers or {})
        if cookies:
            headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in cookies.items())
        try:
            response = self.opener.open(Request(url, headers=headers), timeout=timeout)
        except HTTPError as error:
            response = error
        with response:
            body = response.read(4 * 1024 * 1024 + 1)
            if len(body) > 4 * 1024 * 1024:
                raise ValueError("cloud_response_too_large")
            jar = {}
            for value in response.headers.get_all("Set-Cookie", []):
                parsed = SimpleCookie(); parsed.load(value)
                jar.update({k: v.value for k, v in parsed.items()})
            return SimpleNamespace(status_code=response.code, text=body.decode("utf-8"),
                                   headers=response.headers, cookies=jar)


class HeartTransport(Transport):
    def __init__(self, session, http):
        super().__init__(session, http=http, renew=None, delay_s=1)
        self.pages = 0

    def get_json(self, endpoint_path, data_obj, **kwargs):
        if endpoint_path not in {"data/get_fitness_data_by_time", "data/get_aggregated_fitness_data_by_time"} or data_obj.get("key") != "heart_rate":
            raise ValueError("heart_only")
        self.pages += 1
        if self.pages > 48:
            raise ValueError("cloud_page_limit")
        return super().get_json(endpoint_path, data_obj, **kwargs)


def emit(body):
    print(json.dumps(body, ensure_ascii=False), flush=True)


def browser_url(challenge, http):
    response = http.get(challenge.login_url)
    target = response.headers.get("Location", "")
    if response.status_code != 302 or not official_url(target):
        raise ValueError("login_redirect_invalid")
    p = urlsplit(target)
    # Xiaomi's current redirect requests JSON; retain the signed callback but
    # request its normal HTML login form, as verified in the feasibility probe.
    return urlunsplit(p._replace(query=urlencode([(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True) if k != "_json"])))


def login(directory, region, http):
    if region not in {"cn", "us"}:
        raise ValueError("region_required")
    device = new_device_id()
    challenge = request_qr_login(http, SID, device_id=device)
    emit({"stage": "login", "url": browser_url(challenge, http)})
    result = poll_qr_login(challenge, http, timeout_s=300, device_id=device)
    session = exchange_sts(result, SID, http, device_id=device)
    session.region = region
    # Retain only the health-service session. No account-wide renewal credential.
    session.pass_token = ""
    session.device_id = ""
    session.extra_cookies = {k: v for k, v in session.extra_cookies.items() if k in {"locale", "uLocale"}}
    save_session(session, directory / "session.json")
    emit({"stage": "connected", "region": region})


def iso(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def heart_records(points, daily):
    days = {}; invalid = 0
    for point in points:
        if not math.isfinite(point.bpm) or point.bpm <= 0:
            invalid += 1
            continue
        day = datetime.fromtimestamp(point.epoch_s, ZONE).date()
        days.setdefault(day, {})[iso(point.epoch_s)] = point.bpm
    records = []
    for day, samples in sorted(days.items()):
        start = int(datetime.combine(day, datetime.min.time(), ZONE).timestamp())
        ordered = [{"time": t, "bpm": v} for t, v in sorted(samples.items())]
        records.append({"record_id": f"xiaomi-heart:{day}", "type": "HeartRateRecord", "start_time": iso(start),
                        "end_time": iso(start + 86400), "value_num": sum(samples.values()) / len(samples),
                        "value_json": {"unit": "bpm", "samples": ordered}})
    for point in daily:
        if point.resting_bpm is not None and math.isfinite(point.resting_bpm) and point.resting_bpm > 0:
            records.append({"record_id": f"xiaomi-resting:{point.date}", "type": "RestingHeartRateRecord",
                            "start_time": iso(point.epoch_s), "end_time": None,
                            "value_num": point.resting_bpm, "value_json": {"unit": "bpm"}})
    return records, invalid


def sync(directory, http):
    session = load_session(directory / "session.json")
    if session is None or session.region not in {"cn", "us"}:
        raise AuthError("login_required")
    transport = HeartTransport(session, http)
    end = int(time.time())
    start = int(datetime.combine(datetime.fromtimestamp(end, ZONE).date() - timedelta(days=2), datetime.min.time(), ZONE).timestamp())
    raw = fetch_heart_rate_window(transport, start, end)
    daily = fetch_heart_rate_daily(transport, start, end, tz=ZONE)
    records, invalid = heart_records(raw.records, daily.records)
    latest = max((p.epoch_s for p in raw.records if math.isfinite(p.bpm) and p.bpm > 0), default=None)
    emit({"stage": "synced", "records": records, "latestSampleAt": iso(latest) if latest else None,
          "sampleCount": sum(len(r["value_json"].get("samples", [])) for r in records),
          "warningCount": len(raw.notes) + len(daily.notes), "invalidCount": invalid})


if __name__ == "__main__":
    os.umask(0o077)
    try:
        action, directory = sys.argv[1], Path(sys.argv[2])
        if action == "login":
            login(directory, sys.argv[3], OfficialHttp())
        elif action == "sync":
            sync(directory, OfficialHttp())
        else:
            raise ValueError("action_invalid")
    except AuthError:
        emit({"stage": "error", "reason": "login_required"}); sys.exit(1)
    except NotificationRequiredError:
        emit({"stage": "error", "reason": "official_confirmation_required"}); sys.exit(1)
    except Exception:
        # Never print exceptions, traceback, response bodies, URLs or cookies.
        emit({"stage": "error", "reason": "cloud_request_failed"}); sys.exit(1)

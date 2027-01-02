"""R3Code Studio. The T3 database is always opened in read-only mode."""

import collections
import datetime
import http.server
import json
import os
import pathlib
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.parse
from contextlib import closing

import access
import context_breakdown
import insights
import speed
import usage_summary

HOME = pathlib.Path.home()
SOURCE = HOME / ".t3/userdata"
STATE = HOME / ".r3code-studio"
ROOT = pathlib.Path(__file__).resolve().parent
P = "orchestration_v2_projection_"
TOOLS = (
    "command_execution",
    "dynamic_tool",
    "file_change",
    "file_search",
    "web_search",
    "subagent",
)
WAIT = (*TOOLS, "approval_request", "user_input_request", "compaction")
VERSION = "1"
# What the R3Code app itself asks for, from its own origin.
APP_ROUTES = (
    "/health",
    "/security",
    "/counts?",
    "/speed?",
    "/context?",
    "/usage?",
    "/insights?",
)
MAX_LIVE_AGENTS = 200
MAX_LIVE_ALERTS = 200
LIVE_QUERY_LIMIT = 500
MAX_TOTALS_GROUPS = 500
MAX_TOTALS_THREADS = 1000
MAX_COUNTS = 5000


def source():
    db = sqlite3.connect((SOURCE / "statev2.sqlite").as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    db.execute("pragma query_only=on")
    return db


def init_archive(db):
    db.execute("""create table if not exists counts(
        id text primary key, tid text, turn text, kind text, tokens integer)""")
    db.execute("""create table if not exists samples(
        turn text, tid text, stamp text, used integer, capacity integer, cached integer,
        primary key(turn,stamp))""")
    db.execute(
        "create table if not exists outputs(id text primary key, tid text, tokens integer)"
    )
    db.execute("create index if not exists outputs_tid on outputs(tid)")


def archive(read_only=False):
    path = STATE / "counts.sqlite"
    if read_only:
        db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
        db.row_factory = sqlite3.Row
        db.execute("pragma query_only=on")
        return db
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    init_archive(db)
    return db


def archive_exists():
    return (STATE / "counts.sqlite").exists()


def has_thread(db, tid):
    return (
        db.execute(
            f"select 1 from {P}threads where thread_id=? and deleted_at is null limit 1",
            (tid,),
        ).fetchone()
        is not None
    )


def estimate(value):
    if value is None:
        return 0
    if not isinstance(value, str):
        value = json.dumps(value, ensure_ascii=False)
    # Roughly four ASCII characters or one CJK character per token.
    ascii_len = len(value.encode("ascii", "ignore"))
    return len(value) - ascii_len + (ascii_len + 3) // 4


def capture(db, out, since, cutoff=""):
    # Revisit live and recently finished turns. A restart also backfills old turns.
    turns = db.execute(
        f"""select p.provider_turn_id,p.thread_id,p.payload_json
        from {P}provider_turns p
        join {P}threads t on t.thread_id=p.thread_id and t.deleted_at is null
        where p.completed_at is null or p.completed_at>=?""",
        (since,),
    )
    for turn, tid, raw in turns:
        usage = json.loads(raw).get("tokenUsage") or {}
        if (
            usage.get("usedTokens") is not None
            and usage.get("updatedAt")
            and usage["updatedAt"] >= cutoff
        ):
            out.execute(
                "insert or replace into samples values (?,?,?,?,?,?)",
                (
                    turn,
                    tid,
                    usage["updatedAt"],
                    usage["usedTokens"],
                    usage.get("maxTokens"),
                    usage.get("cachedInputTokens"),
                ),
            )
    if since:
        runs = dict(
            db.execute(
                f"""select a.run_id,p.provider_turn_id from {P}provider_turns p
                join {P}run_attempts a on a.attempt_id=p.run_attempt_id
                join {P}runs r on r.run_id=a.run_id
                where r.completed_at is null or r.completed_at>=?
                order by p.started_at desc""",
                (since,),
            )
        )
    else:
        runs = dict(
            db.execute(f"""select a.run_id,p.provider_turn_id from {P}provider_turns p
            join {P}run_attempts a on a.attempt_id=p.run_attempt_id
            order by p.started_at desc""")
        )
    sql = f"""select i.turn_item_id,i.thread_id,i.provider_turn_id,i.type,i.payload_json,i.run_id,i.updated_at
        from {P}turn_items i
        join {P}threads t on t.thread_id=i.thread_id and t.deleted_at is null"""
    if since:
        sql += f" where i.run_id in (select run_id from {P}runs where completed_at is null or completed_at>=?)"
    items = db.execute(sql, (since,) if since else ())
    output_rows = []
    count_rows = []
    for key, tid, turn, kind, raw, run, stamp in items:
        if cutoff and (not stamp or stamp < cutoff):
            continue
        turn = turn or runs.get(run)
        if kind not in (*TOOLS, "user_message", "assistant_message"):
            continue
        item = json.loads(raw)
        if (
            kind in ("command_execution", "dynamic_tool")
            and item.get("output") is not None
        ):
            output_rows.append((key, tid, estimate(item["output"])))
        count = (
            estimate(item.get("input"))
            + estimate(item.get("output"))
            + estimate(item.get("diffStr"))
            + estimate(item.get("prompt"))
            if kind in TOOLS
            else estimate(item.get("text"))
        )
        count_rows.append((key, tid, turn, "tool" if kind in TOOLS else "chat", count))
    if output_rows:
        out.executemany(
            """insert into outputs values (?,?,?) on conflict(id)
            do update set tokens=excluded.tokens where excluded.tokens>tokens""",
            output_rows,
        )
    if count_rows:
        out.executemany(
            """insert into counts values (?,?,?,?,?) on conflict(id)
            do update set tokens=max(tokens,excluded.tokens),turn=excluded.turn where tokens<excluded.tokens or turn is not excluded.turn""",
            count_rows,
        )
    if cutoff and not since:
        # Also remove older counts whose original items have since disappeared.
        out.execute("delete from samples where stamp < ?", (cutoff,))
        out.execute("create temp table if not exists retained(id text primary key)")
        out.execute("delete from retained")
        out.executemany(
            "insert or ignore into retained values (?)",
            db.execute(
                f"select turn_item_id from {P}turn_items where updated_at >= ?",
                (cutoff,),
            ),
        )
        for table in ("counts", "outputs"):
            out.execute(
                f"delete from {table} where id not in (select id from retained)"
            )
    # Rows for threads removed from the source database stay in the archive; reads
    # filter them by the current thread list instead of deleting history.
    out.commit()


def titles(db):
    return {
        key: access.mask(title or "")
        for key, title in db.execute(
            f"select thread_id,title from {P}threads where deleted_at is null"
        )
    }


def price(u, rate):
    i, o, c = (u.get(k) for k in ("inputTokens", "outputTokens", "cachedInputTokens"))
    w = u.get("cacheCreationTokens", 0)
    if None in (i, o, c, w) or i < c + w or u.get("usageStatus") != "complete":
        return None
    parts = [
        (i - c - w, "input"),
        (o, "output"),
        (c, "cache_read_input"),
        (w, "cache_creation_input"),
    ]
    total = 0
    for n, key in parts:
        unit = rate.get(
            key + ("_token_cost" if key.startswith("cache") else "_cost_per_token")
        )
        if n and unit is None:
            return None
        total += n * (unit or 0)
    return total


def seconds(stamp):
    return datetime.datetime.fromisoformat(stamp).timestamp()


def active(start, end, waits):
    if not start or not end:
        return 0
    cursor, stop = seconds(start), seconds(end)
    duration = 0
    for a, b in sorted(waits):
        if a >= stop:
            break
        duration += max(0, a - cursor)
        cursor = max(cursor, b)
    return duration + max(0, stop - cursor)


def totals(db, names):
    pricing = usage_summary.load_pricing()
    rates = {}
    waits = collections.defaultdict(list)
    for turn, a, b in db.execute(
        f"""select i.provider_turn_id,
        json_extract(i.payload_json,'$.startedAt'),json_extract(i.payload_json,'$.completedAt')
        from {P}turn_items i
        join {P}threads th on th.thread_id=i.thread_id and th.deleted_at is null
        where i.type in (select value from json_each(?))""",
        (json.dumps(WAIT),),
    ):
        if a and b:
            waits[turn].append((seconds(a), seconds(b)))
    groups = collections.defaultdict(collections.Counter)
    threads = collections.defaultdict(collections.Counter)
    for turn, tid, provider, model, start, end, raw in db.execute(f"""
        select p.provider_turn_id,p.thread_id,coalesce(pt.driver,a.provider),
        json_extract(r.payload_json,'$.modelSelection.model'),p.started_at,p.completed_at,p.payload_json
        from {P}provider_turns p
        join {P}threads th on th.thread_id=p.thread_id and th.deleted_at is null
        left join {P}provider_threads pt on pt.provider_thread_id=p.provider_thread_id
        left join {P}run_attempts a on a.attempt_id=p.run_attempt_id
        left join {P}runs r on r.run_id=a.run_id"""):
        if tid not in names:
            continue
        data = json.loads(raw)
        u = data.get("turnTokenUsage") or {}
        if u.get("localCommand"):
            continue
        model = data.get("model") or model
        rate_key = (provider, model)
        if rate_key not in rates:
            rates[rate_key] = usage_summary.rate_for(pricing, provider, model) or {}
        cost = price(u, rates[rate_key])
        elapsed = active(start, end, waits[turn])
        for row in (groups[(provider, model)], threads[tid]):
            row["turns"] += 1
            if u.get("usageStatus") == "unavailable":
                continue
            for key in ("inputTokens", "outputTokens", "cachedInputTokens"):
                if u.get(key) is not None:
                    row[key] += u[key]
                    row[key + "Count"] += 1
            if cost is not None:
                row["usd"] += cost
                row["priced"] += 1
            if elapsed >= 0.25 and u.get("outputTokens") is not None:
                row["seconds"] += elapsed
                row["generated"] += u["outputTokens"]
    return {
        "groups": [
            [*key, row] for key, row in list(groups.items())[:MAX_TOTALS_GROUPS]
        ],
        "threads": [
            [tid, names[tid], row]
            for tid, row in list(threads.items())[:MAX_TOTALS_THREADS]
        ],
    }


def live(db):
    agents = []
    alarms = []
    active = []
    for (
        tid,
        title,
        rid,
        provider,
        state,
        start,
    ) in db.execute(
        f"""select r.thread_id,t.title,r.run_id,r.provider,r.status,
        case when r.status='failed' then coalesce(r.completed_at,r.requested_at) else r.requested_at end
        from {P}runs r
        join {P}threads t on t.thread_id=r.thread_id and t.deleted_at is null
        where r.status in ('running','waiting','queued','failed')
        order by r.requested_at desc limit ?""",
        (LIVE_QUERY_LIMIT,),
    ):
        name = access.mask(title or "")
        if state == "failed":
            if time.time() - seconds(start) < 86400:
                alarms.append([rid, name, "Run failed", start])
            continue
        agents.append([name, provider, state, start])
        active.append((rid, name, start))
    recent = collections.defaultdict(list)
    if active:
        for rid, status in db.execute(
            f"""select run_id,status from (
                select run_id,status,row_number() over (
                    partition by run_id order by ordinal desc
                ) as rn from {P}turn_items
                where run_id in (select run_id from {P}runs where status in ('running','waiting','queued'))
                and type in (select value from json_each(?))
            ) where rn<=3""",
            (json.dumps(TOOLS),),
        ):
            recent[rid].append(status)
    for rid, name, start in active:
        if recent.get(rid) == ["failed"] * 3:
            alarms.append([rid, name, "3 consecutive tool errors", start])
    for (
        tid,
        title,
        driver,
        status,
        start,
    ) in db.execute(
        f"""select s.thread_id,t.title,s.driver,s.status,s.started_at
        from {P}subagents s
        join {P}threads t on t.thread_id=s.thread_id and t.deleted_at is null
        where s.completed_at is null and s.status not in ('failed','completed','interrupted')
        limit ?""",
        (LIVE_QUERY_LIMIT,),
    ):
        agents.append([access.mask(title or ""), "↳ " + (driver or "Agent"), status, start])
    for (
        tid,
        title,
        key,
        kind,
        stamp,
    ) in db.execute(
        f"""select q.thread_id,t.title,q.runtime_request_id,q.kind,q.created_at
        from {P}runtime_requests q
        join {P}threads t on t.thread_id=q.thread_id and t.deleted_at is null
        where q.resolved_at is null and q.status not in ('resolved','cancelled')
        limit ?""",
        (LIVE_QUERY_LIMIT,),
    ):
        alarms.append([key, access.mask(title or ""), kind + " pending", stamp])
    return {
        "agents": agents[:MAX_LIVE_AGENTS],
        "alerts": alarms[:MAX_LIVE_ALERTS],
    }


def search(db, query):
    result = []
    needle = query.casefold()
    for title, kind, stamp, raw in db.execute(
        f"""select t.title,i.type,i.updated_at,i.payload_json
        from {P}turn_items i
        join {P}threads t on t.thread_id=i.thread_id and t.deleted_at is null
        where i.type in (select value from json_each(?)) order by i.rowid desc""",
        (json.dumps([*TOOLS, "user_message", "assistant_message"]),),
    ):
        item = json.loads(raw)
        text = " ".join(
            str(item.get(k) or "")
            for k in ("text", "toolName", "input", "output", "diffStr", "prompt")
        )
        if needle not in text.casefold():
            continue
        text = access.mask(text)
        pos = text.casefold().find(needle)
        if pos >= 0:
            result.append(
                [
                    access.mask(title or ""),
                    kind,
                    stamp,
                    text[max(0, pos - 60) : pos + len(query) + 120],
                ]
            )
            if len(result) >= 50:
                break
    return result


def history(db, tid):
    if not has_thread(db, tid) or not archive_exists():
        return []
    with closing(archive(read_only=True)) as out:
        return [
            list(r)
            for r in out.execute(
                """with items as (
            select turn,sum(case when kind='chat' then tokens end) chat,
            sum(case when kind='tool' then tokens end) tool from counts where tid=? group by turn)
            select stamp,used,capacity,cached,chat,tool from samples left join items using(turn)
            where tid=? order by stamp desc limit 500""",
                (tid, tid),
            )
        ]


last_sample = None
busy = threading.BoundedSemaphore(2)


def alert_keys(alarms):
    return {(key, state) for key, _, state, _ in alarms}


def notify(changes):
    # Never pass a thread title or server-provided text to AppleScript.
    if not changes:
        return
    message = (
        "承認・入力待ちがあります"
        if any(s.endswith(" pending") for _, s in changes)
        else "実行失敗またはツールの連続エラーがあります"
    )
    try:
        subprocess.run(
            [
                "/usr/bin/osascript",
                "-e",
                f'display notification "{message}" with title "R3Code Studio"',
            ],
            check=True,
            timeout=3,
        )
    except (OSError, subprocess.SubprocessError):
        print("Notification unavailable", flush=True)


def collect():
    global last_sample
    previous = None
    since = ""
    day = None
    while True:
        now = datetime.datetime.now(datetime.UTC)
        try:
            with closing(source()) as db, closing(archive()) as out:
                days = access.load(STATE)["days"]
                cutoff = (
                    (now - datetime.timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
                    if days
                    else ""
                )
                if days and day != (days, now.date()):
                    since = ""
                capture(db, out, since, cutoff)
                day = (days, now.date())
                alerts = alert_keys(live(db)["alerts"])
            if previous is not None:
                notify(alerts - previous)
            previous = alerts
            since = (now - datetime.timedelta(seconds=10)).strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            )
            last_sample = time.time()
        except (
            sqlite3.Error,
            OSError,
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
        ) as error:
            print("Collector error:", type(error).__name__, flush=True)
        time.sleep(5)


quota_lock = threading.Lock()
quota_cache = None
quota_expiry = 0.0


def vibe_budget():
    global quota_cache, quota_expiry
    with quota_lock:
        if time.monotonic() >= quota_expiry:
            python = HOME / ".local/share/uv/tools/mistral-vibe/bin/python"
            quota_cache = None
            try:
                response = subprocess.run(
                    [str(python), "-I", "-B", str(ROOT / "vibe_quota.py")],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    cwd=HOME,
                    check=True,
                    timeout=8,
                )
                quota_cache = json.loads(response.stdout)
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
            quota_expiry = time.monotonic() + (60 if quota_cache else 20)
        return quota_cache


def quota_response(detail):
    account = {
        "id": "mistral-vibe",
        "label": "Plan usage unavailable",
        "providerInstanceId": "acpRegistry_mistral_vibe",
        "windows": [],
    }
    if detail:
        account["label"] = detail.get("plan") or "Vibe"
        if detail.get("payg"):
            account["label"] += " · Pay-as-you-go enabled"
        window = {
            "id": "vibe-monthly",
            "kind": "monthly",
            "label": "Monthly",
            "usedPercent": min(100, detail["used"]),
        }
        if detail.get("reset"):
            window["resetsAt"] = detail["reset"]
        account["windows"].append(window)
    return {"version": 1, "accounts": [account]}


nexus_lock = threading.Lock()
nexus_cache = None
nexus_expiry = 0.0


def nexus_budget():
    global nexus_cache, nexus_expiry
    with nexus_lock:
        if time.monotonic() >= nexus_expiry:
            nexus_cache = None
            try:
                response = subprocess.run(
                    [sys.executable, "-I", "-B", str(ROOT / "nexus_quota.py")],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    cwd=HOME,
                    check=True,
                    timeout=12,
                )
                nexus_cache = json.loads(response.stdout)
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
            nexus_expiry = time.monotonic() + (60 if nexus_cache else 20)
        return nexus_cache


def nexus_quota_response(detail):
    account = {
        "id": "fireworks-nexus",
        "label": "Plan usage unavailable",
        "providerInstanceId": "dsh_nexus",
        "windows": [],
    }
    if detail:
        account["label"] = detail.get("plan") or "Nexus"
        if detail.get("payg"):
            account["label"] += " · Pay-as-you-go enabled"
        for key, window_id, kind, label in (
            ("session", "nexus-session", "session", "5-hour"),
            ("monthly", "nexus-monthly", "monthly", "Monthly"),
        ):
            window = detail.get(key)
            if not isinstance(window, dict) or window.get("used") is None:
                continue
            item = {
                "id": window_id,
                "kind": kind,
                "label": label,
                "usedPercent": min(100, max(0, window["used"])),
            }
            if window.get("reset"):
                item["resetsAt"] = window["reset"]
            account["windows"].append(item)
    return {"version": 1, "accounts": [account]}


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code, body=b"", mime="application/json"):
        if hasattr(self, "device"):
            try:
                self.server.access.record(
                    self.device, self.path.partition("?")[0], code
                )
            except sqlite3.Error:
                print("Audit write failed", flush=True)
        self.send_response(code)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if (
            self.path.startswith(APP_ROUTES)
            and self.headers.get("Origin") == "tauri://localhost"
        ):
            self.send_header("Access-Control-Allow-Origin", "tauri://localhost")
            self.send_header("Access-Control-Allow-Headers", "X-R3-Studio")
            self.send_header("Access-Control-Allow-Methods", "GET")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send(204 if self.path.startswith(APP_ROUTES) else 403)

    def do_GET(self):
        # Only the official server on this host needs the T3 quota response.
        if (
            self.path in ("/vibe-quota", "/nexus-quota")
            and self.headers.get("Host") == "127.0.0.1:18994"
            and not self.headers.get("X-Forwarded-For")
        ):
            if self.path == "/vibe-quota":
                print("Vibe quota requested", flush=True)
                body = quota_response(vibe_budget())
            else:
                print("Nexus quota requested", flush=True)
                body = nexus_quota_response(nexus_budget())
            return self.send(200, json.dumps(body).encode())
        route = self.path.partition("?")[0]
        code, self.device, role = self.server.access.authorize(
            self.headers, self.server.login, route
        )
        if code != 200:
            return self.send(code)
        if route not in access.ROUTES:
            return self.send(404)
        files = {
            "/": ("index.html", "text/html"),
            "/app.js": ("app.js", "text/javascript"),
            "/style.css": ("style.css", "text/css"),
        }
        if route in files:
            name, mime = files[route]
            return self.send(200, (ROOT / name).read_bytes(), mime)
        if self.headers.get("X-R3-Studio") != "1":
            return self.send(403)
        if route == "/health":
            return self.send(200, json.dumps({"version": VERSION}).encode())
        if route == "/security":
            return self.send(
                200,
                json.dumps(
                    {
                        "role": role,
                        "device": self.device,
                        "recent": self.server.access.recent(self.device),
                    }
                ).encode(),
            )
        path = urllib.parse.urlsplit(self.path)
        arg = urllib.parse.parse_qs(path.query).get("q", [""])[0].strip()
        if not busy.acquire(timeout=3):
            return self.send(429)
        try:
            with closing(source()) as db:
                if path.path == "/vibe":
                    result = vibe_budget()
                elif path.path == "/live":
                    result = {**live(db), "sample": last_sample}
                elif path.path == "/totals":
                    result = totals(db, titles(db))
                elif path.path == "/usage":
                    qs = urllib.parse.parse_qs(path.query)
                    env = qs.get("env", [""])[0]
                    since_day = qs.get("sinceDay", [""])[0].strip()
                    until_day = qs.get("untilDay", [""])[0].strip()
                    if (
                        env != (SOURCE / "environment-id").read_text().strip()
                        or len(since_day) != 10
                        or len(until_day) != 10
                    ):
                        return self.send(400)
                    result = usage_summary.summarize(
                        env_id=env,
                        since_day=since_day,
                        until_day=until_day,
                        time_zone=qs.get("timeZone", ["UTC"])[0] or "UTC",
                        resolution=qs.get("resolution", ["day"])[0] or "day",
                        since_time=qs.get("sinceTime", [None])[0],
                        until_time=qs.get("untilTime", [None])[0],
                    )
                elif path.path == "/insights":
                    qs = urllib.parse.parse_qs(path.query)
                    env = qs.get("env", [""])[0]
                    since_day = qs.get("sinceDay", [""])[0].strip()
                    until_day = qs.get("untilDay", [""])[0].strip()
                    if (
                        env != (SOURCE / "environment-id").read_text().strip()
                        or len(since_day) != 10
                        or len(until_day) != 10
                    ):
                        return self.send(400)
                    since_ms, until_ms = insights.window_ms(
                        since_day,
                        until_day,
                        qs.get("timeZone", ["UTC"])[0] or "UTC",
                        qs.get("sinceTime", [None])[0],
                        qs.get("untilTime", [None])[0],
                    )
                    result = insights.analyze(
                        db, since_ms, until_ms, titles=titles(db)
                    )
                elif path.path in ("/counts", "/speed", "/context"):
                    env = urllib.parse.parse_qs(path.query).get("env", [""])[0]
                    if env != (
                        SOURCE / "environment-id"
                    ).read_text().strip() or not has_thread(db, arg):
                        return self.send(404)
                    if path.path == "/speed":
                        result = speed.measure(db, arg)
                    elif path.path == "/context":
                        result = context_breakdown.measure(db, arg)
                    elif not archive_exists():
                        result = {}
                    else:
                        with closing(archive(read_only=True)) as out:
                            result = dict(
                                out.execute(
                                    "select id,tokens from outputs where tid=? order by rowid desc limit ?",
                                    (arg, MAX_COUNTS),
                                )
                            )
                elif path.path == "/history":
                    result = history(db, arg)
                elif path.path == "/search" and 1 <= len(arg) <= 128:
                    result = search(db, arg)
                else:
                    return self.send(400)
            body = json.dumps(result).encode()
        except (
            sqlite3.Error,
            OSError,
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
        ) as error:
            print("Request error:", type(error).__name__, flush=True)
            return self.send(503)
        finally:
            busy.release()
        self.send(200, body)


if __name__ == "__main__":
    os.umask(0o077)
    address = ("127.0.0.1", 18994)
    login = (STATE / "login").read_text().strip()
    if not login:
        raise SystemExit("Missing Tailscale identity")
    with closing(archive()):
        pass
    with http.server.ThreadingHTTPServer(address, Handler) as server:
        server.login = login
        server.access = access.Access(STATE)
        threading.Thread(target=collect, daemon=True).start()
        server.serve_forever()

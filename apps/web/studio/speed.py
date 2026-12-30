"""How fast each model call really wrote, from the records every harness keeps on this Mac.

T3 Code stores a turn's length, not when a model started writing, and for some harnesses no token
counts either. Every file here is only read. A call is a tuple:

    (start, first, last, output, input, cached)

start = request sent, first = first output, last = output ended, in epoch seconds or None when the
harness does not record it. Tokens are the call's own; input includes what was cached.
"""

import bisect
import collections
import datetime
import json
import os
import pathlib
import re
import shutil
import sqlite3
import subprocess
import threading
from contextlib import closing

HOME = pathlib.Path.home()
T3 = HOME / ".t3/userdata"
CLAUDE = HOME / ".claude/projects"
CODEX = HOME / ".codex"
OPENCODE = HOME / ".local/share/opencode/opencode.db"
DSH = HOME / ".dsh/sessions"
VIBE = HOME / ".vibe/logs/session/unified"
PI = HOME / ".pi/agent/sessions"
P = "orchestration_v2_projection_"
SESSION = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{7,127}")
# Antigravity sometimes hands over a finished reply in one burst, which is not writing speed.
ANTIGRAVITY_BURST = 1000
# A Mac asleep in the middle of a reply leaves hours between a few tokens.
STALL_SECONDS = 60
STALL_SPEED = 5


def epoch(stamp):
    return datetime.datetime.fromisoformat(stamp).timestamp()


# Session files run to a hundred megabytes and grow while they are watched, so each is read once
# and then only from where the last read stopped. Rotated logs keep their inode.
KEPT_FILES = 96
_files = collections.OrderedDict()


def tail(path, feed):
    """The state `feed(state, line)` built from every complete line of an append-only file."""
    with path.open("rb") as file:
        stat = os.fstat(file.fileno())
        key = (stat.st_dev, stat.st_ino, feed)
        offset, state = _files.pop(key, (0, {}))
        if stat.st_size < offset:
            offset, state = 0, {}
        file.seek(offset)
        for line in file:
            if not line.endswith(b"\n"):
                break
            offset += len(line)
            try:
                feed(state, line)
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
    _files[key] = (offset, state)
    while len(_files) > KEPT_FILES:
        _files.popitem(last=False)
    return state


def whole(path, read):
    """`read(path)`, kept until the file changes."""
    stat = path.stat()
    key = (stat.st_dev, stat.st_ino, read)
    stamp = (stat.st_mtime_ns, stat.st_size)
    kept, state = _files.pop(key, (None, None))
    if kept != stamp:
        state = read(path)
    _files[key] = (stamp, state)
    while len(_files) > KEPT_FILES:
        _files.popitem(last=False)
    return state


def unpacked(path):
    """Lines of a zstd file, up to where its writer has got."""
    try:
        from compression import zstd
    except ImportError:
        binary = shutil.which("zstd") or "/opt/homebrew/bin/zstd"
        done = subprocess.run(
            [binary, "-dc", str(path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=20,
        )
        yield from done.stdout.splitlines()
        return
    with zstd.open(path, "rb") as file:
        try:
            yield from file
        except (EOFError, zstd.ZstdError):
            return


def claude_usage(usage):
    cached = usage.get("cache_read_input_tokens") or 0
    fresh = usage.get("input_tokens") or 0
    written = usage.get("cache_creation_input_tokens") or 0
    return (usage.get("output_tokens") or 0, fresh + cached + written, cached)


def claude_log(ends, line):
    """T3's log of the SDK stream: exact, but rotated away after a while."""
    if b'"stream_event"' not in line or b'"message_' not in line:
        return
    payload = json.loads(line[line.index(b"{") :])["event"]["payload"]
    event = payload["event"]
    if payload.get("parent_tool_use_id"):
        return
    stamp = epoch(line[1 : line.index(b"]")].decode())
    key = (payload["session_id"], payload["api_message_id"])
    if event["type"] == "message_start":
        ends["start", *key] = (stamp, payload.get("ttft_ms"), claude_usage(event["message"]["usage"]))
    elif event["type"] == "message_delta":
        ends["end", *key] = (stamp, claude_usage(event["usage"]))


def claude_transcript(calls, line):
    """Every call, but timed only by how long its first block took."""
    if b'"type":"assistant"' not in line:
        return
    entry = json.loads(line)
    if entry.get("type") != "assistant" or entry.get("isSidechain"):
        return
    message = entry["message"]
    if message.get("model") == "<synthetic>":
        return
    stamp = epoch(entry["timestamp"])
    usage = claude_usage(message["usage"])
    known = calls.get(message["id"])
    if known:
        _, first, last, *before = known
        # A message spans several lines; the count grows until it is final.
        calls[message["id"]] = (None, first, max(last, stamp), *max(usage, tuple(before)))
        return
    took = entry.get("thinkingDurationMs", entry.get("toolInputStreamMs"))
    first = stamp - took / 1000 if isinstance(took, (int, float)) else None
    calls[message["id"]] = (None, first, stamp, *usage)


def claude(session, thread):
    calls = {}
    for path in CLAUDE.glob(f"*/{session}.jsonl"):
        calls.update(tail(path, claude_transcript))
    name = re.sub(r"[^A-Za-z0-9_-]", "-", thread)
    # A rotation can fall between a reply's start and its end.
    ends = {}
    for path in (T3 / "logs/provider").glob(f"events.{name}.log*"):
        ends.update(tail(path, claude_log))
    for (kind, owner, key), end in ends.items():
        if kind != "end" or owner != session or ("start", owner, key) not in ends:
            continue
        last, usage = end
        first, wait, early = ends["start", owner, key]
        start = None if wait is None else first - wait / 1000
        # The whole reply came at once, so nothing was seen being written.
        if early[0] == usage[0] and last - first < 0.1:
            first = None
        calls[key] = (start, first, last, *usage)
    return calls.values()


def codex_rollout(calls, line):
    # `token_count` repeats a call's usage; this record is written once per call.
    if b'"token_usage_record"' not in line:
        return
    entry = json.loads(line)
    payload = entry["payload"]
    usage = payload["usage"]
    calls[payload.get("response_id") or len(calls)] = (
        None,
        None,
        epoch(entry["timestamp"]),
        usage["output_tokens"],
        usage["input_tokens"],
        usage.get("cached_input_tokens") or 0,
    )


def codex_archive(path):
    calls = {}
    for line in unpacked(path):
        try:
            codex_rollout(calls, line)
        except (ValueError, KeyError, TypeError):
            continue
    return calls


def codex(session, _thread):
    for folder in ("sessions/*/*/*", "archived_sessions"):
        for path in CODEX.glob(f"{folder}/rollout-*{session}.jsonl"):
            return tail(path, codex_rollout).values()
        for path in CODEX.glob(f"{folder}/rollout-*{session}.jsonl.zst"):
            return whole(path, codex_archive).values()
    return ()


def opencode(session, _thread):
    if not OPENCODE.exists():
        return
    with closing(sqlite3.connect(OPENCODE.as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute(
            "select data from session_message where session_id=? and type='assistant'",
            (session,),
        ).fetchall()
    for (raw,) in rows:
        data = json.loads(raw)
        time, tokens = data.get("time") or {}, data.get("tokens") or {}
        cache = tokens.get("cache") or {}
        cached = cache.get("read") or 0
        # `output` leaves out reasoning here.
        output = (tokens.get("output") or 0) + (tokens.get("reasoning") or 0)
        start, first, last = (
            time.get(key) and time[key] / 1000 for key in ("created", "firstToken", "streamed")
        )
        yield (
            start,
            first,
            last,
            output,
            (tokens.get("input") or 0) + cached + (cache.get("write") or 0),
            cached,
        )


def protobuf(data):
    """Field number to its values: ints, or bytes for anything nested."""
    fields = {}
    at = 0

    def number():
        nonlocal at
        value = shift = 0
        while True:
            byte = data[at]
            at += 1
            value |= (byte & 127) << shift
            if byte < 128:
                return value
            shift += 7

    while at < len(data):
        tag = number()
        if tag & 7 == 0:
            fields.setdefault(tag >> 3, []).append(number())
        elif tag & 7 == 2:
            size = number()
            fields.setdefault(tag >> 3, []).append(data[at : at + size])
            at += size
        elif tag & 7 in (1, 5):
            at += 8 if tag & 7 == 1 else 4
        else:
            raise ValueError("Unknown protobuf field")
    return fields


def antigravity(session, _thread):
    paths = [
        *(T3 / "providers/antigravity").glob(f"*/antigravity*/conversations/{session}.db"),
        *(HOME / ".gemini").glob(f"antigravity*/conversations/{session}.db"),
    ]
    if not paths:
        return
    path = max(paths, key=lambda found: found.stat().st_mtime)
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
        rows = db.execute("select metadata from steps order by idx").fetchall()
    seen = set()
    for (raw,) in rows:
        step = protobuf(raw or b"")
        if 9 not in step:
            continue
        usage = protobuf(step[9][0])
        response = usage.get(11, [None])[0]
        if response in seen:
            continue
        if response is not None:
            seen.add(response)

        def moment(field):
            if field not in step:
                return None
            stamp = protobuf(step[field][0])
            return stamp.get(1, [0])[0] + stamp.get(2, [0])[0] / 1e9 or None

        def count(field):
            return usage.get(field, [0])[0]

        start, first, last = moment(1), moment(6), moment(7)
        output = count(3)
        if first and last and output > ANTIGRAVITY_BURST * (last - first):
            first = None
        yield (start, first, last, output, count(2) + count(4) + count(5), count(5))


def dsh_session(path):
    calls = []
    started = {}
    for line in unpacked(path):
        try:
            entry = json.loads(line)
            data = entry.get("data") or {}
            if entry["type"] == "step/start":
                started[data["turn"], data["step"]] = entry["time"] / 1000
            if entry["type"] != "assistant/message":
                continue
            usage = data.get("usage") or {}
            stream = data.get("stream") or []
            cached = usage.get("cacheReadTokens") or 0
            calls.append(
                (
                    started.get((data["turn"], data["step"])),
                    stream[0]["time"] / 1000 if len(stream) > 1 else None,
                    (stream[-1]["time"] if stream else entry["time"]) / 1000,
                    usage.get("outputTokens") or 0,
                    (usage.get("inputTokens") or 0) + cached,
                    cached,
                )
            )
        except (ValueError, KeyError, TypeError):
            continue
    return calls


def dsh(session, _thread):
    for path in DSH.glob(f"*/{session}/session.v*.jsonl.zstd"):
        return whole(path, dsh_session)
    return ()


def vibe_journal(state, line):
    """The journal numbers its records; a call's times are those of the inputs around it."""
    if not any(
        mark in line for mark in (b'"core_input"', b'"llm_call"', b'"completion_succeeded"')
    ):
        return
    entry = json.loads(line)
    payload = entry["payload"]
    if entry["type"] == "core_input":
        turn = payload["input"]
        stamp = turn["determinism"]["time_unix_ms"] / 1000
        state["now"] = stamp
        state.setdefault("since", stamp)
        command = turn.get("command") or {}
        if command.get("type") == "completion_succeeded":
            state.setdefault("ended", {})[command["action_id"]] = stamp
    elif entry["type"] == "action_intent" and payload["request"]["type"] == "llm_call":
        state.setdefault("sent", {})[payload["action_id"]] = state.get("now")
    elif entry["type"] == "action_result":
        result = payload["result"]
        if result["type"] == "completion_succeeded":
            state.setdefault("usage", {})[payload["action_id"]] = result["result"]["usage"]


def vibe(session, _thread):
    for path in sorted((VIBE / session / "journal").glob("*.jsonl")):
        state = tail(path, vibe_journal)
        for key, usage in state.get("usage", {}).items():
            yield (
                state.get("sent", {}).get(key),
                None,
                state.get("ended", {}).get(key),
                usage.get("output_tokens") or 0,
                usage.get("input_tokens") or 0,
                usage.get("cached_input_tokens") or 0,
            )


def vibe_since(session):
    """When the journal starts: Vibe drops its oldest part as it grows."""
    states = [
        tail(path, vibe_journal) for path in (VIBE / session / "journal").glob("*.jsonl")
    ]
    return min((state["since"] for state in states if "since" in state), default=None)


def pi_session(calls, line):
    if b'"assistant"' not in line:
        return
    entry = json.loads(line)
    message = entry.get("message") or {}
    if entry.get("type") != "message" or message.get("role") != "assistant":
        return
    if message.get("stopReason") in ("error", "aborted", "pending"):
        return
    usage = message["usage"]
    cached = usage.get("cacheRead") or 0
    calls[len(calls)] = (
        message["timestamp"] / 1000,
        None,
        epoch(entry["timestamp"]),
        usage.get("output") or 0,
        (usage.get("input") or 0) + cached + (usage.get("cacheWrite") or 0),
        cached,
    )


def pi(session, _thread):
    for path in PI.glob(f"**/*_{session}.jsonl"):
        return tail(path, pi_session).values()
    return ()


def acp(session, thread):
    # T3 runs both through its ACP registry driver; only one of them knows the session.
    return [*dsh(session, thread), *vibe(session, thread)]


READERS = {
    "claudeAgent": claude,
    "codex": codex,
    "opencode": opencode,
    "antigravity": antigravity,
    "acpRegistry": acp,
    "pi": pi,
}


FIELDS = ("calls", "input", "cached", "output", "streamed", "streaming", "waits", "waited")


def add(row, call):
    start, first, last, output, given, cached = call
    row["calls"] += 1
    row["output"] += output
    row["input"] += given
    row["cached"] += cached
    if not output or first is None or last is None or last <= first:
        return
    if last - first > STALL_SECONDS and output < STALL_SPEED * (last - first):
        return
    row["streamed"] += output
    row["streaming"] += last - first
    if start is not None and first >= start:
        row["waits"] += 1
        row["waited"] += first - start


def turn_at(turns, starts, stamp):
    """The turn a call belongs to, or None: a fork's past, or work done in a terminal."""
    at = bisect.bisect_right(starts, stamp) - 1
    if at >= 0 and (turns[at][1] is None or stamp <= turns[at][1] + 1):
        return at
    # T3 can note a turn's start just after its first reply.
    if at + 1 < len(turns) and starts[at + 1] - stamp <= 1.5:
        return at + 1
    return None


_reading = threading.Lock()


def measure(db, thread):
    """What each of a thread's provider turns wrote, by provider turn id."""
    turns = collections.defaultdict(list)
    # A provider thread can move to a new session; the attempt remembers the one it ran in.
    for turn, driver, attempt, current, start, end in db.execute(
        f"""select p.provider_turn_id,t.driver,json_extract(a.payload_json,'$.nativeThreadId'),
        json_extract(t.payload_json,'$.nativeThreadRef.nativeId'),p.started_at,p.completed_at
        from {P}provider_turns p join {P}provider_threads t using(provider_thread_id)
        left join {P}run_attempts a on a.attempt_id=p.run_attempt_id
        where p.thread_id=? and p.started_at is not null order by p.started_at""",
        (thread,),
    ):
        session = attempt or current or ""
        if driver in READERS and SESSION.fullmatch(session):
            turns[driver, session].append((epoch(start), epoch(end) if end else None, turn))
    rows = collections.defaultdict(collections.Counter)
    with _reading:
        for (driver, session), own in turns.items():
            own.sort(key=lambda turn: turn[0])
            starts = [turn[0] for turn in own]
            try:
                calls = [*READERS[driver](session, thread)]
                since = vibe_since(session) if driver == "acpRegistry" else None
            except (OSError, ValueError, KeyError, TypeError, IndexError, sqlite3.Error) as error:
                print("Speed error:", driver, type(error).__name__, flush=True)
                continue
            for call in calls:
                stamp = call[2] or call[1] or call[0]
                at = stamp and turn_at(own, starts, stamp)
                if at is None or (since and own[at][0] < since - 60):
                    continue
                add(rows[own[at][2]], call)
    return {
        turn: {key: round(row[key], 3) for key in FIELDS} for turn, row in rows.items()
    }

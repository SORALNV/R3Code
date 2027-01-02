"""Usage summary buckets for Mistral Vibe and Fireworks Nexus from local session logs.

Every file here is only read. Returns a `UsageSummary`-shaped payload compatible with
`@t3tools/contracts/usage` (contractVersion 6) so the R3Code Usage page can merge Mistral Vibe
and Fireworks Nexus tokens, sessions, and estimated costs without touching the T3 server.
"""

import collections
import datetime
import fnmatch
import json
import os
import pathlib
import threading
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import speed

CONTRACT_VERSION = 6
HOUR_MS = 3_600_000
MAX_BUCKETS = 5000

# Cache parsed per-file call records by path and file identity to keep refreshes fast.
_FILE_CACHE = collections.OrderedDict()
_DIR_CACHE = collections.OrderedDict()
_CACHE_LOCK = threading.RLock()
MAX_CACHED_FILES = 512
_PRICING_LOCK = threading.Lock()
_PRICING_CACHE = (None, None)
_RATES_CACHE = (None, ({}, None))
_OVERRIDES_CACHE = (None, ({}, {}))


def _cached(path, parser):
    stat = path.stat()
    key = (str(path), stat.st_dev, stat.st_ino, parser)
    stamp = (stat.st_mtime_ns, stat.st_size)
    with _CACHE_LOCK:
        kept, value = _FILE_CACHE.pop(key, (None, None))
        if kept != stamp:
            value = parser(path)
        _FILE_CACHE[key] = (stamp, value)
        while len(_FILE_CACHE) > MAX_CACHED_FILES:
            _FILE_CACHE.popitem(last=False)
        return value


def _entries(directory):
    try:
        stat = directory.stat()
    except OSError:
        return ()
    key = (
        str(directory),
        stat.st_dev,
        stat.st_ino,
        stat.st_mtime_ns,
        stat.st_ctime_ns,
    )
    with _CACHE_LOCK:
        if key in _DIR_CACHE:
            _DIR_CACHE.move_to_end(key)
            return _DIR_CACHE[key]
    try:
        paths = tuple(sorted(directory.iterdir()))
    except OSError:
        paths = ()
    with _CACHE_LOCK:
        _DIR_CACHE[key] = paths
        while len(_DIR_CACHE) > MAX_CACHED_FILES:
            _DIR_CACHE.popitem(last=False)
        return paths


def _files(directory, pattern):
    return tuple(
        path for path in _entries(directory) if fnmatch.fnmatchcase(path.name, pattern)
    )


def _dsh_files(dsh_dir):
    paths = []
    for project in _entries(dsh_dir):
        if not project.is_dir():
            continue
        for session in _entries(project):
            if not session.is_dir():
                continue
            for path in _entries(session):
                name = path.name
                if name.startswith("session.v") and name.endswith(".jsonl.zstd"):
                    paths.append(path)
    return tuple(sorted(paths))


def _parse_iso_ms(value):
    if not value or not isinstance(value, str):
        return None
    try:
        dt = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        return int(dt.timestamp() * 1000)
    except ValueError:
        return None


def _day_bounds_ms(since_day, until_day, tz):
    start = datetime.datetime.fromisoformat(since_day + "T00:00:00").replace(tzinfo=tz)
    end = datetime.datetime.fromisoformat(until_day + "T00:00:00").replace(tzinfo=tz) + datetime.timedelta(
        days=1
    )
    return int(start.timestamp() * 1000), int(end.timestamp() * 1000)


def _parse_vibe_journal(path):
    """Returns list of (stamp_ms, uncached_in, cached_in, out_tok)."""
    records = []
    now_ms = None
    ended = {}
    usages = {}
    with path.open("rb") as file:
        for line in file:
            if not any(
                mark in line for mark in (b'"core_input"', b'"completion_succeeded"')
            ):
                continue
            try:
                entry = json.loads(line)
                payload = entry.get("payload") or {}
                kind = entry.get("type")
                if kind == "core_input":
                    inp = payload.get("input") or {}
                    stamp = (inp.get("determinism") or {}).get("time_unix_ms")
                    if isinstance(stamp, (int, float)):
                        now_ms = int(stamp)
                    cmd = inp.get("command") or {}
                    if cmd.get("type") == "completion_succeeded" and cmd.get("action_id"):
                        ended[cmd["action_id"]] = now_ms
                elif kind == "action_result":
                    res = payload.get("result") or {}
                    if res.get("type") == "completion_succeeded":
                        action_id = payload.get("action_id")
                        usage = (res.get("result") or {}).get("usage") or {}
                        usages[action_id] = (ended.get(action_id) or now_ms, usage)
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
    for stamp_ms, usage in usages.values():
        if stamp_ms is None:
            continue
        inp_tok = max(0, int(usage.get("input_tokens") or 0))
        cached_tok = min(inp_tok, max(0, int(usage.get("cached_input_tokens") or 0)))
        uncached_tok = max(0, inp_tok - cached_tok)
        out_tok = max(0, int(usage.get("output_tokens") or 0))
        if uncached_tok or cached_tok or out_tok:
            records.append((stamp_ms, uncached_tok, cached_tok, out_tok))
    return records


def _empty_vibe_session():
    return {
        "model": None,
        "parent": None,
        "usage": {},
        "createdAt": None,
        "updatedAt": None,
    }


def _parse_vibe_session(path):
    try:
        entry = json.loads(path.read_text(encoding="utf-8")).get("entry") or {}
    except (OSError, ValueError, TypeError, AttributeError):
        entry = {}
    metadata = entry.get("metadata") or {}
    session = entry.get("session") or {}
    return {
        "model": metadata.get("active_model"),
        "parent": metadata.get("parent_session_id"),
        "usage": session.get("tokenUsage") or {},
        "createdAt": session.get("createdAt"),
        "updatedAt": session.get("updatedAt"),
    }


def _load_vibe_sessions(vibe_dir, session_dirs=None):
    """Session metadata keyed by directory name, including cumulative tokenUsage."""
    sessions = {}
    for session_dir in (
        vibe_dir.iterdir() if session_dirs is None else session_dirs
    ):
        if not session_dir.is_dir():
            continue
        try:
            sessions[session_dir.name] = _cached(
                session_dir / "listing-summary.json", _parse_vibe_session
            )
        except OSError:
            sessions[session_dir.name] = _empty_vibe_session()
    return sessions


def _vibe_model(sessions, session_id):
    seen = set()
    current = session_id
    while isinstance(current, str) and current and current not in seen:
        seen.add(current)
        meta = sessions.get(current)
        if not meta:
            break
        model = meta.get("model")
        if isinstance(model, str) and model.strip():
            return model.strip()
        current = meta.get("parent")
    return "mistral-vibe"


def _vibe_missing_records(meta, parsed):
    """Reconstruct usage whose journal segments Vibe already pruned.

    Vibe keeps cumulative session.tokenUsage in listing-summary.json while
    deleting old journal segments. The missing tokens are spread across the
    session's span before the earliest remaining journal record so hourly and
    daily windows keep their shape.
    """
    usage = meta.get("usage") if isinstance(meta, dict) else None
    if not isinstance(usage, dict):
        return []
    try:
        input_tok = max(0, int(usage.get("inputTokens") or 0))
        cached_tok = min(input_tok, max(0, int(usage.get("cachedInputTokens") or 0)))
        out_tok = max(0, int(usage.get("outputTokens") or 0))
    except (TypeError, ValueError):
        return []
    parsed_totals = (
        sum(record[1] for record in parsed),
        sum(record[2] for record in parsed),
        sum(record[3] for record in parsed),
    )
    missing = [
        max(0, summary - current)
        for summary, current in zip((input_tok - cached_tok, cached_tok, out_tok), parsed_totals)
    ]
    if not any(missing):
        return []
    end = meta.get("updatedAt")
    stamps = [record[0] for record in parsed if isinstance(record[0], (int, float))]
    if stamps:
        end = min(end, min(stamps)) if isinstance(end, (int, float)) else min(stamps)
    start = meta.get("createdAt")
    if not isinstance(start, (int, float)) or start <= 0:
        start = end
    if not isinstance(end, (int, float)) or end <= 0:
        return []
    start, end = max(0, int(start)), int(end)
    if end <= start:
        return [(end, missing[0], missing[1], missing[2])]
    duration = end - start
    chunks = min(max(1, (duration + HOUR_MS - 1) // HOUR_MS), 744)
    records = []
    allocated = [0, 0, 0]
    for index in range(chunks):
        segment_start = start + (duration * index) // chunks
        segment_end = start + (duration * (index + 1)) // chunks
        if segment_end <= segment_start:
            continue
        values = []
        for token_index in range(3):
            target = (missing[token_index] * (index + 1)) // chunks
            values.append(target - allocated[token_index])
            allocated[token_index] = target
        if any(values):
            records.append(
                ((segment_start + segment_end) // 2, values[0], values[1], values[2])
            )
    return records


def _parse_dsh_fireworks(path):
    """Returns list of (stamp_ms, model, uncached_in, cached_in, out_tok) for Fireworks calls."""
    records = []
    cur_provider = None
    cur_model = "fireworks-nexus"
    for line in speed.unpacked(path):
        if not any(
            mark in line
            for mark in (b'"request/header"', b'"model/selection"', b'"assistant/message"')
        ):
            continue
        try:
            entry = json.loads(line)
            kind = entry.get("type")
            data = entry.get("data") or {}
            if kind == "request/header":
                cfg = (data.get("header") or {}).get("config") or {}
                if isinstance(cfg.get("provider"), str):
                    cur_provider = cfg["provider"]
                if isinstance(cfg.get("model"), str) and cfg["model"].strip():
                    cur_model = cfg["model"].strip()
            elif kind == "model/selection":
                if isinstance(data.get("provider"), str):
                    cur_provider = data["provider"]
                if isinstance(data.get("model"), str) and data["model"].strip():
                    cur_model = data["model"].strip()
            elif kind == "assistant/message" and cur_provider == "fireworks":
                usage = data.get("usage") or {}
                stamp_ms = entry.get("time")
                if not isinstance(stamp_ms, (int, float)):
                    continue
                uncached_tok = max(0, int(usage.get("inputTokens") or 0))
                cached_tok = max(0, int(usage.get("cacheReadTokens") or 0))
                out_tok = max(0, int(usage.get("outputTokens") or 0))
                if uncached_tok or cached_tok or out_tok:
                    records.append(
                        (int(stamp_ms), cur_model, uncached_tok, cached_tok, out_tok)
                    )
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return records


def _parse_rates(path):
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        fetched_at = doc.get("fetchedAt")
        if not isinstance(fetched_at, str):
            fetched_at = None
            if isinstance(doc.get("fetchedAtMs"), (int, float)):
                fetched_at = datetime.datetime.fromtimestamp(
                    doc["fetchedAtMs"] / 1000, datetime.UTC
                ).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        return doc.get("document") or {}, fetched_at
    except (OSError, ValueError, TypeError, AttributeError):
        return {}, None


def _load_rates():
    try:
        return _cached(speed.T3 / "usage-model-rates.json", _parse_rates)
    except OSError:
        return {}, None


# LiteLLM keys the studio providers' bare model names against.
_RATE_PREFIXES = {
    "mistralVibe": ("mistral/",),
    "mistral": ("mistral/",),
    "fireworksNexus": (
        "fireworks_ai/accounts/fireworks/routers/",
        "fireworks_ai/accounts/fireworks/models/",
    ),
    "fireworks": (
        "fireworks_ai/accounts/fireworks/routers/",
        "fireworks_ai/accounts/fireworks/models/",
    ),
}

# The Vibe CLI placeholder name when a session lacks its active model.
_RATE_ALIASES = {"mistral-vibe": "mistral-vibe-cli-latest"}


def _usable_rate(rate):
    return (
        isinstance(rate, dict)
        and rate.get("input_cost_per_token") is not None
        and rate.get("output_cost_per_token") is not None
    )


def _lookup_rate(rates, model, provider=None):
    if not rates or not model:
        return None
    names = [
        model,
        model.lower(),
        model.replace("p", "."),
        model.removesuffix("-ultrafast"),
    ]
    if model in _RATE_ALIASES:
        names.append(_RATE_ALIASES[model])
    candidates = []
    for name in names:
        candidates.append(name)
        for prefix in _RATE_PREFIXES.get(provider, ()):
            candidates.append(prefix + name)
    for candidate in candidates:
        rate = rates.get(candidate)
        if _usable_rate(rate):
            return rate
    return None


def _parse_price_overrides(path):
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError, AttributeError):
        return {}, {}
    raw_overrides = doc.get("usagePriceOverrides")
    raw_aliases = doc.get("usageModelAliases")
    overrides = {}
    if isinstance(raw_overrides, dict):
        for model, price in raw_overrides.items():
            if not isinstance(model, str) or not isinstance(price, dict):
                continue
            inp = price.get("inputCostPerMillionTokens")
            out = price.get("outputCostPerMillionTokens")
            if not isinstance(inp, (int, float)) or not isinstance(out, (int, float)):
                continue
            cache = price.get("cacheReadCostPerMillionTokens", inp)
            if not isinstance(cache, (int, float)):
                cache = inp
            overrides[model] = {
                "input_cost_per_token": inp / 1_000_000,
                "output_cost_per_token": out / 1_000_000,
                "cache_read_input_token_cost": cache / 1_000_000,
            }
    aliases = {
        model: target
        for model, target in (raw_aliases.items() if isinstance(raw_aliases, dict) else ())
        if isinstance(model, str) and isinstance(target, str) and target.strip()
    }
    return overrides, aliases


def _load_price_overrides():
    try:
        return _cached(speed.T3 / "settings.json", _parse_price_overrides)
    except OSError:
        return {}, {}


def _resolve_alias(aliases, model):
    seen = set()
    while model in aliases and model not in seen:
        seen.add(model)
        model = aliases[model]
    return model


def _file_key(path):
    try:
        stat = path.stat()
        return (str(path), stat.st_dev, stat.st_ino, stat.st_mtime_ns, stat.st_size)
    except OSError:
        return (str(path), None)


def load_pricing(rates_override=None):
    global _PRICING_CACHE, _RATES_CACHE, _OVERRIDES_CACHE
    if rates_override is not None:
        return {"rates": rates_override, "fetchedAt": None, "overrides": {}, "aliases": {}}
    rates_key = _file_key(speed.T3 / "usage-model-rates.json")
    overrides_key = _file_key(speed.T3 / "settings.json")
    key = (rates_key, overrides_key)
    with _PRICING_LOCK:
        if _PRICING_CACHE[0] == key:
            return _PRICING_CACHE[1]
        if _RATES_CACHE[0] == rates_key:
            rates, fetched_at = _RATES_CACHE[1]
        else:
            rates, fetched_at = None, None
        if _OVERRIDES_CACHE[0] == overrides_key:
            overrides, aliases = _OVERRIDES_CACHE[1]
        else:
            overrides, aliases = None, None
    if rates is None:
        rates, fetched_at = _load_rates()
        with _PRICING_LOCK:
            _RATES_CACHE = (rates_key, (rates, fetched_at))
    if overrides is None:
        overrides, aliases = _load_price_overrides()
        with _PRICING_LOCK:
            _OVERRIDES_CACHE = (overrides_key, (overrides, aliases))
    pricing = {
        "rates": rates,
        "fetchedAt": fetched_at,
        "overrides": overrides,
        "aliases": aliases,
    }
    with _PRICING_LOCK:
        _PRICING_CACHE = (key, pricing)
    return pricing


def rate_for(pricing, provider, model):
    if not pricing or not model:
        return None
    resolved = _resolve_alias(pricing.get("aliases") or {}, model)
    overrides = pricing.get("overrides") or {}
    for candidate in (model, resolved):
        rate = overrides.get(candidate)
        if _usable_rate(rate):
            return rate
    return _lookup_rate(pricing.get("rates") or {}, resolved, provider)


def _cost_for_call(rate, uncached_in, cached_in, out_tok):
    if not rate:
        return None
    in_cost = rate.get("input_cost_per_token")
    out_cost = rate.get("output_cost_per_token")
    cache_cost = rate.get("cache_read_input_token_cost")
    if in_cost is None or out_cost is None:
        return None
    c_in = uncached_in * in_cost
    c_cache = cached_in * (cache_cost if cache_cost is not None else in_cost)
    c_out = out_tok * out_cost
    savings = max(0.0, cached_in * in_cost - c_cache)
    return (c_in + c_cache + c_out, savings, (c_in, c_cache, c_out))


def _volume_id(path):
    try:
        st = path.stat()
        return f"{st.st_dev}:{st.st_ino}"
    except OSError:
        return "missing"


def summarize(
    env_id,
    since_day,
    until_day,
    time_zone="UTC",
    resolution="day",
    since_time=None,
    until_time=None,
    vibe_root=None,
    dsh_root=None,
    rates_override=None,
):
    started = time.monotonic()
    try:
        tz = ZoneInfo(time_zone)
    except ZoneInfoNotFoundError:
        tz = ZoneInfo("UTC")
        time_zone = "UTC"

    hourly = resolution == "hour"
    since_ms = _parse_iso_ms(since_time)
    until_ms = _parse_iso_ms(until_time)
    if since_ms is None or until_ms is None:
        since_ms, until_ms = _day_bounds_ms(since_day, until_day, tz)

    pricing = load_pricing(rates_override)
    rates = pricing["rates"]
    fetched_at = pricing["fetchedAt"]

    vibe_dir = pathlib.Path(vibe_root) if vibe_root is not None else speed.VIBE
    dsh_dir = pathlib.Path(dsh_root) if dsh_root is not None else speed.DSH

    buckets = {}
    vibe_sessions = set()
    vibe_files = 0
    nexus_sessions = set()
    nexus_files = 0
    rate_cache = {}

    def rate(provider, model):
        key = (provider, model)
        if key not in rate_cache:
            rate_cache[key] = rate_for(pricing, provider, model)
        return rate_cache[key]

    def add_record(provider, source_path, session_id, stamp_ms, model, uncached_in, cached_in, out_tok):
        if stamp_ms < since_ms or stamp_ms >= until_ms:
            return
        local_dt = datetime.datetime.fromtimestamp(stamp_ms / 1000, tz=tz)
        day = local_dt.strftime("%Y-%m-%d")
        if day < since_day or day > until_day:
            return
        hour_start = None
        if hourly:
            hour_idx = int((stamp_ms - since_ms) // HOUR_MS)
            h_ms = since_ms + hour_idx * HOUR_MS
            hour_start = datetime.datetime.fromtimestamp(
                h_ms / 1000, tz=datetime.UTC
            ).strftime("%Y-%m-%dT%H:%M:%S.000Z")

        key = (day, hour_start, provider, model, source_path)
        entry = buckets.get(key)
        if entry is None:
            entry = {
                "day": day,
                "hourStart": hour_start,
                "provider": provider,
                "model": model,
                "sourcePath": source_path,
                "uncached": 0,
                "cached": 0,
                "out": 0,
                "cost": 0.0,
                "savings": 0.0,
                "priced_cached": 0,
                "cat_in": 0.0,
                "cat_cache": 0.0,
                "cat_out": 0.0,
                "records": 0,
                "unpriced_records": 0,
                "unpriced_tokens": 0,
                "sessions": set(),
            }
            buckets[key] = entry

        entry["uncached"] += uncached_in
        entry["cached"] += cached_in
        entry["out"] += out_tok
        entry["records"] += 1
        entry["sessions"].add(session_id)
        if provider == "mistralVibe":
            vibe_sessions.add(session_id)
        else:
            nexus_sessions.add(session_id)

        priced = _cost_for_call(rate(provider, model), uncached_in, cached_in, out_tok)
        if priced is None:
            entry["unpriced_records"] += 1
            entry["unpriced_tokens"] += uncached_in + cached_in + out_tok
        else:
            cost_usd, savings_usd, (ci, cc, co) = priced
            entry["cost"] += cost_usd
            entry["savings"] += savings_usd
            entry["priced_cached"] += cached_in
            entry["cat_in"] += ci
            entry["cat_cache"] += cc
            entry["cat_out"] += co

    mtime_cutoff = since_ms / 1000 - 86400

    # 1. Mistral Vibe
    if vibe_dir.exists():
        source_path = str(vibe_dir.resolve())
        session_dirs = [path for path in _entries(vibe_dir) if path.is_dir()]
        sessions = _load_vibe_sessions(vibe_dir, session_dirs)
        for session_dir in session_dirs:
            journal_dir = session_dir / "journal"
            if not journal_dir.is_dir():
                continue
            sid = session_dir.name
            meta = sessions.get(sid) or {}
            model = _vibe_model(sessions, sid)
            recs = []
            for path in _files(journal_dir, "*.jsonl"):
                try:
                    st = path.stat()
                except OSError:
                    continue
                if st.st_size == 0 or st.st_mtime < mtime_cutoff:
                    continue
                vibe_files += 1
                try:
                    recs.extend(_cached(path, _parse_vibe_journal))
                except OSError:
                    continue
            for stamp_ms, u_in, c_in, out_tok in recs:
                add_record(
                    "mistralVibe", source_path, sid, stamp_ms, model, u_in, c_in, out_tok
                )
            for stamp_ms, u_in, c_in, out_tok in _vibe_missing_records(meta, recs):
                add_record(
                    "mistralVibe", source_path, sid, stamp_ms, model, u_in, c_in, out_tok
                )

    # 2. Fireworks Nexus (DeepSeek Harness sessions routed to Fireworks)
    if dsh_dir.exists():
        source_path = str(dsh_dir.resolve())
        for path in _dsh_files(dsh_dir):
            try:
                st = path.stat()
            except OSError:
                continue
            if st.st_size < 100 or st.st_mtime < mtime_cutoff:
                continue
            nexus_files += 1
            try:
                recs = _cached(path, _parse_dsh_fireworks)
            except OSError:
                continue
            if not recs:
                continue
            sid = path.parent.name
            for stamp_ms, model, u_in, c_in, out_tok in recs:
                add_record(
                    "fireworksNexus", source_path, sid, stamp_ms, model, u_in, c_in, out_tok
                )

    out_buckets = []
    entries = list(buckets.values())
    if len(entries) > MAX_BUCKETS:
        entries.sort(
            key=lambda entry: (
                entry["day"],
                entry["hourStart"] or "",
                entry["provider"],
                entry["model"],
                entry["sourcePath"],
            )
        )
        entries = entries[:MAX_BUCKETS]
    for entry in entries:
        cost_source = (
            "unpriced"
            if entry["unpriced_records"] == entry["records"]
            else "modelPriced"
        )
        bucket = {
            "day": entry["day"],
            "provider": entry["provider"],
            "model": entry["model"],
            "sourcePath": entry["sourcePath"],
            "totals": {
                "uncachedInputTokens": entry["uncached"],
                "cachedInputTokens": entry["cached"],
                "cacheCreationTokens": 0,
                "outputTokens": entry["out"],
                "reasoningTokens": 0,
            },
            "costUsd": round(entry["cost"], 6),
            "cacheSavingsUsd": round(entry["savings"], 6),
            "pricedCachedInputTokens": entry["priced_cached"],
            "costSource": cost_source,
            "records": entry["records"],
            "unpricedRecords": entry["unpriced_records"],
            "unpricedTokens": entry["unpriced_tokens"],
            "sessions": len(entry["sessions"]),
        }
        if entry["hourStart"] is not None:
            bucket["hourStart"] = entry["hourStart"]
        if cost_source == "modelPriced":
            bucket["categoryCostUsd"] = {
                "input": round(entry["cat_in"], 6),
                "cacheRead": round(entry["cat_cache"], 6),
                "cacheWrite": 0.0,
                "output": round(entry["cat_out"], 6),
            }
        out_buckets.append(bucket)

    sources = [
        {
            "fingerprint": {
                "hostId": env_id,
                "provider": "mistralVibe",
                "resolvedHomePath": str(vibe_dir.resolve()) if vibe_dir.exists() else str(vibe_dir),
                "volumeId": _volume_id(vibe_dir),
            },
            "status": "ok" if vibe_dir.exists() else "missing",
            "scannedFiles": vibe_files,
            "skippedFiles": 0,
            "malformedRecords": 0,
            "distinctSessions": len(vibe_sessions),
            "message": None,
        },
        {
            "fingerprint": {
                "hostId": env_id,
                "provider": "fireworksNexus",
                "resolvedHomePath": str(dsh_dir.resolve()) if dsh_dir.exists() else str(dsh_dir),
                "volumeId": _volume_id(dsh_dir),
            },
            "status": "ok" if dsh_dir.exists() else "missing",
            "scannedFiles": nexus_files,
            "skippedFiles": 0,
            "malformedRecords": 0,
            "distinctSessions": len(nexus_sessions),
            "message": None,
        },
    ]

    return {
        "contractVersion": CONTRACT_VERSION,
        "readAt": datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "timeZone": time_zone,
        "sinceDay": since_day,
        "untilDay": until_day,
        "buckets": out_buckets,
        "sources": sources,
        "pricing": {
            "status": "cached" if rates else "unavailable",
            "source": "r3code-studio",
            "fetchedAt": fetched_at,
            "knownModels": len(rates),
        },
        "scanDurationMs": int((time.monotonic() - started) * 1000),
    }

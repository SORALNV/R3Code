"""Loop-cost diagnostics from T3's turn records and compaction items.

Every database read is read-only. Costs are API list-price estimates using the
cached model rates: cache writes use the 1-hour TTL rate for Claude Code, which
is its plan default, and the standard cache-write rate elsewhere.
"""

import datetime
import json
import sqlite3
import statistics
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import access
import usage_summary

P = "orchestration_v2_projection_"
HOUR_MS = 3_600_000
SHORT_GAP_MS = 5 * 60_000
LONG_GAP_MS = HOUR_MS
COMPACTION_CLUSTER_MS = 10 * 60_000
TOP_THREADS = 5

_DRIVER_PROVIDERS = {
    "claudeAgent": "claude",
    "codex": "codex",
    "antigravity": "antigravity",
    "opencode": "opencode",
    "pi": "pi",
    "cursor": "cursor",
    "muse": "muse",
    "githubCopilot": "githubCopilot",
}


def _epoch_ms(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        dt = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        return int(dt.timestamp() * 1000)
    except ValueError:
        return None


def window_ms(since_day, until_day, time_zone="UTC", since_time=None, until_time=None):
    since = usage_summary._parse_iso_ms(since_time)
    until = usage_summary._parse_iso_ms(until_time)
    if since is not None and until is not None:
        return since, until
    try:
        tz = ZoneInfo(time_zone)
    except ZoneInfoNotFoundError:
        tz = ZoneInfo("UTC")
    start, end = usage_summary._day_bounds_ms(since_day, until_day, tz)
    return start, end


def _provider_key(driver, instance):
    if driver == "acpRegistry":
        name = (instance or "").lower()
        if "mistral" in name:
            return "mistralVibe"
        if "nexus" in name or "fireworks" in name:
            return "fireworksNexus"
    return _DRIVER_PROVIDERS.get(driver, driver or "unknown")


def _antigravity_model(model):
    base = model.replace(
        "-extra-low", ""
    ).replace("-low", "").replace("-medium", "").replace("-high", "")
    for suffix in ("-tiered", "-control", "-thinking", "-agent", "-orchestrator", "-trial"):
        if base.endswith(suffix):
            base = base[: -len(suffix)]
            break
    if model.startswith("gemini-") and len(model) > 2 and model[-2:] in ("-b", "-h"):
        base = model[:-2]
    return base or model


def _rate_for(pricing, driver, instance, model):
    if not model:
        return None
    provider = _provider_key(driver, instance)
    rate = usage_summary.rate_for(pricing, provider, model)
    if rate:
        return rate
    if driver == "antigravity":
        base = _antigravity_model(model)
        for prefix in ("gemini/", "vertex_ai/", "google/"):
            rate = usage_summary.rate_for(pricing, None, prefix + base)
            if rate:
                return rate
    if provider == "claude":
        for prefix in ("anthropic/", "vertex_ai/"):
            rate = usage_summary.rate_for(pricing, None, prefix + model)
            if rate:
                return rate
    if provider == "codex":
        for prefix in ("openai/", "azure/", "chatgpt/"):
            rate = usage_summary.rate_for(pricing, None, prefix + model)
            if rate:
                return rate
    return None


def _token_rate(rate, key, fallback=None):
    value = rate.get(key)
    if isinstance(value, (int, float)) and value >= 0:
        return value
    return fallback


def _turn_cost(rate, usage, driver):
    inp = max(0, int(usage.get("inputTokens") or 0))
    cached = min(inp, max(0, int(usage.get("cachedInputTokens") or 0)))
    cache_creation = min(inp - cached, max(0, int(usage.get("cacheCreationTokens") or 0)))
    uncached = max(0, inp - cached - cache_creation)
    out = max(0, int(usage.get("outputTokens") or 0))
    input_rate = _token_rate(rate, "input_cost_per_token", 0)
    cache_read_rate = _token_rate(rate, "cache_read_input_token_cost", input_rate)
    cache_write_rate = _token_rate(rate, "cache_creation_input_token_cost", input_rate)
    if driver == "claudeAgent":
        cache_write_rate = _token_rate(
            rate, "cache_creation_input_token_cost_above_1hr", cache_write_rate
        )
    output_rate = _token_rate(rate, "output_cost_per_token", 0)
    cost_input = uncached * input_rate
    cost_cache_read = cached * cache_read_rate
    cost_cache_write = cache_creation * cache_write_rate
    cost_output = out * output_rate
    return {
        "costUsd": cost_input + cost_cache_read + cost_cache_write + cost_output,
        "cacheWriteUsd": cost_cache_write,
        "cacheReadUsd": cost_cache_read,
        "cacheWriteTokens": cache_creation,
    }


def _thread_rows(db):
    return db.execute(
        f"""select p.thread_id, t.title, coalesce(pt.driver, a.provider) as driver,
        coalesce(pt.provider_instance_id, a.provider_instance_id) as instance,
        p.started_at, p.completed_at, p.payload_json
        from {P}provider_turns p
        join {P}threads t on t.thread_id = p.thread_id and t.deleted_at is null
        left join {P}provider_threads pt on pt.provider_thread_id = p.provider_thread_id
        left join {P}run_attempts a on a.attempt_id = p.run_attempt_id
        where p.started_at is not null
        order by p.thread_id, p.started_at"""
    ).fetchall()


def _compaction_rows(db):
    return db.execute(
        f"""select i.thread_id, t.title, i.status, i.payload_json
        from {P}turn_items i
        join {P}threads t on t.thread_id = i.thread_id and t.deleted_at is null
        where i.type = 'compaction'"""
    ).fetchall()


def _compactions(rows, titles, since_ms, until_ms):
    events = []
    for thread_id, title, status, raw in rows:
        if status != "completed":
            continue
        try:
            payload = json.loads(raw or "{}")
        except (ValueError, TypeError):
            continue
        start = _epoch_ms(payload.get("startedAt"))
        end = _epoch_ms(payload.get("completedAt")) or start
        if start is None or start < since_ms or start >= until_ms:
            continue
        before = payload.get("beforeTokenCount")
        after = payload.get("afterTokenCount")
        reduced = (
            max(0, int(before) - int(after))
            if isinstance(before, (int, float)) and isinstance(after, (int, float))
            else 0
        )
        events.append(
            {
                "threadId": thread_id,
                "title": titles.get(thread_id, access.mask(title or "")),
                "startedMs": start,
                "completedMs": end,
                "durationMs": max(0, end - start),
                "reducedTokens": reduced,
            }
        )
    clusters = []
    by_thread = {}
    for event in events:
        by_thread.setdefault(event["threadId"], []).append(event)
    for thread_id, items in by_thread.items():
        items.sort(key=lambda item: item["startedMs"])
        index = 0
        while index < len(items):
            end = index
            while (
                end + 1 < len(items)
                and items[end + 1]["startedMs"] - items[index]["startedMs"]
                <= COMPACTION_CLUSTER_MS
            ):
                end += 1
            group = items[index : end + 1]
            if len(group) >= 3:
                clusters.append(
                    {
                        "threadId": thread_id,
                        "title": items[0]["title"],
                        "count": len(group),
                        "startedAt": _iso(group[0]["startedMs"]),
                        "completedAt": _iso(group[-1]["completedMs"]),
                    }
                )
            index = end + 1
    clusters.sort(key=lambda item: item["startedAt"], reverse=True)
    return {
        "count": len(events),
        "durationMs": sum(event["durationMs"] for event in events),
        "reducedTokens": sum(event["reducedTokens"] for event in events),
        "clusters": clusters[:10],
    }


def _iso(ms):
    return datetime.datetime.fromtimestamp(ms / 1000, datetime.UTC).strftime(
        "%Y-%m-%dT%H:%M:%S.000Z"
    )


def _median(values):
    return float(statistics.median(values)) if values else 0.0


def analyze(db, since_ms, until_ms, pricing=None, titles=None):
    if pricing is None:
        pricing = usage_summary.load_pricing()
    if titles is None:
        titles = {
            thread_id: access.mask(title or "")
            for thread_id, title in db.execute(
                f"select thread_id, title from {P}threads where deleted_at is null"
            )
        }
    threads = {}
    turns_by_thread = {}
    unpriced = 0
    rate_cache = {}
    for thread_id, title, driver, instance, started_at, completed_at, raw in _thread_rows(db):
        start = _epoch_ms(started_at)
        end = _epoch_ms(completed_at) or start
        if start is None or start < since_ms or start >= until_ms:
            continue
        try:
            payload = json.loads(raw or "{}")
        except (ValueError, TypeError):
            continue
        usage = payload.get("turnTokenUsage") or {}
        if usage.get("usageStatus") != "complete":
            continue
        models = usage.get("models") or []
        model = models[0] if models else None
        if not model:
            continue
        rate_key = (driver, instance, model)
        if rate_key not in rate_cache:
            rate_cache[rate_key] = _rate_for(pricing, driver, instance, model)
        rate = rate_cache[rate_key]
        if rate is None:
            unpriced += 1
            continue
        priced = _turn_cost(rate, usage, driver)
        provider = _provider_key(driver, instance)
        turn = {
            "threadId": thread_id,
            "title": titles.get(thread_id, access.mask(title or "")),
            "provider": provider,
            "model": model,
            "startMs": start,
            "endMs": end,
            **priced,
        }
        turns_by_thread.setdefault(thread_id, []).append(turn)
        entry = threads.setdefault(
            thread_id,
            {
                "threadId": thread_id,
                "title": turn["title"],
                "provider": provider,
                "providers": {},
                "turns": 0,
                "costUsd": 0.0,
                "cacheWriteUsd": 0.0,
                "cacheReadUsd": 0.0,
                "lastStartedMs": start,
            },
        )
        entry["turns"] += 1
        entry["costUsd"] += priced["costUsd"]
        entry["cacheWriteUsd"] += priced["cacheWriteUsd"]
        entry["cacheReadUsd"] += priced["cacheReadUsd"]
        entry["lastStartedMs"] = max(entry["lastStartedMs"], start)
        entry["providers"][provider] = entry["providers"].get(provider, 0.0) + priced["costUsd"]
    buckets = {"short": [], "medium": [], "long": []}
    for turns in turns_by_thread.values():
        turns.sort(key=lambda item: item["startMs"])
        previous = None
        for turn in turns:
            if previous is not None:
                gap = max(0, turn["startMs"] - previous["endMs"])
                key = "short" if gap <= SHORT_GAP_MS else ("medium" if gap <= LONG_GAP_MS else "long")
                buckets[key].append(turn)
            previous = turn
    idle_gaps = []
    for key in ("short", "medium", "long"):
        group = buckets[key]
        if not group:
            continue
        cost = sum(item["costUsd"] for item in group)
        cache_write = sum(item["cacheWriteUsd"] for item in group)
        idle_gaps.append(
            {
                "key": key,
                "turns": len(group),
                "medianCostUsd": round(_median([item["costUsd"] for item in group]), 6),
                "cacheWriteShare": round(cache_write / cost, 4) if cost > 0 else 0.0,
            }
        )
    total_cost = sum(entry["costUsd"] for entry in threads.values())
    total_cache_write = sum(entry["cacheWriteUsd"] for entry in threads.values())
    total_cache_read = sum(entry["cacheReadUsd"] for entry in threads.values())
    top = sorted(
        (entry for entry in threads.values() if entry["cacheWriteUsd"] > 0),
        key=lambda entry: (-entry["cacheWriteUsd"], -entry["costUsd"]),
    )[:TOP_THREADS]
    top_threads = [
        {
            "threadId": entry["threadId"],
            "title": entry["title"],
            "provider": max(entry["providers"], key=entry["providers"].get),
            "turns": entry["turns"],
            "costUsd": round(entry["costUsd"], 6),
            "cacheWriteUsd": round(entry["cacheWriteUsd"], 6),
            "cacheWriteShare": (
                round(entry["cacheWriteUsd"] / entry["costUsd"], 4)
                if entry["costUsd"] > 0
                else 0.0
            ),
        }
        for entry in top
    ]
    compactions = _compactions(_compaction_rows(db), titles, since_ms, until_ms)
    return {
        "turns": sum(entry["turns"] for entry in threads.values()),
        "threads": len(threads),
        "costUsd": round(total_cost, 6),
        "cacheWriteUsd": round(total_cache_write, 6),
        "cacheReadUsd": round(total_cache_read, 6),
        "unpricedTurns": unpriced,
        "idleGaps": idle_gaps,
        "topThreads": top_threads,
        "compactions": compactions,
    }

"""What each turn's context overhead consists of, from native harness session logs.

Every file here is only read. For each provider turn id, returns:

    {
        "system": int,
        "tools": int,
        "mcp": int,
        "instructions": int,
        "hooks": int,
        "compaction": int,
        "retained": int,
    }

All values are non-negative estimated token counts. Turns with no breakdown are omitted.
"""

import bisect
import collections
import json
import sqlite3

import speed

FIELDS = ("system", "tools", "mcp", "instructions", "hooks", "compaction", "retained")

# Claude attachment types that carry prompt instructions rather than diagnostic snapshots.
CLAUDE_INSTRUCTION_ATTACHMENTS = frozenset(
    {
        "skill_listing",
        "instructions",
        "agent_listing_delta",
        "environment",
        "session_context",
        "auto_mode",
        "date",
        "model",
        "nested_memory",
        "invoked_skills",
    }
)
IMAGE_PART_TYPES = frozenset({"input_image", "image_url", "image"})


def estimate(value):
    if value is None:
        return 0
    if not isinstance(value, str):
        value = json.dumps(value, ensure_ascii=False)
    # Roughly four ASCII characters or one CJK character per token.
    ascii_len = len(value.encode("ascii", "ignore"))
    return len(value) - ascii_len + (ascii_len + 3) // 4


def is_mcp_name(name):
    return isinstance(name, str) and name.startswith("mcp__")


def estimate_content_no_images(content):
    if content is None:
        return 0
    if isinstance(content, str):
        return estimate(content)
    if isinstance(content, list):
        total = 0
        for part in content:
            if isinstance(part, dict):
                if part.get("type") in IMAGE_PART_TYPES:
                    continue
                if isinstance(part.get("text"), str):
                    total += estimate(part["text"])
                    continue
            total += estimate(part)
        return total
    return estimate(content)


def _claude_shape_tokens(shape):
    system_tok = estimate(shape.get("system"))
    tools_tok = 0
    mcp_tok = 0
    for tool in shape.get("tools") or []:
        name = tool.get("name") if isinstance(tool, dict) else None
        tok = estimate(tool)
        if is_mcp_name(name):
            mcp_tok += tok
        else:
            tools_tok += tok
    return (system_tok, tools_tok, mcp_tok)


def _claude_deferred_tokens(attachment):
    # Only count addedLines; surfacedDefinitions duplicate schemas already in shape.tools.
    names = attachment.get("addedNames") or []
    lines = attachment.get("addedLines") or []
    if not lines:
        return (0, 0)
    tools_tok = 0
    mcp_tok = 0
    for idx, line in enumerate(lines):
        name = names[idx] if idx < len(names) else None
        tok = estimate(line)
        if is_mcp_name(name):
            mcp_tok += tok
        else:
            tools_tok += tok
    return (tools_tok, mcp_tok)


def _claude_window():
    return {
        "instructions": 0,
        "hooks": 0,
        "compaction": 0,
        "retained": 0,
        "post_tokens": None,
        "deferred_tools": 0,
        "deferred_mcp": 0,
        "mcp_instructions": 0,
    }


def _claude_snapshot(state, stamp):
    shape_hash = state.get("active_shape") or state.get("last_shape")
    sys_tok, tools_tok, mcp_tok = state.get("shapes", {}).get(shape_hash, (0, 0, 0))
    win = state["window"]
    row = {
        "system": sys_tok,
        "tools": tools_tok + win["deferred_tools"],
        "mcp": mcp_tok + win["deferred_mcp"] + win["mcp_instructions"],
        "instructions": win["instructions"],
        "hooks": win["hooks"],
        "compaction": win["compaction"],
        "retained": win["retained"],
    }
    if not any(row.values()):
        return
    prev_stamp = state["last_stamp"]
    if stamp < prev_stamp:
        stamp = prev_stamp
    state["last_stamp"] = stamp
    snapshots = state["snapshots"]
    stamps = state["stamps"]
    if snapshots and stamps[-1] == stamp:
        snapshots[-1] = row
    else:
        stamps.append(stamp)
        snapshots.append(row)


def _claude_init(state):
    if "window" not in state:
        state["shapes"] = {}
        state["last_shape"] = None
        state["active_shape"] = None
        state["window"] = _claude_window()
        state["stamps"] = []
        state["snapshots"] = []
        state["last_stamp"] = 0.0


def claude_context(state, line):
    _claude_init(state)
    if not any(
        mark in line
        for mark in (
            b'"api-request-shape"',
            b'"api-request"',
            b'"compact_boundary"',
            b'"isCompactSummary"',
            b'"attachment"',
        )
    ):
        return
    entry = json.loads(line)
    if entry.get("isSidechain"):
        return
    raw_stamp = entry.get("timestamp")
    stamp = speed.epoch(raw_stamp) if raw_stamp else state["last_stamp"]
    kind = entry.get("type")
    if kind == "api-request-shape":
        shape_hash = entry.get("shapeHash") or entry.get("hash")
        shape = entry.get("shape") or {}
        if shape_hash:
            state["shapes"][shape_hash] = _claude_shape_tokens(shape)
            state["last_shape"] = shape_hash
            if not state["active_shape"]:
                state["active_shape"] = shape_hash
        _claude_snapshot(state, stamp)
        return
    if kind == "api-request":
        shape_hash = entry.get("shapeHash")
        if shape_hash and shape_hash in state["shapes"]:
            if shape_hash != state["active_shape"]:
                state["active_shape"] = shape_hash
                _claude_snapshot(state, stamp)
        return
    if kind == "system" and entry.get("subtype") == "compact_boundary":
        meta = entry.get("compactMetadata") or {}
        post = meta.get("postTokens")
        win = _claude_window()
        if isinstance(post, (int, float)) and post > 0:
            post_int = int(post)
            win["post_tokens"] = post_int
            win["retained"] = post_int
        state["window"] = win
        _claude_snapshot(state, stamp)
        return
    if entry.get("isCompactSummary"):
        win = state["window"]
        summary_tok = estimate(entry.get("message"))
        win["compaction"] = summary_tok
        post = win["post_tokens"]
        if post is not None:
            win["retained"] = max(0, post - summary_tok)
        _claude_snapshot(state, stamp)
        return
    if kind == "attachment":
        att = entry.get("attachment") or {}
        att_type = att.get("type")
        win = state["window"]
        changed = False
        if att_type == "hook_success":
            # Only content enters context; command/stdout/stderr are log metadata.
            tok = estimate(att.get("content"))
            if tok:
                win["hooks"] += tok
                changed = True
        elif att_type == "deferred_tools_delta":
            dt, dm = _claude_deferred_tokens(att)
            if dt or dm:
                win["deferred_tools"] += dt
                win["deferred_mcp"] += dm
                changed = True
        elif att_type == "mcp_instructions_delta":
            tok = estimate(att)
            if tok:
                win["mcp_instructions"] += tok
                changed = True
        elif att_type in CLAUDE_INSTRUCTION_ATTACHMENTS:
            tok = estimate(att)
            if tok:
                win["instructions"] += tok
                changed = True
        if changed:
            _claude_snapshot(state, stamp)


def claude(session):
    for path in speed.CLAUDE.glob(f"*/{session}.jsonl"):
        state = speed.tail(path, claude_context)
        return state.get("stamps") or [], state.get("snapshots") or []
    return [], []


def _codex_init(state):
    if "tool_defs" not in state:
        state["system"] = 0
        state["tool_defs"] = {}
        state["instructions"] = 0
        state["first_user_txt"] = 0
        state["first_input"] = None
        state["scale"] = 1.0
        state["retained_raw"] = 0
        state["compaction"] = 0
        state["pending_compact"] = None
        state["stamps"] = []
        state["snapshots"] = []
        state["last_stamp"] = 0.0


def _codex_add_tools(tool_defs, tools):
    for ns in tools or []:
        if not isinstance(ns, dict):
            continue
        ns_name = ns.get("name") or ""
        ns_entry = tool_defs.setdefault(ns_name, {})
        sub_tools = ns.get("tools")
        if isinstance(sub_tools, list) and sub_tools:
            for idx, tool in enumerate(sub_tools):
                t_name = (tool.get("name") if isinstance(tool, dict) else None) or str(idx)
                ns_entry[t_name] = estimate(tool)
        else:
            ns_entry["__self__"] = estimate(ns)


def _codex_tool_totals(tool_defs):
    tools_tok = 0
    mcp_tok = 0
    for ns_name, entries in tool_defs.items():
        total = sum(entries.values())
        if is_mcp_name(ns_name):
            mcp_tok += total
        else:
            tools_tok += total
    return (tools_tok, mcp_tok)


def _codex_scaled_row(state):
    scale = state["scale"]
    tools_raw, mcp_raw = _codex_tool_totals(state["tool_defs"])
    return {
        "system": round(state["system"] * scale),
        "tools": round(tools_raw * scale),
        "mcp": round(mcp_raw * scale),
        "instructions": round(state["instructions"] * scale),
        "hooks": 0,
        "compaction": max(0, int(state["compaction"])),
        "retained": round(state["retained_raw"] * scale),
    }


def _codex_record(state, stamp, replace_index=None):
    row = _codex_scaled_row(state)
    if not any(row.values()):
        return None
    if replace_index is not None and 0 <= replace_index < len(state["snapshots"]):
        state["snapshots"][replace_index] = row
        return replace_index
    prev_stamp = state["last_stamp"]
    if stamp < prev_stamp:
        stamp = prev_stamp
    state["last_stamp"] = stamp
    if state["snapshots"] and state["stamps"][-1] == stamp:
        state["snapshots"][-1] = row
        return len(state["snapshots"]) - 1
    state["stamps"].append(stamp)
    state["snapshots"].append(row)
    return len(state["snapshots"]) - 1


def _codex_calibrate_scale(state, input_tokens):
    tools_raw, mcp_raw = _codex_tool_totals(state["tool_defs"])
    overhead = state["system"] + tools_raw + mcp_raw + state["instructions"]
    if overhead <= 0:
        return
    adjusted = input_tokens - state["first_user_txt"]
    if adjusted > 0:
        state["scale"] = min(1.0, adjusted / overhead)
    else:
        state["scale"] = min(1.0, input_tokens / overhead)


def _codex_apply_compaction_tokens(state, input_tokens, finalize=True):
    pending = state["pending_compact"]
    if pending is None:
        return
    row = _codex_scaled_row(state)
    base = row["system"] + row["tools"] + row["mcp"] + row["instructions"] + row["retained"]
    state["compaction"] = max(0, int(input_tokens) - base)
    _codex_record(state, pending["stamp"], replace_index=pending["index"])
    if finalize:
        state["pending_compact"] = None


def codex_context(state, line):
    _codex_init(state)
    if not any(
        mark in line
        for mark in (
            b'"session_meta"',
            b'"response_item"',
            b'"compacted"',
            b'"token_usage_record"',
            b'"token_count"',
        )
    ):
        return
    entry = json.loads(line)
    raw_stamp = entry.get("timestamp")
    stamp = speed.epoch(raw_stamp) if raw_stamp else state["last_stamp"]
    kind = entry.get("type")
    payload = entry.get("payload") or {}
    if kind == "session_meta":
        bi = payload.get("base_instructions")
        if isinstance(bi, dict):
            state["system"] = estimate(bi.get("text"))
        else:
            state["system"] = estimate(bi)
        _codex_record(state, stamp)
        return
    if kind == "response_item":
        item_type = payload.get("type")
        if item_type == "additional_tools":
            _codex_add_tools(state["tool_defs"], payload.get("tools"))
            _codex_record(state, stamp)
        elif item_type == "message" and payload.get("role") == "developer":
            tok = estimate(payload.get("content"))
            if tok:
                state["instructions"] += tok
                _codex_record(state, stamp)
        elif (
            item_type == "message"
            and payload.get("role") == "user"
            and state["first_input"] is None
        ):
            state["first_user_txt"] += estimate_content_no_images(payload.get("content"))
        return
    if kind == "compacted":
        state["tool_defs"] = {}
        state["instructions"] = 0
        state["retained_raw"] = 0
        state["compaction"] = 0
        for item in payload.get("replacement_history") or []:
            if not isinstance(item, dict):
                continue
            item_type = item.get("type")
            if item_type == "additional_tools":
                _codex_add_tools(state["tool_defs"], item.get("tools"))
            elif item_type == "message" and item.get("role") == "developer":
                state["instructions"] += estimate(item.get("content"))
            elif item_type == "message" and item.get("role") == "user":
                state["retained_raw"] += estimate_content_no_images(item.get("content"))
        idx = _codex_record(state, stamp)
        state["pending_compact"] = {"stamp": stamp, "index": idx}
        return
    if kind == "token_usage_record":
        usage = payload.get("usage") or {}
        inp = usage.get("input_tokens")
        if not isinstance(inp, (int, float)) or inp <= 0:
            return
        if state["first_input"] is None:
            state["first_input"] = int(inp)
            _codex_calibrate_scale(state, int(inp))
            _codex_record(state, stamp)
        if state["pending_compact"] is not None:
            _codex_apply_compaction_tokens(state, int(inp), finalize=True)
        return
    if kind == "event_msg" and payload.get("type") == "token_count":
        if state["pending_compact"] is None:
            return
        info = payload.get("info") or {}
        ltu = info.get("last_token_usage") or {}
        total = ltu.get("total_tokens")
        if isinstance(total, (int, float)) and total > 0:
            # Provisional estimate until the next token_usage_record reports real input_tokens.
            _codex_apply_compaction_tokens(state, int(total), finalize=False)


def codex_archive(path):
    state = {}
    for line in speed.unpacked(path):
        try:
            codex_context(state, line)
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return state


def codex(session):
    for folder in ("sessions/*/*/*", "archived_sessions"):
        for path in speed.CODEX.glob(f"{folder}/rollout-*{session}.jsonl"):
            state = speed.tail(path, codex_context)
            return state.get("stamps") or [], state.get("snapshots") or []
        for path in speed.CODEX.glob(f"{folder}/rollout-*{session}.jsonl.zst"):
            state = speed.whole(path, codex_archive)
            return state.get("stamps") or [], state.get("snapshots") or []
    return [], []


def dsh_context(path):
    system_tok = 0
    tools_tok = 0
    mcp_tok = 0
    stamps = []
    snapshots = []
    last_stamp = 0.0
    for line in speed.unpacked(path):
        try:
            entry = json.loads(line)
            kind = entry.get("type")
            if kind not in ("system/message", "request/header"):
                continue
            data = entry.get("data") or {}
            stamp = entry.get("time", 0) / 1000
            if stamp < last_stamp:
                stamp = last_stamp
            last_stamp = stamp
            if kind == "system/message":
                msg = data.get("message") or {}
                system_tok += estimate(msg.get("content"))
            elif kind == "request/header":
                tools_tok = 0
                mcp_tok = 0
                for tool in (data.get("header") or {}).get("tools") or []:
                    name = tool.get("name") if isinstance(tool, dict) else None
                    tok = estimate(tool)
                    if is_mcp_name(name):
                        mcp_tok += tok
                    else:
                        tools_tok += tok
            row = {
                "system": system_tok,
                "tools": tools_tok,
                "mcp": mcp_tok,
                "instructions": 0,
                "hooks": 0,
                "compaction": 0,
                "retained": 0,
            }
            if any(row.values()):
                if snapshots and stamps[-1] == stamp:
                    snapshots[-1] = row
                else:
                    stamps.append(stamp)
                    snapshots.append(row)
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return stamps, snapshots


def acp(session):
    for path in speed.DSH.glob(f"*/{session}/session.v*.jsonl.zstd"):
        return speed.whole(path, dsh_context)
    return [], []


READERS = {
    "claudeAgent": claude,
    "codex": codex,
    "acpRegistry": acp,
}


def snapshot_for_turn(stamps, snapshots, _start, end):
    if not stamps:
        return None
    if end is None:
        return snapshots[-1]
    idx = bisect.bisect_right(stamps, end + 1) - 1
    if idx < 0:
        return None
    return snapshots[idx]


def measure(db, thread):
    """Per-turn context overhead breakdown for a thread, keyed by provider turn id."""
    turns = collections.defaultdict(list)
    for turn, driver, attempt, current, start, end in db.execute(
        f"""select p.provider_turn_id,t.driver,json_extract(a.payload_json,'$.nativeThreadId'),
        json_extract(t.payload_json,'$.nativeThreadRef.nativeId'),p.started_at,p.completed_at
        from {speed.P}provider_turns p join {speed.P}provider_threads t using(provider_thread_id)
        left join {speed.P}run_attempts a on a.attempt_id=p.run_attempt_id
        where p.thread_id=? and p.started_at is not null order by p.started_at""",
        (thread,),
    ):
        session = attempt or current or ""
        if driver in READERS and speed.SESSION.fullmatch(session):
            turns[driver, session].append(
                (speed.epoch(start), speed.epoch(end) if end else None, turn)
            )
    result = {}
    with speed._reading:
        for (driver, session), own in turns.items():
            try:
                stamps, snapshots = READERS[driver](session)
            except (OSError, ValueError, KeyError, TypeError, IndexError, sqlite3.Error) as error:
                print("Context error:", driver, type(error).__name__, flush=True)
                continue
            if not stamps:
                continue
            for start, end, turn in own:
                row = snapshot_for_turn(stamps, snapshots, start, end)
                if row is None:
                    continue
                result[turn] = {key: max(0, int(row.get(key, 0))) for key in FIELDS}
    return result

import json
import pathlib
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import speed


def stamp(second):
    return f"2026-01-01T00:00:{second:06.3f}Z"


BASE = speed.epoch(stamp(0))


class SpeedTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        for name in ("T3", "CLAUDE", "CODEX", "OPENCODE", "DSH", "VIBE", "PI", "HOME"):
            patched = patch.object(speed, name, self.root / name)
            patched.start()
            self.addCleanup(patched.stop)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(f"""
            create table {speed.P}provider_threads(provider_thread_id,thread_id,driver,payload_json);
            create table {speed.P}provider_turns(
                provider_turn_id,thread_id,provider_thread_id,started_at,completed_at,
                run_attempt_id);
            create table {speed.P}run_attempts(attempt_id,payload_json);
        """)

    def turns(self, driver, session, *spans):
        self.db.execute(
            f"insert into {speed.P}provider_threads values('p','thread',?,?)",
            (driver, json.dumps({"nativeThreadRef": {"nativeId": session}})),
        )
        for index, (start, end) in enumerate(spans, 1):
            self.db.execute(
                f"insert into {speed.P}provider_turns values(?,'thread','p',?,?,null)",
                (f"t{index}", stamp(start), end and stamp(end)),
            )

    def test_claude_grows_and_keeps_to_its_turns(self):
        self.turns("claudeAgent", "session-1", (10, 20), (30, None))
        path = self.root / "CLAUDE/project/session-1.jsonl"
        path.parent.mkdir(parents=True)

        def line(key, second, output, thinking=None):
            return json.dumps(
                {
                    "type": "assistant",
                    "timestamp": stamp(second),
                    "thinkingDurationMs": thinking,
                    "message": {
                        "id": key,
                        "usage": {
                            "input_tokens": 1,
                            "cache_read_input_tokens": 9,
                            "output_tokens": output,
                        },
                    },
                },
                separators=(",", ":"),
            )

        # The first call was made before T3 had the session; the last line is half written.
        lines = [line("old", 5, 7), line("a", 14, 3, 2000), line("a", 16, 400)]
        path.write_text("\n".join(lines) + "\n" + line("b", 35, 50)[:40])
        first = speed.measure(self.db, "thread")
        self.assertEqual(list(first), ["t1"])
        self.assertEqual(
            {key: first["t1"][key] for key in ("calls", "input", "cached", "output")},
            {"calls": 1, "input": 10, "cached": 9, "output": 400},
        )
        self.assertEqual((first["t1"]["streamed"], first["t1"]["streaming"]), (400, 4))
        path.write_text("\n".join([*lines, line("b", 35, 50)]) + "\n")
        second = speed.measure(self.db, "thread")
        self.assertEqual(second["t1"], first["t1"])
        self.assertEqual(second["t2"]["output"], 50)
        self.assertEqual(second["t2"]["streamed"], 0)

    def test_turn_keeps_the_session_it_ran_in(self):
        self.turns("codex", "session-new", (10, 20), (30, 40))
        self.db.execute(
            f"insert into {speed.P}run_attempts values('a',?)",
            (json.dumps({"nativeThreadId": "session-old"}),),
        )
        self.db.execute(
            f"update {speed.P}provider_turns set run_attempt_id='a' where provider_turn_id='t1'"
        )
        folder = self.root / "CODEX/sessions/2026/01/01"
        folder.mkdir(parents=True)
        # The old session's call was noted just before T3 noted the turn.
        for name, second, output in (("old", 9, 11), ("new", 35, 22)):
            usage = {"input_tokens": 1, "output_tokens": output}
            record = {
                "timestamp": stamp(second),
                "type": "token_usage_record",
                "payload": {"response_id": name, "usage": usage},
            }
            (folder / f"rollout-x-session-{name}.jsonl").write_text(json.dumps(record) + "\n")
        rows = speed.measure(self.db, "thread")
        self.assertEqual({turn: row["output"] for turn, row in rows.items()}, {"t1": 11, "t2": 22})

    def test_one_harness_failing_leaves_the_others(self):
        self.turns("codex", "session-2", (10, 20))
        self.db.execute(
            f"insert into {speed.P}provider_threads values('q','thread','opencode',?)",
            (json.dumps({"nativeThreadRef": {"nativeId": "ses_broken"}}),),
        )
        self.db.execute(
            f"insert into {speed.P}provider_turns values('x','thread','q',?,?,null)",
            (stamp(1), stamp(2)),
        )
        (self.root / "OPENCODE").write_text("not a database")
        path = self.root / "CODEX/sessions/2026/01/01/rollout-x-session-2.jsonl"
        path.parent.mkdir(parents=True)
        usage = {"input_tokens": 100, "cached_input_tokens": 60, "output_tokens": 30}
        record = {
            "timestamp": stamp(15),
            "type": "token_usage_record",
            "payload": {"response_id": "r", "usage": usage},
        }
        path.write_text(json.dumps(record) + "\n")
        rows = speed.measure(self.db, "thread")
        self.assertEqual(list(rows), ["t1"])
        self.assertEqual(
            [rows["t1"][key] for key in speed.FIELDS], [1, 100, 60, 30, 0, 0, 0, 0]
        )

    def test_dsh_reads_a_stream(self):
        self.turns("acpRegistry", "session-3", (10, 20))
        ms = int(BASE * 1000)
        entries = [
            {"type": "step/start", "time": ms + 11_000, "data": {"turn": 1, "step": 1}},
            {
                "type": "assistant/message",
                "time": ms + 13_000,
                "data": {
                    "turn": 1,
                    "step": 1,
                    "stream": [{"time": ms + 12_000}, {"time": ms + 13_000}],
                    "usage": {"inputTokens": 5, "cacheReadTokens": 95, "outputTokens": 1200},
                },
            },
        ]
        path = self.root / "DSH/project/session-3/session.v4.jsonl.zstd"
        path.parent.mkdir(parents=True)
        path.write_bytes(b"x")
        lines = [json.dumps(entry).encode() for entry in entries] + [b'{"type":']
        with patch.object(speed, "unpacked", lambda _: lines):
            self.assertEqual(
                speed.measure(self.db, "thread")["t1"],
                {
                    "calls": 1,
                    "output": 1200,
                    "input": 100,
                    "cached": 95,
                    "streamed": 1200,
                    "streaming": 1.0,
                    "waits": 1,
                    "waited": 1.0,
                },
            )


if __name__ == "__main__":
    unittest.main()

import json
import pathlib
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import context_breakdown
import speed
import studio


def stamp(second):
    return f"2026-01-01T00:00:{second:06.3f}Z"


class ContextBreakdownTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        for name in ("CLAUDE", "CODEX", "DSH"):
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

    def test_estimate_matches_studio(self):
        for val in (None, "", "abcd", "日本語abc", {"k": "テスト"}, ["x", 12]):
            self.assertEqual(context_breakdown.estimate(val), studio.estimate(val))

    def test_claude_shape_compaction_and_attachment_rules(self):
        self.turns("claudeAgent", "session-c1", (10, 20), (30, 40), (50, None))
        path = self.root / "CLAUDE/project/session-c1.jsonl"
        path.parent.mkdir(parents=True)
        lines = [
            # Shape 1: system + built-in tool + mcp tool
            {
                "type": "api-request-shape",
                "timestamp": stamp(11),
                "shapeHash": "h1",
                "shape": {
                    "system": "a" * 400,
                    "tools": [
                        {"name": "Bash", "description": "b" * 200},
                        {"name": "mcp__demo__ping", "description": "c" * 200},
                    ],
                },
            },
            {
                "type": "api-request",
                "timestamp": stamp(12),
                "shapeHash": "h1",
            },
            # Ignored diagnostic snapshots & empty hook content with huge command
            {
                "type": "attachment",
                "timestamp": stamp(13),
                "attachment": {"type": "prompt_snapshot", "text": "x" * 4000},
            },
            {
                "type": "attachment",
                "timestamp": stamp(13),
                "attachment": {"type": "deferred_tools_record", "text": "y" * 4000},
            },
            {
                "type": "attachment",
                "timestamp": stamp(13),
                "attachment": {
                    "type": "hook_success",
                    "command": "z" * 4000,
                    "stdout": "ok",
                    "content": "",
                },
            },
            # Real hook content
            {
                "type": "attachment",
                "timestamp": stamp(14),
                "attachment": {"type": "hook_success", "content": "h" * 80},
            },
            # Instruction attachment
            {
                "type": "attachment",
                "timestamp": stamp(14),
                "attachment": {"type": "skill_listing", "items": ["s" * 100]},
            },
            # Deferred tools split; surfacedDefinitions must be ignored
            {
                "type": "attachment",
                "timestamp": stamp(15),
                "attachment": {
                    "type": "deferred_tools_delta",
                    "addedNames": ["ToolA", "mcp__srv__run"],
                    "addedLines": ["t" * 40, "m" * 80],
                    "surfacedDefinitions": [{"name": "mcp__srv__run", "desc": "d" * 2000}],
                },
            },
            # MCP instructions delta
            {
                "type": "attachment",
                "timestamp": stamp(15),
                "attachment": {"type": "mcp_instructions_delta", "text": "i" * 80},
            },
            # Compaction boundary resets window items; summary has slightly earlier timestamp
            {
                "type": "system",
                "subtype": "compact_boundary",
                "timestamp": stamp(32),
                "compactMetadata": {"postTokens": 1000},
            },
            {
                "type": "user",
                "isCompactSummary": True,
                "timestamp": stamp(31.9),
                "message": "S" * 1200,
            },
            # Post-compaction shape update and fresh instruction attachment
            {
                "type": "api-request-shape",
                "timestamp": stamp(52),
                "shapeHash": "h2",
                "shape": {
                    "system": "a" * 400,
                    "tools": [{"name": "Bash", "description": "b" * 200}],
                },
            },
            {
                "type": "api-request",
                "timestamp": stamp(53),
                "shapeHash": "h2",
            },
            {
                "type": "attachment",
                "timestamp": stamp(54),
                "attachment": {"type": "instructions", "text": "n" * 120},
            },
        ]
        path.write_text("\n".join(json.dumps(x) for x in lines) + "\n")
        rows = context_breakdown.measure(self.db, "thread")
        self.assertEqual(set(rows), {"t1", "t2", "t3"})

        t1 = rows["t1"]
        self.assertEqual(t1["system"], studio.estimate("a" * 400))
        self.assertEqual(t1["tools"], studio.estimate({"name": "Bash", "description": "b" * 200}) + 10)
        self.assertEqual(t1["hooks"], 20)
        self.assertGreater(t1["instructions"], 25)
        self.assertEqual(t1["compaction"], 0)
        self.assertEqual(t1["retained"], 0)
        # Ensure surfacedDefinitions (2000 chars ~ 500 tok) was NOT added
        self.assertLess(t1["mcp"], 250)

        t2 = rows["t2"]
        expected_summary = studio.estimate("S" * 1200)
        self.assertEqual(t2["compaction"], expected_summary)
        self.assertEqual(t2["retained"], 1000 - expected_summary)
        self.assertEqual(t2["hooks"], 0)
        self.assertEqual(t2["instructions"], 0)

        t3 = rows["t3"]
        self.assertEqual(t3["mcp"], 0)
        self.assertGreater(t3["instructions"], 30)
        self.assertEqual(t3["compaction"], expected_summary)
        self.assertEqual(t3["retained"], 1000 - expected_summary)

    def test_claude_omits_turns_before_first_snapshot(self):
        self.turns("claudeAgent", "session-c2", (10, 20), (30, 40))
        path = self.root / "CLAUDE/project/session-c2.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text(
            json.dumps(
                {
                    "type": "api-request-shape",
                    "timestamp": stamp(32),
                    "shapeHash": "h1",
                    "shape": {"system": "x" * 200, "tools": []},
                }
            )
            + "\n"
        )
        rows = context_breakdown.measure(self.db, "thread")
        self.assertEqual(list(rows), ["t2"])

    def test_codex_ignores_base64_images_and_calibrates_compaction(self):
        self.turns("codex", "session-x1", (10, 20), (30, 40))
        path = self.root / "CODEX/sessions/2026/01/01/rollout-a-session-x1.jsonl"
        path.parent.mkdir(parents=True)
        lines = [
            {
                "timestamp": stamp(11),
                "type": "session_meta",
                "payload": {"base_instructions": {"text": "s" * 4000}},
            },
            {
                "timestamp": stamp(12),
                "type": "response_item",
                "payload": {
                    "type": "additional_tools",
                    "tools": [
                        {"type": "namespace", "name": "functions", "tools": [{"name": "exec", "desc": "f" * 2000}]},
                        {"type": "namespace", "name": "mcp__demo", "tools": [{"name": "go", "desc": "m" * 1000}]},
                    ],
                },
            },
            {
                "timestamp": stamp(13),
                "type": "response_item",
                "payload": {"type": "message", "role": "developer", "content": [{"type": "input_text", "text": "d" * 1000}]},
            },
            {
                "timestamp": stamp(14),
                "type": "response_item",
                "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "u" * 400}]},
            },
            {
                "timestamp": stamp(15),
                "type": "token_usage_record",
                "payload": {"usage": {"input_tokens": 1700}},
            },
            # Compaction with huge base64 image + opaque encrypted blob
            {
                "timestamp": stamp(31),
                "type": "compacted",
                "payload": {
                    "replacement_history": [
                        {
                            "type": "additional_tools",
                            "tools": [
                                {"type": "namespace", "name": "functions", "tools": [{"name": "exec", "desc": "f" * 2000}]},
                                {"type": "namespace", "name": "mcp__demo", "tools": [{"name": "go", "desc": "m" * 1000}]},
                            ],
                        },
                        {"type": "message", "role": "developer", "content": [{"type": "input_text", "text": "d" * 1000}]},
                        {
                            "type": "message",
                            "role": "user",
                            "content": [
                                {"type": "input_text", "text": "u" * 800},
                                {"type": "input_image", "image_url": "data:image/png;base64," + "A" * 200000},
                            ],
                        },
                        {"type": "compaction", "encrypted_content": "E" * 80000},
                    ]
                },
            },
            {
                "timestamp": stamp(33),
                "type": "token_usage_record",
                "payload": {"usage": {"input_tokens": 2500}},
            },
        ]
        path.write_text("\n".join(json.dumps(x) for x in lines) + "\n")
        rows = context_breakdown.measure(self.db, "thread")
        self.assertEqual(set(rows), {"t1", "t2"})
        t1 = rows["t1"]
        self.assertGreater(t1["system"], 0)
        self.assertGreater(t1["tools"], 0)
        self.assertGreater(t1["mcp"], 0)
        self.assertGreater(t1["instructions"], 0)
        # Calibrated to first input_tokens (1700) minus user text (100) = 1600
        self.assertLessEqual(t1["system"] + t1["tools"] + t1["mcp"] + t1["instructions"], 1610)
        t2 = rows["t2"]
        total_t2 = sum(t2.values())
        self.assertEqual(total_t2, 2500)
        # Base64 image & encrypted blob must NOT blow up retained or compaction
        self.assertLess(t2["retained"], 300)
        self.assertGreater(t2["compaction"], 0)

    def test_dsh_reads_system_and_tools(self):
        self.turns("acpRegistry", "session-d1", (10, 20))
        base_ms = int(speed.epoch(stamp(0)) * 1000)
        entries = [
            {
                "type": "system/message",
                "time": base_ms + 11_000,
                "data": {"message": {"content": "s" * 400}},
            },
            {
                "type": "request/header",
                "time": base_ms + 12_000,
                "data": {
                    "header": {
                        "tools": [
                            {"name": "read_file", "desc": "a" * 200},
                            {"name": "mcp__ext__query", "desc": "b" * 400},
                        ]
                    }
                },
            },
        ]
        path = self.root / "DSH/project/session-d1/session.v4.jsonl.zstd"
        path.parent.mkdir(parents=True)
        path.write_bytes(b"x")
        lines = [json.dumps(e).encode() for e in entries]
        with patch.object(speed, "unpacked", lambda _: lines):
            rows = context_breakdown.measure(self.db, "thread")
        self.assertEqual(list(rows), ["t1"])
        self.assertEqual(rows["t1"]["system"], 100)
        self.assertGreater(rows["t1"]["tools"], 50)
        self.assertGreater(rows["t1"]["mcp"], 100)
        self.assertEqual(rows["t1"]["compaction"], 0)

    def test_route_registered_in_studio(self):
        self.assertIn("/context?", studio.APP_ROUTES)


if __name__ == "__main__":
    unittest.main()

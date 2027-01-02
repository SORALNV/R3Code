import http.client
import json
import pathlib
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

import access
import studio


class StudioTest(unittest.TestCase):

    def test_health_route_uses_existing_access_controls(self):
        self.assertIn("/health", access.ROUTES)
        self.assertIn("/health", studio.APP_ROUTES)
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            recorded = []

            class FakeAccess:
                def authorize(self, headers, login, route):
                    if (
                        headers.get("Tailscale-User-Login") != login
                        or headers.get("X-Forwarded-For") != "100.1.1.1"
                    ):
                        return 403, "-", None
                    return 200, "device", "stats"

                def record(self, device, route, status):
                    recorded.append((device, route, status))

                def recent(self, device):
                    return []

            with (
                patch.object(studio, "STATE", root),
                patch.object(studio, "SOURCE", root),
                studio.http.server.ThreadingHTTPServer(
                    ("127.0.0.1", 0), studio.Handler
                ) as server,
            ):
                server.login = "owner"
                server.access = FakeAccess()
                worker = threading.Thread(target=server.serve_forever, daemon=True)
                worker.start()
                try:
                    port = server.server_address[1]

                    def get(headers):
                        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                        try:
                            conn.request("GET", "/health", headers=headers)
                            response = conn.getresponse()
                            return response.status, response.read()
                        finally:
                            conn.close()

                    status, _ = get(
                        {
                            "X-R3-Studio": "1",
                            "Tailscale-User-Login": "other",
                            "X-Forwarded-For": "100.1.1.1",
                        }
                    )
                    self.assertEqual(status, 403)
                    status, _ = get(
                        {
                            "Tailscale-User-Login": "owner",
                            "X-Forwarded-For": "100.1.1.1",
                        }
                    )
                    self.assertEqual(status, 403)
                    status, body = get(
                        {
                            "X-R3-Studio": "1",
                            "Tailscale-User-Login": "owner",
                            "X-Forwarded-For": "100.1.1.1",
                        }
                    )
                    self.assertEqual(status, 200)
                    data = json.loads(body)
                    self.assertEqual(data, {"version": studio.VERSION})
                    self.assertIsInstance(data["version"], str)
                    self.assertIn(("device", "/health", 200), recorded)
                finally:
                    server.shutdown()
                    worker.join(timeout=5)

    def test_archive_read_only_access_and_missing_archive(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(studio, "STATE", pathlib.Path(tmp)),
            patch.object(studio, "SOURCE", pathlib.Path(tmp)),
        ):
            root = pathlib.Path(tmp)
            db = sqlite3.connect(root / "statev2.sqlite")
            self.addCleanup(db.close)
            db.executescript(
                """
            create table threads(thread_id,title,deleted_at);
            insert into threads values('tid','name',null);
            create table provider_turns(provider_turn_id,thread_id,payload_json,completed_at,run_attempt_id,started_at);
            insert into provider_turns values('t','tid','{"tokenUsage":{"usedTokens":234,"updatedAt":"a"}}',null,'a','start');
            create table run_attempts(run_id,attempt_id);
            insert into run_attempts values('run','a');
            create table runs(run_id,completed_at);
            insert into runs values('run',null);
            create table turn_items(turn_item_id,thread_id,provider_turn_id,type,payload_json,run_id,updated_at);
            insert into turn_items values('item','tid','t','dynamic_tool','{"output":"abcd"}','run','time');
            """.replace("table ", "table " + studio.P).replace(
                    "into ", "into " + studio.P
                )
            )
            ro = studio.source()
            self.addCleanup(ro.close)
            self.assertEqual(studio.history(ro, "tid"), [])
            self.assertFalse((root / "counts.sqlite").exists())
            out = studio.archive()
            studio.capture(ro, out, "")
            out.close()
            read_only = studio.archive(read_only=True)
            self.addCleanup(read_only.close)
            self.assertEqual(studio.history(ro, "tid"), [["a", 234, None, None, None, 1]])
            with self.assertRaises(sqlite3.OperationalError):
                read_only.execute(
                    "insert into counts values('x','tid','turn','tool',1)"
                )

    def test_live_batches_recent_tool_queries_and_bounds_results(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        p = studio.P
        db.executescript(
            f"""
            create table {p}threads(thread_id,title,deleted_at);
            create table {p}runs(run_id,thread_id,provider,status,requested_at,completed_at);
            create table {p}turn_items(
                turn_item_id,thread_id,provider_turn_id,type,payload_json,run_id,
                updated_at,ordinal,status
            );
            create table {p}subagents(thread_id,driver,status,started_at,completed_at);
            create table {p}runtime_requests(
                thread_id,runtime_request_id,kind,created_at,resolved_at,status
            );
            """
        )
        stamp = "2026-01-01T00:00:00Z"
        for index in range(20):
            tid = f"tid-{index}"
            db.execute(f"insert into {p}threads values(?,?,null)", (tid, f"Thread {index}"))
            rid = f"run-{index}"
            db.execute(
                f"insert into {p}runs values(?,?,'codex','running',?,null)",
                (rid, tid, stamp),
            )
            for ordinal in range(3):
                db.execute(
                    f"insert into {p}turn_items values(?,?,null,'command_execution','{{}}',?,?,?,'failed')",
                    (f"item-{index}-{ordinal}", tid, rid, stamp, ordinal),
                )
        db.execute(
            f"insert into {p}runtime_requests values('tid-0','req-1','approval',?,null,'pending')",
            (stamp,),
        )
        db.execute(
            f"insert into {p}subagents values('tid-0','codex','running',?,null)",
            (stamp,),
        )
        statements = []
        db.set_trace_callback(statements.append)
        with (
            patch.object(studio, "MAX_LIVE_AGENTS", 2),
            patch.object(studio, "MAX_LIVE_ALERTS", 2),
        ):
            result = studio.live(db)
        db.set_trace_callback(None)
        self.assertLessEqual(len(statements), 5)
        self.assertEqual(len(result["agents"]), 2)
        self.assertEqual(len(result["alerts"]), 2)
        self.assertTrue(all(alert[2] == "3 consecutive tool errors" for alert in result["alerts"]))

    def test_price(self):
        rate = {
            "input_cost_per_token": 2,
            "output_cost_per_token": 3,
            "cache_read_input_token_cost": 0.5,
            "cache_creation_input_token_cost": 4,
        }
        usage = {
            "usageStatus": "complete",
            "inputTokens": 10,
            "outputTokens": 2,
            "cachedInputTokens": 6,
            "cacheCreationTokens": 1,
        }
        self.assertEqual(studio.price(usage, rate), 19)
        self.assertIsNone(studio.price(usage, {}))
        self.assertIsNone(studio.price(dict(usage, usageStatus="partial"), rate))
        self.assertIsNone(studio.price(dict(usage, cachedInputTokens=None), rate))

    def test_parallel_tools(self):
        self.assertEqual(
            studio.active(
                "1970-01-01T00:00:00Z",
                "1970-01-01T00:00:10Z",
                [(2, 5), (4, 7), (9, 12)],
            ),
            4,
        )

    def test_capture(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(studio, "STATE", pathlib.Path(tmp)),
            patch.object(studio, "SOURCE", pathlib.Path(tmp)),
        ):
            db = sqlite3.connect(pathlib.Path(tmp) / "statev2.sqlite")
            self.addCleanup(db.close)
            db.executescript(
                """
            create table threads(thread_id,title,deleted_at);
            insert into threads values('tid','name',null);
            create table provider_turns(provider_turn_id,thread_id,payload_json,completed_at,run_attempt_id,started_at);
            insert into provider_turns values('t','tid','{"tokenUsage":{"usedTokens":234,"updatedAt":"a"}}',null,'a','start');
            create table run_attempts(run_id,attempt_id);
            insert into run_attempts values('run','a');
            create table runs(run_id,completed_at);
            insert into runs values('run',null);
            create table turn_items(turn_item_id,thread_id,provider_turn_id,type,payload_json,run_id,updated_at);
            insert into turn_items values('item','tid','t','dynamic_tool','{"output":"テストabcd"}','run','time');
            """.replace("table ", "table " + studio.P).replace(
                    "into ", "into " + studio.P
                )
            )
            ro = studio.source()
            self.addCleanup(ro.close)
            with self.assertRaises(sqlite3.OperationalError):
                ro.execute("delete from " + studio.P + "threads")
            ro.rollback()
            out = studio.archive()
            self.addCleanup(out.close)
            studio.capture(ro, out, "")
            self.assertEqual(studio.search(ro, "テスト")[0][1], "dynamic_tool")
            db.execute("update " + studio.P + "turn_items set payload_json='{}'")
            db.commit()
            studio.capture(ro, out, "start")
            self.assertEqual(
                studio.history(ro, "tid"), [["a", 234, None, None, None, 4]]
            )
            self.assertEqual(out.execute("select tokens from outputs").fetchone()[0], 4)
            self.assertNotIn(
                "テスト", json.dumps(list(out.iterdump()), ensure_ascii=False)
            )
            db.execute(
                "update " + studio.P + "turn_items set payload_json=?",
                (json.dumps({"output": "before MISTRAL_API_KEY=private after"}),),
            )
            db.commit()
            self.assertEqual(studio.search(ro, "private"), [])
            self.assertIn("[redacted]", studio.search(ro, "before")[0][-1])
            studio.capture(ro, out, "", "z")
            for table in ("outputs", "counts", "samples"):
                self.assertIsNone(out.execute("select * from " + table).fetchone())
            studio.capture(ro, out, "")
            db.execute("delete from " + studio.P + "threads")
            db.commit()
            studio.capture(ro, out, "start")
            # Archive rows survive source deletion; reads hide the missing thread.
            for table in ("outputs", "counts", "samples"):
                self.assertIsNotNone(out.execute("select * from " + table).fetchone())
            self.assertEqual(studio.history(ro, "tid"), [])


if __name__ == "__main__":
    unittest.main()

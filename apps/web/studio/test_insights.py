import json
import pathlib
import sqlite3
import tempfile
import unittest

import insights
import usage_summary


class InsightsTest(unittest.TestCase):
    def test_route_registered(self):
        import access
        import studio

        self.assertIn("/insights", access.ROUTES)
        self.assertIn("/insights?", studio.APP_ROUTES)

    def test_window_ms_prefers_explicit_bounds(self):
        since, until = insights.window_ms(
            "2026-12-31",
            "2027-01-01",
            "Asia/Tokyo",
            "2026-12-31T09:00:00.000Z",
            "2027-01-01T09:00:00.000Z",
        )
        self.assertEqual(until - since, 86_400_000)

    def test_reports_cache_writes_idle_gaps_threads_and_compactions(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = sqlite3.connect(pathlib.Path(tmp) / "state.sqlite")
            self.addCleanup(db.close)
            p = insights.P
            db.executescript(
                f"""
                create table {p}threads(thread_id, title, deleted_at);
                insert into {p}threads values('t1', 'Paper loop', null);
                insert into {p}threads values('t2', 'Quiet thread', null);
                create table {p}provider_turns(
                    provider_turn_id, thread_id, provider_thread_id, run_attempt_id,
                    started_at, completed_at, payload_json
                );
                create table {p}provider_threads(provider_thread_id, driver, provider_instance_id);
                insert into {p}provider_threads values('pt1', 'claudeAgent', 'claudeAgent');
                insert into {p}provider_threads values('pt2', 'codex', 'codex');
                create table {p}run_attempts(attempt_id, provider, provider_instance_id);
                create table {p}turn_items(thread_id, type, status, payload_json);
                """
            )
            t0 = 1798680600000  # 2026-12-31T01:30:00Z
            minutes = 60_000

            def usage(inp, cached, created, out, model):
                return json.dumps(
                    {
                        "turnTokenUsage": {
                            "usageStatus": "complete",
                            "inputTokens": inp,
                            "cachedInputTokens": cached,
                            "cacheCreationTokens": created,
                            "outputTokens": out,
                            "models": [model],
                        }
                    }
                )

            def turn(tid, pt, start, end, payload):
                db.execute(
                    f"insert into {p}provider_turns values(?,?,?,?,?,?,?)",
                    (
                        f"turn-{tid}-{start}",
                        tid,
                        pt,
                        None,
                        insights._iso(start),
                        insights._iso(end),
                        payload,
                    ),
                )

            # Thread 1: a short-gap follow-up and a long-gap follow-up, both Claude.
            turn("t1", "pt1", t0, t0 + 30_000, usage(1000, 800, 200, 100, "claude-sonnet-5-6"))
            turn(
                "t1",
                "pt1",
                t0 + 60_000,
                t0 + 90_000,
                usage(2000, 1500, 500, 100, "claude-sonnet-5-6"),
            )
            turn(
                "t1",
                "pt1",
                t0 + 3 * 3_600_000,
                t0 + 3 * 3_600_000 + 30_000,
                usage(4000, 3000, 1000, 100, "claude-sonnet-5-6"),
            )
            # Thread 2: a Codex turn with no cache writes.
            turn("t2", "pt2", t0, t0 + 30_000, usage(1000, 500, 0, 100, "gpt-6.3-astra"))
            # Three compactions within ten minutes on thread 1.
            for index in range(3):
                start = t0 + index * 2 * minutes
                db.execute(
                    f"insert into {p}turn_items values(?,?,?,?)",
                    (
                        "t1",
                        "compaction",
                        "completed",
                        json.dumps(
                            {
                                "startedAt": insights._iso(start),
                                "completedAt": insights._iso(start + 30_000),
                                "beforeTokenCount": 100_000,
                                "afterTokenCount": 20_000,
                            }
                        ),
                    ),
                )
            pricing = usage_summary.load_pricing(
                {
                    "claude-sonnet-5-6": {
                        "input_cost_per_token": 2e-6,
                        "cache_read_input_token_cost": 1e-7,
                        "cache_creation_input_token_cost": 2.5e-6,
                        "cache_creation_input_token_cost_above_1hr": 4e-6,
                        "output_cost_per_token": 1e-5,
                    },
                    "gpt-6.3-astra": {
                        "input_cost_per_token": 1e-6,
                        "cache_read_input_token_cost": 1e-7,
                        "output_cost_per_token": 5e-6,
                    },
                }
            )
            result = insights.analyze(
                db,
                t0 - 1,
                t0 + 4 * 3_600_000,
                pricing=pricing,
            )
            self.assertEqual(result["turns"], 4)
            self.assertEqual(result["threads"], 2)
            self.assertEqual(result["unpricedTurns"], 0)
            # Claude cache writes use the 1-hour rate (4e-6): 200+500+1000 tokens.
            self.assertAlmostEqual(result["cacheWriteUsd"], 1700 * 4e-6, places=6)
            gaps = {gap["key"]: gap for gap in result["idleGaps"]}
            self.assertEqual(gaps["short"]["turns"], 1)
            self.assertEqual(gaps["long"]["turns"], 1)
            self.assertEqual(gaps["short"]["medianCostUsd"] > 0, True)
            self.assertGreater(gaps["long"]["medianCostUsd"], gaps["short"]["medianCostUsd"])
            top = result["topThreads"]
            self.assertEqual(len(top), 1)
            self.assertEqual(top[0]["threadId"], "t1")
            self.assertEqual(top[0]["title"], "Paper loop")
            self.assertEqual(top[0]["provider"], "claude")
            self.assertEqual(top[0]["turns"], 3)
            self.assertEqual(result["compactions"]["count"], 3)
            self.assertEqual(result["compactions"]["reducedTokens"], 3 * 80_000)
            self.assertEqual(len(result["compactions"]["clusters"]), 1)
            self.assertEqual(result["compactions"]["clusters"][0]["threadId"], "t1")
            self.assertEqual(result["compactions"]["clusters"][0]["count"], 3)


if __name__ == "__main__":
    unittest.main()

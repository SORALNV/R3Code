import json
import pathlib
import subprocess
import tempfile
import unittest

import access
import studio
import usage_summary


class UsageSummaryTest(unittest.TestCase):
    def test_route_registered(self):
        self.assertIn("/usage", access.ROUTES)
        self.assertIn("/usage?", studio.APP_ROUTES)

    def test_summarizes_vibe_and_fireworks_nexus_buckets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            vibe_session = root / "vibe" / "sess-vibe-1"
            (vibe_session / "journal").mkdir(parents=True)
            (vibe_session / "listing-summary.json").write_text(
                json.dumps({"entry": {"metadata": {"active_model": "devstral-2"}}}),
                encoding="utf-8",
            )
            # 2026-12-31T01:30:00Z = 2026-12-31 10:30 JST
            t1_ms = 1798680600000
            (vibe_session / "journal" / "0001.jsonl").write_text(
                "\n".join(
                    [
                        json.dumps(
                            {
                                "type": "core_input",
                                "payload": {
                                    "input": {
                                        "determinism": {"time_unix_ms": t1_ms},
                                        "command": {"type": "completion_succeeded", "action_id": "a1"},
                                    }
                                },
                            }
                        ),
                        json.dumps(
                            {
                                "type": "action_result",
                                "payload": {
                                    "action_id": "a1",
                                    "result": {
                                        "type": "completion_succeeded",
                                        "result": {
                                            "usage": {
                                                "input_tokens": 1000,
                                                "cached_input_tokens": 800,
                                                "output_tokens": 200,
                                            }
                                        },
                                    },
                                },
                            }
                        ),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            dsh_session = root / "dsh" / "--ws--" / "sess-fw-1"
            dsh_session.mkdir(parents=True)
            dsh_lines = "\n".join(
                [
                    json.dumps(
                        {
                            "type": "request/header",
                            "time": t1_ms,
                            "data": {
                                "header": {
                                    "config": {
                                        "provider": "fireworks",
                                        "model": "deepseek-v4p1-flash-1214-ultrafast",
                                    }
                                }
                            },
                        }
                    ),
                    json.dumps(
                        {
                            "type": "assistant/message",
                            "time": t1_ms + 1000,
                            "data": {
                                "usage": {
                                    "inputTokens": 300,
                                    "cacheReadTokens": 1200,
                                    "outputTokens": 500,
                                }
                            },
                        }
                    ),
                    json.dumps(
                        {
                            "type": "model/selection",
                            "time": t1_ms + 2000,
                            "data": {"provider": "openai-codex", "model": "gpt-6-luna"},
                        }
                    ),
                    json.dumps(
                        {
                            "type": "assistant/message",
                            "time": t1_ms + 3000,
                            "data": {
                                "usage": {"inputTokens": 9999, "cacheReadTokens": 0, "outputTokens": 99}
                            },
                        }
                    ),
                ]
            ).encode("utf-8")
            zst_path = dsh_session / "session.v4.jsonl.zstd"
            try:
                from compression import zstd

                zst_path.write_bytes(zstd.compress(dsh_lines))
            except ImportError:
                subprocess.run(
                    ["zstd", "-q", "-o", str(zst_path)],
                    input=dsh_lines,
                    check=True,
                )

            summary = usage_summary.summarize(
                env_id="env-1",
                since_day="2026-12-31",
                until_day="2026-12-31",
                time_zone="Asia/Tokyo",
                resolution="day",
                vibe_root=root / "vibe",
                dsh_root=root / "dsh",
                rates_override={
                    "devstral-2": {
                        "input_cost_per_token": 1e-6,
                        "cache_read_input_token_cost": 1e-7,
                        "output_cost_per_token": 2e-6,
                    }
                },
            )
            by_provider = {b["provider"]: b for b in summary["buckets"]}
            self.assertEqual(set(by_provider), {"mistralVibe", "fireworksNexus"})
            self.assertEqual(by_provider["mistralVibe"]["model"], "devstral-2")
            self.assertEqual(
                by_provider["mistralVibe"]["totals"],
                {
                    "uncachedInputTokens": 200,
                    "cachedInputTokens": 800,
                    "cacheCreationTokens": 0,
                    "outputTokens": 200,
                    "reasoningTokens": 0,
                },
            )
            self.assertEqual(by_provider["mistralVibe"]["costSource"], "modelPriced")
            self.assertAlmostEqual(by_provider["mistralVibe"]["costUsd"], 0.00068, places=6)

            self.assertEqual(
                by_provider["fireworksNexus"]["model"], "deepseek-v4p1-flash-1214-ultrafast"
            )
            self.assertEqual(
                by_provider["fireworksNexus"]["totals"],
                {
                    "uncachedInputTokens": 300,
                    "cachedInputTokens": 1200,
                    "cacheCreationTokens": 0,
                    "outputTokens": 500,
                    "reasoningTokens": 0,
                },
            )
            self.assertEqual(by_provider["fireworksNexus"]["records"], 1)


if __name__ == "__main__":
    unittest.main()

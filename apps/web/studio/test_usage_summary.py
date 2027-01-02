import json
import pathlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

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

    def test_restores_pruned_vibe_journal_usage_and_inherits_parent_model(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            t_ms = 1798680600000
            vibe = root / "vibe"

            def write_session(name, summary, usage):
                session_dir = vibe / name
                (session_dir / "journal").mkdir(parents=True)
                (session_dir / "listing-summary.json").write_text(
                    json.dumps({"entry": summary}), encoding="utf-8"
                )
                lines = []
                for stamp_ms, inp, cached, out in usage:
                    lines.extend(
                        [
                            json.dumps(
                                {
                                    "type": "core_input",
                                    "payload": {
                                        "input": {
                                            "determinism": {"time_unix_ms": stamp_ms},
                                            "command": {
                                                "type": "completion_succeeded",
                                                "action_id": f"a-{stamp_ms}",
                                            },
                                        }
                                    },
                                }
                            ),
                            json.dumps(
                                {
                                    "type": "action_result",
                                    "payload": {
                                        "action_id": f"a-{stamp_ms}",
                                        "result": {
                                            "type": "completion_succeeded",
                                            "result": {
                                                "usage": {
                                                    "input_tokens": inp,
                                                    "cached_input_tokens": cached,
                                                    "output_tokens": out,
                                                }
                                            },
                                        },
                                    },
                                }
                            ),
                        ]
                    )
                (session_dir / "journal" / "0001.jsonl").write_text(
                    "\n".join(lines) + "\n", encoding="utf-8"
                )

            write_session(
                "parent-1",
                {
                    "metadata": {"active_model": "zai-glm-5-3"},
                    "session": {
                        "createdAt": t_ms - 3_600_000,
                        "updatedAt": t_ms,
                        "tokenUsage": {
                            "inputTokens": 10000,
                            "cachedInputTokens": 8000,
                            "outputTokens": 500,
                        },
                    },
                },
                [(t_ms, 1000, 800, 200)],
            )
            write_session(
                "child-1",
                {
                    "metadata": {"active_model": None, "parent_session_id": "parent-1"},
                    "session": {
                        "createdAt": t_ms - 60_000,
                        "updatedAt": t_ms,
                        "tokenUsage": {
                            "inputTokens": 5000,
                            "cachedInputTokens": 4000,
                            "outputTokens": 100,
                        },
                    },
                },
                [(t_ms, 5000, 4000, 100)],
            )
            summary = usage_summary.summarize(
                env_id="env-1",
                since_day="2026-12-31",
                until_day="2026-12-31",
                time_zone="Asia/Tokyo",
                resolution="day",
                vibe_root=vibe,
                dsh_root=root / "dsh",
                rates_override={
                    "mistral/zai-glm-5-3": {
                        "input_cost_per_token": 1e-6,
                        "cache_read_input_token_cost": 1e-7,
                        "output_cost_per_token": 2e-6,
                    }
                },
            )
            buckets = [b for b in summary["buckets"] if b["provider"] == "mistralVibe"]
            self.assertEqual(len(buckets), 1)
            bucket = buckets[0]
            self.assertEqual(bucket["model"], "zai-glm-5-3")
            self.assertEqual(
                bucket["totals"],
                {
                    "uncachedInputTokens": 3000,
                    "cachedInputTokens": 12000,
                    "cacheCreationTokens": 0,
                    "outputTokens": 600,
                    "reasoningTokens": 0,
                },
            )
            self.assertEqual(bucket["costSource"], "modelPriced")
            self.assertAlmostEqual(bucket["costUsd"], 0.0054, places=6)


    def test_reuses_parsed_logs_and_pricing_until_files_change(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            vibe = root / "vibe"
            session = vibe / "sess-1"
            (session / "journal").mkdir(parents=True)
            t_ms = 1798680600000
            (session / "listing-summary.json").write_text(
                json.dumps({"entry": {"metadata": {"active_model": "m1"}}}),
                encoding="utf-8",
            )
            (session / "journal" / "0001.jsonl").write_text(
                "\n".join(
                    [
                        json.dumps(
                            {
                                "type": "core_input",
                                "payload": {
                                    "input": {
                                        "determinism": {"time_unix_ms": t_ms},
                                        "command": {
                                            "type": "completion_succeeded",
                                            "action_id": "a1",
                                        },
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
                                                "input_tokens": 100,
                                                "cached_input_tokens": 40,
                                                "output_tokens": 10,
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
            usage_summary._FILE_CACHE.clear()
            usage_summary._DIR_CACHE.clear()
            usage_summary._PRICING_CACHE = (None, None)
            counts = {"journal": 0, "session": 0}
            original_journal = usage_summary._parse_vibe_journal
            original_session = usage_summary._parse_vibe_session

            def journal(path):
                counts["journal"] += 1
                return original_journal(path)

            def session_meta(path):
                counts["session"] += 1
                return original_session(path)

            kwargs = dict(
                env_id="env-1",
                since_day="2026-12-31",
                until_day="2026-12-31",
                time_zone="Asia/Tokyo",
                resolution="day",
                vibe_root=vibe,
                dsh_root=root / "dsh",
                rates_override={
                    "m1": {
                        "input_cost_per_token": 1e-6,
                        "cache_read_input_token_cost": 1e-7,
                        "output_cost_per_token": 2e-6,
                    }
                },
            )
            with (
                patch.object(usage_summary, "_parse_vibe_journal", journal),
                patch.object(usage_summary, "_parse_vibe_session", session_meta),
            ):
                first = usage_summary.summarize(**kwargs)
                second = usage_summary.summarize(**kwargs)
            self.assertEqual(counts, {"journal": 1, "session": 1})
            self.assertEqual(first["buckets"], second["buckets"])
            self.assertEqual(len(second["buckets"]), 1)
            journal_path = session / "journal" / "0001.jsonl"
            journal_path.write_text(
                journal_path.read_text(encoding="utf-8").replace(
                    '"output_tokens": 10', '"output_tokens": 20'
                ),
                encoding="utf-8",
            )
            with (
                patch.object(usage_summary, "_parse_vibe_journal", journal),
                patch.object(usage_summary, "_parse_vibe_session", session_meta),
            ):
                third = usage_summary.summarize(**kwargs)
            self.assertEqual(counts, {"journal": 2, "session": 1})
            self.assertEqual(third["buckets"][0]["totals"]["outputTokens"], 20)

    def test_pricing_cache_reuses_files_until_changed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            rates_path = root / "usage-model-rates.json"
            settings_path = root / "settings.json"
            rates_path.write_text(
                json.dumps(
                    {
                        "document": {
                            "m1": {
                                "input_cost_per_token": 1e-6,
                                "output_cost_per_token": 2e-6,
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            settings_path.write_text(
                json.dumps(
                    {
                        "usagePriceOverrides": {
                            "m2": {
                                "inputCostPerMillionTokens": 1,
                                "outputCostPerMillionTokens": 2,
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            usage_summary._FILE_CACHE.clear()
            usage_summary._PRICING_CACHE = (None, None)
            calls = {"rates": 0, "overrides": 0}
            original_rates = usage_summary._load_rates
            original_overrides = usage_summary._load_price_overrides

            def rates():
                calls["rates"] += 1
                return original_rates()

            def overrides():
                calls["overrides"] += 1
                return original_overrides()

            with (
                patch.object(usage_summary.speed, "T3", root),
                patch.object(usage_summary, "_load_rates", rates),
                patch.object(usage_summary, "_load_price_overrides", overrides),
            ):
                first = usage_summary.load_pricing()
                second = usage_summary.load_pricing()
                self.assertIs(second, first)
                self.assertEqual(calls, {"rates": 1, "overrides": 1})
                rates_path.write_text(
                    json.dumps(
                        {
                            "document": {
                                "m1": {
                                    "input_cost_per_token": 3e-6,
                                    "output_cost_per_token": 4e-6,
                                },
                                "m3": {
                                    "input_cost_per_token": 5e-6,
                                    "output_cost_per_token": 6e-6,
                                },
                            }
                        }
                    ),
                    encoding="utf-8",
                )
                third = usage_summary.load_pricing()
            self.assertEqual(calls, {"rates": 2, "overrides": 1})
            self.assertAlmostEqual(
                third["rates"]["m1"]["input_cost_per_token"], 3e-6
            )
            self.assertIn("m2", third["overrides"])

    def test_bounds_usage_buckets_without_removing_logs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            t_ms = 1798680600000
            for index in range(3):
                session = root / "vibe" / f"sess-{index}"
                (session / "journal").mkdir(parents=True)
                (session / "listing-summary.json").write_text(
                    json.dumps({"entry": {"metadata": {"active_model": f"m{index}"}}}),
                    encoding="utf-8",
                )
                (session / "journal" / "0001.jsonl").write_text(
                    "\n".join(
                        [
                            json.dumps(
                                {
                                    "type": "core_input",
                                    "payload": {
                                        "input": {
                                            "determinism": {"time_unix_ms": t_ms},
                                            "command": {
                                                "type": "completion_succeeded",
                                                "action_id": f"a{index}",
                                            },
                                        }
                                    },
                                }
                            ),
                            json.dumps(
                                {
                                    "type": "action_result",
                                    "payload": {
                                        "action_id": f"a{index}",
                                        "result": {
                                            "type": "completion_succeeded",
                                            "result": {
                                                "usage": {
                                                    "input_tokens": 100,
                                                    "cached_input_tokens": 0,
                                                    "output_tokens": 10,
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
            usage_summary._FILE_CACHE.clear()
            usage_summary._DIR_CACHE.clear()
            usage_summary._PRICING_CACHE = (None, None)
            with patch.object(usage_summary, "MAX_BUCKETS", 2):
                summary = usage_summary.summarize(
                    env_id="env-1",
                    since_day="2026-12-31",
                    until_day="2026-12-31",
                    time_zone="Asia/Tokyo",
                    resolution="day",
                    vibe_root=root / "vibe",
                    dsh_root=root / "dsh",
                    rates_override={},
                )
            self.assertEqual(len(summary["buckets"]), 2)
            self.assertEqual(summary["sources"][0]["scannedFiles"], 3)
            for index in range(3):
                self.assertTrue(
                    (root / "vibe" / f"sess-{index}" / "journal" / "0001.jsonl").exists()
                )

    def test_prices_prefixed_litellm_models_and_settings_overrides(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            t_ms = 1798680600000
            vibe_session = root / "vibe" / "sess-vibe-1"
            (vibe_session / "journal").mkdir(parents=True)
            (vibe_session / "listing-summary.json").write_text(
                json.dumps({"entry": {"metadata": {"active_model": "zai-glm-5-3"}}}),
                encoding="utf-8",
            )
            (vibe_session / "journal" / "0001.jsonl").write_text(
                "\n".join(
                    [
                        json.dumps(
                            {
                                "type": "core_input",
                                "payload": {
                                    "input": {
                                        "determinism": {"time_unix_ms": t_ms},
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
                                                "cached_input_tokens": 500,
                                                "output_tokens": 100,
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
                            "time": t_ms,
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
                            "time": t_ms + 1000,
                            "data": {
                                "usage": {
                                    "inputTokens": 1000,
                                    "cacheReadTokens": 500,
                                    "outputTokens": 100,
                                }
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

            rates = {
                "mistral/zai-glm-5-3": {
                    "input_cost_per_token": 1e-6,
                    "cache_read_input_token_cost": 1e-7,
                    "output_cost_per_token": 2e-6,
                },
                "fireworks_ai/accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast": {
                    "input_cost_per_token": 3e-7,
                    "cache_read_input_token_cost": 1e-8,
                    "output_cost_per_token": 1e-6,
                },
            }
            summary = usage_summary.summarize(
                env_id="env-1",
                since_day="2026-12-31",
                until_day="2026-12-31",
                time_zone="Asia/Tokyo",
                resolution="day",
                vibe_root=root / "vibe",
                dsh_root=root / "dsh",
                rates_override=rates,
            )
            by_provider = {b["provider"]: b for b in summary["buckets"]}
            self.assertEqual(by_provider["mistralVibe"]["costSource"], "modelPriced")
            self.assertAlmostEqual(by_provider["mistralVibe"]["costUsd"], 0.00075, places=6)
            self.assertEqual(by_provider["fireworksNexus"]["costSource"], "modelPriced")
            self.assertAlmostEqual(by_provider["fireworksNexus"]["costUsd"], 0.000405, places=6)

            # Prices registered in settings apply to the studio providers too.
            (root / "usage-model-rates.json").write_text(
                json.dumps({"document": rates, "fetchedAtMs": 1798766835035}),
                encoding="utf-8",
            )
            (root / "settings.json").write_text(
                json.dumps(
                    {
                        "usagePriceOverrides": {
                            "zai-glm-5-3": {
                                "inputCostPerMillionTokens": 10,
                                "outputCostPerMillionTokens": 20,
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            with patch.object(usage_summary.speed, "T3", root):
                override_summary = usage_summary.summarize(
                    env_id="env-1",
                    since_day="2026-12-31",
                    until_day="2026-12-31",
                    time_zone="Asia/Tokyo",
                    resolution="day",
                    vibe_root=root / "vibe",
                    dsh_root=root / "dsh",
                )
            self.assertIsInstance(override_summary["pricing"]["fetchedAt"], str)
            override_vibe = {b["provider"]: b for b in override_summary["buckets"]}[
                "mistralVibe"
            ]
            self.assertEqual(override_vibe["costSource"], "modelPriced")
            # 500 uncached input * $10/M + 500 cached * $10/M + 100 output * $20/M
            self.assertAlmostEqual(override_vibe["costUsd"], 0.012, places=6)


if __name__ == "__main__":
    unittest.main()

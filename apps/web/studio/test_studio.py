import json
import pathlib
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import studio


class StudioTest(unittest.TestCase):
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
            for table in ("outputs", "counts", "samples"):
                self.assertIsNone(out.execute("select * from " + table).fetchone())


if __name__ == "__main__":
    unittest.main()

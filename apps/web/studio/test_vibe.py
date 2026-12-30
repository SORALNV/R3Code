import json
import tempfile
import unittest
from pathlib import Path

import studio
import vibe_source


class VibeTest(unittest.TestCase):
    def test_missing_is_not_zero(self):
        self.assertEqual(studio.quota_response(None)["accounts"][0]["windows"], [])
        for used, expected in [(0, 0), (34.5, 34.5), (107, 100)]:
            data = studio.quota_response(
                {"used": used, "plan": "EDU", "reset": "2027-01-01T00:00:00Z"}
            )
            window = data["accounts"][0]["windows"][0]
            self.assertEqual(window["usedPercent"], expected)
            self.assertEqual(window["resetsAt"], "2027-01-01T00:00:00Z")

    def test_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "settings.json"
            original = {
                "usageLimitSources": {
                    "other": {"kind": "http", "url": "http://localhost"}
                },
                "favorites": ["example"],
            }
            path.write_text(json.dumps(original))
            for flag in (True, True, False, False):
                vibe_source.configure(path, flag)
                self.assertEqual(
                    vibe_source.KEY
                    in json.loads(path.read_text())["usageLimitSources"],
                    flag,
                )
            self.assertEqual(json.loads(path.read_text()), original)

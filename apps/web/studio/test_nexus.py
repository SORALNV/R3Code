import json
import tempfile
import unittest
from pathlib import Path

import nexus_quota
import nexus_source
import studio


class NexusTest(unittest.TestCase):
    def test_missing_is_not_zero(self):
        data = studio.nexus_quota_response(None)
        self.assertEqual(data["accounts"][0]["windows"], [])
        self.assertEqual(data["accounts"][0]["label"], "Plan usage unavailable")

    def test_windows_and_plan(self):
        data = studio.nexus_quota_response(
            {
                "plan": "Pro",
                "payg": True,
                "session": {"used": 22.25, "reset": "2026-12-31T08:37:24Z"},
                "monthly": {"used": 107, "reset": "2027-01-07T00:00:00Z"},
            }
        )
        account = data["accounts"][0]
        self.assertEqual(account["label"], "Pro · Pay-as-you-go enabled")
        self.assertEqual(
            account["windows"],
            [
                {
                    "id": "nexus-session",
                    "kind": "session",
                    "label": "5-hour",
                    "usedPercent": 22.25,
                    "resetsAt": "2026-12-31T08:37:24Z",
                },
                {
                    "id": "nexus-monthly",
                    "kind": "monthly",
                    "label": "Monthly",
                    "usedPercent": 100,
                    "resetsAt": "2027-01-07T00:00:00Z",
                },
            ],
        )

    def test_plan_name_prefers_active_plan(self):
        plans = {
            "nexusPlans": [
                {"tier": "PRO", "state": "PENDING"},
                {"tier": "MAX", "state": "ACTIVE"},
            ]
        }
        self.assertEqual(nexus_quota._plan_name(plans), "Max")
        self.assertIsNone(nexus_quota._plan_name(None))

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
                nexus_source.configure(path, flag)
                self.assertEqual(
                    nexus_source.KEY
                    in json.loads(path.read_text())["usageLimitSources"],
                    flag,
                )
            self.assertEqual(json.loads(path.read_text()), original)


if __name__ == "__main__":
    unittest.main()

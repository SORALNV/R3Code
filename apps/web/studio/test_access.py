import email.message
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import access


class AccessTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.policy = {
            "cli": "/fake/tailscale",
            "devices": {"node": "stats"},
            "days": 0,
        }
        access.save(self.root, self.policy)
        self.guard = access.Access(self.root)
        self.addCleanup(self.guard.db.close)
        self.headers = email.message.Message()
        self.headers["Tailscale-User-Login"] = "owner"
        self.headers["X-Forwarded-For"] = "100.65.1.2"
        inventory = patch.object(
            access, "inventory", return_value={"node": {"TailscaleIPs": ["100.65.1.2"]}}
        )
        inventory.start()
        self.addCleanup(inventory.stop)

    def check(self, route="/speed"):
        return self.guard.authorize(self.headers, "owner", route)[0]

    def test_permissions_and_hot_revocation(self):
        self.assertEqual(self.check(), 200)
        self.assertEqual(self.check("/search"), 403)
        self.policy["devices"]["node"] = "search"
        access.save(self.root, self.policy)
        self.assertEqual(self.check("/search"), 200)
        self.policy["devices"].clear()
        access.save(self.root, self.policy)
        self.assertEqual(self.check(), 403)

    def test_health_route_uses_same_access_policy(self):
        self.assertIn("/health", access.ROUTES)
        self.assertEqual(self.check("/health"), 200)
        self.policy["devices"].clear()
        access.save(self.root, self.policy)
        self.assertEqual(self.check("/health"), 403)

    def test_identity_and_forwarding(self):
        for header, value in [
            ("Tailscale-User-Login", "someone"),
            ("X-Forwarded-For", "100.65.1.3"),
            ("X-Forwarded-For", "100.65.1.2, 100.65.1.3"),
        ]:
            original = self.headers[header]
            self.headers.replace_header(header, value)
            self.assertEqual(self.check(), 403)
            self.headers.replace_header(header, original)
        self.headers["X-Forwarded-For"] = "100.65.1.2"
        self.assertEqual(self.check(), 403)

    def test_rate_limit_and_audit_minimization(self):
        self.policy["devices"]["node"] = "search"
        access.save(self.root, self.policy)
        for _ in range(12):
            self.assertEqual(self.check("/search"), 200)
        self.assertEqual(self.check("/search"), 429)
        self.assertEqual(self.check(), 200)
        self.guard.record("one", "/search?q=private", 403)
        self.guard.record("two", "/context", 200)
        self.assertEqual(self.guard.recent("one")[0][1:], ("unknown", 403))
        self.assertNotIn("private", str(list(self.guard.db.iterdump())))
        with patch.object(access.time, "time", return_value=0):
            self.guard.record("old", "/history", 200)
        self.guard.purge()
        self.assertNotIn("old", str(list(self.guard.db.iterdump())))

    def test_search_masks_before_excerpt(self):
        for value in [
            "MISTRAL_API_KEY=private",
            "Authorization: Bearer private",
            "Cookie: x=private; b=private",
            "{'accessToken': 'private'}",
            '{"password": "private"}',
            "sk-private123456789",
            "-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----",
        ]:
            self.assertNotIn("private", access.mask(value))
        self.assertEqual(access.mask("outputTokens: 42"), "outputTokens: 42")

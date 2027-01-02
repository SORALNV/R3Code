"""Local administration and request policy for Studio behind Tailscale Serve."""

import argparse
import collections
import hashlib
import ipaddress
import json
import os
import re
import sqlite3
import subprocess
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path.home() / ".r3code-studio"
ROUTES = {
    "/",
    "/app.js",
    "/style.css",
    "/live",
    "/totals",
    "/history",
    "/search",
    "/vibe",
    "/speed",
    "/context",
    "/usage",
    "/insights",
    "/counts",
    "/security",
    "/health",
}
ROLES = ("stats", "search")


def inventory(cli):
    status = json.loads(subprocess.check_output([cli, "status", "--json"], timeout=4))
    owner = status["Self"]
    if not owner["ID"] or not owner["UserID"] or not owner["Online"]:
        raise ValueError("Tailscale is offline")
    nodes = [owner, *status.get("Peer", {}).values()]
    return {
        n["ID"]: n for n in nodes if n.get("ID") and n.get("UserID") == owner["UserID"]
    }


def load(root):
    data = json.loads((root / "access.json").read_text())
    if not isinstance(data["devices"], dict) or not Path(data["cli"]).is_absolute():
        raise ValueError("Invalid access policy")
    return data


def save(root, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=root, delete=False) as temp:
        json.dump(data, temp)
    os.replace(temp.name, root / "access.json")


class Access:
    def __init__(self, root):
        self.root = root
        self.lock = threading.Lock()
        self.expires = 0
        self.addresses = {}
        self.buckets = collections.defaultdict(collections.deque)
        self.db = sqlite3.connect(root / "audit.sqlite", check_same_thread=False)
        self.db.execute(
            "create table if not exists audit(stamp integer, device text, route text, status integer)"
        )
        self.db.execute("create index if not exists by_stamp on audit(stamp)")
        self.purge()

    def purge(self):
        with self.db:
            self.db.execute(
                "delete from audit where stamp < ?", (int(time.time()) - 7 * 86400,)
            )
            self.db.execute(
                "delete from audit where rowid <= (select max(rowid) - 10000 from audit)"
            )

    def record(self, device, route, status):
        # Never log request URLs, search terms, thread IDs, identity headers or response bodies.
        with self.lock, self.db:
            self.db.execute(
                "insert into audit values (?,?,?,?)",
                (
                    int(time.time()),
                    device,
                    route if route in ROUTES else "unknown",
                    status,
                ),
            )
            self.purge()

    def authorize(self, headers, login, route):
        if headers.get_all("Tailscale-User-Login") != [login]:
            return 403, "-", None
        ips = headers.get_all("X-Forwarded-For") or []
        if len(ips) != 1:
            return 403, "-", None
        try:
            ip = str(ipaddress.ip_address(ips[0]))
            policy = load(self.root)
            with self.lock:
                now = time.monotonic()
                if now >= self.expires:
                    nodes = inventory(policy["cli"])
                    self.addresses = {
                        str(ipaddress.ip_address(addr)): key
                        for key, n in nodes.items()
                        for addr in n["TailscaleIPs"]
                    }
                    self.expires = now + 30
                key = self.addresses.get(ip)
                if not key:
                    return 403, "-", None
                device = hashlib.sha256(key.encode()).hexdigest()[:12]
                role = policy["devices"].get(key)
                if role not in ROLES or (route == "/search" and role != "search"):
                    return 403, device, None
                bucket = self.buckets[(key, route == "/search")]
                while bucket and bucket[0] <= now - 60:
                    bucket.popleft()
                if len(bucket) >= (12 if route == "/search" else 240):
                    return 429, device, None
                bucket.append(now)
                return 200, device, role
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
            return 403, "-", None

    def recent(self, device):
        with self.lock:
            return self.db.execute(
                "select stamp,route,status from audit where device=? and route != '/security' "
                "and stamp>=? order by rowid desc limit 20",
                (device, int(time.time()) - 7 * 86400),
            ).fetchall()


# Match before truncating a search preview, including Python repr and JSON strings.
_SECRET = re.compile(
    r"(?i)(?:\b(?:set-)?cookie\s*:\s*[^\r\n]+|"
    r"\b(?:[\w-]{0,96}(?:api[_-]?key|token|password|passwd|secret|authorization|cookie|private[_-]?key))"
    r"""['"]?\s*[:=]\s*(?:'[^'\n]*'|"[^"\n]*"|(?:bearer\s+|basic\s+)?[^\s,;}]+)"""
    r"|\b(?:bearer|basic)\s+[a-z0-9._~+/=-]{8,}"
    r"|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|fw_)[\w-]{10,}"
    r"|-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|\Z))"
)


def mask(value):
    return _SECRET.sub("[redacted]", value)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("init").add_argument("cli")
    sub.add_parser("devices")
    sub.add_parser("audit")
    grant = sub.add_parser("grant")
    grant.add_argument("id")
    grant.add_argument("role", choices=ROLES)
    sub.add_parser("revoke").add_argument("id")
    sub.add_parser("retention").add_argument(
        "days", type=int, choices=range(3651), metavar="0..3650"
    )
    args = parser.parse_args()
    if args.action == "init":
        path = ROOT / "access.json"
        data = load(ROOT) if path.exists() else {"devices": {}, "days": 0}
        data["cli"] = str(Path(args.cli).absolute())
        if not path.exists():
            data["devices"][next(iter(inventory(data["cli"])))] = "search"
        save(ROOT, data)
        return
    data = load(ROOT)
    if args.action == "audit":
        with sqlite3.connect(
            (ROOT / "audit.sqlite").as_uri() + "?mode=ro", uri=True
        ) as db:
            for row in db.execute(
                "select datetime(stamp,'unixepoch','localtime'),device,route,status from audit order by rowid desc limit 100"
            ):
                print(*row)
        return
    if args.action == "revoke":
        data["devices"].pop(args.id, None)
    elif args.action == "retention":
        data["days"] = args.days
    else:
        nodes = inventory(data["cli"])
        if args.action == "devices":
            for key in nodes.keys() | data["devices"].keys():
                print(
                    key,
                    hashlib.sha256(key.encode()).hexdigest()[:12],
                    data["devices"].get(key, "-"),
                    repr(nodes.get(key, {}).get("HostName", "offline")),
                )
            return
        if args.id not in nodes:
            raise SystemExit("Unknown device or different account")
        data["devices"][args.id] = args.role
    save(ROOT, data)


if __name__ == "__main__":
    main()

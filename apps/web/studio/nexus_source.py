"""Opt-in registration for T3's HTTP quota source. Never read Nexus secrets."""

import json
import os
import tempfile
from pathlib import Path

KEY = "r3code-fireworks-nexus"
URL = "http://127.0.0.1:18994/nexus-quota"


def configure(path, enable):
    original = path.read_bytes()
    data = json.loads(original)
    sources = data.setdefault("usageLimitSources", {})
    existing = sources.get(KEY)
    if existing and existing.get("url") != URL:
        raise SystemExit("An unrelated quota source has this ID. No changes made.")
    if enable:
        if existing:
            return
        sources[KEY] = {
            "kind": "http",
            "label": "Fireworks Nexus",
            "enabled": True,
            "url": URL,
            "managementKey": "",
        }
    else:
        if not existing:
            return
        del sources[KEY]
        if not sources:
            del data["usageLimitSources"]
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write((json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode())
    try:
        if path.read_bytes() != original:
            raise SystemExit("Settings changed concurrently. Try again.")
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


if __name__ == "__main__":
    import sys

    if sys.argv[1:] not in (["enable"], ["disable"]):
        raise SystemExit("Use enable or disable")
    configure(
        (Path.home() / ".t3/userdata/settings.json").resolve(strict=True),
        sys.argv[1] == "enable",
    )

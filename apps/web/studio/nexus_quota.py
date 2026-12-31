"""Read the Fireworks Nexus plan allowance without exposing credentials."""

import json
import math
import pathlib
import re
import subprocess
import urllib.request

HOME = pathlib.Path.home()
CREDENTIAL_FILES = (
    HOME / ".dsh/nexus/t3-acp.credentials.yaml",
    HOME / ".dsh/nexus/profiles/nexus/.credentials.yaml",
)
MINTED_KEY = HOME / ".nexus/minted-key.json"
GATEWAY = "https://api.fireworks.ai"
PLAN_NAMES = {
    "PRO": "Pro",
    "MAX": "Max",
    "ULTRA": "Ultra",
    "TEAMS": "Teams",
    "ENTERPRISE": "Enterprise",
}
IN_FORCE_STATES = {"ACTIVE", "CANCELING"}


def _key():
    for path in CREDENTIAL_FILES:
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            continue
        for name in ("FIREWORKS_API_KEY", "NEXUS_DSH_FIREWORKS_API_KEY"):
            match = re.search(rf"^\s*{name}:\s*(\S+)\s*$", text, re.MULTILINE)
            if match:
                return match.group(1).strip("'\"")
    try:
        value = subprocess.check_output(
            [
                "/usr/bin/security",
                "find-generic-password",
                "-s",
                "FireworksAI",
                "-a",
                "fireworks-api-key",
                "-w",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=5,
        ).strip()
        return value
    except (OSError, subprocess.SubprocessError):
        return ""


def _user_name():
    try:
        minted = json.loads(MINTED_KEY.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    user = minted.get("userName")
    if isinstance(user, str) and re.fullmatch(r"accounts/[^/\s]+/users/[^/\s]+", user):
        return user
    return ""


def _get(url, key):
    request = urllib.request.Request(
        url,
        headers={"Authorization": f"Bearer {key}", "Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=8) as response:
        return json.load(response)


def _percent(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if math.isfinite(value) else None


def _plan_name(plans):
    items = plans.get("nexusPlans") if isinstance(plans, dict) else None
    if not isinstance(items, list):
        return None
    plan = next(
        (item for item in items if isinstance(item, dict) and item.get("state") in IN_FORCE_STATES),
        None,
    )
    if plan is None:
        plan = next(
            (item for item in items if isinstance(item, dict) and item.get("state") != "ENDED"),
            None,
        )
    if plan is None:
        plan = next((item for item in items if isinstance(item, dict)), None)
    if plan is None:
        return None
    tier = plan.get("tier")
    if not isinstance(tier, str) or not tier:
        return None
    return PLAN_NAMES.get(tier, tier.title())


def _window(value):
    if not isinstance(value, dict):
        return None
    used = _percent(value.get("usedPercent"))
    reset = value.get("endTime")
    if used is None and not isinstance(reset, str):
        return None
    return {
        "used": used,
        "reset": reset if isinstance(reset, str) else None,
    }


def read():
    key = _key()
    user = _user_name()
    if not key or not user:
        return None
    parts = user.split("/")
    account, member = parts[1], parts[3]
    try:
        usage = _get(
            f"{GATEWAY}/v1/accounts/{account}/users/{member}/nexusPlanUsage",
            key,
        )
    except (OSError, ValueError):
        return None
    plans = None
    try:
        plans = _get(f"{GATEWAY}/v1/accounts/{account}/nexusPlans", key)
    except (OSError, ValueError):
        pass
    plan = _plan_name(plans)
    monthly = _window(usage.get("monthly")) or {}
    session = _window(usage.get("rollingWindow")) or {}
    if not plan and not monthly and not session:
        return None
    return {
        "plan": plan,
        "monthly": monthly,
        "session": session,
        "payg": usage.get("overageStatus") == "OVERAGE_STATUS_ACTIVE",
    }


if __name__ == "__main__":
    print(json.dumps(read(), allow_nan=False))

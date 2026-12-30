"""Run with the installed Vibe interpreter. Only return plan metadata."""

import asyncio
import json
import math


async def read():
    from vibe.app_server._billing import HttpBillingGateway
    from vibe.core.config._defaults import DEFAULT_MISTRAL_API_BASE
    from vibe.core.platform_auth._mistral import default_platform_credentials

    credentials = default_platform_credentials("MISTRAL_API_KEY")
    billing = await HttpBillingGateway().read(
        api_base=DEFAULT_MISTRAL_API_BASE, credentials=credentials
    )
    detail = billing.budget.vibe_budget if billing.budget else None
    if (
        not detail
        or detail.initial_budget <= 0
        or not math.isfinite(detail.usage_percentage)
    ):
        return None
    plan = billing.subscription
    payg = detail.payg_enabled
    if payg is None and plan:
        payg = plan.vibe_payg_enabled
    return {
        "plan": plan.plan_name if plan else None,
        "used": max(0, detail.usage_percentage),
        "reset": detail.reset_at,
        "payg": payg,
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(read()), allow_nan=False))

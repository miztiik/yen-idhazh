"""Fail-closed guard forbidding model-guardrails canary IDs from reaching published days."""

from __future__ import annotations

from idhazh import config
from idhazh.contracts.knobs.model_guardrails_canaries import ModelGuardrailsCanariesConfig
from idhazh.publication_checks.registry import Check, CheckResult, CheckScope, DayContext


def _configured_canary_ids() -> frozenset[str]:
    path = config.DEFAULT_CONFIG_DIR / "model-guardrails-canaries.json"
    if not path.is_file():
        return frozenset()
    loaded = ModelGuardrailsCanariesConfig.model_validate_json(path.read_text(encoding="utf-8"))
    return frozenset(item.id for item in loaded.canaries)


def _run(ctx: DayContext) -> CheckResult:
    canary_ids = _configured_canary_ids()
    faults: list[str] = []
    for committed in ctx.days:
        if committed.day is None:
            continue
        for item in committed.day.items:
            if item.item_id in canary_ids:
                faults.append(
                    f"{committed.date} published quarantined canary item_id {item.item_id}"
                )
    return CheckResult(faults=tuple(faults))


CHECK = Check(name="canary-quarantine", scope=CheckScope.DAY, run=_run)

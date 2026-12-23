"""Recorded chart names stay readable even when the compiler does not offer them."""

import pytest
from support.paths import CONFIG_DIR, FIXTURES_DIR
from support.visual_plans import current_plan

from idhazh import config
from idhazh.contracts.visual import VisualPlan, VisualType
from idhazh.render import can_compile

pytestmark = [pytest.mark.visual, pytest.mark.contract]


def test_current_selection_does_not_remove_historical_chart_names() -> None:
    active = config.load(CONFIG_DIR).app.visuals
    available = active.select_types()
    assert set(available) == {kind for kind in VisualType if can_compile(kind)}
    original = current_plan(FIXTURES_DIR / "visual-validator" / "plans" / "passes.json")
    for kind in set(VisualType) - set(available):
        assert VisualPlan.model_validate(original.model_dump() | {"type": kind}).type is kind

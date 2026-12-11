"""One run's block of a published day, and the day assembled out of blocks, built in memory."""

from __future__ import annotations

from collections.abc import Sequence

from idhazh import assemble, config
from idhazh.contracts.digest_day import DigestDay, DigestItem
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.vertical_plan import VerticalPlan
from support.paths import CONFIG_DIR


def fragment_of(
    items: Sequence[DigestItem],
    *,
    run_id: str,
    completed_at: str,
    failed_item_ids: Sequence[str] = (),
    verticals: Sequence[VerticalPlan] | None = None,
) -> DigestRunFragment:
    """What one run filed for its date: the stories it published and the ones it did not finish.

    The date is the run's own, because a run id starts with the UTC day it belongs to.
    `verticals` is the plan a run recorded before the feed planner replaced it, and a
    current run records none.
    """
    return DigestRunFragment(
        version=DigestRunFragment.schema_version(),
        date=run_id[:10],
        run_id=run_id,
        completed_at=completed_at,
        items=list(items),
        items_planned=len(items) + len(failed_item_ids),
        failed_item_ids=list(failed_item_ids),
        verticals=None if verticals is None else list(verticals),
    )


def day_of(*fragments: DigestRunFragment) -> DigestDay:
    """The published day, assembled the way the pipeline assembles it out of its blocks."""
    return assemble.assemble_day(
        fragments, taxonomy=config.load(CONFIG_DIR).taxonomy, retention_window_months=-1
    )

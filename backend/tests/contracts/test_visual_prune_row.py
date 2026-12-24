"""Does the visual prune row refuse arithmetic that does not add up?"""

from __future__ import annotations

from typing import Any

import pytest

from idhazh.contracts.visual_prune import VisualPruneRow

pytestmark = pytest.mark.contract


def test_the_row_refuses_arithmetic_that_does_not_add_up() -> None:
    """The cells are cross-checked, so a hand-written row cannot claim two things.

    Both directions, because a rule tested one way is not a rule: a live run's
    deletions and skips have to account for everything it found, and a dry run
    has to have deleted nothing.
    """
    honest: dict[str, Any] = {
        "date": "2026-08-21",
        "run_id": "2026-08-21-33270983446",
        "policy_months": 6,
        "max_deletes_per_run": 200,
        "dry_run": False,
        "cutoff_date": "2025-02-22",
        "candidates_found": 201,
        "deleted": 200,
        "skipped_by_fuse": 1,
        "fuse_tripped": True,
        "bytes_reclaimed": 200_000,
        "oldest_kept": "2025-03-01",
        "payload_bytes_before": 201_000,
        "payload_bytes_after": 1_000,
    }
    assert VisualPruneRow(**honest).candidates_found == 201

    with pytest.raises(ValueError, match="add up"):
        VisualPruneRow(**{**honest, "skipped_by_fuse": 0, "fuse_tripped": False})
    with pytest.raises(ValueError, match="say the same thing"):
        VisualPruneRow(**{**honest, "fuse_tripped": False})
    with pytest.raises(ValueError, match="difference"):
        VisualPruneRow(**{**honest, "bytes_reclaimed": 1})
    with pytest.raises(ValueError, match="deletes nothing"):
        VisualPruneRow(**{**honest, "dry_run": True})
    with pytest.raises(ValueError, match="no cutoff"):
        VisualPruneRow(**{**honest, "policy_months": -1})

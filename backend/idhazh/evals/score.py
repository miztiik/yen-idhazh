"""Which confidence band does a faithfulness score earn, and why?"""

from __future__ import annotations

from typing import NamedTuple

from idhazh.contracts.eval_row import BandReason, ConfidenceBand
from idhazh.contracts.knobs.evaluation import EvaluationConfig


class Verdict(NamedTuple):
    """The band and the one thing that explains it.

    Returned together because a page that showed a band from one code path and a
    reason from another would eventually show a reason that is not why.
    """

    band: ConfidenceBand
    reason: BandReason | None


def verdict(
    faithfulness: float | None,
    *,
    config: EvaluationConfig,
) -> Verdict:
    """Grade faithfulness, or explicitly leave an unevaluated item unscored."""
    if faithfulness is None:
        return Verdict(ConfidenceBand.MEDIUM, BandReason.NOT_SCORED)
    if faithfulness >= config.band_high_min:
        return Verdict(ConfidenceBand.HIGH, None)
    if faithfulness >= config.band_medium_min:
        return Verdict(ConfidenceBand.MEDIUM, BandReason.FAITHFULNESS)
    return Verdict(ConfidenceBand.LOW, BandReason.FAITHFULNESS)


def band(
    faithfulness: float | None,
    *,
    config: EvaluationConfig,
) -> ConfidenceBand:
    """The band alone, for a caller that has no reader to explain it to."""
    return verdict(faithfulness, config=config).band

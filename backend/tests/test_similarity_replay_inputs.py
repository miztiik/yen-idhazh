"""Do historical similarity readers keep the same threshold window and scorer identity?"""

import json
from typing import Final

from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh import config
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.embed import EMBEDDER_ID
from idhazh.similarity.stamps import scorer_inputs
from idhazh.similarity.thresholds_in_force import (
    ThresholdsInForce,
    lookback_days,
    thresholds_in_force,
)

DATE: Final = "2026-08-21"


def a_history_row(date: str, *, lower: float, upper: float) -> StorySimilarityThresholdHistoryRow:
    raw = json.loads(
        read_text(
            CONTRACT_FIXTURES_DIR
            / "story-similarity-threshold-history-row"
            / "a-night-that-held-both-thresholds.json"
        )
    )
    return StorySimilarityThresholdHistoryRow.model_validate(
        raw | {
            "date": date,
            "run_id": f"{date}-9",
            "lower_threshold_before": lower,
            "lower_threshold_after": lower,
            "lower_estimate": lower + raw["lower_gap"],
            "upper_threshold_before": upper,
            "upper_threshold_after": upper,
            "upper_estimate": upper + raw["upper_gap"],
        }
    )


def test_the_newest_row_before_the_night_inside_the_lookback_sets_the_thresholds() -> None:
    history = [
        a_history_row("2026-08-10", lower=0.60, upper=0.90),
        a_history_row("2026-08-19", lower=0.65, upper=0.95),
        a_history_row("2026-08-19", lower=0.66, upper=0.96),
        a_history_row("2026-08-21", lower=0.50, upper=0.99),
        a_history_row("2026-08-22", lower=0.40, upper=0.98),
    ]

    followed = thresholds_in_force(
        history, night=DATE, within_days=14, lower_start=0.70, upper_start=0.93
    )

    assert followed == ThresholdsInForce(lower=0.66, upper=0.96, set_on="2026-08-19")
    assert followed.row is history[2]


def test_with_no_row_inside_the_lookback_the_configured_starts_set_the_thresholds() -> None:
    old = [a_history_row("2026-08-01", lower=0.60, upper=0.90)]

    assert thresholds_in_force(
        old, night=DATE, within_days=14, lower_start=0.70, upper_start=0.93
    ) == ThresholdsInForce(lower=0.70, upper=0.93, set_on=None)
    starts = thresholds_in_force(
        [], night=DATE, within_days=14, lower_start=0.70, upper_start=0.93
    )
    assert (starts.set_on, starts.row) == (None, None)


def test_the_days_to_read_are_the_days_the_rule_keeps() -> None:
    days = lookback_days(DATE, within_days=14)

    assert (days[0], days[-1], len(days)) == ("2026-08-07", "2026-08-20", 14)
    for day in (days[0], days[-1]):
        assert thresholds_in_force(
            [a_history_row(day, lower=0.65, upper=0.95)],
            night=DATE,
            within_days=14,
            lower_start=0.70,
            upper_start=0.93,
        ).set_on == day
    assert thresholds_in_force(
        [a_history_row("2026-08-06", lower=0.65, upper=0.95)],
        night=DATE,
        within_days=14,
        lower_start=0.70,
        upper_start=0.93,
    ).set_on is None


def test_the_stamp_is_the_committed_config_and_the_encoder_that_ran() -> None:
    settings = config.load(CONFIG_DIR)
    taken = scorer_inputs(settings)

    assert taken.scorer_model == EMBEDDER_ID
    assert taken.cosine_weight == settings.app.assemble.same_story.cosine_weight

"""The night's draw: which pairs get judged, in what order, and on which shard.

Nothing under test here calls a model or opens a socket, because the step does
neither - it says which pairs are worth a model's time and writes them out with
every verdict column empty.

Unit tier for the rules - across mastheads, one pair of addresses once, what each
slice gives, how the shards are dealt and the file is ordered - and integration tier
for the stage writing a file the contract can read back. Real quantised vectors
through the encoder's own wire format and generated native manifests throughout.
No mocks, no network.

**No test here walks committed data** (CLAUDE.md section 13). The day the
integration tests read is built into the test's own tree, which is fixed in size
and can carry the cases the archive is thin on: two mastheads running the same
headline, which scores 1.0 by a different rule than every other pair, and an
address that published on two days.
"""

from __future__ import annotations

import json
import math
from collections import Counter
from typing import Final

import pytest
from pydantic import TypeAdapter, ValidationError
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh import config
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.contracts.base import Sha256, derive_url_key
from idhazh.contracts.digest_day import (
    DigestEmbeddings,
    DigestItem,
)
from idhazh.contracts.eval_row import ConfidenceBand
from idhazh.contracts.knobs.placement import SameStoryConfig
from idhazh.contracts.story_similarity_pair_verdict import PairBucket
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.embed import DIMENSIONS, DTYPE, EMBEDDER_ID, to_base64
from idhazh.similarity.group_story_window import ScoredPair, cross_source_pairs
from idhazh.similarity.selection import (
    Draw,
    assign_shards,
    draw_order_of,
    one_pair_a_key,
    pair_key,
    select,
)
from idhazh.similarity.slices import merge_floor_grid
from idhazh.similarity.stamps import ScorerStamp, scorer_inputs
from idhazh.similarity.thresholds_in_force import (
    ThresholdsInForce,
    lookback_days,
    thresholds_in_force,
)

#: The generated published day; drawn rows still name the council's own run.
DATE: Final = "2026-08-21"

#: What the council calls itself on the night it judges `DATE`. The day after the
#: judged date, because the prefix is the day the council RUNS, and a platform
#: run id after it.
COUNCIL_RUN: Final = "2026-08-22-35534060762"

#: The committed draw settings and starts, which the hand-worked numbers below follow.
JUDGE: Final = judge_settings.load(CONFIG_DIR)
DRAW: Final = JUDGE.draw
GRID = merge_floor_grid(0.70, 0.93, draw=DRAW)

#: Digits spelled as letters, so a built item's headline carries no figure - a
#: pair of headlines around two different numbers is vetoed before it is scored,
#: and every pair in this file has to reach the scorer.
_NO_FIGURES: Final = str.maketrans("0123456789", "abcdefghij")


def unit(degrees: float) -> str:
    """A real quantised vector at a chosen angle, through the wire format.

    Two components carry the whole vector, so the angle between two of these is
    the angle between their arguments and a test names the similarity it wants
    instead of discovering it.
    """
    radians = math.radians(degrees)
    return to_base64([math.cos(radians), math.sin(radians)] + [0.0] * (DIMENSIONS - 2))


def block(vectors: dict[str, str]) -> DigestEmbeddings:
    return DigestEmbeddings(
        model_id=EMBEDDER_ID, dimensions=DIMENSIONS, dtype=DTYPE, vectors=vectors
    )


def item(item_id: str, *, outlet: str, title: str | None = None) -> DigestItem:
    """One published story, with the four cells the draw reads filled in."""
    return DigestItem(
        item_id=item_id,
        vertical=item_id.rsplit("-", 1)[0],
        title=title if title is not None else f"Story {item_id.translate(_NO_FIGURES)}",
        source_url=f"https://{outlet.lower().replace(' ', '-')}.test/{item_id}",
        source_id=outlet.lower().replace(" ", "-"),
        source_name=outlet,
        summary="A summary long enough to be a summary.",
        band=ConfidenceBand.HIGH,
        rank_score=1.0,
        introduced_by_run=1,
    )


def scored(left: str, right: str, *, score: float) -> ScoredPair:
    """A pair at a chosen score, so a test names the number it is about.

    The terms are not the score's arithmetic here and do not need to be: the
    slice, the budget and the order read the score alone, and the rule that ties
    the terms to the score is the contract's, exercised by the integration tests
    below.
    """
    return ScoredPair(left=left, right=right, cosine=score, headline=False, score=score)


def stamp(*, cosine_weight: float = 1.0) -> ScorerStamp:
    return ScorerStamp(scorer_model=EMBEDDER_ID, cosine_weight=cosine_weight)


#: Every slice of the committed starts, and how many pairs each holds in the night below:
#: the end under 0.64, six straddling 0.02 lower slices, three coarse ones, twelve straddling
#: 0.01 upper slices, and the end over 0.99.
SLICE_EDGES: Final = [
    (-1.0, 0.64),
    *[(round(0.64 + 2 * n / 100, 2), round(0.66 + 2 * n / 100, 2)) for n in range(6)],
    (0.76, 0.80), (0.80, 0.84), (0.84, 0.87),
    *[(round(0.87 + n / 100, 2), round(0.88 + n / 100, 2)) for n in range(12)],
    (0.99, 1.0),
]
HELD: Final = [5000, *[30] * 6, *[60] * 3, *[20] * 12, 9]


def a_night_of_pairs(
    held: list[int] = HELD, *, prefix: str = "a"
) -> list[ScoredPair]:
    """Pairs spread through every slice, each at a score strictly inside its own slice."""
    pairs: list[ScoredPair] = []
    for index, ((low, high), count) in enumerate(zip(SLICE_EDGES, held, strict=True)):
        for number in range(count):
            score = low + (high - low) * (number + 1) / (count + 1)
            pairs.append(
                scored(f"{prefix}-{index:02d}-{number:05d}", f"z-{index:02d}-{number:05d}", score=score)
            )
    return pairs


def taken_by_slice(drawn: Draw) -> dict[tuple[float, float], int]:
    counts = Counter((one.slice.low, one.slice.high) for one in drawn.taken)
    return {edges: counts.get(edges, 0) for edges in sorted(set(counts))}


# --- across mastheads --------------------------------------------------------


def test_a_pair_from_one_outlet_is_never_drawn() -> None:
    """One newsroom's second piece is a different problem with a different control.

    It is also where the encoder is least trustworthy: two pieces off one desk
    share their boilerplate, so a high cosine between them says nothing about
    whether they are one story. A draw that judged them would spend the budget
    on pairs the grouping pass refuses before it looks at a score.
    """
    items = [
        item("world-01", outlet="The Wire"),
        item("world-02", outlet="The Wire"),
        item("world-03", outlet="The Paper"),
    ]
    vectors = block({"world-01": unit(0.0), "world-02": unit(0.4), "world-03": unit(0.8)})

    drawn = list(cross_source_pairs(items, vectors, same_story=SameStoryConfig()))

    assert [(pair.left, pair.right) for pair in drawn] == [
        ("world-01", "world-03"),
        ("world-02", "world-03"),
    ], "the two stories one masthead carried are not a pair"


# --- one pair of addresses, once ------------------------------------------------


def test_a_pair_of_addresses_is_kept_once_and_as_the_night_s_own_copy() -> None:
    """A story republished on a later day keeps its address and takes a new item id.

    So one pair of addresses arrives as two pairs of items, and a model call spent on the
    second is a call spent twice. The copy kept is the one made of the night's own items,
    because the judge reads the night's own copy of an address, and then the score the
    slice is cut by is the score of the text judged.
    """
    address_of = {"old": "x", "new": "x", "other": "y", "also": "z"}
    earlier_copy = scored("old", "other", score=0.77)
    own_copy = scored("new", "other", score=0.95)
    unrelated = scored("also", "other", score=0.5)

    kept = one_pair_a_key(
        [earlier_copy, own_copy, unrelated],
        address_of=address_of,
        own={"new", "other", "also"},
    )

    assert kept == [own_copy, unrelated]
    assert one_pair_a_key(
        [own_copy, earlier_copy], address_of=address_of, own={"new", "other"}
    ) == [own_copy], "the order the copies arrive in does not decide it"
    assert one_pair_a_key(
        [earlier_copy, scored("old", "other", score=0.78)],
        address_of=address_of,
        own={"other"},
    ) == [earlier_copy], "two copies equally the night's own keep the first"


# --- what each slice gives -----------------------------------------------------


def test_each_slice_gives_the_number_the_allocation_names_and_the_row_says_what_it_held() -> None:
    """A hand-worked night: every slice holds enough to fill its proportional ceiling.

    Under the committed starts 150 pairs go 8 to the dissimilar end, 30, 15 and 90 to the
    straddling lower, coarse and straddling upper slices, and 7 to the similar end. Each pair
    says how many its slice held and how many the draw took.
    """
    pairs = a_night_of_pairs()
    drawn = select(pairs, grid=GRID, draw=DRAW, date=DATE, stamp=stamp())

    expected = [8, 3, 5, 7, 7, 5, 3, *[5] * 3, 5, 6, 7, 8, 9, 10, 10, 9, 8, 7, 6, 5, 7]
    assert [taken_by_slice(drawn)[edges] for edges in SLICE_EDGES] == expected
    assert len(drawn.taken) == DRAW.pair_budget
    assert drawn.pairs_available == sum(HELD)
    assert {
        ((one.slice.low, one.slice.high), one.slice_pairs_available, one.slice_pairs_judged)
        for one in drawn.taken
    } == {
        (edges, held, given)
        for edges, held, given in zip(SLICE_EDGES, HELD, expected, strict=True)
    }

    legacy = DRAW.model_copy(update={"lower_slice_edge_ratio": None})
    unweighted = select(pairs, grid=GRID, draw=legacy, date=DATE, stamp=stamp())
    assert [taken_by_slice(unweighted)[edges] for edges in SLICE_EDGES[1:7]] == [5] * 6
    assert [
        one for one in drawn.taken if one.slice.bucket is not PairBucket.LOWER_THIN
    ] == [
        one for one in unweighted.taken if one.slice.bucket is not PairBucket.LOWER_THIN
    ]


def test_select_leaves_unspent_budget_unused_and_auto_coarsens_small_budgets() -> None:
    """Sparse buckets draw fewer than pair_budget pairs, and small budgets select without error."""
    sparse_held = [5000, *[30] * 6, *[0] * 3, *[0] * 12, 0]
    sparse = select(
        a_night_of_pairs(sparse_held), grid=GRID, draw=DRAW, date=DATE, stamp=stamp()
    )
    by_bucket = Counter(one.slice.bucket for one in sparse.taken)
    assert by_bucket == {PairBucket.FULLY_DISSIMILAR: 8, PairBucket.LOWER_THIN: 30}
    assert len(sparse.taken) == 38 < DRAW.pair_budget

    small = DRAW.model_copy(update={"pair_budget": 7})
    coarsened = select(
        a_night_of_pairs(), grid=merge_floor_grid(0.70, 0.93, draw=small),
        draw=small, date=DATE, stamp=stamp(),
    )
    assert len(coarsened.taken) == 7


def test_a_pair_scoring_below_zero_is_drawn() -> None:
    """The draw reaches down to -1, where the lightly sampled end is the check on the judge."""
    below = [scored(f"a-{n}", f"z-{n}", score=-0.9 + n / 10) for n in range(3)]

    drawn = select(below, grid=GRID, draw=DRAW, date=DATE, stamp=stamp())

    assert len(drawn.taken) == len(below)
    assert {one.slice.bucket for one in drawn.taken} == {PairBucket.FULLY_DISSIMILAR}
    assert min(one.pair.score for one in drawn.taken) < 0


def test_the_same_night_drawn_twice_gives_the_same_pairs_in_any_input_order() -> None:
    """The order is the hash of the pair's own contents and there is no seed."""
    pairs = a_night_of_pairs()

    once = select(pairs, grid=GRID, draw=DRAW, date=DATE, stamp=stamp())
    again = select(list(reversed(pairs)), grid=GRID, draw=DRAW, date=DATE, stamp=stamp())

    assert [one.pair for one in once.taken] == [one.pair for one in again.taken]


def test_a_changed_date_or_scorer_stamp_draws_different_pairs() -> None:
    """A re-scored day is re-drawn rather than handed yesterday's sequence."""
    pairs = a_night_of_pairs()

    def drawn(**changes: object) -> list[ScoredPair]:
        arguments: dict[str, object] = {"date": DATE, "stamp": stamp()} | changes
        return [
            one.pair
            for one in select(
                pairs, grid=GRID, draw=DRAW, **arguments  # type: ignore[arg-type]
            ).taken
        ]

    assert drawn() != drawn(stamp=stamp(cosine_weight=0.9))
    assert drawn() != drawn(date="2026-08-22")


def test_the_order_ignores_which_side_of_a_pair_was_named_first() -> None:
    """One pair has one sort key, whichever way round a caller built it."""
    order = draw_order_of(date=DATE, stamp=stamp())

    assert order(scored("world-01", "world-02", score=0.90)) == order(
        scored("world-02", "world-01", score=0.90)
    )


def test_a_pair_key_is_the_full_digest_of_both_addresses_sorted() -> None:
    """The contract recomputes this on read, so a short or separated key is refused.

    It is refused at write time, which is after the model calls on that pair
    have been paid for - so the day's whole draw is lost to a key that was one
    expression away from the one the contract holds.
    """
    left, right = derive_url_key("https://wire.test/one"), derive_url_key("https://paper.test/two")
    column = TypeAdapter(Sha256)

    key = pair_key(left, right)

    assert key == pair_key(right, left), "a pair scored either way round is one key"
    assert column.validate_python(key) == key
    with pytest.raises(ValidationError):
        column.validate_python(key[:16])


# --- the shards and the file -----------------------------------------------------


def test_the_shards_are_even_to_within_one_and_every_slice_is_dealt_round_them() -> None:
    """The deal runs over every slice in turn, so a lost runner takes a share of each slice.

    A slice of two pairs or more reaches two shards, so one lost runner can never take a
    whole slice of them, and the counts a shard holds differ by no more than one.
    """
    drawn = select(a_night_of_pairs(), grid=GRID, draw=DRAW, date=DATE, stamp=stamp())

    dealt = assign_shards(drawn.taken, shards=4)

    sizes = Counter(shard for shard, _ in dealt)
    assert sorted(sizes) == [0, 1, 2, 3]
    assert max(sizes.values()) - min(sizes.values()) <= 1
    shards_of_a_slice: dict[tuple[float, float], set[int]] = {}
    for shard, one in dealt:
        shards_of_a_slice.setdefault((one.slice.low, one.slice.high), set()).add(shard)
    assert all(
        len(shards) >= 2
        for edges, shards in shards_of_a_slice.items()
        if taken_by_slice(drawn)[edges] >= 2
    )


def test_the_file_lists_every_slice_in_proportion_so_a_cut_off_tail_takes_a_share_of_each() -> None:
    """A runner that stops on its clock loses the end of its file.

    The first pair of every slice comes first and the last pair of each comes last, so the
    end of a file is a similar share of every slice. A file ordered by the hash alone would
    put the small slices last, because a big pool gives the pairs with the smallest hashes.
    """
    drawn = select(a_night_of_pairs(), grid=GRID, draw=DRAW, date=DATE, stamp=stamp())

    places = [one.slice_rank / one.slice_pairs_judged for one in drawn.taken]
    tail = drawn.taken[-30:]

    assert places == sorted(places)
    assert len({(one.slice.low, one.slice.high) for one in tail}) >= 10, (
        "the last 30 of 150 pairs come from most of the 17 slices, not from a few"
    )


@pytest.mark.parametrize("count", [200, 199])
def test_the_shards_stay_even_whatever_the_count(count: int) -> None:
    """Index modulo the shard count, so a draw the budget cut short still spreads."""
    pairs = [scored(f"left-{n:03d}", f"right-{n:03d}", score=0.90) for n in range(count)]
    drawn = select(pairs, grid=GRID, draw=DRAW, date=DATE, stamp=stamp())

    counts = Counter(shard for shard, _ in assign_shards(drawn.taken, shards=4))

    assert sorted(counts) == [0, 1, 2, 3], "every shard gets work"
    assert max(counts.values()) - min(counts.values()) <= 1


# --- the thresholds the night follows ----------------------------------------------


def a_history_row(date: str, *, lower: float, upper: float) -> StorySimilarityThresholdHistoryRow:
    """A night that held both thresholds where it says, built from the contract's own fixture."""
    raw = json.loads(
        read_text(
            CONTRACT_FIXTURES_DIR
            / "story-similarity-threshold-history-row"
            / "a-night-that-held-both-thresholds.json"
        )
    )
    return StorySimilarityThresholdHistoryRow.model_validate(
        raw
        | {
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

    assert followed == ThresholdsInForce(lower=0.66, upper=0.96, set_on="2026-08-19"), (
        "the last row of the newest day wins, and the night's own row and a later one never do"
    )
    assert followed.row is history[2], "the row that set them is handed back, not looked up again"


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
    """The read names the lookback days, and the rule keeps a row dated inside the same window."""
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


# --- the stage ---------------------------------------------------------------


def test_the_stamp_is_the_committed_config_and_the_encoder_that_ran() -> None:
    """A row records the ruler it was scored under, read off the shipped config.

    A stamp taken from anywhere else would describe a scorer nobody ran, and
    the evidence would then be read under weights that never produced it.
    """
    settings = config.load(CONFIG_DIR)

    taken = scorer_inputs(settings)

    assert taken.scorer_model == EMBEDDER_ID
    assert taken.cosine_weight == settings.app.assemble.same_story.cosine_weight

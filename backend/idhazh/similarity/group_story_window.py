"""Which article pairs and guarded centroids describe one event?"""

from __future__ import annotations

import base64
import binascii
import logging
import math
import re
import time
import unicodedata
from array import array
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from heapq import heappop, heappush
from itertools import combinations
from operator import mul
from types import MappingProxyType
from typing import Final

from idhazh.contracts.digest_day import (
    EARLIER_OUTLETS_MAX,
    DigestEmbeddings,
    DigestItem,
    EarlierStory,
)
from idhazh.contracts.eval_row import ConfidenceBand
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.knobs.placement import AssembleConfig, SameStoryConfig
from idhazh.rank import hours_between

LOG: Final = logging.getLogger("idhazh")
GROUP_IDENTICAL_TITLES: Final = AssembleConfig().group_identical_titles
_UNTITLED: Final = "Untitled item"
_LEAD_BANDS: Final = (ConfidenceBand.HIGH, ConfidenceBand.MEDIUM)

def vector_norm(vector: Sequence[float] | array[int]) -> float:
    return math.sqrt(sum(value * value for value in vector)) or 1.0


def _unit_vector(vector: Sequence[float] | array[int], norm: float) -> array[float]:
    return array("d", (value / norm for value in vector))


def _unit_float_vector(vector: Sequence[float]) -> array[float] | None:
    if not vector:
        return None
    norm = math.sqrt(sum(value * value for value in vector))
    if norm <= 0.0:
        return None
    return array("d", (value / norm for value in vector))


def cosine_int8(
    left: array[int] | array[float],
    right: array[int] | array[float],
    *,
    left_norm: float,
    right_norm: float,
) -> float:
    """Cosine between two stored vectors, without decoding either of them.

    `embed.dequantise` divides by the quantisation scale and then normalises, so
    the scale cancels: the angle between two int8 vectors is the angle between
    the unit vectors they decode to. A test asserts the two agree rather than
    leaving that as a claim.
    """
    dot = sum(map(mul, left, right))
    cosine = float(dot / (left_norm * right_norm))
    if not math.isfinite(cosine):
        raise ValueError("Pair cosine must be finite")
    # A rounded norm can put an exact endpoint just outside the cosine range.
    return max(-1.0, min(1.0, cosine))


def _cosine_centroids(left: _Cluster, right: _Cluster) -> float:
    dot: float = sum(map(mul, left.centroid_sum, right.centroid_sum))
    return dot / (left.centroid_norm * right.centroid_norm)


def _cosine_title_centroids(left: _Cluster, right: _Cluster) -> float:
    assert left.title_centroid_sum is not None and right.title_centroid_sum is not None
    dot: float = sum(map(mul, left.title_centroid_sum, right.title_centroid_sum))
    return dot / (left.title_centroid_norm * right.title_centroid_norm)


def _cosine_unit(left: array[float], right: array[float]) -> float:
    return float(sum(map(mul, left, right)))


def _median(values: list[float]) -> float:
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2.0


def _median_int(values: Sequence[int]) -> int:
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) // 2


def _strength_order(item: DigestItem) -> tuple[float, float, int, str]:
    """Strongest first, and settled where nothing separates two items.

    A scored item outranks an unscored one, because `rank_score` is the only
    comparable measure of a story the day carries and an item published before
    it existed has none. Where two items tie, the earlier run wins: a returning
    reader keeps the item they already saw rather than watching the day swap it
    for a copy.
    """
    return (
        0.0 if item.rank_score is not None else 1.0,
        -(item.rank_score or 0.0),
        item.introduced_by_run,
        item.item_id,
    )


def _anchor_order(item: DigestItem) -> tuple[int, float, float, int, str]:
    """Prefer lead-eligible tellings as today's cluster anchor, then strongest first.

    A low-confidence, truncated, non-feed-timed or placeholder telling must not
    anchor a multi-outlet cluster ahead of a lead-eligible telling and hide the
    story from Top stories.
    """
    eligible = (
        item.band in _LEAD_BANDS
        and not item.truncated
        and item.time_source is TimeSource.FEED
        and _has_readable_text(item)
    )
    return (0 if eligible else 1, *_strength_order(item))


#: Everything that is not a letter, a digit or an underscore, in any script.
_TITLE_NOISE: Final = re.compile(r"[^\w]+", re.UNICODE)
#: More than one space, after the reduction above has left some behind.
_RUN_OF_SPACES: Final = re.compile(r" +")
#: A written number, with the scale word a desk may attach to it. Digit-group
#: separators are inside the match so `2,000,035` is one number and not three.
_WRITTEN_NUMBER: Final = re.compile(
    r"(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*"
    r"(bn|b|k|m|mn|tn|thousand|million|billion|trillion|crore|lakh)?\b",
    re.IGNORECASE,
)
#: What each scale word multiplies its number by.
_SCALE: Final = {
    "k": 1_000,
    "thousand": 1_000,
    "m": 1_000_000,
    "mn": 1_000_000,
    "million": 1_000_000,
    "b": 1_000_000_000,
    "bn": 1_000_000_000,
    "billion": 1_000_000_000,
    "tn": 1_000_000_000_000,
    "trillion": 1_000_000_000_000,
    "lakh": 100_000,
    "crore": 10_000_000,
}


@dataclass(frozen=True)
class StoryKey:
    """A published headline split into the words and the numbers in it.

    The words have to match exactly. The numbers only have to agree to the
    coarser of the two precisions they were written with, which is what lets
    `$12.9 billion` and `$12.93 billion` be one story while `25 percent` and
    `50 percent` are two.

    A number leaves no trace in `shape`; what pairs them up is their position in
    `numbers`, and a headline carrying a figure the other does not carry is
    refused on the count before any value is compared.
    """

    #: The reduced headline with the numbers taken out of it.
    shape: str
    #: Each number's value and how many significant digits it was written with.
    numbers: tuple[tuple[float, int], ...]


def _reduce(title: str) -> str:
    """The reduction itself, so the untitled key below is derived and not typed."""
    folded = unicodedata.normalize("NFKC", title).casefold()
    return _RUN_OF_SPACES.sub(" ", _TITLE_NOISE.sub(" ", folded)).strip()


#: What the untitled fallback reduces to. Derived rather than written out, so it
#: cannot drift away from the string `to_digest_item` actually publishes.
_UNTITLED_KEY: Final = _reduce(_UNTITLED)


def _written(digits: str, scale: str | None) -> tuple[float, int]:
    """One written number as its value and the precision it was written with.

    Precision is the count of significant digits on the page, so `2 million` is
    one digit of precision and `2,000,035` is seven. A scale word multiplies the
    value and adds no precision - writing `2 million` does not claim to know the
    next six digits, and the whole rule below rests on that.
    """
    plain = digits.replace(",", "")
    value = float(plain) * (_SCALE[scale.lower()] if scale else 1)
    significant = len(plain.replace(".", "").lstrip("0")) or 1
    return value, significant


def _rounds_to(value: float, significant: int) -> float:
    """`value` written with `significant` digits and no more."""
    if value == 0:
        return 0.0
    exponent = math.floor(math.log10(abs(value)))
    return round(value, -(exponent - significant + 1))


def numbers_agree(
    left: tuple[tuple[float, int], ...], right: tuple[tuple[float, int], ...]
) -> bool:
    """Do two headlines' numbers report the same facts?

    A number is only as precise as it was written, so two of them agree when
    they agree at the coarser of the two precisions. `2 million` and
    `2,000,035` are one death toll written twice; `25 percent` and `50 percent`
    are two different figures, and `2025` and `2026` are two different years,
    because both of those pairs were written to the same precision and differ
    inside it.
    """
    if len(left) != len(right):
        return False
    for (one, one_digits), (other, other_digits) in zip(left, right, strict=True):
        coarser = min(one_digits, other_digits)
        if _rounds_to(one, coarser) != _rounds_to(other, coarser):
            return False
    return True


def story_key(title: str) -> StoryKey | None:
    """A published headline reduced to what two outlets would share, or nothing.

    Compatibility-normalise, casefold, and turn everything that is not a letter
    or a digit into a space. That folds the three differences two desks make to
    one headline - capitalisation, a comma, a typographic quote - and folds
    nothing else.

    **Numbers come out of the words and are compared separately**, because the
    two need different rules. The words have to match exactly. A number only has
    to agree to the coarser of the two precisions it was written with, since a
    desk that writes `2 million` is not claiming the next six digits and a desk
    that writes `2,000,035` is. `$12.9 billion` and `$12.93 billion` are one
    acquisition; `25 percent` and `50 percent` are two different figures, and
    `Budget 2025` and `Budget 2026` are two different years. A scale word is
    read into the value rather than left in the words, so `$12.9bn` and
    `$12.9 billion` are one headline.

    Non-Latin scripts are kept whole. An accent is kept too: stripping combining
    marks would fold Devanagari matras into each other, and over the twenty-five
    committed days an accent-blind reduction found the same 57 cross-source
    pairs this one finds and not one more, so the risk buys nothing.

    Nothing comes back for a headline that reduces to nothing, and nothing for
    the untitled fallback - two sources can both land on it, and two unrelated
    stories both called `Untitled item` are not one story.
    """
    folded = unicodedata.normalize("NFKC", title).casefold()
    numbers: list[tuple[float, int]] = []

    def take(found: re.Match[str]) -> str:
        numbers.append(_written(found.group(1), found.group(2)))
        return " "

    shape = _reduce(_WRITTEN_NUMBER.sub(take, folded))
    if not shape or shape == _UNTITLED_KEY:
        return None
    return StoryKey(shape=shape, numbers=tuple(numbers))


def outlet_of(item: DigestItem) -> str:
    """Which masthead published this, rather than which feed it arrived on.

    `source_id` is a feed. Four of our feeds are CGTN and two are The Straits
    Times, so a rule written on `source_id` counts one newsroom as several
    sources - and `also_covered_by` then prints a corroboration the reader does
    not have. Measured 2026-09-15 over the twenty-six committed days: 3 of the
    43 groups the pass had formed were one outlet on two of its own feeds.

    `source_name` is the masthead and separates 143 of our 160 feeds, which is
    why it is the key. It deliberately does NOT fold two mastheads of one maintainer:
    The Hindu and The Hindu BusinessLine are different papers with different
    desks, and a reader who sees both has two newsrooms, not one.
    """
    return item.source_name


def _numbers_clash(left: StoryKey | None, right: StoryKey | None) -> bool:
    """Do two headlines say the same words about two different figures?

    The one case this refuses outright: the words reduce identically, both
    headlines carry the same count of figures, and a figure does not agree at
    the coarser of the two precisions it was written with. `Budget 2025` and
    `Budget 2026` are two years, `25 percent` and `50 percent` are two figures,
    and no amount of similarity anywhere else makes them one story.

    **A hard veto rather than a negative term**, because it fires on none of the
    labelled same-story pairs - zero of 67 - and a signal with no false
    positives is a rule rather than evidence. Written as a weight it would sit
    in a sum, where a high enough score outvotes it; and a high score is exactly
    what a pair of headlines differing in one digit has, so the sum would lose
    the one case the veto exists for.

    **One headline carrying a figure the other leaves out is not a clash.** That
    is two desks choosing differently about a headline, not two desks reporting
    different facts, and it is a real pair: on 2026-09-06 the BBC ran `Anak
    Krakatau eruption suspends flights at Jakarta airport` and Mint ran the same
    words with `300 flights` in them. Vetoing that pair is the one thing this
    rewrite measurably broke before the count check was added. It still cannot
    JOIN at 1.0 - `story_key` refuses an unmatched figure before any value is
    compared - so it is scored on its terms like any other pair.

    Two headlines whose words differ are not a clash either. They are two
    headlines, and the composite below scores them.
    """
    if left is None or right is None:
        return False
    if left.shape != right.shape:
        return False
    if len(left.numbers) != len(right.numbers):
        return False
    return not numbers_agree(left.numbers, right.numbers)


def headlines_match(left: StoryKey | None, right: StoryKey | None) -> bool:
    """Do two published headlines say the same thing?

    The words have to reduce identically AND every figure in them has to agree,
    which `story_key` defines and `numbers_agree` decides. Deliberately stricter
    than the veto above is broad: a pair where one headline carries a figure the
    other leaves out is neither a match nor a clash, so it falls through to the
    score like any ordinary pair.

    An item with no key - untitled, or a headline that reduces to nothing - is
    never equal to anything, including another item with no key.

    Public because two stages ask it. This pass asks it of two outlets and joins
    them; `stages/plan` asks it of one outlet and drops the second copy. One
    rule with two spellings would be two rules within a week.
    """
    if left is None or right is None:
        return False
    return left.shape == right.shape and numbers_agree(left.numbers, right.numbers)


@dataclass(frozen=True)
class _Terms:
    """What one pair scored, term by term, so a log line can say what carried it."""

    #: The cosine between the two vectors the day already carries.
    cosine: float
    #: Whether their reduced headlines are the same, which joins them outright.
    headline: bool
    #: The weighted score the floor is applied to.
    score: float


@dataclass(frozen=True)
class _DayScoring:
    """Everything the score reads, built once for the day rather than per pair.

    A day of 431 items is about 93,000 pairs, so anything derived from an item
    rather than from a pair is derived here: reading an item's own title at
    every pair would do the same work two hundred times over.

    `earlier` and `window_hours` are what let a story that broke last night join
    a group formed this morning. They bind only a pair that crosses a day
    boundary - a pair inside one published day is scored exactly as it was
    before the window existed, which is what makes a window of 0 an exact
    revert rather than an approximate one.
    """

    vectors: Mapping[str, array[int] | array[float]]
    norms: Mapping[str, float]
    keys: Mapping[str, StoryKey]
    knobs: SameStoryConfig
    #: Unit-normalised vectors for incremental cluster centroids, built once per
    #: item beside `vectors`.
    unit_vectors: Mapping[str, array[float]] = MappingProxyType({})
    #: Optional ephemeral unit-normalised title vectors for build-time title
    #: veto and pairwise relaxation. Never read by `_pair_terms` or
    #: `cross_source_pairs`.
    title_unit_vectors: Mapping[str, array[float]] = MappingProxyType({})
    #: Every story the block covers, today's and the window's, by id. Here
    #: rather than rebuilt by each caller because the masthead a pair crosses is
    #: read off the item and not off the id.
    by_id: Mapping[str, DigestItem] = MappingProxyType({})
    #: Which published day each story belongs to. Null for today's own.
    day_of: Mapping[str, str | None] = MappingProxyType({})
    #: When each story says it appeared. Null where nothing dated it.
    appeared: Mapping[str, str | None] = MappingProxyType({})
    #: The ids that belong to an earlier published day, and so may only pair
    #: inside the window.
    earlier: frozenset[str] = frozenset()
    #: How far apart two stories may have appeared and still be one story.
    window_hours: float = 0.0

    def inside_the_window(self, left: str, right: str) -> bool:
        """Whether this pair is close enough in time to be one story.

        Only ever asked of a pair that crosses a day boundary. A story nothing
        dated cannot be placed in time, so it is refused rather than guessed -
        the same answer `rank.too_old` gives, for the same reason.
        """
        at, other = self.appeared.get(left), self.appeared.get(right)
        if at is None or other is None:
            return False
        return abs(hours_between(at, other)) <= self.window_hours


def _pair_terms(left: str, right: str, day: _DayScoring) -> _Terms | None:
    """Score two items as one story, or refuse the pair outright.

    Five steps, and the order is the rule. **Two placements of the same canonical
    article URL are not a pair**, regardless of their ids, desks or source labels.
    **A pair that crosses a published day
    is refused unless it is inside the window**, which is what bounds how far
    back the pass can reach. **A clash of numbers refuses**, and nothing below it
    can overturn that. **Two matching reduced headlines join**
    at 1.0 without the weights being consulted: our own summariser wrote both,
    off two different articles, so two that survive the reduction identical are
    our own desk saying twice what the story is. **Everything else is scored**
    by the weighted sum of the terms, each of which runs 0 to 1 and whose
    weights sum to 1.0, so the score is on the same scale as the floor.

    A pair where one headline carries a figure the other leaves out is neither
    refused nor joined. It is scored, which is what it was before the veto
    existed.

    The cosine is computed even when the headline rule carries the pair. It
    costs one dot product on the 53 cross-source pairs a day that share a
    headline, and it is what lets the log line below say what the encoder
    thought of a pair the headline joined - which is the measurement that put
    the headline rule above the cosine in the first place.
    """
    if day.by_id[left].source_url == day.by_id[right].source_url:
        return None
    if (left in day.earlier or right in day.earlier) and not day.inside_the_window(left, right):
        return None
    key, other = day.keys.get(left), day.keys.get(right)
    if _numbers_clash(key, other):
        return None
    cosine = cosine_int8(
        day.vectors[left],
        day.vectors[right],
        left_norm=day.norms[left],
        right_norm=day.norms[right],
    )
    headline = headlines_match(key, other)
    score = 1.0 if headline else day.knobs.cosine_weight * cosine
    return _Terms(cosine=cosine, headline=headline, score=score)


_StrengthOrder = tuple[float, float, int, str]
_MergeEntry = tuple[float, _StrengthOrder, _StrengthOrder, int, int]


@dataclass(frozen=True, slots=True)
class _Cluster:
    """One active story cluster with spherical unit centroids for full text and titles."""

    members: tuple[str, ...]
    centroid_sum: array[float]
    centroid_norm: float
    has_today: bool
    strength_order: _StrengthOrder
    title_centroid_sum: array[float] | None = None
    title_centroid_norm: float = 0.0

    @classmethod
    def singleton(cls, item_id: str, day: _DayScoring, *, is_today: bool) -> _Cluster:
        held = day.by_id[item_id]
        title_vector = day.title_unit_vectors.get(item_id)
        return cls(
            members=(item_id,),
            centroid_sum=array("d", day.unit_vectors[item_id]),
            centroid_norm=1.0,
            has_today=is_today,
            strength_order=_strength_order(held),
            title_centroid_sum=array("d", title_vector) if title_vector is not None else None,
            title_centroid_norm=1.0 if title_vector is not None else 0.0,
        )

    def merged_with(self, other: _Cluster) -> _Cluster:
        combined_sum = array(
            "d",
            (
                left + right
                for left, right in zip(self.centroid_sum, other.centroid_sum, strict=True)
            ),
        )
        combined_norm = math.sqrt(sum(value * value for value in combined_sum)) or 1.0
        if self.title_centroid_sum is not None and other.title_centroid_sum is not None:
            title_sum = array(
                "d",
                (
                    left + right
                    for left, right in zip(
                        self.title_centroid_sum, other.title_centroid_sum, strict=True
                    )
                ),
            )
            combined_title_sum: array[float] | None = title_sum
            combined_title_norm = math.sqrt(sum(value * value for value in title_sum)) or 1.0
        else:
            combined_title_sum = None
            combined_title_norm = 0.0
        return _Cluster(
            members=self.members + other.members,
            centroid_sum=combined_sum,
            centroid_norm=combined_norm,
            has_today=self.has_today or other.has_today,
            strength_order=min(self.strength_order, other.strength_order),
            title_centroid_sum=combined_title_sum,
            title_centroid_norm=combined_title_norm,
        )


def _evaluate_merge(
    left: _Cluster,
    right: _Cluster,
    day: _DayScoring,
    today_pairs: Mapping[tuple[str, str], _Terms],
    earlier_pairs: dict[tuple[str, str], _Terms | None],
) -> float | None:
    """Score a candidate cluster merge, or return None if any guard refuses it.

    Merges require at least one item from today, no hard veto on any
    cross-pair, and one of three similarity paths: all cross-pairs matching by
    reduced headline (1.0), any cross-pair matching by reduced headline with
    centroid >= match_member_median_min and every cross-pair >= effective guard
    floor, or centroid >= floor_min with median cross-pair score >=
    match_member_median_min and every cross-pair >= effective guard floor. When
    `use_title_vectors` is enabled and every member in both clusters carries a
    title vector, merges with full centroid < veto_full_ceiling and title
    centroid < veto_title_below are refused, and the hard pairwise floor
    relaxes from guard_member_min to relax_member_min when title centroid >=
    match_title_centroid_min and every cross-pair title cosine >=
    guard_title_pair_min.
    """
    if not (left.has_today or right.has_today):
        return None

    knobs = day.knobs
    guard_min = knobs.guard_member_min
    median_min = knobs.match_member_median_min
    floor_min = knobs.floor_min
    has_titles = (
        knobs.use_title_vectors
        and left.title_centroid_sum is not None
        and right.title_centroid_sum is not None
    )
    title_centroid = min(1.0, _cosine_title_centroids(left, right)) if has_titles else None

    if len(left.members) == 1 and len(right.members) == 1:
        a, b = left.members[0], right.members[0]
        key = (a, b) if a < b else (b, a)
        terms = today_pairs.get(key)
        if terms is None:
            return None
        if terms.headline:
            return 1.0
        if terms.score < floor_min:
            return None
        if (
            title_centroid is not None
            and terms.score < knobs.veto_full_ceiling
            and title_centroid < knobs.veto_title_below
        ):
            return None
        return terms.score

    can_relax = title_centroid is not None and title_centroid >= knobs.match_title_centroid_min
    hard_floor = knobs.relax_member_min if can_relax else guard_min

    cross_scores: list[float] = []
    all_headlines = True
    any_headline = False
    min_non_headline_score = 1.0
    for a in left.members:
        a_earlier = a in day.earlier
        for b in right.members:
            key = (a, b) if a < b else (b, a)
            if a_earlier and b in day.earlier:
                if key not in earlier_pairs:
                    earlier_pairs[key] = _pair_terms(a, b, day)
                terms = earlier_pairs[key]
            else:
                terms = today_pairs.get(key)
            if terms is None:
                return None
            if not terms.headline:
                all_headlines = False
                if terms.score < hard_floor:
                    return None
                if terms.score < min_non_headline_score:
                    min_non_headline_score = terms.score
            else:
                any_headline = True
            cross_scores.append(terms.score)

    if all_headlines:
        return 1.0

    if min_non_headline_score < guard_min:
        title_vectors = day.title_unit_vectors
        guard_title_min = knobs.guard_title_pair_min
        for a in left.members:
            left_title = title_vectors[a]
            for b in right.members:
                if _cosine_unit(left_title, title_vectors[b]) < guard_title_min:
                    return None

    centroid = min(1.0, knobs.cosine_weight * _cosine_centroids(left, right))
    if (
        title_centroid is not None
        and centroid < knobs.veto_full_ceiling
        and title_centroid < knobs.veto_title_below
    ):
        return None

    if any_headline and centroid >= median_min:
        return max(centroid, floor_min)
    if centroid >= floor_min and _median(cross_scores) >= median_min:
        return centroid
    return None


def _push_merge(
    heap: list[_MergeEntry],
    score: float,
    left_id: int,
    left: _Cluster,
    right_id: int,
    right: _Cluster,
) -> None:
    if left.strength_order <= right.strength_order:
        heappush(heap, (-score, left.strength_order, right.strength_order, left_id, right_id))
    else:
        heappush(heap, (-score, right.strength_order, left.strength_order, right_id, left_id))


def _log_groups(clusters: Sequence[Sequence[str]], day: _DayScoring) -> None:
    """What carried each group, one line per group (section 1b).

    The weakest pair, because the weakest pair is the one the floor tested - a
    group is only as strong as the pair that nearly refused it. Roughly 84
    groups a day, so a person reading a run's log can see whether the headline
    rule or the vectors are doing the work, and see it without re-running
    anything.
    """
    for cluster in clusters:
        if len(cluster) < 2:
            continue
        scored = [
            (terms.score, terms, left, right)
            for left, right in combinations(cluster, 2)
            if (terms := _pair_terms(left, right, day)) is not None
        ]
        if not scored:
            continue
        _, terms, left, right = min(scored, key=lambda entry: entry[0])
        LOG.info(
            "same story group=%s members=%s carried_by=%s score=%.4f cosine=%.4f "
            "weakest_pair=%s,%s",
            cluster[0],
            len(cluster),
            "headline" if terms.headline else "score",
            terms.score,
            terms.cosine,
            left,
            right,
        )


@dataclass(frozen=True, slots=True)
class EarlierDay:
    """One published day the window can still reach, and what it carries.

    **This is read and never written.** A day that has published is finished:
    the pass places today's stories against it and records the match on today's
    item only.
    """

    date: str
    items: Sequence[DigestItem]
    embeddings: DigestEmbeddings | None


@dataclass(frozen=True, slots=True)
class ScoredPair:
    """One pair of stories and every term behind what it scored.

    The public shape of `_Terms` with the two ids on it. A caller outside this
    module records what a pair scored without re-deriving any of it, which is
    what stops a second copy of the arithmetic becoming a second answer to what
    a score is.
    """

    #: The lower of the two item ids.
    left: str
    #: The higher of the two item ids.
    right: str
    cosine: float
    #: Whether the two reduced headlines matched, which scores 1.0 outright
    #: instead of the weighted sum. Carried because the two rules give one
    #: number and a reader of the score alone cannot tell which one ran.
    headline: bool
    score: float


def _day_scoring(
    items: Sequence[DigestItem],
    embeddings: DigestEmbeddings | None,
    *,
    same_story: SameStoryConfig | None = None,
    group_identical_titles: bool = GROUP_IDENTICAL_TITLES,
    window_hours: float = 0.0,
    earlier: Sequence[EarlierDay] = (),
    title_vectors: Mapping[str, Sequence[float]] | None = None,
    full_vectors: Mapping[str, Sequence[float]] | None = None,
) -> _DayScoring | None:
    """Build everything a pair's score reads, once for the whole day.

    Separate from the pass that groups the day because two callers need the
    same block: the pass that decides what publishes, and the draw that records
    what the day's pairs scored. Nothing here scores a pair - it is the block a
    score is read out of.

    Nothing when the day carries no vectors, which is the same answer the
    grouping pass gives such a day: an item without a vector is not grouped,
    because a published null that becomes a number is a wider claim than this
    arithmetic is allowed to make.
    """
    if (embeddings is None or not embeddings.vectors) and not full_vectors:
        return None

    today = {item.item_id for item in items}
    by_id = {item.item_id: item for item in items}
    blocks: list[tuple[str | None, Sequence[DigestItem], DigestEmbeddings | None]] = [
        (None, items, embeddings)
    ]
    if window_hours > 0.0:
        blocks.extend((day.date, day.items, day.embeddings) for day in earlier)
    day_of: dict[str, str | None] = dict.fromkeys(today)
    for date, block, _ in blocks:
        if date is None:
            continue
        for item in block:
            # An address published twice is one story, and the newer copy is the
            # one this run is deciding about. The earlier day keeps its own copy
            # either way; nothing here ever writes to it.
            if item.item_id in by_id:
                continue
            by_id[item.item_id] = item
            day_of[item.item_id] = date

    keys: dict[str, StoryKey] = {}
    if group_identical_titles:
        for item_id, held in by_id.items():
            key = story_key(held.title)
            if key is not None:
                keys[item_id] = key
    vectors: dict[str, array[int] | array[float]] = {}
    norms: dict[str, float] = {}
    unit_vectors: dict[str, array[float]] = {}
    for date, _block, block_vectors in blocks:
        if block_vectors is None:
            continue
        for item_id, encoded in block_vectors.vectors.items():
            if day_of.get(item_id, "missing") != date or item_id in vectors:
                continue
            if not _has_summary_text(by_id[item_id]):
                LOG.warning(
                    "item %s holds a vector but no summary text, so it is not grouped",
                    item_id,
                )
                continue
            raw = vector_bytes(encoded, block_vectors.dimensions)
            if raw is None:
                LOG.warning(
                    "item %s holds a vector that is not %s bytes wide, so it is not "
                    "grouped with anything",
                    item_id,
                    block_vectors.dimensions,
                )
                continue
            vectors[item_id] = array("b", raw)
            norms[item_id] = vector_norm(vectors[item_id])
            unit_vectors[item_id] = _unit_vector(vectors[item_id], norms[item_id])

    if full_vectors is not None:
        dimensions: int | None = None
        for item_id, raw_vector in full_vectors.items():
            if item_id not in by_id or not _has_summary_text(by_id[item_id]):
                continue
            if (
                not raw_vector
                or not all(math.isfinite(value) for value in raw_vector)
                or not any(raw_vector)
            ):
                raise ValueError("Full vectors must be finite and nonzero")
            if dimensions is None:
                dimensions = len(raw_vector)
            elif len(raw_vector) != dimensions:
                raise ValueError("Full vectors must share one width")
            vectors[item_id] = array("d", raw_vector)
            norms[item_id] = vector_norm(vectors[item_id])
            unit_vectors[item_id] = _unit_vector(vectors[item_id], norms[item_id])

    knobs = same_story or SameStoryConfig()
    title_unit_vectors: dict[str, array[float]] = {}
    if knobs.use_title_vectors and title_vectors:
        expected_dim: int | None = None
        for item_id in vectors:
            raw_title = title_vectors.get(item_id)
            if raw_title is None:
                continue
            unit = _unit_float_vector(raw_title)
            if unit is None:
                continue
            if expected_dim is None:
                expected_dim = len(unit)
            elif len(unit) != expected_dim:
                LOG.warning(
                    "item %s holds a title vector of width %s instead of %s, so it falls "
                    "back to full-vector matching",
                    item_id,
                    len(unit),
                    expected_dim,
                )
                continue
            title_unit_vectors[item_id] = unit

    return _DayScoring(
        vectors=vectors,
        norms=norms,
        unit_vectors=unit_vectors,
        title_unit_vectors=title_unit_vectors,
        keys=keys,
        knobs=knobs,
        by_id=by_id,
        day_of=day_of,
        appeared={item_id: by_id[item_id].published_at for item_id in vectors},
        earlier=frozenset(item_id for item_id in vectors if item_id not in today),
        window_hours=window_hours,
    )


def cross_source_pairs(
    items: Sequence[DigestItem],
    embeddings: DigestEmbeddings | None,
    *,
    same_story: SameStoryConfig | None = None,
    group_identical_titles: bool = GROUP_IDENTICAL_TITLES,
    window_hours: float = 0.0,
    earlier: Sequence[EarlierDay] = (),
    full_vectors: Mapping[str, Sequence[float]] | None = None,
    deadline: float | None = None,
) -> Iterator[ScoredPair]:
    """Every pair two different mastheads carried, with what it scored.

    The same five steps `_pair_terms` applies, reported rather than acted on. A
    pair that pass refuses - one canonical article URL, a clash of numbers, or
    a day boundary the window cannot reach across - is not yielded, so a caller
    sees exactly the pairs the grouping pass would have weighed.

    **A pair of two stories that both belong to earlier days is not yielded
    either.** The grouping pass places `items` against the window and never
    weighs two earlier stories against each other, so such a pair cannot change
    what publishes. It already had its turn the night the later of the two was
    new, so a caller that drew it again would mostly repeat a judgment. Every
    pair yielded holds at least one story of `items`.

    Across mastheads for the reason the grouping pass is: one newsroom's second
    piece is a different problem with a different control, and it is where the
    encoder is least trustworthy, because two releases from one desk share their
    boilerplate.

    Yielded in item-id order rather than in the order the day happens to hold,
    so two callers reading one day see one sequence.
    """
    day = _day_scoring(
        items,
        embeddings,
        same_story=same_story,
        group_identical_titles=group_identical_titles,
        window_hours=window_hours,
        earlier=earlier,
        full_vectors=full_vectors,
    )
    if day is None:
        return
    for left, right in combinations(sorted(day.vectors), 2):
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError("Story pair work exceeded its configured deadline")
        if left in day.earlier and right in day.earlier:
            continue
        if outlet_of(day.by_id[left]) == outlet_of(day.by_id[right]):
            continue
        terms = _pair_terms(left, right, day)
        if terms is None:
            continue
        yield ScoredPair(
            left=left,
            right=right,
            cosine=terms.cosine,
            headline=terms.headline,
            score=terms.score,
        )


@dataclass(frozen=True, slots=True)
class StoryClusterSummary:
    """Today's cluster signal computed from agglomerative same-story grouping."""

    anchor_item_id: str
    member_item_ids: tuple[str, ...]
    faithful_outlets_today: int
    total_outlets_today: int
    earlier_outlets_36h: int
    centroid_mean_cosine: float | None
    centroid_min_cosine: float | None
    unique_summary_count: int
    median_summary_words: int
    full_member_item_ids: tuple[str, ...] = ()


def _today_centroid_cosines(
    mine: Sequence[str], day: _DayScoring
) -> tuple[float | None, float | None]:
    vectors = [day.unit_vectors[member] for member in mine if member in day.unit_vectors]
    if len(vectors) < 2:
        return None, None
    dims = len(vectors[0])
    centroid_sum = array("d", (sum(vector[index] for vector in vectors) for index in range(dims)))
    norm = math.sqrt(sum(value * value for value in centroid_sum))
    if norm <= 0.0:
        return None, None
    centroid = array("d", (value / norm for value in centroid_sum))
    cosines = [max(-1.0, min(1.0, _cosine_unit(vector, centroid))) for vector in vectors]
    return sum(cosines) / len(cosines), min(cosines)


def group_same_story(
    items: Sequence[DigestItem],
    embeddings: DigestEmbeddings | None,
    *,
    same_story: SameStoryConfig | None = None,
    group_identical_titles: bool = GROUP_IDENTICAL_TITLES,
    window_hours: float = 0.0,
    earlier: Sequence[EarlierDay] = (),
    title_vectors: Mapping[str, Sequence[float]] | None = None,
    emit_diagnostics: bool = True,
    full_vectors: Mapping[str, Sequence[float]] | None = None,
    deadline: float | None = None,
) -> tuple[list[DigestItem], list[StoryClusterSummary]]:
    """Group the day on what it already carries and emit today's cluster signals.

    Returns the stamped items alongside one `StoryClusterSummary` per cluster
    that contains at least one of today's vectorized items. `collapse_same_story`
    wraps this for callers that only need the stamped items.
    """
    knobs = same_story or SameStoryConfig()
    today = {item.item_id for item in items}
    day = _day_scoring(
        items,
        embeddings,
        same_story=knobs,
        group_identical_titles=group_identical_titles,
        window_hours=window_hours,
        earlier=earlier,
        title_vectors=title_vectors,
        full_vectors=full_vectors,
    )
    if day is None:
        return list(items), []
    by_id = day.by_id

    today_ids = [item.item_id for item in items if item.item_id in day.vectors]
    earlier_ids = sorted(day.earlier)
    candidate_floor = (
        knobs.relax_member_min
        if knobs.use_title_vectors and day.title_unit_vectors
        else knobs.guard_member_min
    )

    # Every eligible vectorized item (today and earlier within window) starts
    # as a singleton cluster with its unit-vector spherical centroid.
    active: dict[int, _Cluster] = {}
    cid_of: dict[str, int] = {}
    next_id = 0
    for item_id in today_ids:
        active[next_id] = _Cluster.singleton(item_id, day, is_today=True)
        cid_of[item_id] = next_id
        next_id += 1
    for item_id in earlier_ids:
        active[next_id] = _Cluster.singleton(item_id, day, is_today=False)
        cid_of[item_id] = next_id
        next_id += 1

    # Build sparse candidate adjacency over pairs containing at least one today
    # item where `_pair_terms` succeeds and reaches `candidate_floor` (or
    # matches by reduced headline, which scores 1.0). Earlier-to-earlier pairs
    # are never merged on their own and are computed lazily if a multi-item
    # merge involving earlier stories needs them.
    today_pairs: dict[tuple[str, str], _Terms] = {}
    earlier_pairs: dict[tuple[str, str], _Terms | None] = {}
    adj: dict[int, set[int]] = {cid: set() for cid in active}
    heap: list[_MergeEntry] = []

    def register_initial_pair(left_item: str, right_item: str) -> None:
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError("Story cluster work exceeded its configured deadline")
        terms = _pair_terms(left_item, right_item, day)
        if terms is None or (not terms.headline and terms.score < candidate_floor):
            return
        key = (left_item, right_item) if left_item < right_item else (right_item, left_item)
        today_pairs[key] = terms
        left_cid, right_cid = cid_of[left_item], cid_of[right_item]
        adj[left_cid].add(right_cid)
        adj[right_cid].add(left_cid)
        left_cluster, right_cluster = active[left_cid], active[right_cid]
        score = _evaluate_merge(left_cluster, right_cluster, day, today_pairs, earlier_pairs)
        if score is not None:
            _push_merge(heap, score, left_cid, left_cluster, right_cid, right_cluster)

    for index, left_item in enumerate(today_ids):
        for right_item in today_ids[index + 1 :]:
            register_initial_pair(left_item, right_item)
        for earlier_item in earlier_ids:
            register_initial_pair(left_item, earlier_item)

    while heap:
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError("Story cluster work exceeded its configured deadline")
        _, _, _, left_id, right_id = heappop(heap)
        if left_id not in active or right_id not in active:
            continue
        left_cluster = active.pop(left_id)
        right_cluster = active.pop(right_id)
        merged = left_cluster.merged_with(right_cluster)
        merged_id = next_id
        next_id += 1
        active[merged_id] = merged

        neighbors = (adj.pop(left_id, set()) | adj.pop(right_id, set())) - {left_id, right_id}
        adj[merged_id] = neighbors
        for neighbor_id in neighbors:
            neighbor_adj = adj[neighbor_id]
            neighbor_adj.discard(left_id)
            neighbor_adj.discard(right_id)
            neighbor_adj.add(merged_id)

        for neighbor_id in neighbors:
            neighbor_cluster = active[neighbor_id]
            score = _evaluate_merge(merged, neighbor_cluster, day, today_pairs, earlier_pairs)
            if score is not None:
                _push_merge(heap, score, merged_id, merged, neighbor_id, neighbor_cluster)

    # An earlier story nothing joined is not a cluster; it is yesterday's page.
    # Sort today's members by `_anchor_order` so a lead-eligible telling anchors
    # the cluster ahead of ineligible ones, and earlier members by strength.
    clusters: list[tuple[list[str], list[str]]] = []
    for cluster in active.values():
        if not cluster.has_today:
            continue
        mine = sorted(
            (member for member in cluster.members if member in today),
            key=lambda member: _anchor_order(by_id[member]),
        )
        before = sorted(
            (member for member in cluster.members if member not in today),
            key=lambda member: _strength_order(by_id[member]),
        )
        clusters.append((mine, before))
    clusters.sort(key=lambda pair: _strength_order(by_id[pair[0][0]]))
    if emit_diagnostics:
        _log_groups([mine + before for mine, before in clusters], day)

    summaries: list[StoryClusterSummary] = []
    for mine, before in clusters:
        outlets = {outlet_of(by_id[member]) for member in mine}
        faithful_outlets = {
            outlet_of(by_id[member])
            for member in mine
            if by_id[member].band in _LEAD_BANDS and _has_readable_text(by_id[member])
        }
        earlier_outlets = {outlet_of(by_id[other]) for other in before}
        mean_cos, min_cos = _today_centroid_cosines(mine, day)
        unique_summaries = {" ".join(by_id[member].summary.lower().split()) for member in mine}
        summary_words = [len(by_id[member].summary.split()) for member in mine]
        summaries.append(
            StoryClusterSummary(
                anchor_item_id=mine[0],
                member_item_ids=tuple(mine),
                faithful_outlets_today=len(faithful_outlets),
                total_outlets_today=len(outlets),
                earlier_outlets_36h=len(earlier_outlets),
                centroid_mean_cosine=mean_cos,
                centroid_min_cosine=min_cos,
                unique_summary_count=len(unique_summaries),
                median_summary_words=_median_int(summary_words),
                full_member_item_ids=tuple(mine + before),
            )
        )
    return project_story_groups(items, earlier, summaries), summaries


def project_story_groups(
    items: Sequence[DigestItem],
    earlier: Sequence[EarlierDay],
    groups: Sequence[StoryClusterSummary],
) -> list[DigestItem]:
    """Apply complete membership to existing reader fields without re-scoring it."""
    today = {item.item_id: item for item in items}
    past: dict[str, tuple[str, DigestItem]] = {}
    for day in earlier:
        for item in day.items:
            if item.item_id not in today:
                past.setdefault(item.item_id, (day.date, item))
    keeper: dict[str, str | None] = {}
    covered: dict[str, int] = {}
    ran_earlier: dict[str, tuple[EarlierStory, ...]] = {}
    seen_members: set[str] = set()
    for group in groups:
        mine = group.member_item_ids
        before = group.full_member_item_ids[len(mine):]
        full = group.full_member_item_ids
        if (
            not mine or mine[0] != group.anchor_item_id or full[:len(mine)] != mine
            or len(set(full)) != len(full) or seen_members.intersection(full)
            or not today.keys() >= set(mine) or not past.keys() >= set(before)
        ):
            raise ValueError("Story cluster membership does not fit the supplied window")
        seen_members.update(full)
        outlets = {outlet_of(today[member]) for member in mine}
        for position, member in enumerate(mine):
            # The anchor is this day's best eligible telling and never an earlier
            # one. A card the page does not hold is a fold onto nothing.
            mine_outlet = outlet_of(today[member])
            keeper[member] = None if position == 0 else mine[0]
            covered[member] = len(outlets - {mine_outlet})
            seen: set[str] = set()
            earlier_other: list[EarlierStory] = []
            earlier_same: list[EarlierStory] = []
            for other in before:
                date, previous = past[other]
                outlet = outlet_of(previous)
                if outlet in seen:
                    continue
                seen.add(outlet)
                entry = EarlierStory(
                    date=date,
                    item_id=other,
                    source_name=previous.source_name,
                )
                if outlet == mine_outlet:
                    earlier_same.append(entry)
                else:
                    earlier_other.append(entry)
            ran_earlier[member] = tuple((earlier_other + earlier_same)[:EARLIER_OUTLETS_MAX])

    return [
        item
        if item.item_id not in covered and _has_summary_text(item)
        else item.model_copy(
            update={
                "also_covered_by": covered.get(item.item_id),
                "same_story_as": keeper.get(item.item_id),
                "also_ran_earlier": ran_earlier.get(item.item_id, ()),
            }
        )
        for item in items
    ]


def collapse_same_story(
    items: Sequence[DigestItem],
    embeddings: DigestEmbeddings | None,
    *,
    same_story: SameStoryConfig | None = None,
    group_identical_titles: bool = GROUP_IDENTICAL_TITLES,
    window_hours: float = 0.0,
    earlier: Sequence[EarlierDay] = (),
    title_vectors: Mapping[str, Sequence[float]] | None = None,
) -> list[DigestItem]:
    """Group the day on what it already carries, and keep the strongest.

    Nothing is removed. Every item stays in the published order it was in, with
    its anchor and its archive entry; a grouped item names the one the default
    view draws instead, and every item in a group carries the count of other
    sources so the sentence on it is true whichever one is on screen.

    **Only distinct canonical article URLs with summary text are eligible**, including
    across days. Repeated placements keep their ids and published order, but cannot
    corroborate each other or join the same cluster. A stored vector for a summary
    containing only punctuation is not evidence about the story.

    **Three steps score an eligible pair, and the order is the rule.** A clash of
    numbers inside two otherwise identical headlines refuses the pair outright. Two
    headlines that reduce identically are one story. Everything else is scored
    by `same_story`, a weighted sum of terms that each run 0 to 1 and whose
    weights sum to 1.0, against `same_story.floor_min`.

    **Multi-item clusters use bottom-up agglomerative guarded-centroid
    clustering with optional ephemeral title vectors.** Every vectorized item
    (today and within the cross-day window) starts as a singleton cluster with
    its spherical unit-vector centroid (and a parallel title centroid when
    `use_title_vectors` is enabled and `title_vectors` supplies a vector for
    the item). A max-heap merges the single highest-scoring valid cluster pair
    at each step (breaking ties deterministically by lowest `_strength_order`
    pair). A merge between clusters `(A, B)` requires at least one item from
    today, no hard veto on any cross-pair, and one of: every cross-pair
    matching by reduced headline; at least one cross-pair matching by reduced
    headline with centroid `>= match_member_median_min` and every cross-pair
    clearing the effective guard floor; or centroid `>= floor_min`, median
    cross-pair score `>= match_member_median_min`, and every cross-pair
    clearing the effective guard floor. When every member in both clusters
    carries a title vector and `use_title_vectors` is enabled, a merge with
    full centroid `< veto_full_ceiling` and title centroid `< veto_title_below`
    is refused, while a title centroid `>= match_title_centroid_min` with every
    cross-pair title cosine `>= guard_title_pair_min` relaxes the pairwise
    guard floor from `guard_member_min` to `relax_member_min`. Setting
    `use_title_vectors` to false reverts to full-vector agglomerative
    clustering, and setting all three full floors equal restores strict
    all-pairs merging.

    The headline is the load-bearing evidence rather than the vector: the
    vector is built from `title. summary`, the summary is our own prose about
    ONE article and is 87 percent of what the encoder reads - a median 16
    tokens of headline in a median 121, measured 2026-09-14 - so two honest
    tellings of one story are pulled apart by the part that is guaranteed to
    differ. Measured the same day, the cosine over fifty-three cross-source
    pairs that share a headline has a median of 0.9177, which is below a pair a
    person marked as two different stories - so no threshold separates them and
    the text is what was wrong.

    Two headlines match on their words exactly and on their numbers to the
    coarser precision of the two, so a desk rounding a figure does not cost the
    reader a group. `story_key` owns that rule and states what it refuses.

    Runs at build time over the block the payload already holds (Guardrail #1): the
    browser never computes this, and no encoder is loaded to do it. A day with
    no vectors, or an otherwise usable item without one, comes back untouched.
    Regrouping clears stale grouping on punctuation-only summaries. Null
    coverage reads as unknown rather than as "only one source carried this".
    **A matching headline does not lift that**: an item with no vector is not
    grouped, because a published null that becomes a number is a wider claim
    than this pass is allowed to make.

    **Same-outlet articles cluster under the exact same similarity and veto
    rules as cross-outlet articles.** `also_covered_by` still counts only other
    distinct mastheads on this day (so a same-outlet-only group carries `0` and
    never inflates corroboration), while folded same-outlet items stay reachable
    through the card's link stack and cross-day same-outlet matches appear in
    `also_ran_earlier` behind any other outlets. `cross_source_pairs` stays
    strictly across mastheads so nightly Judge score-pool drift baselines remain
    invariant.

    **The window is what lets it reach past midnight, and what bounds the read.**
    A story that breaks at 23:00 and is picked up at 07:00 is one story, and a
    day boundary is an accident of the calendar. `earlier` carries only the
    published days `window_hours` can still reach - the caller works out which,
    and at 36 hours that is two - so the cost is set by the window rather than
    by how much archive exists (Guardrail #12). At `window_hours` of 0 nothing
    earlier is read at all and the pass is exactly the same-day one it was.

    **A match on an earlier day is recorded on today's item only, and it folds
    nothing.** A published day is finished. Today's story keeps its card and its
    place in the order; what it gains is `also_ran_earlier`, which the card
    prints as one more name in its `Also covered by` stack, linking to that
    day's page. `same_story_as` stays what it always was - this day's own
    anchor - because folding today's page onto a card it does not hold would
    leave the reader with nothing to open. Two stories from earlier days are
    never grouped with each other.
    """
    stamped, _ = group_same_story(
        items,
        embeddings,
        same_story=same_story,
        group_identical_titles=group_identical_titles,
        window_hours=window_hours,
        earlier=earlier,
        title_vectors=title_vectors,
    )
    return stamped


def _has_summary_text(item: DigestItem) -> bool:
    return any(character.isalnum() for character in item.summary)


def _has_readable_text(item: DigestItem) -> bool:
    """True when both title and summary hold real words rather than placeholders."""
    return story_key(item.title) is not None and _has_summary_text(item)


def vector_bytes(encoded: str, dimensions: int) -> bytes | None:
    """The stored vector, or nothing when it is not the width this index names.

    A short vector is the one failure that must never be written: the offsets
    after it would all be wrong by its shortfall, every one of them would decode
    cleanly, and every score would be nonsense.
    """
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        return None
    return raw if len(raw) == dimensions else None

"""Collect whatever finished into the published day.

Assemble always runs and always publishes. A run with failures publishes a
digest that says it was partial, because a run that publishes nothing on a bad
day is a run whose bad days are invisible.

A later run appends and never reorders. `introduced_by_run` is a global fact -
true for every reader, asserted without any storage - which is what lets a
returning reader see what is new without the page knowing anything about them.
"""

from __future__ import annotations

import logging
from array import array
from collections.abc import Callable, Container, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from datetime import date as date_type
from pathlib import Path
from typing import Final, Literal

from idhazh import atomic_write, ledger, publication
from idhazh.chart_evidence import published_chart_evidence
from idhazh.contracts.article import Article
from idhazh.contracts.digest_day import (
    DigestDay,
    DigestEmbeddings,
    DigestItem,
    DigestLead,
    DigestRunRef,
    DigestStance,
    DigestVerticalRef,
    DigestVisual,
)
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.eval_row import BandReason, ConfidenceBand
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.item_health import ItemHealthRow, ItemOutcome, TimeSource
from idhazh.contracts.knobs.placement import AssembleConfig, PlacementConfig, SameStoryConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_manifest import (
    ConfigDigest,
    ModelUse,
    RunManifest,
    RunRecord,
    RunStatus,
    VerticalCount,
)
from idhazh.contracts.run_plan import PlannedItem, RunPlan, VerticalPlan
from idhazh.contracts.search_index import SearchIndex, SearchIndexEntry
from idhazh.contracts.source_form import SourceForm
from idhazh.contracts.sources import Sources
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.taxonomy import LifecycleStatus, Taxonomy
from idhazh.contracts.visual_decision import VisualDecision, VisualKind
from idhazh.contracts.watchlist import Watchlist
from idhazh.embed import (
    DIMENSIONS,
    DTYPE,
    EMBEDDER_ID,
    VECTOR_SCALE,
    Embedder,
    text_for,
    to_base64,
)
from idhazh.placement import DeskBounds, desk_bounds, freshness_multiplier, place, secondary_desk_of
from idhazh.rank import desk_of, desks_below_floor
from idhazh.similarity.group_story_window import (
    EarlierDay as EarlierDay,
)
from idhazh.similarity.group_story_window import (
    ScoredPair as ScoredPair,
)
from idhazh.similarity.group_story_window import (
    StoryClusterSummary as StoryClusterSummary,
)
from idhazh.similarity.group_story_window import (
    StoryKey as StoryKey,
)
from idhazh.similarity.group_story_window import (
    _anchor_order as _anchor_order,
)
from idhazh.similarity.group_story_window import (
    _has_readable_text as _has_readable_text,
)
from idhazh.similarity.group_story_window import (
    _has_summary_text as _has_summary_text,
)
from idhazh.similarity.group_story_window import (
    _median_int as _median_int,
)
from idhazh.similarity.group_story_window import (
    _strength_order as _strength_order,
)
from idhazh.similarity.group_story_window import (
    _unit_float_vector as _unit_float_vector,
)
from idhazh.similarity.group_story_window import (
    collapse_same_story as collapse_same_story,
)
from idhazh.similarity.group_story_window import (
    cosine_int8 as cosine_int8,
)
from idhazh.similarity.group_story_window import (
    cross_source_pairs as cross_source_pairs,
)
from idhazh.similarity.group_story_window import (
    group_same_story as group_same_story,
)
from idhazh.similarity.group_story_window import (
    headlines_match as headlines_match,
)
from idhazh.similarity.group_story_window import (
    numbers_agree as numbers_agree,
)
from idhazh.similarity.group_story_window import (
    outlet_of as outlet_of,
)
from idhazh.similarity.group_story_window import (
    story_key as story_key,
)
from idhazh.similarity.group_story_window import (
    vector_bytes as vector_bytes,
)
from idhazh.similarity.group_story_window import (
    vector_norm as vector_norm,
)
from idhazh.tag import tags

LOG: Final = logging.getLogger("idhazh")

PUBLIC_ROOT: Final = Path("frontend/public/digest")
INDEX_ROOT: Final = Path("frontend/public/assist/index")
#: Whether the second joiner runs when nobody configured one, read off the
#: contract so the default exists once. The knob is
#: `assemble.group_identical_titles`.
GROUP_IDENTICAL_TITLES: Final = AssembleConfig().group_identical_titles
_UNTITLED: Final = "Untitled item"
_ABSTRACT_NOTE: Final = "This is a summary of the source's abstract."
_SHARE_NOTE: Final = "We could only read the first {share} percent of this page."
#: The same fact with the scale dropped, for a page whose length before the cut is unknown.
_TRUNCATED_NOTE: Final = "We could only read the first part of this page."


def day_dir(root: Path, date: str) -> Path:
    """`<YYYY>/<MM>/<DD>` - readable, sortable, and free of any digest."""
    year, month, day = date.split("-")
    return root / year / month / day


def utc_now() -> str:
    return datetime.now(tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def to_digest_item(
    *,
    article: Article,
    summary: Summary,
    band: ConfidenceBand,
    source_name: str,
    run_n: int,
    decision: VisualDecision | None = None,
    band_reason: BandReason | None = None,
    planned: PlannedItem | None = None,
    below_floor_desks: Container[str] = frozenset(),
) -> DigestItem:
    """One finished item as a reader consumes it. The link is a first-class element.

    The published title is ours when the summarizer wrote one, and the source's
    when it did not. The fallback runs on a real item whenever the drafted title
    could not be published as written - blank, carrying an address, or longer
    than the field - so it is the normal path and not the error path.

    `planned` is the plan row this item was built from, and it is the only place
    the ranking signal and the clock behind `published_at` still exist by now.
    Without it all five publish as null, which reads as unknown - a caller that
    has no plan row must not be able to publish a 0 that means "no feed carried
    this".

    `vertical` is the carrying feed's own word and is copied straight across:
    `item_id` is addressed from it, so the address a reader shares never moves.
    Where the story publishes is the separate question `desk` answers, and
    `rank.desk_of` settles it - including the case where the desk is one this
    run collected but will not render, which falls back to the feed's word.

    `secondary_desk` is the one other desk the same reading named, and
    `placement.secondary_desk_of` settles it. It is dropped rather than
    published where it repeats the desk the day already filed, or names a desk
    this run will not render.
    """
    labels: dict[str, object]
    if article.vertical is None:
        labels = {"section_id": article.section_id, "tags": article.tags}
    else:
        vertical = article.vertical
        filed_as = desk_of(vertical, article.desk, below_floor=below_floor_desks)
        labels = {
            "vertical": vertical,
            "desk": filed_as,
            "secondary_desk": secondary_desk_of(
                article.secondary_desk,
                filed_as=filed_as or vertical,
                below_floor=below_floor_desks,
            ),
            "lenses": article.lenses,
        }
    return DigestItem.model_validate({
        **labels,
        "item_id": summary.item_id,
        "title": summary.title or article.title or _UNTITLED,
        "source_url": article.canonical_url,
        "source_id": article.source_id,
        "source_name": source_name,
        "published_at": article.published_at,
        # Extract copies the plan row's `published_at` onto the article verbatim,
        # so this label describes the time above and not a second one.
        "time_source": planned.time_source if planned is not None else None,
        "summary": summary.summary or "",
        "article_kind": summary.article_kind,
        "sentiment": summary.sentiment,
        "stances": (
            [DigestStance(axis=axis, value=value) for axis, value in summary.stances.items()]
            if summary.stances is not None
            else None
        ),
        "events": article.events,
        "entities": article.entities,
        "band": band,
        "band_reason": band_reason,
        "source_form": article.source_form,
        "reader_note": reader_note(article),
        "truncated": article.truncated,
        "introduced_by_run": run_n,
        "visual": to_digest_visual(decision),
        "carried_by": planned.carried_by if planned is not None else None,
        "watchlist_hit": planned.watchlist_hit if planned is not None else None,
        "on_front_page": planned.on_front_page if planned is not None else None,
        "rank_score": planned.rank_score if planned is not None else None,
    })


def read_share(article: Article) -> int | None:
    """How much of the page our summary was drawn from, as a whole percent.

    None where the length before the cut is unknown, or where the share rounds
    to all of it or none of it. A cut page that says "the first 100 percent" is
    worse than one that states no scale at all.
    """
    total = article.source_word_count
    if total is None or total <= 0:
        return None
    percent = round(100 * article.word_count / total)
    return percent if 1 <= percent <= 99 else None


def reader_note(article: Article) -> str | None:
    """Every source limit that would surprise the reader, in one paragraph.

    An abstract that was also cut carries both facts. Returning on the first
    one is the exact shape of a silent cut.

    The cut sentence names its scale, because one word cannot cover a page we
    read almost all of and a page we read a fifth of. Measured over the 22 cut
    items in `state/scores.csv` on 2026-08-29, the loss ran from 1.3 percent
    (25 words of 1,948) to 77.2 percent (6,519 of 8,442).
    """
    notes: list[str] = []
    if article.source_form is SourceForm.ABSTRACT:
        notes.append(_ABSTRACT_NOTE)
    if article.truncated:
        share = read_share(article)
        notes.append(_TRUNCATED_NOTE if share is None else _SHARE_NOTE.format(share=share))
    return " ".join(notes) or None


def to_digest_visual(decision: VisualDecision | None) -> DigestVisual | None:
    """An item decided to nothing carries no visual object at all.

    The absence and the empty object would render identically today, and the
    absence is one fewer thing in every payload for the two items in three that
    correctly get no picture.
    """
    if decision is None or decision.kind is not VisualKind.CHART:
        return None
    return DigestVisual(
        kind=decision.kind,
        state=decision.visual_state,
        data_path=decision.data_path,
        alt=decision.alt_text,
    )


def source_names(sources: Sources) -> dict[str, str]:
    """Retired feeds included: a published id must still resolve to a name."""
    return {feed.id: feed.title for feed in sources.known_feeds()}


def source_publishers(sources: Sources) -> dict[str, str]:
    """Resolve reviewed publisher identities, including for retired feeds."""
    return {
        feed.id: feed.publisher_id
        for feed in sources.known_feeds()
        if feed.publisher_id is not None
    }


def vertical_names(taxonomy: Taxonomy) -> dict[str, str]:
    return {vertical.id: vertical.display_name for vertical in taxonomy.verticals}


def build_embeddings(
    items: Sequence[DigestItem], embedder: Embedder, *, batch: int = 16
) -> DigestEmbeddings | None:
    """Vectors for the day's items, or nothing at all.

    Returns `None` rather than raising when the encoder is missing or fails. A
    day that cannot be searched on a device is a day that still publishes; the
    search surface is secondary by construction and removing it must never cost
    a reader a single summary.

    An item the encoder cannot read is skipped rather than embedded, and the
    reason goes to the log the run keeps (section 1b). `vectors` is keyed by
    item id, so a skipped item is simply absent - the reader-side decoder
    already handles a day where not every item has one.
    """
    if not items or not embedder.available:
        return None
    try:
        embedder.load()
        vectors: dict[str, str] = {}
        for start in range(0, len(items), batch):
            window = []
            for item in items[start : start + batch]:
                if embedder.readable(text_for(item)):
                    window.append(item)
                else:
                    LOG.warning(
                        "item %s gets no vector: its text is not in the alphabet the "
                        "encoder was trained on, so any vector would be unretrievable",
                        item.item_id,
                    )
            for item, vector in zip(
                window, embedder.encode([text_for(i) for i in window]), strict=True
            ):
                vectors[item.item_id] = to_base64(vector)
    except (OSError, RuntimeError, ValueError, ImportError):
        return None
    return DigestEmbeddings(
        model_id=EMBEDDER_ID, dimensions=DIMENSIONS, dtype=DTYPE, vectors=vectors
    )


def build_title_vectors(
    items: Sequence[DigestItem], embedder: Embedder, *, batch: int = 16
) -> dict[str, array[float]]:
    """Ephemeral unit-normalised title vectors for build-time story clustering.

    Title vectors live only in memory during assembly and are never written to
    `digest.json` or `DigestRunFragment`. Returns an empty mapping rather than
    raising when the encoder is unavailable or fails, degrading cleanly to
    full-vector clustering. Headlines unreadable in the encoder's alphabet are
    skipped so those items fall back to `guard_member_min`. Duplicate item ids
    keep their first occurrence, and distinct readable headlines are encoded
    once.
    """
    if not items or not embedder.available:
        return {}
    seen_items: dict[str, str] = {}
    unique_titles: list[str] = []
    seen_titles: set[str] = set()
    for item in items:
        if item.item_id in seen_items:
            continue
        title = item.title
        if not title or not embedder.readable(title):
            continue
        seen_items[item.item_id] = title
        if title not in seen_titles:
            seen_titles.add(title)
            unique_titles.append(title)
    if not unique_titles:
        return {}
    try:
        embedder.load()
        by_title: dict[str, array[float]] = {}
        for start in range(0, len(unique_titles), batch):
            window = unique_titles[start : start + batch]
            for title, vector in zip(window, embedder.encode(window), strict=True):
                unit = _unit_float_vector(vector)
                if unit is not None:
                    by_title[title] = unit
    except (OSError, RuntimeError, ValueError, ImportError):
        return {}
    return {
        item_id: by_title[title]
        for item_id, title in seen_items.items()
        if title in by_title
    }


def merge_embeddings(
    previous: DigestEmbeddings | None, current: DigestEmbeddings | None
) -> DigestEmbeddings | None:
    """Carry the day's earlier vectors forward instead of replacing them.

    Each run only encodes the items it summarized, so a block that replaced its
    predecessor left a day searchable over its last run alone. The committed
    2026-08-24 day carried 145 vectors for 731 items.

    The newer vector wins a collision, because it was encoded from the newer
    text. A block that names another model, width or dtype is not merged at
    all: one map holding two widths is the failure the self-describing block
    exists to prevent, and the reader-side decoder cannot tell them apart.
    """
    if previous is None:
        return current
    if current is None:
        return previous
    if (previous.model_id, previous.dimensions, previous.dtype) != (
        current.model_id,
        current.dimensions,
        current.dtype,
    ):
        return current
    return current.model_copy(update={"vectors": {**previous.vectors, **current.vectors}})


def month_of(date: str) -> str:
    """`<YYYY-MM>` - the shard a published date belongs to."""
    return date[:7]


# --- the day's leading stories ----------------------------------------------
#
# Five stories at the top of the day, chosen across the whole day rather than
# off the head of the published order - that head is the top of whichever desk
# sorted first in run 1, which is an accident and not an edit.
#
# Nothing here removes, hides or re-ranks a story. Every lead is still in
# `items` in the published order, and every story a cap excluded still
# publishes in the stream. The block is a way in, and the arithmetic behind it
# is in docs/architecture/sources/discovery.md.

#: Small counts read as words in a sentence a person reads. Past this the
#: numeral is plainer, which is what ASD-STE100 asks for.
_COUNT_WORDS: Final = (
    "",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
)

_SUBJECT_LINE: Final = "{count} of today's stories are about {subject}."
_WATCHLIST_LINE: Final = "{subject} is on our watchlist."
_CARRIED_LINE: Final = "The same report reached us through {count} of our feeds."
_DESK_LINE: Final = "The lead story on our {desk} desk."

#: The band a lead may hold, best first. `low` never leads.
_LEAD_BANDS: Final = (ConfidenceBand.HIGH, ConfidenceBand.MEDIUM)


def _spelled(count: int) -> str:
    return _COUNT_WORDS[count] if 1 <= count < len(_COUNT_WORDS) else str(count)


@dataclass(frozen=True, slots=True)
class SubjectCluster:
    """Every story of one day whose published title names one registry entity.

    `sources` counts distinct feeds, not stories or publishers.
    """

    entity: str
    display_name: str
    item_ids: tuple[str, ...]
    sources: frozenset[str]

    def qualifies(self, floor: int) -> bool:
        """Whether enough distinct feeds named this subject for it to count."""
        return len(self.sources) >= floor


def subject_clusters(
    items: Sequence[DigestItem], watchlist: Watchlist
) -> list[SubjectCluster]:
    """The day's shared subjects, matched on our own published titles.

    The title, never the body and never fetched text: the matcher reads words
    we wrote and may only emit a slug the committed registry already holds, so
    a hostile page can win a tag we already publish and can never mint one
    (Guardrail #11).

    The title alone, and not the summary, because a lead is a claim about what
    the story is about rather than about what our paragraph happened to
    mention. It costs coverage and the number is recorded in the row's own
    measurements.
    """
    terms = watchlist.entity_terms()
    names = {
        entity.id: entity.display_name
        for entity in watchlist.entities
        if entity.status is not LifecycleStatus.RETIRED
    }
    members: dict[str, list[DigestItem]] = {}
    for item in items:
        for entity in tags(terms, item.title):
            members.setdefault(entity, []).append(item)
    return [
        SubjectCluster(
            entity=entity,
            display_name=names.get(entity, entity),
            item_ids=tuple(item.item_id for item in found),
            sources=frozenset(item.source_id for item in found),
        )
        for entity, found in sorted(members.items())
    ]


@dataclass(frozen=True, slots=True)
class LeadCandidate:
    """One story after the eligibility rules, before any cap has spoken.

    Four numbers decide where it sits: three weighted signals that add up to
    what the story is worth, and one multiplier for what its age has done to
    that. Every weight is config (Guardrail #6) and nothing here reads a model.
    """

    item: DigestItem
    subjects: tuple[str, ...]
    term: float
    reason: str
    from_desk_fallback: bool
    #: What this story's age is worth at the hour the block was chosen, 1.0 down
    #: towards 0.0. `placement.freshness_multiplier` owns the curve.
    freshness: float
    #: The weights this block was scored with, so `score` is arithmetic over the
    #: candidate rather than a function of whatever config is in scope.
    weights: UiConfig

    @property
    def covered(self) -> float:
        """How many OTHER sources carried this story, as a number to weight.

        Null is 0 rather than a guess. Null means the pass could not tell - the
        day carries no vectors, or this item has none - and reading it as a
        count would credit a story for corroboration nobody found.
        """
        return float(self.item.also_covered_by or 0)

    @property
    def score(self) -> float:
        """A weighted sum of what the story is worth, times what its age did to it.

        The sum is the plan-time score, a shared subject several sources named,
        and how many other sources carried the story. **The weights do not have
        to sum to anything**: unlike `same_story`, this score is never compared
        against a floor, so there is no scale for a sum rule to protect.

        Age multiplies rather than sitting inside the sum. A fresh but worthless
        story would outrank a strong one if age were one more weighted term, and
        that is the single failure this ordering exists to refuse.
        """
        worth = (
            self.weights.lead_rank_weight * (self.item.rank_score or 0.0)
            + self.term
            + self.weights.lead_also_covered_weight * self.covered
        )
        return worth * self.freshness


def _ordered(candidates: Sequence[LeadCandidate]) -> list[LeadCandidate]:
    """Score, then the tie-breakers, in the order Editor set them.

    Higher `carried_by`, then `high` before `medium`, then the newer story,
    then the item id ascending. The id is derived from the address, so it
    cannot be gamed and two builds of one day cannot disagree.

    Sorts are stable, so these compose least-significant first.
    """
    ordered = sorted(candidates, key=lambda entry: entry.item.item_id)
    ordered.sort(key=lambda entry: entry.item.published_at or "", reverse=True)
    ordered.sort(key=lambda entry: _LEAD_BANDS.index(entry.item.band))
    ordered.sort(key=lambda entry: entry.item.carried_by or 0, reverse=True)
    ordered.sort(key=lambda entry: entry.score, reverse=True)
    return ordered


def _notable(item: DigestItem, clusters: Sequence[SubjectCluster], floor: int) -> bool:
    """Whether a story's absence from the block has to be explained.

    The two facts a reader could see for themselves: a subject several of our
    sources are writing about, and an address more than two feeds carried.
    """
    if (item.carried_by or 0) >= 3:
        return True
    return any(
        cluster.qualifies(floor) and item.item_id in cluster.item_ids for cluster in clusters
    )


def _reason_for(
    item: DigestItem,
    *,
    clusters_by_item: Mapping[str, tuple[SubjectCluster, ...]],
    floor: int,
    desk_names: Mapping[str, str],
    desk_leads: Mapping[str, str],
) -> tuple[str | None, bool]:
    """The strongest true sentence about this story, and whether it is the fallback.

    Order of preference, and every one of them is checkable against the story
    the reader is looking at. A lead that cannot say anything true is not a
    lead: it stays in the stream like everything else, because a block that
    invents its reasons is worse than no block.

    Two sentences are deliberately absent. Recency gets none, because the rail
    already prints the time. A weighted lens gets none, because it is an
    editorial subsidy for an under-carried theme, and "this is here because it
    mentions tariffs" tells the reader about our config rather than about the
    news.
    """
    named = clusters_by_item.get(item.item_id, ())
    running = [cluster for cluster in named if cluster.qualifies(floor)]
    if running:
        best = max(running, key=lambda cluster: (len(cluster.sources), cluster.entity))
        return (
            _SUBJECT_LINE.format(
                count=_spelled(len(best.item_ids)).capitalize(), subject=best.display_name
            ),
            False,
        )
    if named:
        best = max(named, key=lambda cluster: (len(cluster.sources), cluster.entity))
        return _WATCHLIST_LINE.format(subject=best.display_name), False
    if (item.carried_by or 0) >= 2:
        return _CARRIED_LINE.format(count=_spelled(item.carried_by or 0)), False
    vertical = item.require_legacy_vertical()
    if desk_leads.get(vertical) == item.item_id:
        return _DESK_LINE.format(desk=desk_names.get(vertical, vertical)), True
    return None, False


def _eligible(item: DigestItem) -> str | None:
    """Why this story may not lead, or None when it may.

    Five rules, applied before any score, and each one excludes whatever the
    story ranked. Article kind never gates eligibility; a story excluded here
    still publishes in the stream, marked the way every other story is.
    """
    if item.band not in _LEAD_BANDS:
        return "band-low"
    if item.truncated:
        return "truncated"
    if item.time_source is not TimeSource.FEED:
        # A time we inferred is our clock, not the story's. A lead states when
        # something happened, so it may only lead on the feed's own answer.
        return "clock-not-the-feed"
    if item.same_story_as is not None:
        # Folded cluster members are hidden behind their anchor on the reading
        # page, so pointing Top stories at one would drop the lead on screen.
        return "folded-into-cluster"
    if not _has_readable_text(item):
        return "degenerate-text"
    return None


def leading_stories(
    items: Sequence[DigestItem],
    *,
    date: str,
    watchlist: Watchlist,
    ui: UiConfig,
    placement: PlacementConfig,
    now: str,
    desk_names: Mapping[str, str] | None = None,
) -> list[DigestLead]:
    """The day's leading stories, strongest first, or nothing at all.

    Selection is a weighted sum of three signals the payload already carries -
    the plan-time `rank_score`, a subject several of our sources named, and how
    many other sources carried the story - times what the story's age is worth
    at `now`. `LeadCandidate.score` is the whole of it and every weight is
    config. Not the head of the published order: that head is grouped by run and
    then by desk, so it opens on whichever desk sorted first in run 1.

    **This is the only order in the day that reads a clock.** `rank_score` is
    fixed at the run that planned the item, so a story planned at 02:20 holds
    the freshness it earned that morning until midnight. The block is the one
    place where a 02:20 story and an 18:20 story compete, and it is rebuilt from
    scratch at every run, so reading the clock here moves nothing a reader has
    already read. `placement.freshness_multiplier` owns the curve and
    `placement.py` records why the stream may not read it.

    Four caps bound the block and each answers a different question. A desk may
    hold `leading_per_desk`. A source may hold one. A subject may hold one - a
    running story crosses desks and sources, so the first three caps do not
    bound it, and two of five about one subject means the day had fewer than
    five distinct stories worth leading. And stories the feed dated to
    yesterday may take `lead_max_yesterday` seats ahead of today's; past that
    they only fill a seat no story dated today could take.

    Below `leading_min` the block does not render at all. Four real leads beat
    five with one filler, and a day with too few is a day that goes straight to
    the stream.
    """
    if any(item.has_content_labels for item in items):
        return []
    clusters = subject_clusters(items, watchlist)
    floor = ui.lead_cluster_floor
    clusters_by_item: dict[str, tuple[SubjectCluster, ...]] = {}
    for cluster in clusters:
        for item_id in cluster.item_ids:
            clusters_by_item[item_id] = (*clusters_by_item.get(item_id, ()), cluster)

    desk_leads = _desk_leads(items)
    omitted: dict[str, str] = {}
    candidates: list[LeadCandidate] = []
    for item in items:
        refusal = _eligible(item)
        if refusal is None:
            named = clusters_by_item.get(item.item_id, ())
            reason, fallback = _reason_for(
                item,
                clusters_by_item=clusters_by_item,
                floor=floor,
                desk_names=desk_names or {},
                desk_leads=desk_leads,
            )
            if reason is None:
                refusal = "no-true-reason"
            else:
                # The largest weight a story earned, never the sum. Two subjects
                # in one title is not twice the story, and summing would let the
                # registry outweigh the fact that two independent feeds carried
                # an address - the rule the lens bonus already follows.
                candidates.append(
                    LeadCandidate(
                        item=item,
                        subjects=tuple(cluster.entity for cluster in named),
                        term=(
                            ui.lead_shared_subject_weight
                            if any(cluster.qualifies(floor) for cluster in named)
                            else 0.0
                        ),
                        reason=reason,
                        from_desk_fallback=fallback,
                        freshness=freshness_multiplier(
                            item.published_at, now=now, config=placement
                        ),
                        weights=ui,
                    )
                )
        if refusal is not None and _notable(item, clusters, floor):
            omitted[item.item_id] = refusal

    chosen, capped = _take_leads(_ordered(candidates), date=date, ui=ui)
    for item_id, refusal in capped.items():
        omitted.setdefault(item_id, refusal)

    if len(chosen) < ui.leading_min:
        for candidate in chosen:
            omitted[candidate.item.item_id] = "block-under-leading-min"
        _log_leads(date, [], omitted)
        return []

    _log_leads(date, chosen, omitted)
    return [DigestLead(item_id=entry.item.item_id, reason=entry.reason) for entry in chosen]


def _desk_leads(items: Sequence[DigestItem]) -> dict[str, str]:
    """The highest-scoring story of each desk, by item id.

    It is what makes "The lead story on our Energy desk." a sentence a reader
    can check rather than a phrase every story on that desk could carry.
    """

    def strength(item: DigestItem) -> tuple[float, str]:
        return (-(item.rank_score or 0.0), item.item_id)

    best: dict[str, DigestItem] = {}
    for item in items:
        if item.same_story_as is not None or not _has_readable_text(item):
            continue
        vertical = item.require_legacy_vertical()
        held = best.get(vertical)
        if held is None or strength(item) < strength(held):
            best[vertical] = item
    return {vertical: item.item_id for vertical, item in best.items()}


def _take_leads(
    ordered: Sequence[LeadCandidate], *, date: str, ui: UiConfig
) -> tuple[list[LeadCandidate], dict[str, str]]:
    """Walk the order, take what every cap allows, and say what each cap cost.

    Stories the feed dated to yesterday take at most `lead_max_yesterday` seats
    in the walk. One it sets aside for that is not refused: once the walk is done
    it fills a seat left empty, strongest first, under the same desk, source and
    subject caps, so it can never displace a story dated today. That keeps the
    block alive in the first hours of a UTC day, when almost everything the feeds
    carried is dated yesterday.

    The refusals come back with the block because a cap that turns a story away
    silently is a cap nobody can audit. Only the notable ones are logged, and
    that filter is the caller's.
    """
    yesterday = _previous_day(date)
    taken: list[LeadCandidate] = []
    refused: dict[str, str] = {}
    per_desk: dict[str, int] = {}
    used_sources: set[str] = set()
    used_subjects: set[str] = set()

    def refusal(candidate: LeadCandidate) -> str | None:
        item = candidate.item
        if len(taken) >= ui.leading_stories:
            return "block-full"
        vertical = item.require_legacy_vertical()
        if per_desk.get(vertical, 0) >= ui.leading_per_desk:
            return f"desk-full:{vertical}"
        if item.source_id in used_sources:
            return f"source-already-leading:{item.source_id}"
        # Every subject the title names, not only the one that scored. A story
        # about a subject already leading is the same story twice to a reader,
        # whether or not the cluster cleared the floor.
        clashing = [subject for subject in candidate.subjects if subject in used_subjects]
        if clashing:
            return f"subject-already-leading:{clashing[0]}"
        return None

    def take(candidate: LeadCandidate) -> None:
        taken.append(candidate)
        vertical = candidate.item.require_legacy_vertical()
        per_desk[vertical] = per_desk.get(vertical, 0) + 1
        used_sources.add(candidate.item.source_id)
        used_subjects.update(candidate.subjects)

    from_yesterday = 0
    set_aside: list[LeadCandidate] = []
    for candidate in ordered:
        reason = refusal(candidate)
        if reason is not None:
            refused[candidate.item.item_id] = reason
            continue
        dated_yesterday = _dated_to(candidate.item, yesterday)
        if dated_yesterday and from_yesterday >= ui.lead_max_yesterday:
            set_aside.append(candidate)
            continue
        take(candidate)
        from_yesterday += int(dated_yesterday)
    for candidate in set_aside:
        reason = refusal(candidate)
        if reason is None:
            take(candidate)
        else:
            refused[candidate.item.item_id] = reason
    return taken, refused


def _previous_day(date: str) -> str:
    """The UTC calendar day before `date`, as the `YYYY-MM-DD` a feed date starts with."""
    return (date_type.fromisoformat(date) - timedelta(days=1)).isoformat()


def _dated_to(item: DigestItem, day: str) -> bool:
    """Whether the feed dated this story to the UTC calendar day `day`."""
    return (item.published_at or "").startswith(day)


def _log_leads(date: str, chosen: Sequence[LeadCandidate], omitted: Mapping[str, str]) -> None:
    """The counters this block ships with (section 1b).

    Line coverage is the share of leads carrying a real reason rather than the
    desk fallback, and it is a live risk rather than a formality: the matcher
    reads the title alone, and entities fire on 22.1 percent of items on a
    title-plus-body match.

    `from_yesterday` is how many leads the feed dated to the previous day: the
    catch-up seat plus every seat a thin day let yesterday's stories fill.

    The omission log is the other half. No story a reader could see the case
    for - a subject several sources are writing about, or an address more than
    two feeds carried - is absent from the block without this line naming which
    rule excluded it.
    """
    real = sum(1 for entry in chosen if not entry.from_desk_fallback)
    yesterday = _previous_day(date)
    LOG.info(
        "leading stories date=%s block=%s real_reasons=%s coverage=%s from_yesterday=%s",
        date,
        len(chosen),
        real,
        f"{real / len(chosen):.2f}" if chosen else "n/a",
        sum(1 for entry in chosen if _dated_to(entry.item, yesterday)),
    )
    for item_id, refusal in sorted(omitted.items()):
        LOG.info("leading stories date=%s omitted item=%s because=%s", date, item_id, refusal)


def days_in_month(digest_root: Path, month: str) -> list[DigestDay]:
    """Every committed day of one month, oldest first. A month with none gives none."""
    year, month_number = month.split("-")
    paths = sorted((digest_root / year / month_number).glob("*/digest.json"))
    return [DigestDay.from_json(path.read_text(encoding="utf-8")) for path in paths]


def build_search_index(month: str, days: Sequence[DigestDay]) -> tuple[SearchIndex, bytes]:
    """One month of published items, and the vector file its offsets point into.

    Built whole from the committed days every time. There is no incremental
    path, so there is no read-modify-write to race with itself across two runs
    of a day and no repair command for when it does. The cost is one pass over a
    month of payloads per assemble run, which is measured in
    `docs/reference/pipeline-cost.md`.

    **One index names one encoder, and it names the one that WROTE the vectors.**
    The header is taken from the newest day that carries vectors. A day whose
    block names another model, width or dtype keeps its items in the index with
    no vector at all - browsable, not searchable - because two encoders in one
    space produce scores that look like scores and mean nothing. That is the rule
    `merge_embeddings` already applies inside a day, applied across the days of a
    month.

    **A month with no vectors at all names this build's encoder, and that is a
    placeholder rather than a claim.** Every entry in such a month carries no
    offset, so there is nothing for the header to be right or wrong about, and
    the browser's guard has nothing to admit either way. The field is a `Slug`
    and cannot be empty, so something has to go there; `EMBEDDER_ID` is the
    least surprising thing, and it is reachable only when the answer does not
    matter. It matters more than it did - since 2026-09-10 a reader our own
    origin failed can load the encoder from a second origin, so `model_id` is a
    comparison between two things that can really differ - which is why this is
    written down rather than left to be inferred from the assignment.
    """
    ordered = sorted(days, key=lambda day: day.date)

    model_id: str = EMBEDDER_ID
    dimensions: int = DIMENSIONS
    dtype: Literal["int8"] = DTYPE
    for day in reversed(ordered):
        newest = day.embeddings
        if newest is not None and newest.vectors:
            model_id, dimensions, dtype = newest.model_id, newest.dimensions, newest.dtype
            break

    entries: list[SearchIndexEntry] = []
    vectors = bytearray()
    for day in ordered:
        block = day.embeddings
        named = block is not None and (block.model_id, block.dimensions, block.dtype) == (
            model_id,
            dimensions,
            dtype,
        )
        if block is not None and not named:
            LOG.warning(
                "date=%s holds %s vectors from %s/%s/%s, and this index names %s/%s/%s - "
                "its items stay in the index without one",
                day.date,
                len(block.vectors),
                block.model_id,
                block.dimensions,
                block.dtype,
                model_id,
                dimensions,
                dtype,
            )
        for item in day.items:
            offset: int | None = None
            encoded = block.vectors.get(item.item_id) if named and block is not None else None
            if encoded is not None:
                raw = vector_bytes(encoded, dimensions)
                if raw is None:
                    LOG.warning(
                        "item %s on %s holds a vector this index cannot lay out at %s "
                        "bytes, so it gets none",
                        item.item_id,
                        day.date,
                        dimensions,
                    )
                else:
                    offset = len(vectors)
                    vectors += raw
            entries.append(
                SearchIndexEntry(
                    date=day.date,
                    item_id=item.item_id,
                    title=item.title,
                    vertical=item.vertical,
                    vector=offset,
                )
            )

    index = SearchIndex(
        version=SearchIndex.schema_version(),
        month=month,
        model_id=model_id,
        dimensions=dimensions,
        dtype=dtype,
        scale=VECTOR_SCALE,
        entries=entries,
    )
    return index, bytes(vectors)


def rebuild_search_index(*, digest_root: Path, index_root: Path, month: str) -> SearchIndex:
    """Regenerate a month's index from the days that are committed right now.

    Every writer of a day payload owes this call. The shard is derived, so a
    deleted day needs no separate cleanup - the next assemble run simply writes
    a shard that no longer names it.
    """
    index, vectors = build_search_index(month, days_in_month(digest_root, month))
    atomic_write.write_atomic(index_root / f"{month}.json", index.to_json())
    atomic_write.write_atomic_bytes(index_root / f"{month}.bin", vectors)
    return index


def desk_ref(
    vertical_id: str,
    *,
    display_name: str,
    count: int,
    desk_count: int,
    planned: VerticalPlan | None,
    earlier: DigestVerticalRef | None,
) -> DigestVerticalRef:
    """One topic of the day, carrying the strongest shortfall any run recorded.

    The strongest and not the sum. A later run drops what the day has already
    published before it counts anything, so it sees a smaller pool of the same
    back-catalogue stories - and adding the runs would count one such story once
    per run and print a number the feeds never offered.

    A vertical this run did not plan keeps what an earlier run said about it,
    which is how a vertical retired from `config/taxonomy.json` mid-day keeps
    its explanation. One no run has ever planned carries nothing, and nothing
    reads as unknown rather than as zero.

    `count` is stories whose feed declares this vertical and `desk_count` is
    stories the day publishes under this name. They are equal until something
    relabels a story, and the shortfall fields sit beside `count` because a feed
    declares a vertical and never a desk.
    """
    if planned is None:
        considered = earlier.considered if earlier else None
        stale = earlier.too_old if earlier else None
        floored = earlier.below_feed_floor if earlier else None
    elif earlier is None or earlier.considered is None:
        considered = planned.considered
        stale = planned.too_old
        floored = planned.below_feed_floor
    else:
        considered = max(earlier.considered, planned.considered)
        stale = max(earlier.too_old or 0, planned.too_old)
        floored = bool(earlier.below_feed_floor) or planned.below_feed_floor
    return DigestVerticalRef(
        id=vertical_id,
        display_name=display_name,
        count=count,
        desk_count=desk_count,
        considered=considered,
        too_old=stale,
        below_feed_floor=floored,
    )


def build_day(
    *,
    plan: RunPlan,
    items: Sequence[DigestItem],
    previous: DigestDay | None,
    taxonomy: Taxonomy,
    run_n: int,
    generated_at: str,
    retention_window_months: int,
    embeddings: DigestEmbeddings | None = None,
    item_health_rows: Sequence[ItemHealthRow] | None = None,
    watchlist: Watchlist | None = None,
    ui: UiConfig | None = None,
    placement: PlacementConfig | None = None,
    same_story: SameStoryConfig | None = None,
    group_identical_titles: bool = GROUP_IDENTICAL_TITLES,
    same_story_window_hours: float = 0.0,
    earlier_days: Sequence[EarlierDay] = (),
    title_vectors: Mapping[str, Sequence[float]] | None = None,
) -> DigestDay:
    """Append this run's items to whatever the day already carried.

    **This is not how the published day is made.** A run files its own block and
    `assemble_day` builds the day out of every block of the date. What is here is
    the older one-run-at-a-time shape, kept because the rules below are pinned
    against it and are the same rules the assembly keeps.

    An item already published keeps its published copy, and this run's copy of it
    is discarded. The reason is crash consistency rather than the order a reader
    sees: `stages.assemble.stage_assemble` writes `digest.json` tens of lines before it
    appends the published ledger, and the plan-time guard reads that ledger. A
    run that dies between the two leaves a day whose items the guard cannot see,
    so the next run plans every one of them again - and `already` is what makes
    that replay cost nothing.

    A run can come back as itself. `stages.assemble.stage_assemble` writes the day, then
    builds the manifest, then writes it, so a run that dies in that gap leaves a
    day holding its items and a manifest that never heard of it - and the next
    run reads the same number off the manifest. Replacing the reference rather
    than adding a second one is what makes that replay one run, and the count on
    it is every item the number introduced rather than what this attempt added,
    because that is what `DigestDay` validates it against.

    Two passes read the finished day here, and the order between them is fixed
    rather than incidental. The duplicate pass runs first, then the leading
    block is chosen over what that pass produced. Both run over the whole day
    and not over this run's items, because a later run can publish the same
    story an earlier one already did and can add a story the first run could
    not weigh. Neither moves anything.

    `placement.place` then orders what each run added. It runs last of the
    three, over the day the other two finished, because the frame it applies is
    a claim about what a reader meets first and the duplicate pass decides which
    item of a group a reader meets at all. It is a re-order and never a filter:
    the day it returns holds exactly the items it was handed.

    **It orders inside a run's block and never across two.** The blocks stay in
    the order the runs published them, so `introduced_by_run` never decreases
    down the list - which is what `DigestDay` refuses a payload for, and what
    stops a story moving under a reader who already read it. The day's best
    story reaching the top of the page is `leading_stories`' job, over the whole
    day, and a second order over the same list costs a reader's memory nothing.

    It is also where the desk floor and the desk ceiling run. Both re-file a
    story onto its second-best desk and neither admits or drops one, so that
    sentence holds for them too. The desks this run will not render are read off
    its own plan and passed in, because a desk that planned nothing may not
    receive a story - a page and an operator surface saying opposite things
    about one word is the failure `rank.desk_of` already exists to avoid.

    The duplicate pass is a pure function of the items, their vectors and the
    threshold, so the same day rebuilt reaches the same groups.

    Each desk also carries why it ran what it ran, from this run's plan and
    whatever an earlier run of the day already said. `desk_ref` owns that rule.
    """
    already = {item.item_id for item in (previous.items if previous else [])}
    fresh = [item for item in items if item.item_id not in already]
    combined = [*(previous.items if previous else []), *fresh]
    merged = merge_embeddings(previous.embeddings if previous else None, embeddings)
    # Group first, lead second. The block is a claim about the day as the reader
    # will see it, and grouping is what decides which item of a group the default
    # view draws. Leading first would choose against a day that no longer exists
    # by the time it renders. See docs/architecture/publishing/layout.md.
    combined = collapse_same_story(
        combined,
        merged,
        same_story=same_story,
        group_identical_titles=group_identical_titles,
        window_hours=same_story_window_hours,
        earlier=earlier_days,
        title_vectors=title_vectors,
    )
    frame = placement or PlacementConfig()
    combined = _place_legacy_items(
        combined,
        config=frame,
        bounds=desk_bounds(taxonomy),
        closed=desks_below_floor(plan.verticals),
    )

    runs = list(previous.runs) if previous else []
    runs = [run for run in runs if run.n != run_n]
    runs.append(
        DigestRunRef(
            n=run_n,
            at=generated_at,
            items_added=sum(1 for item in combined if item.introduced_by_run == run_n),
            run_id=plan.run_id,
            completed_at=generated_at,
        )
    )
    runs.sort(key=lambda run: run.n)

    names = vertical_names(taxonomy)
    # Every word any story names, because a story can be carried by one
    # vertical's feed, published under another and still hold a claim on a
    # third. A ref is owed for each: `count` answers for the feed's word and
    # `desk_count` for where the day put the story, and a name that is only one
    # of the three carries a 0 for the others rather than being left out - which
    # would leave a story naming a topic the day never listed.
    present = sorted(
        {item.vertical for item in combined if item.vertical is not None}
        | {item.desk for item in combined if item.desk}
        | {item.secondary_desk for item in combined if item.secondary_desk}
    )
    this_run = {vertical.id: vertical for vertical in plan.verticals}
    already_said = {ref.id: ref for ref in (previous.verticals if previous else None) or ()}
    published = len(combined)
    failed = (
        sum(1 for row in item_health_rows if row.outcome is ItemOutcome.FAILED)
        if item_health_rows is not None
        else max(len(plan.items) - published, 0)
    )
    planned = (
        max(len(plan.items), published + failed)
        if item_health_rows is not None
        else max(len(plan.items), published)
    )

    return DigestDay(
        version=DigestDay.schema_version(),
        date=plan.date,
        generated_at=generated_at,
        partial=failed > 0,
        items_planned=planned,
        items_failed=failed,
        retention_window_months=retention_window_months,
        runs=runs,
        verticals=[
            desk_ref(
                vertical_id,
                display_name=names.get(vertical_id, vertical_id),
                count=sum(1 for item in combined if item.vertical == vertical_id),
                desk_count=sum(
                    1 for item in combined if (item.desk or item.vertical) == vertical_id
                ),
                planned=this_run.get(vertical_id),
                earlier=already_said.get(vertical_id),
            )
            for vertical_id in present
        ] if present or not any(item.has_content_labels for item in combined) else None,
        items=combined,
        leads=leading_stories(
            combined,
            date=plan.date,
            watchlist=watchlist or Watchlist(version=Watchlist.schema_version(), entities=[]),
            ui=ui or UiConfig(),
            placement=frame,
            now=generated_at,
            desk_names=names,
        ),
        embeddings=merged,
    )


def fragment_dir(state_dir: Path, date: str) -> Path:
    """Every block committed for one date, and nothing from any other date.

    Under `state/` and never under `frontend/public/`: everything there is
    copied into the deploy, so a block filed there would be a second full copy
    of every story on a site Pages refuses over 1 GB. What keeps a reader off it
    is that it has no address. The registry's `digest-fragments` entry is where
    the day directory is written down.
    """
    return ledger.path(state_dir, LedgerName.DIGEST_FRAGMENTS, date)


def fragment_path(state_dir: Path, *, date: str, run_id: str) -> Path:
    """The one file this run may write for this date.

    The name is the run's own id, so no two runs of a date reach for the same
    path. That is the whole reason the fragment exists: a file with one writer
    has nothing for git to merge, and a day file had two writers. The ledger
    mints the name, as it does every name under `state/`.
    """
    return fragment_dir(state_dir, date) / ledger.fragment_name(run_id)


def _landing_order(fragment: DigestRunFragment) -> tuple[str, ...]:
    """The fragment's sort key, read off the contract that declares it."""
    return tuple(getattr(fragment, name) for name in DigestRunFragment.__sort_key__)


def read_fragments(state_dir: Path, date: str) -> list[DigestRunFragment]:
    """Every block of one date, in landing order.

    Cover: one date's directory, so the cost follows how many times that day ran
    and never how many days the archive holds (Guardrail #12). A date nobody has
    published under this shape has no directory, and the answer is empty.
    """
    folder = fragment_dir(state_dir, date)
    if not folder.is_dir():
        return []
    return sorted(
        (DigestRunFragment.read(path) for path in sorted(folder.glob("*.json"))),
        key=_landing_order,
    )


def predates_fragments(previous: DigestDay) -> bool:
    """Whether a day already on disk was written before runs filed their own blocks.

    A run that filed one names itself in the day it produced, so a recorded run
    carrying no `run_id` is a block no fragment can reproduce. Assembling such a
    day from the fragments would publish only what they hold and delete every
    story the reader has already been shown, so the day is left exactly as it
    is instead. That is the whole read-side migration, and it retires itself:
    once a date's runs all name themselves, this is false forever after.
    """
    return any(run.run_id is None for run in previous.runs)


def run_ordinal(day: DigestDay, run_id: str) -> int:
    """This run's place in the day, read off the day rather than counted again.

    `n` is a position and `run_id` is a name. The day assigns every position, so
    anything else that needs one reads it here and the day and the manifest
    cannot disagree about how many times the day was built. A day that predates
    fragments names no run, and the answer is the ordinal after the last one it
    recorded.
    """
    for run in day.runs:
        if run.run_id == run_id:
            return run.n
    return day.runs[-1].n + 1


@dataclass(frozen=True, slots=True)
class PreparedDay:
    """Fragments merged, grouped and placed, ready for lead selection."""

    date: str
    generated_at: str
    ordered_fragments: tuple[DigestRunFragment, ...]
    items: tuple[DigestItem, ...]
    clusters: tuple[StoryClusterSummary, ...]
    embeddings: DigestEmbeddings | None
    failed_item_ids: frozenset[str]
    items_planned: int
    desk_names: Mapping[str, str]


def _place_legacy_items(
    items: Sequence[DigestItem],
    *,
    config: PlacementConfig,
    bounds: Mapping[str, DeskBounds],
    closed: Container[str],
) -> list[DigestItem]:
    """Only legacy items can be refiled; current members keep their sealed seats."""
    legacy = [item for item in items if not item.has_content_labels]
    if not legacy:
        return list(items)
    placed = iter(place(legacy, config=config, bounds=bounds, closed=closed))
    return [item if item.has_content_labels else next(placed) for item in items]


def prepare_day(
    fragments: Sequence[DigestRunFragment],
    *,
    taxonomy: Taxonomy,
    placement: PlacementConfig | None = None,
    same_story: SameStoryConfig | None = None,
    group_identical_titles: bool = GROUP_IDENTICAL_TITLES,
    same_story_window_hours: float = 0.0,
    earlier_days: Sequence[EarlierDay] = (),
    title_vectors: Mapping[str, Sequence[float]] | None = None,
    cluster_members: Callable[
        [Sequence[DigestItem]], tuple[list[DigestItem], list[StoryClusterSummary]]
    ] | None = None,
    skip_grouping: bool = False,
) -> PreparedDay:
    """Merge fragments, group same-story clusters and apply desk placement once."""
    ordered = sorted(fragments, key=_landing_order)
    if not ordered:
        raise ValueError("a day is assembled from at least one fragment")
    dates = {fragment.date for fragment in ordered}
    if len(dates) != 1:
        raise ValueError(f"one day at a time, got {sorted(dates)}")
    date = ordered[0].date

    combined: list[DigestItem] = []
    held: set[str] = set()
    merged: DigestEmbeddings | None = None
    failed: set[str] = set()
    planned = 0
    for n, fragment in enumerate(ordered, start=1):
        block = [
            item.model_copy(update={"introduced_by_run": n})
            for item in fragment.items
            if item.item_id not in held
        ]
        held.update(item.item_id for item in block)
        combined.extend(block)
        merged = merge_embeddings(merged, fragment.embeddings)
        failed.update(fragment.failed_item_ids)
        planned = max(planned, fragment.items_planned)

    if skip_grouping:
        clusters: list[StoryClusterSummary] = []
    else:
        combined, clusters = (
            cluster_members(combined)
            if cluster_members is not None
            else group_same_story(
                combined,
                merged,
                same_story=same_story,
                group_identical_titles=group_identical_titles,
                window_hours=same_story_window_hours,
                earlier=earlier_days,
                title_vectors=title_vectors,
            )
        )
    frame = placement or PlacementConfig()
    legacy_plan = next(
        (fragment.verticals for fragment in reversed(ordered) if fragment.verticals is not None),
        (),
    )
    combined = _place_legacy_items(
        combined,
        config=frame,
        bounds=desk_bounds(taxonomy),
        # The newest legacy block's plan, because a desk the day has since re-opened
        # may receive a story again. An older block's answer is a statement
        # about a run that has already finished.
        closed=desks_below_floor(legacy_plan),
    )

    # Failure is a fact about a run; the reader's question is about the day. A
    # story that failed at 02:20 and landed at 06:20 did not fail for the day,
    # so the count and the flag are both read off what is left after publication
    # is subtracted - never summed across the blocks, which would print
    # `partial` beside a failure count of zero.
    failed -= held
    # The maximum, and the sort key puts it last. Monotonic and deterministic:
    # the same set of blocks always gives the same stamp.
    generated_at = ordered[-1].completed_at

    return PreparedDay(
        date=date,
        generated_at=generated_at,
        ordered_fragments=tuple(ordered),
        items=tuple(combined),
        clusters=tuple(clusters),
        embeddings=merged,
        failed_item_ids=frozenset(failed),
        items_planned=planned,
        desk_names=vertical_names(taxonomy),
    )


def build_assembled_day(
    prepared: PreparedDay,
    *,
    retention_window_months: int,
    leads: Sequence[DigestLead],
) -> DigestDay:
    """Materialize a `DigestDay` from a prepared day and its selected leads."""
    combined = list(prepared.items)
    names = prepared.desk_names
    # Why each desk ran what it ran, run by run, because `desk_ref` owns the rule
    # for merging one run's plan into what an earlier run already said. The two
    # counts come from the finished day, so they are set in the second pass
    # below rather than carried through this one.
    shortfall: dict[str, DigestVerticalRef] = {}
    for fragment in prepared.ordered_fragments:
        for vertical in fragment.verticals or ():
            shortfall[vertical.id] = desk_ref(
                vertical.id,
                display_name=names.get(vertical.id, vertical.id),
                count=0,
                desk_count=0,
                planned=vertical,
                earlier=shortfall.get(vertical.id),
            )
    # Every word any story names. A story can be carried by one vertical's feed,
    # published under another and hold a claim on a third, and a ref is owed for
    # each or the day lists a topic it never declared.
    present = sorted(
        {item.vertical for item in combined if item.vertical is not None}
        | {item.desk for item in combined if item.desk}
        | {item.secondary_desk for item in combined if item.secondary_desk}
    )

    recorded_verticals = bool(present) or any(
        fragment.verticals is not None for fragment in prepared.ordered_fragments
    )
    return DigestDay(
        version=DigestDay.schema_version(),
        date=prepared.date,
        generated_at=prepared.generated_at,
        partial=bool(prepared.failed_item_ids),
        items_planned=max(prepared.items_planned, len(combined) + len(prepared.failed_item_ids)),
        items_failed=len(prepared.failed_item_ids),
        retention_window_months=retention_window_months,
        runs=[
            DigestRunRef(
                n=n,
                at=fragment.completed_at,
                items_added=sum(1 for item in combined if item.introduced_by_run == n),
                run_id=fragment.run_id,
                completed_at=fragment.completed_at,
            )
            for n, fragment in enumerate(prepared.ordered_fragments, start=1)
        ],
        verticals=[
            desk_ref(
                vertical_id,
                display_name=names.get(vertical_id, vertical_id),
                count=sum(1 for item in combined if item.vertical == vertical_id),
                desk_count=sum(
                    1 for item in combined if (item.desk or item.vertical) == vertical_id
                ),
                planned=None,
                earlier=shortfall.get(vertical_id),
            )
            for vertical_id in present
        ] if recorded_verticals else None,
        items=combined,
        leads=list(leads),
        embeddings=prepared.embeddings,
    )


def assemble_day(
    fragments: Sequence[DigestRunFragment],
    *,
    taxonomy: Taxonomy,
    retention_window_months: int,
    watchlist: Watchlist | None = None,
    ui: UiConfig | None = None,
    placement: PlacementConfig | None = None,
    same_story: SameStoryConfig | None = None,
    group_identical_titles: bool = GROUP_IDENTICAL_TITLES,
    same_story_window_hours: float = 0.0,
    earlier_days: Sequence[EarlierDay] = (),
    title_vectors: Mapping[str, Sequence[float]] | None = None,
    leads: Sequence[DigestLead] | None = None,
) -> DigestDay:
    """Assemble one published day out of the blocks its runs filed.

    **Whole blocks, in landing order, never interleaved.** A run's stories stay
    together and a block keeps the position it landed in, which is what lets a
    reader come back to a page and find what they were part-way through where
    they left it. `n` is that position, assigned here by counting down the
    sorted fragments - no run picks it, because no run can see what else landed.

    Seeing fewer fragments is not an error and needs no special case. The
    result is a valid prefix of the day, and the next assembly appends the rest
    rather than recomputing where anything sits.

    **`generated_at` is the newest block's completion, not this function's own
    clock.** A wall clock would make two assemblies of one set of blocks emit
    different bytes, which is the collision this shape exists to remove, put
    back on the one file a reader actually opens. The cost of the rule is that a
    rewrite adding no run - a deleted drawing, say - leaves the stamp where it
    was, so a browser already holding the day can draw a path that has since
    gone, until it reloads.

    An item an earlier block already carried is dropped from a later one, so the
    block that first published a story keeps it. The three passes that follow
    are `build_day`'s, in `build_day`'s order and for `build_day`'s reasons:
    group, then lead, then place. When `leads` is supplied, those precomputed
    leads are attached without re-running local lead selection.
    """
    frame = placement or PlacementConfig()
    prepared = prepare_day(
        fragments,
        taxonomy=taxonomy,
        placement=frame,
        same_story=same_story,
        group_identical_titles=group_identical_titles,
        same_story_window_hours=same_story_window_hours,
        earlier_days=earlier_days,
        title_vectors=title_vectors,
    )
    chosen_leads = (
        list(leads)
        if leads is not None
        else leading_stories(
            prepared.items,
            date=prepared.date,
            watchlist=watchlist or Watchlist(version=Watchlist.schema_version(), entities=[]),
            ui=ui or UiConfig(),
            placement=frame,
            now=prepared.generated_at,
            desk_names=prepared.desk_names,
        )
    )
    return build_assembled_day(
        prepared,
        retention_window_months=retention_window_months,
        leads=chosen_leads,
    )


def build_manifest(
    *,
    plan: RunPlan,
    day: DigestDay,
    previous: RunManifest | None,
    summaries: Sequence[Summary],
    models: Sequence[ModelUse],
    commit_sha: str,
    runner: str,
    started_at: str,
    completed_at: str,
    config_digests: Sequence[ConfigDigest],
    site_bytes: int,
    site_files: int,
    shards: int | None = None,
    inputs: PipelineInputs | None = None,
    note: str | None = None,
    item_health_rows: Sequence[ItemHealthRow] | None = None,
    decisions: Sequence[VisualDecision] | None = None,
    evaluation_enabled: bool | None = None,
    evaluation_sample_rate: float | None = None,
    evaluation_sampled: bool | None = None,
    scorer_version: str | None = None,
    rank_version: str | None = None,
    same_story_floor_applied: float | None = None,
) -> RunManifest:
    """What ran, against which model, at which commit - appended, never rewritten.

    Appended for a new execution and replaced for one that comes back, which is
    the rule `build_day` already applies to the day's own run list. A record is
    matched by `run_id`, because that is now the identity of the execution rather
    than a count of what was committed - so an assemble job re-run reads the same
    plan, computes the same id, and settles as one run instead of appending a
    phantom that planned nothing.

    The day is the surface that needs this most, because its items land on disk
    one write before this one does.

    `shards` is handed in rather than counted here, and it is the whole point of
    the cell: it is what the plan decided, so it can disagree with how many work
    jobs actually filed a row. Counted off those rows it would only ever equal
    them.

    The day's ordinal for this run is read off the day and never counted here.
    The day is assembled from the blocks its runs filed and it is what assigns
    every position, so a second count in this file could only ever be a way for
    the two files to disagree.
    """
    run_n = run_ordinal(day, plan.run_id)
    if item_health_rows is not None:
        succeeded = sum(1 for row in item_health_rows if row.outcome is ItemOutcome.OK)
        failed = sum(1 for row in item_health_rows if row.outcome is ItemOutcome.FAILED)
        skipped = 0
        planned = len(item_health_rows)
    else:
        succeeded = sum(1 for summary in summaries if summary.status is SummaryStatus.OK)
        skipped = sum(1 for summary in summaries if summary.status is SummaryStatus.SKIPPED)
        planned = max(len(plan.items), len(summaries))
        failed = planned - succeeded - skipped
    # A visual planner that never ran leaves no payloads, and a payload written
    # before the clock existed carries no number. Both are "nothing was measured",
    # which is null - not a zero that would read as "it took no time".
    timed = [
        decision.decision_ms for decision in (decisions or []) if decision.decision_ms is not None
    ]
    prefiltered = sum(1 for decision in (decisions or []) if not decision.asked_the_model)
    introduced = [item for item in day.items if item.introduced_by_run == run_n]
    legacy_statistics = (
        () if introduced and all(item.has_content_labels for item in introduced) else plan.verticals
    )
    record = RunRecord(
        run_id=plan.run_id,
        n=run_n,
        started_at=started_at,
        completed_at=completed_at,
        status=RunStatus.COMPLETED if not day.partial else RunStatus.PARTIAL,
        commit_sha=commit_sha,
        runner=runner,
        source_list_stale=plan.stale,
        models=list(models),
        shards=shards,
        items_planned=planned,
        items_succeeded=succeeded,
        items_failed=failed,
        items_skipped=skipped,
        items_decided=len(decisions or []),
        items_prefiltered=prefiltered,
        charts_drafted=sum(1 for decision in (decisions or []) if decision.drafted_chart),
        chart_evidence=published_chart_evidence(
            [item for item in day.items if run_that_wrote(item) == run_n], decisions or []
        ),
        decision_ms=sum(timed) if timed else None,
        verticals=[
            VerticalCount(
                id=vertical.id,
                planned=vertical.planned,
                published=sum(
                    1
                    for item in introduced
                    if item.vertical == vertical.id
                ),
                below_feed_floor=vertical.below_feed_floor,
                eligible_feeds=vertical.eligible_feeds,
                feed_floor=vertical.feed_floor,
            )
            for vertical in legacy_statistics
        ],
        inputs=inputs,
        site_bytes=site_bytes,
        site_files=site_files,
        evaluation_enabled=evaluation_enabled,
        evaluation_sample_rate=evaluation_sample_rate,
        evaluation_sampled=evaluation_sampled,
        scorer_version=scorer_version,
        rank_version=rank_version,
        same_story_floor_applied=same_story_floor_applied,
        config_digests=list(config_digests),
        note=note,
    )
    # A fragment can finish before one that publishes first. Rejoin by run ID
    # before replacing an ordinal so the rebuild retains the other run's record.
    ordinals = {ref.run_id: ref.n for ref in day.runs}
    runs = []
    for held in previous.runs if previous else ():
        ordinal = ordinals.get(held.run_id, held.n)
        if ordinal != held.n:
            held = held.model_copy(update={"n": ordinal})
        runs.append(record if ordinal == run_n else held)
    if all(run.n != run_n for run in runs):
        runs.append(record)
    return RunManifest(version=RunManifest.schema_version(), date=plan.date, runs=runs)


def run_that_wrote(item: DigestItem) -> int:
    """Which run wrote the words this item now carries.

    The run manifest names the model per run, so this is the join anyone asking
    "which model wrote this summary" has to make. An item no run has revised was
    written by the run that introduced it. A revised one names its own run,
    because the alternative is a join that answers with the wrong run rather
    than with nothing.
    """
    return item.updated_by_run or item.introduced_by_run


def low_confidence(day: DigestDay) -> int:
    return sum(1 for item in day.items if item.band is ConfidenceBand.LOW)


def site_size(root: Path) -> tuple[int, int]:
    """Source digest bytes and files from the producer's named inventory."""
    inventory = publication.read_inventory(root.parent)
    entries = [
        entry
        for entry in inventory.entries
        if entry.root == "public" and entry.path.startswith(f"{root.name}/")
    ]
    return (sum(entry.bytes for entry in entries), len(entries))

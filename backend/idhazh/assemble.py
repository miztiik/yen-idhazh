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
from collections.abc import Container, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Final, Literal

from idhazh import atomic_write, ledger, publication
from idhazh.chart_evidence import published_chart_evidence
from idhazh.choose_searchable_text import text_for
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
from idhazh.contracts.item_health import ItemHealthRow, ItemOutcome
from idhazh.contracts.knobs.placement import PlacementConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_manifest import (
    ConfigDigest,
    ModelUse,
    RunManifest,
    RunRecord,
    RunStatus,
)
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.search_index import SearchIndex, SearchIndexEntry
from idhazh.contracts.source_form import SourceForm
from idhazh.contracts.sources import Sources
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.taxonomy import Taxonomy
from idhazh.contracts.vertical_plan import VerticalPlan
from idhazh.contracts.visual_decision import VisualDecision, VisualKind
from idhazh.embed import Embedder
from idhazh.pack_vectors import (
    DIMENSIONS,
    DTYPE,
    EMBEDDER_ID,
    VECTOR_SCALE,
    to_base64,
    vector_bytes,
)
from idhazh.placement import DeskBounds, desk_bounds, place, secondary_desk_of
from idhazh.rank import desk_of, desks_below_floor
from idhazh.run_optional_step import OptionalStep

LOG: Final = logging.getLogger("idhazh")

PUBLIC_ROOT: Final = Path("frontend/public/digest")
INDEX_ROOT: Final = Path("frontend/public/assist/index")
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
    the planner's score and the clock behind `published_at` still exist by now.
    Without it both publish as null, which reads as unknown. The plan row
    carries no carriage count, watchlist or front-page fact, so `carried_by`,
    `watchlist_hit` and `on_front_page` publish as null.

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

    Returns `None` rather than raising when the encoder is missing or fails, for
    any cause. A day that cannot be searched on a device is a day that still
    publishes; the search surface is secondary by construction and removing it
    must never cost a reader a single summary. A failure is recorded once, with
    the versions of what the call uses (`run_optional_step`).

    What the encoder answers is checked here, outside that edge, and the check
    still fails: a vector of another width, or another count than the texts it
    was given, means the model changed under a committed format, and a quiet
    `None` would hide it.

    An item the encoder cannot read is skipped rather than embedded, and the
    reason goes to the log the run keeps (section 1b). `vectors` is keyed by
    item id, so a skipped item is simply absent - the reader-side decoder
    already handles a day where not every item has one.
    """
    if not items or not embedder.available:
        return None
    windows: list[list[DigestItem]] = []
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
        windows.append(window)
    step = OptionalStep("search-vectors", distributions=("onnxruntime", "tokenizers", "numpy"))
    answers = step.attempt(lambda: _encode_windows(embedder, windows), otherwise=None)
    if answers is None:
        return None
    vectors: dict[str, str] = {}
    for window, window_vectors in zip(windows, answers, strict=True):
        for item, vector in zip(window, window_vectors, strict=True):
            vectors[item.item_id] = to_base64(vector)
    return DigestEmbeddings(
        model_id=EMBEDDER_ID, dimensions=DIMENSIONS, dtype=DTYPE, vectors=vectors
    )


def _encode_windows(
    embedder: Embedder, windows: Sequence[Sequence[DigestItem]]
) -> list[list[list[float]]]:
    embedder.load()
    return [embedder.encode([text_for(item) for item in window]) for window in windows]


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
    """Fragments merged and placed, ready for TypeScript clustering and lead selection."""

    date: str
    generated_at: str
    ordered_fragments: tuple[DigestRunFragment, ...]
    items: tuple[DigestItem, ...]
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
) -> PreparedDay:
    """Merge fragments and apply desk placement once."""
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
    placement: PlacementConfig | None = None,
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
    block that first published a story keeps it. Placement orders what each run
    added and never moves an item across two blocks, so `introduced_by_run`
    never decreases down the list - which is what `DigestDay` refuses a payload
    for, and what stops a story moving under a reader who already read it. Story
    clustering and Top-stories lead selection run in the owned TypeScript
    services; when `leads` is supplied, those precomputed leads are attached.
    """
    prepared = prepare_day(
        fragments,
        taxonomy=taxonomy,
        placement=placement or PlacementConfig(),
    )
    return build_assembled_day(
        prepared,
        retention_window_months=retention_window_months,
        leads=list(leads) if leads is not None else [],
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
    the rule the day's own run list follows. A record is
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
    record = RunRecord(
        run_id=plan.run_id,
        n=run_n,
        started_at=started_at,
        completed_at=completed_at,
        status=RunStatus.COMPLETED if not day.partial else RunStatus.PARTIAL,
        commit_sha=commit_sha,
        runner=runner,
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

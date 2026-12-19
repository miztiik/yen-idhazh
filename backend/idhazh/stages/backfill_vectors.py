"""Re-encode every closed day whose vectors are not the set its items earned.

One stage, one module. `idhazh.cli` chooses which stage runs and holds no stage
body of its own (CLAUDE.md section 1a, "A router is the sharpest case").
"""

from __future__ import annotations

from collections.abc import Collection
from pathlib import Path

from idhazh import (
    assemble,
    atomic_write,
    publication,
)
from idhazh.ask_search_encoder import SearchEncoderClient, SearchEncoderError
from idhazh.choose_searchable_text import is_readable, text_for
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.pack_vectors import DIMENSIONS, DTYPE, EMBEDDER_ID
from idhazh.stages.common import LOG, canonical_dates, published_days_on_dates


def is_closed(date: str, *, today: str) -> bool:
    """True when no scheduled run will append to this day again.

    The current UTC day is the one exclusion and this is why: the pipeline
    appends to it several times an hour, and a day payload is one JSON file
    with no union merge. Two producers writing it at once do not interleave -
    one of them wins whole, and the other one's run is gone.
    """
    return date < today


def earns_a_vector(day: DigestDay, assist: AssistConfig) -> set[str]:
    """The item ids this day should carry a vector for, and no others.

    Not every item earns one. An item written in a script the encoder's
    vocabulary does not hold gets a well-formed vector about its characters
    rather than its story, which no query a reader types will ever retrieve, so
    `assist.min_readable_letter_share` excludes it. The count to compare a day
    against is therefore this set and not `len(day.items)`.
    """
    return {
        item.item_id
        for item in day.items
        if is_readable(text_for(item), assist.min_readable_letter_share)
    }


def needs_backfill(day: DigestDay, assist: AssistConfig) -> bool:
    """Whether this day's vectors are not exactly the set its items earned.

    Short and surplus are one question. A day is short where a run never
    encoded an item, and it is surplus where it carries a vector for an item
    that no longer earns one - and either way the block is not what this
    encoder would write today. A day that already matches answers `False`,
    which is what makes the command safe to dispatch twice.
    """
    block = day.embeddings
    if block is None:
        return bool(earns_a_vector(day, assist))
    if (block.model_id, block.dimensions, block.dtype) != (EMBEDDER_ID, DIMENSIONS, DTYPE):
        return True
    return set(block.vectors) != earns_a_vector(day, assist)


def stage_backfill_vectors(
    *,
    root: Path,
    index_root: Path,
    today: str,
    dates: Collection[str],
    encoder: SearchEncoderClient,
    assist: AssistConfig,
) -> int:
    """Re-encode wrong vectors only on caller-named closed days.

    A complete block is left untouched even if its vectors predate the current
    writer. A wrong block is replaced whole, and each changed month's search
    index is rebuilt. Unlike digest assembly this command requires the encoder
    even if the named days ultimately need no repair.
    """
    selected = canonical_dates(dates)
    current = canonical_dates([today])[0]
    future = [day for day in selected if day > current]
    if future:
        raise ValueError(f"backfill day is after today: {future[0]} > {today}")
    if not selected:
        LOG.info("backfill complete days_rewritten=0")
        return 0
    try:
        encoder.require_binding()
    except SearchEncoderError as error:
        LOG.error("%s", error)
        return 1

    publication.read_inventory(root.parent)
    repaired = 0
    months: set[str] = set()
    for path in published_days_on_dates(root, selected):
        day = DigestDay.from_json(path.read_text(encoding="utf-8"))
        if not is_closed(day.date, today=today):
            LOG.info("skipped date=%s reason=open items=%s", day.date, len(day.items))
            continue
        earned = earns_a_vector(day, assist)
        if not needs_backfill(day, assist):
            LOG.info("skipped date=%s reason=complete vectors=%s", day.date, len(earned))
            continue

        before = len(day.embeddings.vectors) if day.embeddings else 0
        try:
            fresh = assemble.build_embeddings(day.items, encoder, assist)
        except SearchEncoderError as error:
            LOG.error("date=%s: %s", day.date, error)
            return 1
        if fresh is None or set(fresh.vectors) != earned:
            LOG.error(
                "date=%s the encoder answered for %s of the %s items that earned a vector",
                day.date,
                0 if fresh is None else len(fresh.vectors),
                len(earned),
            )
            return 1
        repaired_day = day.model_copy(
            update={"version": DigestDay.schema_version(), "embeddings": fresh}
        )
        atomic_write.write_atomic(path, repaired_day.to_json())
        publication.record_day(root.parent, repaired_day)
        repaired += 1
        months.add(assemble.month_of(day.date))
        LOG.info(
            "backfilled date=%s items=%s earned=%s vectors_before=%s vectors_after=%s",
            day.date,
            len(day.items),
            len(earned),
            before,
            len(fresh.vectors),
        )

    for month in sorted(months):
        index = assemble.rebuild_search_index(
            digest_root=root, index_root=index_root, month=month
        )
        publication.record_month(root.parent, month)
        LOG.info(
            "rebuilt search index month=%s entries=%s vectors=%s",
            month,
            len(index.entries),
            index.vector_bytes // index.dimensions,
        )

    LOG.info("backfill complete days_rewritten=%s", repaired)
    return 0

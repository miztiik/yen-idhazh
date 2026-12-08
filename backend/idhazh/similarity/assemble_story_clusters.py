"""What accepted inputs may the owned cluster service settle for this assembly?"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Protocol

from idhazh import ledger
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.digest_day import DigestItem
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.seen import PublishedRow
from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice, CandidateClusterIds
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger.ledger_files import LedgerReadStatus
from idhazh.ledger.persist import rows_for_model
from idhazh.similarity.group_story_window import EarlierDay, StoryClusterSummary
from idhazh.telemetry.publish.story_clusters import read_accepted


@dataclass(frozen=True, slots=True)
class ClusteredStories:
    groups: tuple[StoryClusterSummary, ...]
    candidate: CandidateClusterIds


@dataclass(frozen=True, slots=True)
class AssemblyStoryBase:
    revision: str
    date: date
    cutoff: datetime
    previous: StoryClustersRow | None
    prior_keys: frozenset[str]
    may_settle: bool

    @property
    def active(self) -> AcceptedActiveSlice:
        if self.previous is not None:
            return self.previous.active
        return AcceptedActiveSlice(cutoff=self.cutoff, clusters=())


class StoryClustering(Protocol):
    """The job owns the implementation; Assembly does not load an encoder."""

    @property
    def window_hours(self) -> float: ...
    @property
    def floor(self) -> float: ...
    @property
    def recipe_sha256(self) -> str: ...
    @property
    def max_lifecycle_entries(self) -> int: ...
    def cluster(
        self,
        base: AssemblyStoryBase,
        source_delivery: str,
        items: Sequence[DigestItem],
        earlier: Sequence[EarlierDay],
        completed_ids: frozenset[str],
        *,
        deadline: float | None,
    ) -> ClusteredStories: ...


@dataclass(frozen=True, slots=True)
class AssemblyClustering:
    service: StoryClustering
    base: AssemblyStoryBase
    deadline: float | None = None


def _published_keys(state: Path, through: date, days: int) -> frozenset[str]:
    if days < 1:
        raise ValueError("Story admissions require a finite published-ledger window")
    wanted = [(through - timedelta(days=offset)).isoformat() for offset in range(days + 1)]
    status = LedgerReadStatus()
    packed = ledger.load_stored_days(
        state, LedgerName.PUBLISHED, wanted, model=PublishedRow, read_status=status,
        packed_only=True,
    )
    if not status.complete:
        raise ValueError("Story admissions require complete compact published evidence")
    keys = {row.url_key for row in rows_for_model(packed, model=PublishedRow)}
    for day in wanted:
        paths = [
            held.path for held in ledger.read_registered_day_files(state, LedgerName.PUBLISHED, day)
        ]
        raw = ledger.load_registered_stored(paths, ledger=LedgerName.PUBLISHED, model=PublishedRow)
        keys.update(row.url_key for row in rows_for_model(raw, model=PublishedRow))
    return frozenset(keys)


def read_story_base(
    state: Path,
    *,
    config_dir: Path,
    revision: str,
    day: str,
    published_days: int,
    now: datetime,
    prepared_cutoff: datetime | None = None,
    publish: bool = True,
) -> AssemblyStoryBase:
    """Snapshot named accepted evidence before any incoming artifact is overlaid."""
    target = date.fromisoformat(day)
    if now.utcoffset() != timedelta(0) or target > now.date():
        raise ValueError("Assembly requires a trusted UTC clock at or after its edition date")
    if prepared_cutoff is not None and (
        prepared_cutoff.date() != target or prepared_cutoff > now
    ):
        raise ValueError("Prepared story cutoff is outside its trusted edition")
    requested = prepared_cutoff or now
    if publish and requested.date() == target:
        latest = read_accepted(state, now.date(), config_dir=config_dir)
        if latest is None or latest.active.cutoff.date() <= target:
            cutoff = max(requested, latest.active.cutoff) if latest is not None else requested
            prior = _published_keys(state, target, published_days)
            return AssemblyStoryBase(revision, target, cutoff, latest, prior, True)
    # Backfill and check-only can project historic coverage, but do not touch
    # the live clock or write a row that could later become accepted state.
    cutoff = min(requested, datetime.combine(target, time.max, tzinfo=UTC))
    return AssemblyStoryBase(revision, target, cutoff, None, frozenset(), False)


def admitted_report_keys(
    base: AssemblyStoryBase,
    items: Sequence[DigestItem],
    *,
    completed_ids: frozenset[str],
) -> frozenset[str]:
    """Deduplicate only newly completed canonical reports, never old placements."""
    if not base.may_settle:
        return frozenset()
    active_keys = {
        key.canonical_key for cluster in base.active.clusters for key in cluster.keys
    }
    return frozenset(
        derive_url_key(item.source_url) for item in items if item.item_id in completed_ids
    ).difference(base.prior_keys, active_keys)

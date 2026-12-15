"""How are derived digest outputs rebuilt from fresh data and completed incoming artifacts?"""

from __future__ import annotations

import dataclasses
import hashlib
import json
import re
import shutil
from collections.abc import Callable, Mapping
from datetime import UTC, datetime, timedelta
from datetime import date as date_type
from pathlib import Path
from uuid import uuid4

from idhazh import assemble, completed_writes, config, ledger, month_partition
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.file_envelope import Period, WriterIdentity
from idhazh.contracts.knobs.collect import UNBOUNDED_WINDOW
from idhazh.contracts.knobs.gardener import CompactionPolicy
from idhazh.contracts.knobs.windows import months_a_window_can_touch
from idhazh.contracts.ledger_index import CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import Grain, LedgersConfig
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_manifest import RunManifest
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger import paths, staging
from idhazh.ledger.persist import rows_for_model
from idhazh.path_classes import DERIVED
from idhazh.stages.assemble import StoryDayContext, StoryDayPreparer
from utilities import publication_evidence
from utilities.publication_git import INVOCATION_DEADLINE, Repository
from utilities.publication_inputs import ledger_window, materialize
from utilities.publication_request import (
    IntegrityError,
    PublicationRequest,
    Write,
    contains,
    safe_file,
)

INVENTORY = "frontend/public/publication.json"


def accepted_days(through: date_type, *, config_dir: Path) -> tuple[str, ...]:
    """Name the retained UTC dates, oldest first, from onboarding and yearly retention."""
    registry = LedgersConfig.from_json((config_dir / "ledgers.json").read_text(encoding="utf-8"))
    family = next((entry for entry in registry.families if entry.name == "story-clusters"), None)
    member = next(
        (
            item
            for item in (family.ledgers if family is not None else ())
            if item.name is LedgerName.STORY_CLUSTERS
        ),
        None,
    )
    if family is None or member is None or member.grain is not Grain.RAW_AND_COMPACT:
        raise ValueError("story-clusters is missing from config/ledgers.json")
    policy = CompactionPolicy.model_validate_json(
        (config_dir / "gardener" / "compact-story-clusters.json").read_text(encoding="utf-8")
    )
    if (
        policy.ledger is not LedgerName.STORY_CLUSTERS
        or not policy.yearly_prune_enable
        or policy.yearly_keep_months is None
    ):
        raise ValueError("story-clusters: accepted evidence requires finite yearly retention")
    oldest_month = month_partition.oldest_month_kept(through, policy.yearly_keep_months + 1)
    floor_year = max(1, int(oldest_month[:4]))
    first = max(family.onboarded, date_type(floor_year, 1, 1))
    if first > through:
        return ()
    return tuple(
        (first + timedelta(days=offset)).isoformat()
        for offset in range((through - first).days + 1)
    )


def require_selected_candidate(
    git: Repository,
    base: str,
    plan: RunPlan,
    active: PublicationRequest,
    *,
    settings: config.Settings,
    scratch: Path,
) -> None:
    """Check the completed selected fragment against the exact base on either path."""
    fragment_path = assemble.fragment_path(Path("state"), date=plan.date, run_id=plan.run_id)
    relative = fragment_path.as_posix()
    write = active.writes.get(relative)
    if write is None or not write.immutable:
        raise IntegrityError("selected candidate has no immutable completed fragment", (relative,))
    completed = safe_file(git.repo, relative, exists=True).read_bytes()
    if hashlib.sha256(completed).hexdigest() != write.sha256:
        raise IntegrityError("selected fragment differs from its completed bytes", (relative,))
    fragment = DigestRunFragment.model_validate_json(completed)
    if (
        fragment.run_id != plan.run_id or fragment.date != plan.date
        or fragment.items_planned != len(plan.items)
    ):
        raise IntegrityError("selected fragment does not account for its plan", (relative,))
    planned = {item.item_id: item for item in plan.items}
    pending: dict[str, str] = {}
    for row in fragment.items:
        item = planned.get(row.item_id)
        if (
            item is None or not row.has_content_labels or row.source_url != item.canonical_url
            or row.source_id != item.source_id or row.rank_score != item.rank_score
        ):
            raise IntegrityError("selected fragment contains a different planned item", (relative,))
        pending[item.item_id] = item.url_key
    held = git.entry(base, relative)
    if held is not None and (
        held.mode != "100644" or git.blob(held.oid, fetches=True) != completed
    ):
        raise IntegrityError("existing selected fragment has different bytes", (relative,))

    day = f"frontend/public/digest/{plan.date.replace('-', '/')}"
    digest_file, manifest_file = f"{day}/digest.json", f"{day}/run.json"
    materialize(git, base, (digest_file, manifest_file), scratch)
    edition_path, manifest_path = scratch / digest_file, scratch / manifest_file
    if edition_path.is_file() != manifest_path.is_file():
        raise IntegrityError("selected candidate has an incomplete base edition")
    remaining = pending
    if not edition_path.is_file():
        if held is not None:
            raise IntegrityError("retained selected fragment has no base edition")
    else:
        edition = DigestDay.read(edition_path)
        manifest = RunManifest.read(manifest_path)
        if edition.date != plan.date or manifest.date != plan.date:
            raise IntegrityError("selected candidate has a different base edition date")
        own = next((run for run in edition.runs if run.run_id == plan.run_id), None)
        if own is not None and held is not None:
            expected = {item.item_id: item.source_url for item in fragment.items}
            accepted = {
                item.item_id: item.source_url for item in edition.items
                if item.introduced_by_run == own.n
            }
            present = {item.item_id: item.source_url for item in edition.items}
            if accepted.items() <= expected.items() <= present.items():
                return
            raise IntegrityError("retained fragment differs from accepted edition membership")
        if own is not None:
            raise IntegrityError("selected candidate run has no retained fragment")
        if held is not None:
            raise IntegrityError("retained selected fragment has no accepted edition run")
        present_ids = {item.item_id for item in edition.items}
        remaining = {item_id: key for item_id, key in pending.items() if item_id not in present_ids}
        if len(edition.items) + len(remaining) > settings.app.run.safety_ceiling_per_day:
            raise IntegrityError("selected candidate exceeds the day's work ceiling")
    if not remaining:
        return
    window = settings.app.collect.published_window_days
    if window == UNBOUNDED_WINDOW:
        evidence = tuple(
            name for name in resolved_inputs(git, base, date=plan.date, settings=settings)
            if name.startswith(("state/raw/published/", "state/compact/published/"))
        )
    else:
        evidence = ledger_window(LedgerName.PUBLISHED, through=plan.date, days=window + 1)
    materialize(git, base, evidence, scratch)
    published = ledger.load_published(scratch / "state", today=plan.date, within_days=window)
    if not set(remaining.values()).isdisjoint(published):
        raise IntegrityError("selected candidate contains an already published address")


def _band_input_days(settings: config.Settings) -> int:
    widest = max(settings.appearance.console.window_presets)
    return max(2 * widest, months_a_window_can_touch(widest) * 31)


def _input_window(which: LedgerName, settings: config.Settings) -> int:
    window = max(
        settings.app.console.max_window_days,
        settings.appearance.console.max_window_days,
        _band_input_days(settings),
        settings.app.collect.reliability_window_days,
    )
    if which is LedgerName.SEEN:
        return max(window, settings.app.collect.seen_window_days + 1)
    if which is LedgerName.PUBLISHED:
        return max(window, settings.app.collect.published_window_days + 1)
    return window


_CLUSTER_RECIPE_PATTERN = re.compile(r"^config/cluster-stories/presets/[a-z0-9-]+\.json$")


def _cluster_window_hours(config_dir: Path) -> float:
    """Read the active story-clustering lookback window from its committed recipe."""
    pointer_raw = json.loads(
        (config_dir / "cluster-stories" / "settings.json").read_text(encoding="utf-8")
    )
    recipe_file = pointer_raw.get("recipe_file") if isinstance(pointer_raw, dict) else None
    if not isinstance(recipe_file, str) or not _CLUSTER_RECIPE_PATTERN.fullmatch(recipe_file):
        raise ValueError("config/cluster-stories/settings.json must declare a valid recipe_file")
    recipe_raw = json.loads(
        (config_dir / recipe_file.removeprefix("config/")).read_text(encoding="utf-8")
    )
    window = recipe_raw.get("window_hours") if isinstance(recipe_raw, dict) else None
    if isinstance(window, bool) or not isinstance(window, (int, float)) or window < 0:
        raise ValueError(f"{recipe_file} must declare a non-negative window_hours")
    return float(window)


def input_paths(
    *, date: str, settings: config.Settings, story_window_hours: float | None = None,
) -> tuple[str, ...]:
    """A configured period window plus named records, indexes and current-month days."""
    through = date_type.fromisoformat(date)
    asked: set[str] = {
        INVENTORY,
        f"frontend/public/digest/{date[:7].replace('-', '/')}",
    }
    for which in staging.REGISTRY:
        if paths.entry(which).grain is Grain.RAW_AND_COMPACT:
            asked.update(ledger_window(which, through=date, days=_input_window(which, settings)))
    # Search-index rebuilding opens only this month; story clustering reads an earlier
    # configured day window. Days and manifests are concrete inputs, not the archive.
    window = (
        _cluster_window_hours(settings.config_dir)
        if story_window_hours is None else story_window_hours
    )
    earlier = max(31, int(window // 24) + 1)
    for offset in range(earlier):
        stamp = (through - timedelta(days=offset)).isoformat().replace("-", "/")
        asked.add(f"frontend/public/digest/{stamp}")
        asked.add(f"state/digest-fragments/{stamp}")
        asked.add(f"state/day-metrics/{stamp[:7]}")
    # Retired month mirrors no longer supply the band during regeneration.
    # Materialize its native manifest/state records, not historical day payloads.
    for offset in range(_band_input_days(settings)):
        stamp = (through - timedelta(days=offset)).isoformat().replace("-", "/")
        asked.add(f"frontend/public/digest/{stamp}/run.json")
        asked.add(f"state/day-metrics/{stamp}.json")
    for path in DERIVED:
        rendered = path.format(day_dir=f"frontend/public/digest/{date.replace('-', '/')}")
        # The files inside these derived roots are named by the fresh inventory,
        # below. A root here must never expand into all historical month shards.
        if Path(rendered).suffix:
            asked.add(rendered)
    return tuple(sorted(asked))


def resolved_inputs(
    git: Repository, tree: str, *, date: str, settings: config.Settings,
    story_window_hours: float | None = None,
) -> tuple[str, ...]:
    """Resolve permanent heads and recorded-day windows from three named indexes."""
    asked = set(input_paths(date=date, settings=settings, story_window_hours=story_window_hours))
    count = max(
        settings.app.console.max_window_days,
        settings.appearance.console.max_window_days,
        _band_input_days(settings),
        settings.app.collect.reliability_window_days,
        ledger.HEALTH_WINDOW_DAYS,
    )
    through = max(date_type.fromisoformat(date), datetime.now(UTC).date())
    if story_window_hours is not None:
        retained = accepted_days(through, config_dir=settings.config_dir)
        asked.update(
            ledger_window(
                LedgerName.STORY_CLUSTERS, through=through.isoformat(), days=len(retained)
            )
        )
    cutoff = through - timedelta(days=count - 1)
    permanent = (LedgerName.FEED_RETIREMENTS, LedgerName.VISUAL_PRUNES)
    unbounded_published = settings.app.collect.published_window_days == UNBOUNDED_WINDOW
    if unbounded_published:
        # This existing configuration guarantees that no ledger row predates this year.
        first = date_type(int(config._gardener_config(git.repo / "config").first_ledger_year), 1, 1)
        if first > through:
            raise IntegrityError("configured first ledger year is after the input day")
        asked.update(
            ledger_window(
                LedgerName.PUBLISHED, through=through.isoformat(), days=(through - first).days + 1
            )
        )
    published = settings.ledgers.data_explorer_ledgers
    promised: set[tuple[str, str]] = set()
    for which in dict.fromkeys(
        (
            *permanent,
            LedgerName.FEED_HEALTH,
            LedgerName.ITEM_HEALTH,
            LedgerName.PUBLISHED,
            *published,
        )
    ):
        asked.update(
            ledger_window(which, through=through.isoformat(), days=(through - cutoff).days + 1)
        )
        days: set[str] = set()
        newest: date_type | None = None
        compact_root = paths.compact_folder(Path("state"), which).as_posix()
        has_compact_tree = git.entry(tree, compact_root) is not None
        for period in Period:
            index_path = paths.compact_index_path(Path("state"), which, period).as_posix()
            entry = git.entry(tree, index_path)
            if entry is None:
                if has_compact_tree:
                    raise IntegrityError("required compact index is absent", (index_path,))
                continue
            git.parents_safe(tree, index_path)
            if entry.mode != "100644":
                raise IntegrityError("required index is not a plain data file", (index_path,))
            index = CompactIndex.model_validate_json(git.blob(entry.oid, fetches=True))
            if index.ledger != which or index.period != period:
                raise IntegrityError(
                    "required index declares another ledger or period", (index_path,)
                )
            for row in index.entries:
                covered_days = (
                    [row.covers]
                    if period is Period.DAILY
                    else ledger.month_days(row.covers)
                    if period is Period.MONTHLY
                    else ledger.month_days(f"{row.covers}-12")
                )
                last_day = date_type.fromisoformat(covered_days[-1])
                newest = max(newest, last_day) if newest is not None else last_day
                if row.state is not EntryState.PACKED:
                    continue
                compact = paths.compact_path(Path("state"), which, period, row.covers)
                pair = tuple(
                    compact.with_suffix(suffix).as_posix() for suffix in (".json", ".parquet")
                )
                promised.add((pair[0], pair[1]))
                if which in permanent or (which is LedgerName.PUBLISHED and unbounded_published):
                    asked.update(pair)
                if period is Period.DAILY:
                    days.add(row.covers)
                else:
                    months = (
                        [row.covers]
                        if period is Period.MONTHLY
                        else [f"{row.covers}-{month:02d}" for month in range(1, 13)]
                    )
                    for month in months:
                        days.update(ledger.month_days(month))
        for recorded_day in sorted(days)[-count:]:
            asked.update(ledger_window(which, through=recorded_day, days=1))
        if which in published and newest is not None:
            build_window = settings.appearance.console.max_window_days
            asked.update(ledger_window(which, through=newest.isoformat(), days=build_window))
            asked.update(
                ledger_window(
                    which,
                    through=(newest + timedelta(days=build_window)).isoformat(),
                    days=build_window,
                )
            )
    for pair in promised:
        if any(path in asked for path in pair) and not any(
            git.entry(tree, path) is not None for path in pair
        ):
            raise IntegrityError("required packed input is absent from its source tree", pair)
    return tuple(sorted(asked))


def count_scope(date: str) -> str:
    """Only this assemble day's newly completed count corrections may be added."""
    return f"{staging.staged_path(LedgerName.RUN_SHARDS)}/{date.replace('-', '/')}"


def story_clusters_scope(date: str) -> str:
    return f"{staging.staged_path(LedgerName.STORY_CLUSTERS)}/{date.replace('-', '/')}"


def top_stories_scope(date: str) -> str:
    return (
        f"{staging.staged_path(LedgerName.TOP_STORIES_SELECTED_TOP_STORIES)}/"
        f"{date.replace('-', '/')}"
    )


def selection_run_scope(date: str) -> str:
    return (
        f"{staging.staged_path(LedgerName.TOP_STORIES_SELECTION_RUNS)}/"
        f"{date.replace('-', '/')}"
    )


def materialize_story_base(
    git: Repository,
    tree: str,
    *,
    date: str,
    now: datetime,
    settings: config.Settings,
    window_hours: float,
    target: Path,
    publish: bool,
) -> None:
    """Materialize only committed Git-base digests and ledgers for TypeScript story assembly."""
    target.mkdir(parents=True, exist_ok=True)
    through = date_type.fromisoformat(date)
    reach = max(1, int(window_hours // 24) + 2) if window_hours > 0 else 0
    wanted: list[str] = [
        "frontend/public/digest/"
        f"{(through - timedelta(days=offset)).isoformat().replace('-', '/')}/digest.json"
        for offset in range(1, reach + 1)
    ]
    if publish and date <= now.date().isoformat():
        retained = accepted_days(now.date(), config_dir=settings.config_dir)
        wanted.extend(
            ledger_window(
                LedgerName.STORY_CLUSTERS,
                through=now.date().isoformat(),
                days=len(retained),
            )
        )
        window = settings.app.collect.published_window_days
        if window == UNBOUNDED_WINDOW:
            wanted.extend(
                name
                for name in resolved_inputs(git, tree, date=date, settings=settings)
                if name.startswith(("state/raw/published/", "state/compact/published/"))
            )
        else:
            wanted.extend(ledger_window(LedgerName.PUBLISHED, through=date, days=window + 1))
    if wanted:
        materialize(git, tree, tuple(dict.fromkeys(wanted)), target)


def clusters_candidate(
    root: Path, date: str, identity: WriterIdentity, hashes: Mapping[str, str],
    *, base: str, delivery: str, service: StoryDayPreparer | None,
) -> tuple[str, StoryClustersRow] | None:
    """Admit only the observation sealed with this digest, base, writer and recipe."""
    scope = story_clusters_scope(date)
    prefix = staging.staged_path(LedgerName.STORY_CLUSTERS)
    named = tuple(path for path in hashes if contains(prefix, path))
    if not named:
        return None
    if len(named) != 1:
        raise IntegrityError("expected one story-clusters observation per candidate", named)
    (path,) = named
    if Path(path).parent.as_posix() != scope:
        raise IntegrityError("story-clusters observation is not in this candidate's day", (path,))
    publication_evidence.identified(root, identity, {path: hashes[path]})
    stored = ledger.load_registered_stored(
        [safe_file(root, path, exists=True)], ledger=LedgerName.STORY_CLUSTERS,
        model=StoryClustersRow,
    )
    if len(stored) != 1 or stored[0].day != date:
        raise IntegrityError(
            "story-clusters observation does not hold one row for this day", (path,)
        )
    (row,) = rows_for_model(stored, model=StoryClustersRow)
    digest = f"frontend/public/digest/{date.replace('-', '/')}/digest.json"
    candidate = DigestDay.read(safe_file(root, digest, exists=True))
    if (
        row.date != date or row.assembly_git_sha != identity.git_sha
        or row.digest_sha256 != hashes.get(digest)
        or row.accepted_base != base
        or service is None
        or row.recipe_sha256 != service.recipe_sha256
        or row.digest_revision != candidate.runs[-1].n
        or row.source_delivery != delivery
        or not any(run.run_id == row.source_delivery for run in candidate.runs)
    ):
        raise IntegrityError("story-clusters observation does not name this candidate", (path,))
    return path, row


def top_stories_candidate(
    root: Path, date: str, identity: WriterIdentity, hashes: Mapping[str, str]
) -> str | None:
    """A replaceable Top stories observation can only attest to this candidate's own digest."""
    scope = top_stories_scope(date)
    prefix = staging.staged_path(LedgerName.TOP_STORIES_SELECTED_TOP_STORIES)
    named = tuple(path for path in hashes if contains(prefix, path))
    if not named:
        return None
    if len(named) != 1:
        raise IntegrityError("expected one top stories observation per candidate", named)
    (path,) = named
    if Path(path).parent.as_posix() != scope:
        raise IntegrityError("top stories observation is not in this candidate's day", (path,))
    publication_evidence.identified(root, identity, {path: hashes[path]})
    stored = ledger.load_registered_stored(
        [safe_file(root, path, exists=True)],
        ledger=LedgerName.TOP_STORIES_SELECTED_TOP_STORIES,
        model=SelectedTopStoryRow,
    )
    if not stored or any(entry.day != date for entry in stored):
        raise IntegrityError(
            "top stories observation does not hold rows for this day", (path,)
        )
    rows = rows_for_model(stored, model=SelectedTopStoryRow)
    digest = f"frontend/public/digest/{date.replace('-', '/')}/digest.json"
    expected_digest = hashes.get(digest)
    positions = [row.position for row in rows]
    if positions != list(range(1, len(rows) + 1)):
        raise IntegrityError("top stories observation positions are not sequential", (path,))
    if any(
        row.date != date
        or row.run_id != identity.run_id
        or row.assembly_git_sha != identity.git_sha
        or row.digest_sha256 != expected_digest
        or row.leads_selected != len(rows)
        for row in rows
    ):
        raise IntegrityError(
            "top stories observation does not name this digest candidate", (path,)
        )
    return path


def selection_run_candidate(
    root: Path, date: str, identity: WriterIdentity, hashes: Mapping[str, str]
) -> str | None:
    """A replaceable Top stories run observation can only attest to this candidate's own digest."""
    scope = selection_run_scope(date)
    prefix = staging.staged_path(LedgerName.TOP_STORIES_SELECTION_RUNS)
    named = tuple(path for path in hashes if contains(prefix, path))
    if not named:
        return None
    if len(named) != 1:
        raise IntegrityError("expected one top stories run observation per candidate", named)
    (path,) = named
    if Path(path).parent.as_posix() != scope:
        raise IntegrityError(
            "top stories run observation is not in this candidate's day", (path,)
        )
    publication_evidence.identified(root, identity, {path: hashes[path]})
    stored = ledger.load_registered_stored(
        [safe_file(root, path, exists=True)],
        ledger=LedgerName.TOP_STORIES_SELECTION_RUNS,
        model=SelectionRunRow,
    )
    if len(stored) != 1 or stored[0].day != date:
        raise IntegrityError(
            "top stories run observation does not hold one row for this day", (path,)
        )
    (row,) = rows_for_model(stored, model=SelectionRunRow)
    digest = f"frontend/public/digest/{date.replace('-', '/')}/digest.json"
    expected_digest = hashes.get(digest)
    if (
        row.date != date
        or row.run_id != identity.run_id
        or row.assembly_git_sha != identity.git_sha
        or row.digest_sha256 != expected_digest
    ):
        raise IntegrityError(
            "top stories run observation does not name this digest candidate", (path,)
        )
    return path


def preparation(
    repo: Path,
    original: PublicationRequest,
    *,
    date: str,
    settings: config.Settings,
    plan: RunPlan,
    source_commit: str | None = None,
    story_service: StoryDayPreparer | None = None,
    prepared_cutoff: datetime | None = None,
) -> Callable[[str, PublicationRequest], PublicationRequest]:
    """Keep immutable worker bytes; regenerate derived coverage on a newer accepted base.

    `source_commit` is set only by a recovery: the content it publishes was
    produced by that commit's run, and the new files name the recovery's own writer.
    """
    from idhazh.stages import common

    git = Repository(repo)
    scopes = original.preparation_scopes
    def prepare(base: str, active: PublicationRequest) -> PublicationRequest:
        from idhazh.publication_checks import runner as checks
        from idhazh.stages import assemble as producer

        scratch = repo / "backend" / "var" / "publication" / f"assemble-{uuid4().hex}"
        scratch.mkdir(parents=True)
        try:
            require_selected_candidate(
                git, base, plan, active, settings=settings, scratch=scratch,
            )
            immutable = {
                path: write
                for path, write in active.writes.items()
                if write.immutable or not any(contains(scope, path) for scope in scopes)
            }
            materialize(
                git, base, resolved_inputs(
                    git, base, date=date, settings=settings,
                    story_window_hours=story_service.window_hours if story_service else None,
                ), scratch,
            )
            story_context: StoryDayContext | None = None
            if story_service is not None:
                now = datetime.now(UTC)
                story_base_dir = scratch / "story-base"
                materialize_story_base(
                    git,
                    base,
                    date=date,
                    now=now,
                    settings=settings,
                    window_hours=story_service.window_hours,
                    target=story_base_dir,
                    publish=prepared_cutoff is not None,
                )
                story_context = StoryDayContext(
                    preparer=story_service,
                    accepted_base=base,
                    base_dir=story_base_dir,
                    now=now,
                    prepared_cutoff=prepared_cutoff,
                    publish=prepared_cutoff is not None,
                    deadline=INVOCATION_DEADLINE.get(),
                )
            inventory_file = scratch / INVENTORY
            if inventory_file.is_file():
                inventory = PublicationInventory.read(inventory_file)
                # Named projection shards in the configured window, not a directory census.
                names = [
                    f"frontend/public/{entry.path}"
                    for entry in inventory.entries
                    if entry.root == "public"
                    and not entry.path.startswith("digest/")
                    and any(
                        contains(scope.removeprefix("frontend/public/"), entry.path)
                        for scope in scopes
                        if scope.startswith("frontend/public/")
                    )
                    and (
                        not (period := re.search(r"(\d{4})[-/](\d{2})", entry.path))
                        or "-".join(period.groups())
                        >= (
                            date_type.fromisoformat(date)
                            - timedelta(
                                days=max(
                                    settings.app.console.max_window_days,
                                    _band_input_days(settings),
                                )
                            )
                        ).isoformat()[:7]
                    )
                ]
                materialize(git, base, names, scratch)
            for path in immutable:
                target = safe_file(scratch, path, exists=False)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes((repo / path).read_bytes())
            previous = common.STATE_ROOT, common.PUBLIC_ROOT
            common.STATE_ROOT = scratch / "state"
            common.PUBLIC_ROOT = scratch / "frontend" / "public" / "digest"
            try:
                # The chart writer follows the rebuilt day and retains files from main.
                with completed_writes.collect() as rebuilt:
                    producer.stage_assemble(
                        plan,
                        settings=settings,
                        commit_sha=source_commit or original.identity.git_sha,
                        runner="ubuntu-latest",
                        regenerate_only=True,
                        writer_identity=(
                            original.identity if source_commit is not None else None
                        ),
                        clustering=story_context,
                    )
            finally:
                common.STATE_ROOT, common.PUBLIC_ROOT = previous
            if checks.run_publication_checks(
                scratch / "frontend" / "public" / "digest", only=(date,)
            ):
                raise RuntimeError("rebuilt digest failed publication consistency checks")
            writes = {
                path: dataclasses.replace(write, baseline=git.entry(base, path), baseline_tip=base)
                for path, write in immutable.items()
            }
            count_day = count_scope(date)
            rebuilt_hashes = {
                target.relative_to(scratch).as_posix(): digest for target, digest in rebuilt.items()
            }
            clusters = clusters_candidate(
                scratch, date, original.identity, rebuilt_hashes, base=base,
                delivery=plan.run_id, service=story_service,
            )
            selected_top_stories = top_stories_candidate(
                scratch, date, original.identity, rebuilt_hashes,
            )
            selection_run = selection_run_candidate(
                scratch, date, original.identity, rebuilt_hashes,
            )
            for path, digest in rebuilt_hashes.items():
                if clusters is not None and path == clusters[0]:
                    if path in immutable or git.entry(base, path) is not None:
                        raise IntegrityError(
                            "story-clusters would replace committed raw evidence", (path,)
                        )
                    writes[path] = Write(digest, None, baseline_tip=base)
                    continue
                if path == selected_top_stories:
                    if path in immutable or git.entry(base, path) is not None:
                        raise IntegrityError(
                            "top stories observation would replace committed raw evidence",
                            (path,),
                        )
                    writes[path] = Write(digest, None, baseline_tip=base)
                    continue
                if path == selection_run:
                    if path in immutable or git.entry(base, path) is not None:
                        raise IntegrityError(
                            "top stories run observation would replace committed raw evidence",
                            (path,),
                        )
                    writes[path] = Write(digest, None, baseline_tip=base)
                    continue
                if contains(count_day, path) and target.suffix == ".parquet":
                    if path in immutable or git.entry(base, path) is not None:
                        raise IntegrityError(
                            "count correction would replace completed raw bytes", (path,)
                        )
                    publication_evidence.identified(scratch, original.identity, {path: digest})
                    writes[path] = Write(digest, None, immutable=True, baseline_tip=base)
                    continue
                if not any(contains(scope, path) for scope in scopes):
                    raise IntegrityError("rebuild wrote outside derived declaration", (path,))
                writes[path] = Write(digest, git.entry(base, path), baseline_tip=base)
            # No partial derived set is copied into the publication source until
            # the producer and all consistency checks have succeeded.
            copied = writes.keys() - immutable.keys()
            head = git.git("rev-parse", "HEAD").strip()
            for path in copied:
                target = safe_file(repo, path, exists=False)
                baseline = git.entry(head, path)
                if git.index_entry(path) != baseline:
                    raise IntegrityError("rebuild would touch foreign staged output", (path,))
                if target.exists():
                    previous_write = active.writes.get(path)
                    expected = (
                        previous_write.sha256
                        if previous_write is not None
                        else hashlib.sha256(git.blob(baseline.oid, fetches=True)).hexdigest()
                        if baseline is not None
                        else None
                    )
                    if hashlib.sha256(target.read_bytes()).hexdigest() != expected:
                        raise IntegrityError("rebuild would replace foreign local output", (path,))
            for path in copied:
                (repo / path).parent.mkdir(parents=True, exist_ok=True)
                (repo / path).write_bytes((scratch / path).read_bytes())
            return dataclasses.replace(active, source_tip=base, writes=writes)
        finally:
            shutil.rmtree(scratch)

    return prepare

"""Attach one verified native corpus update and receipt to a proposed digest parent."""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from idhazh import ledger
from idhazh.contracts.article_corpus import ArticleCorpusSeal
from idhazh.contracts.corpus_handoff import CorpusHandoff
from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
from idhazh.contracts.ledger_name import LedgerName
from idhazh.corpus_location import MANIFEST_NAME, SETTINGS_FILE, require_corpus_root
from utilities.publication_git import Repository
from utilities.publication_inputs import ledger_window, materialize
from utilities.publication_request import (
    Delete,
    IntegrityError,
    OptionalPublication,
    PublicationRequest,
    Write,
    safe_file,
)
from utilities.read_article_corpus import CorpusReadLimits, part_path, read_snapshot

HANDOFF = "backend/var/corpus-handoff.json"
LOG = logging.getLogger(__name__)


def bounded(root: Path, path: str, limit: int) -> bytes:
    target = safe_file(root, path, exists=True)
    if target.stat().st_size > limit:
        raise IntegrityError("corpus evidence exceeds its configured bound")
    with target.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise IntegrityError("corpus evidence grew beyond its configured bound")
    return data


def preparation(
    repo: Path,
    mandatory: PublicationRequest,
    *,
    date: str,
) -> Callable[[str], OptionalPublication | None]:
    """Recheck the original seal on every parent; never reopen worker inputs or rerun harvest."""
    git = Repository(repo)

    def prepare(base: str) -> OptionalPublication | None:
        if not (repo / HANDOFF).is_file():
            return None
        settings = json.loads((repo / "config" / SETTINGS_FILE).read_bytes())
        limits = CorpusReadLimits.model_validate(settings)
        dataset_root = require_corpus_root(settings)
        manifest_path = f"{dataset_root}/{MANIFEST_NAME}"
        handoff = CorpusHandoff.model_validate_json(
            bounded(repo, HANDOFF, limits.max_snapshot_bytes)
        )
        if handoff.identity != mandatory.identity or handoff.digest_date != date:
            raise IntegrityError("corpus handoff belongs to another digest")
        seal_data = bounded(repo, f"{handoff.scratch_root}/seal.json", limits.max_snapshot_bytes)
        if hashlib.sha256(seal_data).hexdigest() != handoff.seal_sha256:
            raise IntegrityError("native corpus seal differs from completed evidence")
        seal = ArticleCorpusSeal.model_validate_json(seal_data)
        observation = seal.observation
        identity = mandatory.identity
        if (
            observation.run_id != identity.run_id
            or observation.attempt != identity.attempt
            or observation.git_sha != identity.git_sha
            or observation.digest_date != date
            or observation.trigger != handoff.trigger
        ):
            raise IntegrityError("native corpus seal has another execution identity")
        root = repo / "backend/var/publication" / f"corpus-{uuid4().hex}"
        root.mkdir(parents=True)
        day = observation.observed_at_utc[:10]
        materialize(
            git,
            base,
            ledger_window(LedgerName.HARVEST_CORPUS_RUNS, through=day, days=1),
            root,
        )
        existing = ledger.load_days(
            root / "state",
            LedgerName.HARVEST_CORPUS_RUNS,
            (day,),
            model=HarvestCorpusRun,
        )
        if any(
            row.run_id == identity.run_id and row.attempt == identity.attempt for row in existing
        ):
            LOG.warning("Optional corpus group dropped: attempt already has a committed receipt")
            return None
        writes: dict[str, Write] = {}
        deletions: dict[str, Delete] = {}
        values = observation.model_dump(exclude={"git_sha"})
        values["date"] = day
        baseline_entry = git.entry(handoff.source_tip, manifest_path)
        baseline = None
        if seal.baseline_manifest_sha256 is not None:
            if baseline_entry is None or baseline_entry.mode != "100644":
                raise IntegrityError("corpus baseline manifest is absent or not plain")
            git.parents_safe(handoff.source_tip, manifest_path)
            if (
                int(git.git("cat-file", "-s", baseline_entry.oid, fetches=True))
                > limits.max_snapshot_bytes
            ):
                raise IntegrityError("corpus baseline manifest exceeds its configured bound")
            baseline_bytes = git.blob(baseline_entry.oid, fetches=True)

            def source_read(path: str, limit: int) -> bytes:
                path = f"{dataset_root}/{path}"
                git.parents_safe(handoff.source_tip, path)
                entry = git.entry(handoff.source_tip, path)
                if entry is None or entry.mode != "100644":
                    raise IntegrityError("corpus baseline part is absent or not plain")
                if int(git.git("cat-file", "-s", entry.oid, fetches=True)) > limit:
                    raise IntegrityError("corpus baseline part exceeds its declared size")
                data = git.blob(entry.oid, fetches=True)
                if len(data) > limit:
                    raise IntegrityError("corpus baseline part exceeds its declared size")
                return data

            baseline = read_snapshot(baseline_bytes, source_read, limits)
            if baseline.manifest_sha256 != seal.baseline_manifest_sha256:
                raise IntegrityError("native seal does not name its pinned baseline")
        reading_fields = (
            "rows_before",
            "rows_after",
            "new_rows",
            "evicted_rows",
            "newest_captured_at",
            "stored_bytes",
            "rotation_month",
            "capacity_rows",
            "monthly_refresh_percent",
            "month_target_rows",
            "month_replaced_after",
        )
        if baseline is None and any(values[name] is not None for name in reading_fields):
            raise IntegrityError("corpus readings require a verified snapshot")
        if baseline is None and observation.status != "failed":
            raise IntegrityError("a nonfailure corpus outcome requires a verified baseline")
        if baseline is not None and seal.update is None:
            manifest = baseline.manifest
            expected_readings = {
                "rows_before": manifest.rows,
                "rows_after": manifest.rows,
                "new_rows": 0,
                "evicted_rows": 0,
                "newest_captured_at": baseline.newest_captured_at,
                "stored_bytes": baseline.stored_bytes,
                "rotation_month": manifest.rotation_month,
                "capacity_rows": manifest.month_capacity_rows,
                "monthly_refresh_percent": manifest.month_refresh_percent,
                "month_target_rows": (
                    manifest.month_capacity_rows * manifest.month_refresh_percent // 100
                    if manifest.month_capacity_rows is not None
                    and manifest.month_refresh_percent is not None
                    else None
                ),
                "month_replaced_after": (
                    len(manifest.evicted_keys_this_month) if manifest.rotation_month else None
                ),
            }
            if any(
                values[name] is not None and values[name] != expected
                for name, expected in expected_readings.items()
            ):
                raise IntegrityError("unchanged receipt readings differ from its verified snapshot")
            affected = (
                manifest_path,
                *(f"{dataset_root}/{part_path(part.sha256)}" for part in manifest.parts),
            )
            for path in affected:
                git.parents_safe(base, path)
            if any(
                git.entry(base, path) != git.entry(handoff.source_tip, path) for path in affected
            ):
                values["status"] = "corpus_changed"
                for name in reading_fields:
                    values[name] = None
        if seal.update is not None:
            assert baseline is not None
            update = seal.update
            affected = (
                manifest_path,
                *(f"{dataset_root}/{part_path(part.sha256)}" for part in baseline.manifest.parts),
            )
            unchanged = all(
                git.entry(base, path) == git.entry(handoff.source_tip, path) for path in affected
            )
            for path in affected:
                git.parents_safe(base, path)
            if not unchanged or update.prepared_month != datetime.now(UTC).strftime("%Y-%m"):
                values["status"] = "corpus_changed"
                for name in reading_fields:
                    values[name] = None
            else:
                proposed_bytes = bounded(
                    repo,
                    f"{handoff.scratch_root}/corpus/{MANIFEST_NAME}",
                    limits.max_snapshot_bytes,
                )
                if hashlib.sha256(proposed_bytes).hexdigest() != update.manifest_sha256:
                    raise IntegrityError("proposed corpus manifest differs from native seal")
                write_keys = set(update.write_part_sha256s)

                def proposed_read(path: str, limit: int) -> bytes:
                    digest = Path(path).stem
                    if digest in write_keys:
                        return bounded(
                            repo,
                            f"{handoff.scratch_root}/corpus/{path}",
                            limit,
                        )
                    return source_read(path, limit)

                proposed = read_snapshot(proposed_bytes, proposed_read, limits)
                before_parts = {part.sha256 for part in baseline.manifest.parts}
                after_parts = {part.sha256 for part in proposed.manifest.parts}
                if (
                    write_keys != after_parts - before_parts
                    or set(update.delete_part_sha256s) != before_parts - after_parts
                    or proposed.manifest.rotation_month != update.prepared_month
                ):
                    raise IntegrityError(
                        "sealed corpus path changes differ from verified manifests"
                    )
                before_rows = {row.url_key: row for row in baseline.rows}
                after_rows = {row.url_key: row for row in proposed.rows}
                added = after_rows.keys() - before_rows.keys()
                removed = before_rows.keys() - after_rows.keys()
                same_month = baseline.manifest.rotation_month == update.prepared_month
                prior_evictions = baseline.manifest.evicted_keys_this_month if same_month else []
                opening = (
                    baseline.manifest.opening_rows_remaining
                    if same_month
                    else baseline.manifest.rows
                )
                removed_order = [row.url_key for row in baseline.rows[: len(removed)]]
                if (
                    set(removed_order) != removed
                    or len(removed) > opening
                    or proposed.manifest.evicted_keys_this_month != prior_evictions + removed_order
                    or proposed.manifest.opening_rows_remaining != opening - len(removed)
                ):
                    raise IntegrityError("corpus update changed its verified opening window")
                if same_month and (
                    proposed.manifest.month_capacity_rows != baseline.manifest.month_capacity_rows
                    or proposed.manifest.month_refresh_percent
                    != baseline.manifest.month_refresh_percent
                ):
                    raise IntegrityError("corpus update changed its frozen monthly policy")
                if any(
                    before_rows[key] != after_rows[key]
                    for key in before_rows.keys() & after_rows.keys()
                ):
                    raise IntegrityError("held corpus articles cannot change")
                manifest = proposed.manifest
                if (
                    observation.rows_before != len(before_rows)
                    or observation.rows_after != len(after_rows)
                    or observation.new_rows != len(added)
                    or not added
                    or observation.evicted_rows != len(removed)
                    or observation.stored_bytes != proposed.stored_bytes
                    or observation.newest_captured_at != proposed.newest_captured_at
                    or observation.rotation_month != manifest.rotation_month
                    or observation.capacity_rows != manifest.month_capacity_rows
                    or observation.monthly_refresh_percent != manifest.month_refresh_percent
                    or observation.month_replaced_after != len(manifest.evicted_keys_this_month)
                    or observation.month_target_rows
                    != (
                        (manifest.month_capacity_rows or 0)
                        * (manifest.month_refresh_percent or 0)
                        // 100
                    )
                ):
                    raise IntegrityError("applied receipt does not describe the verified corpus")
                completed = {manifest_path: proposed_bytes}
                for digest in update.write_part_sha256s:
                    relative_part = part_path(digest)
                    path = f"{dataset_root}/{relative_part}"
                    if git.entry(base, path) is not None:
                        raise IntegrityError("new corpus part already exists")
                    completed[path] = proposed_read(relative_part, limits.max_part_bytes)
                for path, data in completed.items():
                    target = safe_file(root, path, exists=False)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(data)
                    writes[path] = Write(hashlib.sha256(data).hexdigest(), git.entry(base, path))
                for digest in update.delete_part_sha256s:
                    path = f"{dataset_root}/{part_path(digest)}"
                    entry = git.entry(base, path)
                    if entry is None:
                        raise IntegrityError("obsolete corpus part has no verified source")
                    deletions[path] = Delete(entry, completed=True)
                values["status"] = "applied"
        row = HarvestCorpusRun.model_validate(values)
        files = ledger.persist(
            root / "state",
            [row],
            ledger=LedgerName.HARVEST_CORPUS_RUNS,
            covers=day,
            identity=identity,
        )
        if len(files) != 1:
            raise IntegrityError("corpus update requires its verified receipt")
        receipt = files[0].relative_to(root).as_posix()
        writes[receipt] = Write(
            hashlib.sha256(files[0].read_bytes()).hexdigest(), None, immutable=True
        )
        return OptionalPublication(
            root,
            PublicationRequest(
                identity,
                mandatory.message,
                base,
                tuple(writes),
                tuple(deletions),
                writes,
                deletions,
            ),
        )

    return prepare

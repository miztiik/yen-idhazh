"""Which planner file and worker bytes can safely supply one recovery assembly?"""

from __future__ import annotations

import io
import stat
import zipfile
import zlib
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from pydantic import BaseModel, ValidationError

from idhazh.contracts.article import Article
from idhazh.contracts.base import ServerJob
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.summary import Summary
from idhazh.contracts.visual_decision import PAYLOAD_SUFFIX, VisualDecision
from idhazh.read_selected_articles import SelectedInput, read_selected_input
from idhazh.stages import common
from idhazh.telemetry.record import HEALTH_SUFFIX
from utilities.digest_recovery_download import SELECTION_KEY
from utilities.digest_recovery_refusal import RecoveryRefusalError, RefusalReason
from utilities.publication_git import Repository
from utilities.publication_request import safe_file

type WorkerPayload = Article | Summary | EvalRow | ItemHealthRow | VisualDecision

#: The one file recovery reads from the planner's artifact, named as the planner writes it.
SELECTED_MEMBER: Final = "selected-articles.json"


@dataclass(frozen=True)
class RestoredInputs:
    """What restore hands assembly: the plan the planner's file makes, in memory only."""

    plan: RunPlan


def unpack(archive: bytes, *, only: Collection[str] | None = None) -> dict[str, bytes]:
    """Read one retained artifact; accept only unique, plain, flat file names.

    With `only`, every other file still has its name checked but its bytes are never read.
    """
    files: dict[str, bytes] = {}
    names: set[str] = set()
    try:
        zipped = zipfile.ZipFile(io.BytesIO(archive))
    except zipfile.BadZipFile as error:
        raise RecoveryRefusalError(RefusalReason.NOT_A_ZIP_ARCHIVE) from error
    with zipped:
        for entry in zipped.infolist():
            mode = entry.external_attr >> 16
            name = entry.filename
            # A directory entry's name ends in a separator, so the separator checks refuse it too.
            if (
                not name
                or "/" in name
                or "\\" in name
                or name in {".", ".."}
                or ":" in name
                or (stat.S_IFMT(mode) not in (0, stat.S_IFREG))
                or name in names
            ):
                raise RecoveryRefusalError(RefusalReason.UNSAFE_OR_DUPLICATE_FILE, (name,))
            names.add(name)
            if only is not None and name not in only:
                continue
            try:
                files[name] = zipped.read(entry)
            except (zipfile.BadZipFile, zlib.error) as error:
                raise RecoveryRefusalError(RefusalReason.CORRUPT_FILE_BYTES, (name,)) from error
    return files


def read_selection(files: Mapping[str, bytes], scratch: Path) -> SelectedInput:
    """Read the planner's selected-articles file from its artifact's unpacked members.

    The planner's diagnostic parsed export, if present among them, is ignored.
    """
    data = files.get(SELECTED_MEMBER)
    if data is None:
        raise RecoveryRefusalError(RefusalReason.NO_SELECTED_ARTICLES_FILE)
    target = safe_file(scratch, SELECTED_MEMBER, exists=False)
    target.write_bytes(data)
    try:
        return read_selected_input(target)
    except ValueError as error:
        # The reader's message names field paths and error types, never article text.
        raise RecoveryRefusalError(
            RefusalReason.SELECTED_ARTICLES_UNUSABLE, (SELECTED_MEMBER, str(error))
        ) from None


def _validate_worker_payload[M: BaseModel](model: type[M], data: bytes, name: str) -> M:
    """Read one worker file as its contract, refusing with a typed reason when it is not."""
    try:
        return model.model_validate_json(data)
    except ValidationError as error:
        raise RecoveryRefusalError(RefusalReason.WORKER_PAYLOAD_INVALID, (name,)) from error


def worker_files(
    selected: SelectedInput,
    archives: Mapping[str, bytes],
    *,
    failed_shards: frozenset[int] = frozenset(),
) -> dict[str, bytes]:
    """Validate named worker outputs; absent payloads remain absent, not regenerated.

    A worker's artifact may hold only the files of the articles the planner assigned to it.
    """
    plan = selected.plan
    shards = plan.shards or 1
    merged: dict[str, bytes] = {}
    contracts: dict[str, type[WorkerPayload]] = {
        ".article.json": Article,
        ".summary.json": Summary,
        ".eval.json": EvalRow,
        HEALTH_SUFFIX: ItemHealthRow,
        PAYLOAD_SUFFIX: VisualDecision,
    }
    expected_artifacts = {f"items-{shard}" for shard in range(shards)}
    if set(archives) - expected_artifacts:
        raise RecoveryRefusalError(RefusalReason.UNDISPATCHED_SHARD_ARTIFACT)
    for shard in range(shards):
        assigned = selected.shard(shard)
        archive = archives.get(f"items-{shard}")
        if archive is None:
            if shard not in failed_shards and assigned:
                raise RecoveryRefusalError(RefusalReason.SUCCESSFUL_WORKER_ARTIFACT_MISSING)
            continue
        names = {
            f"{article.item_id}{suffix}": (article, contract)
            for article in assigned
            for suffix, contract in contracts.items()
        }
        files = unpack(archive)
        for name, data in files.items():
            if name == common.INPUTS_PAYLOAD:
                _validate_worker_payload(PipelineInputs, data, name)
            elif name in names:
                article, contract = names[name]
                payload = _validate_worker_payload(contract, data, name)
                if payload.item_id != article.item_id:
                    raise RecoveryRefusalError(RefusalReason.PAYLOAD_NAMES_ANOTHER_ITEM, (name,))
                if payload.url_key != article.url_key:
                    raise RecoveryRefusalError(RefusalReason.PAYLOAD_ADDRESS_MISMATCH, (name,))
                if isinstance(payload, (EvalRow, ItemHealthRow)) and (
                    payload.run_id != plan.run_id or payload.date != plan.date
                ):
                    raise RecoveryRefusalError(RefusalReason.RECORD_FROM_ANOTHER_RUN, (name,))
                if isinstance(payload, ItemHealthRow) and (
                    payload.machine_shard != shard or payload.machine_job != ServerJob.WORK
                ):
                    raise RecoveryRefusalError(RefusalReason.RECORD_FROM_ANOTHER_SHARD, (name,))
            else:
                raise RecoveryRefusalError(RefusalReason.UNPLANNED_WORKER_FILE, (name,))
            if name in merged and merged[name] != data:
                raise RecoveryRefusalError(RefusalReason.SHARED_BYTES_DISAGREE, (name,))
            merged[name] = data
    for article in selected.articles.articles:
        saved = f"{article.item_id}.article.json"
        others = (f"{article.item_id}{suffix}" for suffix in contracts if suffix != ".article.json")
        if saved not in merged and any(name in merged for name in others):
            raise RecoveryRefusalError(RefusalReason.SOURCE_ARTICLE_MISSING, (saved,))
    return merged


def restore(
    repo: Path,
    scratch: Path,
    archives: Mapping[str, bytes],
    *,
    failed_shards: frozenset[int] = frozenset(),
) -> RestoredInputs:
    """Confirm the entire incoming set and all local baselines before copying any bytes.

    Only the workers' item files are written. The plan is built from the planner's file in
    memory, so nothing is saved for it.
    """
    if SELECTION_KEY not in archives:
        raise RecoveryRefusalError(RefusalReason.NO_PLANNER_ARTIFACT)
    members = unpack(archives[SELECTION_KEY], only={SELECTED_MEMBER})
    selected = read_selection(members, scratch)
    plan = selected.plan
    items = worker_files(
        selected,
        {name: data for name, data in archives.items() if name != SELECTION_KEY},
        failed_shards=failed_shards,
    )
    if plan.items and not items:
        raise RecoveryRefusalError(RefusalReason.NO_WORKER_OUTPUT)
    item_root = f"backend/var/run/{plan.date}/items"
    incoming = {f"{item_root}/{name}": data for name, data in items.items()}
    # A dedicated, empty item directory prevents old unfinished work riding into recovery.
    item_dir = safe_file(repo, f"{item_root}/unused", exists=False).parent
    if item_dir.exists():
        extra = {path.name for path in item_dir.iterdir()} - items.keys()
        if extra:
            raise RecoveryRefusalError(
                RefusalReason.FOREIGN_ITEM_DIRECTORY_FILES, tuple(sorted(extra))
            )
    git = Repository(repo)
    head = git.git("rev-parse", "HEAD").strip()
    for path, data in incoming.items():
        target = safe_file(repo, path, exists=False)
        if git.index_entry(path) != git.entry(head, path):
            raise RecoveryRefusalError(RefusalReason.FOREIGN_STAGED_INPUT, (path,))
        if target.exists() and target.read_bytes() != data:
            raise RecoveryRefusalError(RefusalReason.FOREIGN_LOCAL_BYTES, (path,))
    for path, data in incoming.items():
        target = safe_file(repo, path, exists=False)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return RestoredInputs(plan)

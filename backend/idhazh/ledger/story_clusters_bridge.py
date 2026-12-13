"""Invoke the TypeScript story-clusters ledger CLI and register completed write receipts."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

from idhazh import completed_writes, config
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.story_cluster_identity import CandidateClusterIds
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.ledger import paths

if TYPE_CHECKING:
    from collections.abc import Collection, Mapping

_CLI: Final = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "ledger-file-writer"
    / "src"
    / "story-clusters-ledger-cli.ts"
)


def _invoke(request: Mapping[str, object]) -> dict[str, Any]:
    bun = shutil.which("bun")
    if bun is None:
        raise RuntimeError("Bun is required to run the TypeScript story-clusters ledger writer")
    completed = subprocess.run(
        [bun, "run", str(_CLI)],
        cwd=_CLI.parents[1],
        input=json.dumps(request, separators=(",", ":")),
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        raise RuntimeError(
            f"TypeScript story-clusters CLI exited with status {completed.returncode}"
        )
    try:
        decoded = json.loads(completed.stdout)
    except json.JSONDecodeError as refusal:
        raise ValueError("TypeScript story-clusters CLI returned invalid JSON") from refusal
    if not isinstance(decoded, dict):
        raise ValueError("TypeScript story-clusters CLI returned a non-object payload")
    if decoded.get("status") == "error":
        message = decoded.get("message")
        raise ValueError(
            message if isinstance(message, str) and message else "story-clusters operation failed"
        )
    return decoded


def accepted_days(through: date, *, config_dir: Path) -> tuple[str, ...]:
    """Name the retained UTC dates, oldest first, via the TypeScript retention contract."""
    result = _invoke(
        {
            "command": "accepted-days",
            "throughDay": through.isoformat(),
            "configDir": str(config_dir.resolve()),
        }
    )
    days = result.get("days")
    if result.get("status") != "ok" or not isinstance(days, list) or not all(
        isinstance(day, str) for day in days
    ):
        raise ValueError("TypeScript story-clusters CLI returned invalid accepted days")
    return tuple(days)


def read_accepted(state: Path, through: date, *, config_dir: Path) -> StoryClustersRow | None:
    """Read the newest accepted story-clusters observation through the TypeScript reader."""
    result = _invoke(
        {
            "command": "read-accepted",
            "stateDir": str(state.resolve()),
            "throughDay": through.isoformat(),
            "configDir": str(config_dir.resolve()),
        }
    )
    if result.get("status") != "ok":
        raise ValueError("TypeScript story-clusters CLI returned an unexpected read status")
    row = result.get("row")
    if row is None:
        return None
    return StoryClustersRow.model_validate_json(json.dumps(row))


def record(
    state: Path,
    day: DigestDay,
    digest_json: str,
    *,
    candidate: CandidateClusterIds,
    previous: StoryClustersRow | None,
    recipe_sha256: str,
    identity: WriterIdentity,
    max_lifecycle_entries: int,
    completed_item_ids: Collection[str],
    config_dir: Path | None = None,
    rollup: Mapping[str, object] | None = None,
    observed_at_utc: str | None = None,
    reuse_draft: bool = False,
) -> Path | None:
    """Write or reuse a verified story-clusters Parquet file and record its write receipt."""
    candidate_model = CandidateClusterIds.model_validate(candidate)
    resolved_config = (config.DEFAULT_CONFIG_DIR if config_dir is None else config_dir).resolve()
    state_resolved = state.resolve()
    payload: dict[str, object] = {
        "command": "record",
        "stateDir": str(state_resolved),
        "configDir": str(resolved_config),
        "day": json.loads(day.to_json()),
        "digestJson": digest_json,
        "candidate": candidate_model.model_dump(mode="json"),
        "previous": previous.model_dump(mode="json") if previous is not None else None,
        "recipeSha256": recipe_sha256,
        "identity": identity.model_dump(mode="json"),
        "maxLifecycleEntries": max_lifecycle_entries,
        "completedItemIds": sorted(completed_item_ids),
        "rollup": dict(rollup) if rollup is not None else None,
        "reuseDraft": reuse_draft,
    }
    if observed_at_utc is not None:
        payload["observedAtUtc"] = observed_at_utc
    result = _invoke(payload)
    status = result.get("status")
    if status in {"unchanged", "skipped"}:
        return None
    if status not in {"written", "reused"}:
        raise ValueError("TypeScript story-clusters CLI returned an unknown record status")
    raw_path = result.get("path")
    expected_sha256 = result.get("sha256")
    if not isinstance(raw_path, str) or not isinstance(expected_sha256, str):
        raise ValueError("TypeScript story-clusters CLI omitted the written file receipt")
    written_resolved = Path(raw_path).resolve()
    raw_root_resolved = paths.raw_root(state_resolved, LedgerName.STORY_CLUSTERS).resolve()
    try:
        rel_inside = written_resolved.relative_to(state_resolved)
        written_resolved.relative_to(raw_root_resolved)
    except ValueError as refusal:
        raise ValueError("story-clusters output escaped its raw ledger root") from refusal
    if not written_resolved.is_file():
        raise ValueError("story-clusters output file is missing on disk")
    data = written_resolved.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected_sha256:
        raise ValueError("story-clusters output bytes disagree with the TypeScript receipt")
    returned = state / rel_inside
    completed_writes.record(returned, data)
    return returned

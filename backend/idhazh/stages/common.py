"""Find local run paths and read retrospective run manifests."""

from __future__ import annotations

import json
import logging
from collections import Counter
from pathlib import Path
from typing import Final

from pydantic import ValidationError

from idhazh import config, ledger
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.run_manifest import RunManifest
from idhazh.day_partition import day_dir

LOG: Final = logging.getLogger("idhazh")
PUBLIC_ROOT: Path = config.REPO_ROOT / "frontend" / "public" / "digest"
STATE_ROOT: Path = config.REPO_ROOT / ledger.STATE_DIRNAME

# The private manifest filename is part of the retained recovery input.
INPUTS_PAYLOAD: Final = "inputs.json"


def state_root_of(settings: config.Settings, *, base: Path) -> Path:
    """Keep trial evidence separate from production state, optionally by case."""
    dirname = settings.app.run.trial_state_dirname
    if dirname is None:
        return base
    root = base / dirname
    case_dirname = settings.app.run.trial_case_dirname
    return root / case_dirname if case_dirname is not None else root


def _load_day(path: Path) -> DigestDay | None:
    return DigestDay.from_json(path.read_text(encoding="utf-8")) if path.exists() else None


def _load_manifest(path: Path, *, day: DigestDay | None = None) -> RunManifest | None:
    if not path.exists():
        return None
    text = path.read_text(encoding="utf-8")
    try:
        manifest = RunManifest.from_json(text)
    except ValidationError:
        if day is None:
            raise
        return _manifest_with_run_vertical_counts(json.loads(text), day)
    if day is None or manifest.version == RunManifest.schema_version():
        return manifest
    return _manifest_with_run_vertical_counts(json.loads(text), day)


def _manifest_with_run_vertical_counts(payload: object, day: DigestDay) -> RunManifest:
    if not isinstance(payload, dict):
        return RunManifest.model_validate(payload)

    counts: Counter[tuple[int, str]] = Counter(
        (item.introduced_by_run, item.vertical) for item in day.items if item.vertical is not None
    )
    migrated_runs = []
    for run in payload.get("runs", []):
        if not isinstance(run, dict):
            migrated_runs.append(run)
            continue
        run_n = int(run.get("n", 0) or 0)
        verticals = []
        for vertical in run.get("verticals", []):
            if not isinstance(vertical, dict):
                verticals.append(vertical)
                continue
            vertical_id = str(vertical.get("id", ""))
            verticals.append({**vertical, "published": counts[(run_n, vertical_id)]})
        migrated_runs.append({**run, "verticals": verticals})
    migrated = {**payload, "version": RunManifest.schema_version(), "runs": migrated_runs}
    return RunManifest.model_validate(migrated)


def _next_run_n(date: str) -> int:
    """Number a local fingerprint when the caller names no run or execution."""
    target = day_dir(PUBLIC_ROOT, date)
    manifest = _load_manifest(target / "run.json", day=_load_day(target / "digest.json"))
    return manifest.runs[-1].n + 1 if manifest else 1


def _run_id(date: str, execution: int | None) -> str:
    """Use the execution's address in workflows; only local capture uses the fallback."""
    return f"{date}-{execution if execution is not None else _next_run_n(date)}"

"""Read committed door ledgers through native admission and settlement."""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
from collections.abc import Collection
from functools import cache
from pathlib import Path
from typing import Annotated, Any, Final, Literal, Protocol

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from idhazh.config import load_app
from idhazh.contracts.base import Contract, DateStamp, RelPath
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_shards import RunShards, RunShardsProvenance
from idhazh.repo_paths import DEFAULT_CONFIG_DIR, REPO_ROOT

_BRIDGE_VERSION: Final = "2026-12-25"
_CLI: Final = (
    "backend/digest-publication/src/read-operator-ledger-command.ts"
)
# One bounded, single-line reason is operator evidence, not a second process transcript.
_NATIVE_REFUSAL_MAX_CHARS: Final = 512
_LOG: Final = logging.getLogger(__name__)
_PrivatePath = Annotated[
    str, StringConstraints(min_length=1, pattern=r"^[^/\\:][^\\:]*$")
]


class _WireModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class _RequestBase(_WireModel):
    version: Literal["2026-12-25"]
    state_root: _PrivatePath
    config_root: _PrivatePath
    ledger: str = Field(min_length=1)


class _ReadDaysRequest(_RequestBase):
    operation: Literal["read-days"]
    days: list[DateStamp]
    packed_only: bool


class _ReadHistoryRequest(_RequestBase):
    operation: Literal["read-history"]


class _Warning(_WireModel):
    ledger: str
    date: DateStamp | None
    path: RelPath
    kind: Literal["index", "index-missing", "raw", "compact", "lost", "settled-cell"]
    cell: str | None = None

    @model_validator(mode="after")
    def refuse_an_explicit_null_cell(self) -> _Warning:
        if "cell" in self.model_fields_set and self.cell is None:
            raise ValueError("cell may be absent, but it is never null")
        return self


class _ReadResponse(_WireModel):
    version: Literal["2026-12-25"]
    operation: Literal["read-days", "read-history"]
    ledger: str
    complete: bool
    rows: list[dict[str, Any]]
    warnings: list[_Warning]


class ReadStatus(Protocol):
    """The mutable completion flag accepted by the retired Python reader."""

    complete: bool


def _ledger_name(ledger: LedgerName | str) -> str:
    try:
        return LedgerName(ledger).value
    except ValueError as error:
        raise ValueError(f"{ledger!r} is not a registered ledger name") from error


@cache
def _ledger_row_contracts() -> dict[LedgerName, tuple[type[Contract], ...]]:
    from idhazh.contracts.council_run_record import CouncilRunRecord
    from idhazh.contracts.counterfactual_score import CounterfactualScoreRow
    from idhazh.contracts.eval_row import EvalRow
    from idhazh.contracts.feed_health import FeedHealthRow
    from idhazh.contracts.feed_retirement import FeedRetirementRow
    from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
    from idhazh.contracts.host_fingerprint import (
        HostFingerprintRow,
        HostHardwareRow,
        LegacyHostFingerprintRow,
    )
    from idhazh.contracts.item_health import ItemHealthRow
    from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
    from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow
    from idhazh.contracts.seen import PublishedRow, SeenRow
    from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
    from idhazh.contracts.selection_run_row import SelectionRunRow
    from idhazh.contracts.similarity_holdout_pair import SimilarityHoldoutPair
    from idhazh.contracts.story_clusters_row import StoryClustersRow
    from idhazh.contracts.story_grouping_row import StoryGroupingRow
    from idhazh.contracts.task_performance import TaskPerformanceRow
    from idhazh.contracts.visual_telemetry import VisualAttemptRow

    return {
        LedgerName.RUN_SHARDS: (RunShards,),
        LedgerName.SEEN: (SeenRow,),
        LedgerName.FEED_HEALTH: (FeedHealthRow,),
        LedgerName.FEED_RETIREMENTS: (FeedRetirementRow,),
        LedgerName.VISUAL_DESIGN_ATTEMPTS: (VisualAttemptRow,),
        LedgerName.ITEM_HEALTH: (ItemHealthRow,),
        LedgerName.HOST_FINGERPRINT: (
            HostFingerprintRow,
            HostHardwareRow,
            LegacyHostFingerprintRow,
        ),
        LedgerName.TASK_PERFORMANCE: (TaskPerformanceRow,),
        LedgerName.HARVEST_CORPUS_RUNS: (HarvestCorpusRun,),
        LedgerName.SUMMARY_QUALITY_EVALS: (EvalRow,),
        LedgerName.PUBLISHED: (PublishedRow,),
        LedgerName.COUNTERFACTUAL_SCORES: (CounterfactualScoreRow,),
        LedgerName.STORY_GROUPING: (StoryGroupingRow,),
        LedgerName.STORY_CLUSTERS: (StoryClustersRow,),
        LedgerName.COUNCIL_RUN_RECORDS: (CouncilRunRecord,),
        LedgerName.MODEL_GUARDRAILS_CANARY_RUNS: (CanaryRunRow,),
        LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS: (CanaryVerdictRow,),
        LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS: (SimilarityHoldoutPair,),
        LedgerName.TOP_STORIES_SELECTED_TOP_STORIES: (SelectedTopStoryRow,),
        LedgerName.TOP_STORIES_SELECTION_RUNS: (SelectionRunRow,),
    }


def _require_row_contract(ledger: str, model: type[Contract]) -> None:
    contracts = _ledger_row_contracts().get(LedgerName(ledger))
    if contracts is None:
        raise ValueError(f"{ledger} has no Python row contract in the native adapter")
    if model not in contracts:
        expected = ", ".join(contract.__name__ for contract in contracts)
        raise ValueError(
            f"{ledger} rows require {expected}, not {model.__name__}"
        )


def _checkout_path(path: Path) -> str:
    try:
        return Path(os.path.relpath(path.resolve(), REPO_ROOT)).as_posix()
    except ValueError as error:
        raise ValueError("native ledger reader root has no checkout-relative path") from error


def _bounded_native_refusal(stderr: str) -> str:
    lines = [line.strip() for line in stderr.splitlines() if line.strip()]
    reason = next(
        (line.split("error:", 1)[1].strip() for line in lines if "error:" in line),
        lines[0] if lines else "",
    )
    reason = reason.replace("\\", "/").replace(f"{REPO_ROOT.as_posix()}/", "")
    reason = re.sub(r"""[A-Za-z]:/[^\s"'`]+""", "<absolute-path>", reason)
    reason = re.sub(r"""(?<![A-Za-z0-9._-])/[^\s"'`]+""", "<absolute-path>", reason)
    reason = " ".join(reason.split()).encode("ascii", "backslashreplace").decode("ascii")
    if reason.startswith(_CLI):
        reason = reason.removeprefix(_CLI).lstrip(": ")
    line = f"native ledger reader refused request: {_CLI}"
    if reason:
        line = f"{line}: {reason}"
    if len(line) <= _NATIVE_REFUSAL_MAX_CHARS:
        return line
    return f"{line[:_NATIVE_REFUSAL_MAX_CHARS - 3]}..."


def _decode_response(
    request: _ReadDaysRequest | _ReadHistoryRequest,
    completed: subprocess.CompletedProcess[str],
) -> _ReadResponse:
    if completed.returncode != 0:
        raise ValueError(_bounded_native_refusal(completed.stderr))
    try:
        response = _ReadResponse.model_validate_json(completed.stdout)
    except ValidationError as error:
        raise ValueError("native ledger reader returned an invalid response") from error
    if response.operation != request.operation or response.ledger != request.ledger:
        raise ValueError("native ledger reader returned a different request")
    if any(warning.ledger != request.ledger for warning in response.warnings):
        raise ValueError("native ledger reader returned a warning for another ledger")
    return response


def _command(
    request: _ReadDaysRequest | _ReadHistoryRequest, *, timeout_seconds: float
) -> _ReadResponse:
    try:
        completed = subprocess.run(
            ["bun", "run", str(_CLI)],
            cwd=REPO_ROOT,
            input=json.dumps(
                request.model_dump(mode="json"),
                separators=(",", ":"),
            ),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
            timeout=timeout_seconds,
        )
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(
            f"native ledger reader timed out after {timeout_seconds:g} seconds"
        ) from error
    except OSError as error:
        raise RuntimeError("native ledger reader is unavailable") from error
    return _decode_response(request, completed)


def _report(warnings: list[_Warning]) -> None:
    for warning in warnings:
        _LOG.warning(
            "native ledger read notice ledger=%s date=%s path=%s kind=%s%s",
            warning.ledger,
            warning.date or "-",
            warning.path,
            warning.kind,
            f" cell={warning.cell}" if warning.cell is not None else "",
        )


def _rows[Row: Contract](response: _ReadResponse, model: type[Row]) -> list[Row]:
    _report(response.warnings)
    try:
        rows = []
        for row in response.rows:
            if model is RunShards:
                provenance_fields = RunShardsProvenance.model_fields
                RunShardsProvenance.model_validate({
                    name: row.get(name) for name in provenance_fields
                })
                row = {
                    name: value
                    for name, value in row.items()
                    if name not in provenance_fields
                }
            rows.append(model.model_validate(row))
        return rows
    except ValidationError as error:
        raise ValueError(
            f"native ledger reader returned an invalid {response.ledger} row"
        ) from error


def load_days[Row: Contract](
    state_dir: Path,
    ledger: LedgerName | str,
    days: Collection[str],
    *,
    model: type[Row],
    packed_only: bool = False,
    read_status: ReadStatus | None = None,
    config_dir: Path = DEFAULT_CONFIG_DIR,
) -> list[Row]:
    """Read named UTC days through the native declarations and settlement."""
    held_ledger = _ledger_name(ledger)
    _require_row_contract(held_ledger, model)
    request = _ReadDaysRequest(
        version=_BRIDGE_VERSION,
        operation="read-days",
        state_root=_checkout_path(state_dir),
        config_root=_checkout_path(config_dir),
        ledger=held_ledger,
        days=list(days),
        packed_only=packed_only,
    )
    timeout = load_app(config_dir).ledger.native_ledger_timeout_seconds
    response = _command(request, timeout_seconds=timeout)
    if read_status is not None and not response.complete:
        read_status.complete = False
    return _rows(response, model)


def load_ledger_rows[Row: Contract](
    state_dir: Path,
    ledger: LedgerName | str,
    *,
    model: type[Row],
    config_dir: Path = DEFAULT_CONFIG_DIR,
) -> list[Row]:
    """Read and settle the ledger's complete retained history."""
    held_ledger = _ledger_name(ledger)
    _require_row_contract(held_ledger, model)
    request = _ReadHistoryRequest(
        version=_BRIDGE_VERSION,
        operation="read-history",
        state_root=_checkout_path(state_dir),
        config_root=_checkout_path(config_dir),
        ledger=held_ledger,
    )
    timeout = load_app(config_dir).ledger.native_ledger_timeout_seconds
    return _rows(_command(request, timeout_seconds=timeout), model)

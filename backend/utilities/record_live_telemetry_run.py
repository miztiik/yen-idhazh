"""Record one Live telemetry snapshot run into `state/raw/live-telemetry-runs/` on main.

Reads the JSON result emitted by `publish_live_telemetry.py` (when available)
alongside the workflow step outcome, validates one `LiveTelemetryRunRow`, writes
a raw Parquet file through the ledger door, and lands it through native
delivery scoped exclusively to `state/raw/live-telemetry-runs`.

Usage:
    python backend/utilities/record_live_telemetry_run.py
        [--result-file PATH] [--dry-run] [--repo-root PATH]
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import logging
import os
import sys
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from idhazh import completed_writes, ledger
from idhazh.command_logging import configure_command_logging
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_telemetry_run import (
    LiveTelemetryRunRow,
    LiveTelemetryRunStatus,
    LiveTelemetryTrigger,
)
from idhazh.ledger import staging
from utilities import publication_evidence
from utilities.native_publication import PublicationResult, Status, publish_completed_main
from utilities.publication_git import Repository
from utilities.publication_request import PublicationRequest
from utilities.push_retry import DEFAULT_CONFIG, load_retry

#: Checkout root containing `config/` and `state/`.
REPO_ROOT: Final = Path(__file__).resolve().parents[2]
#: Producer identifier recorded in the raw Parquet file envelope.
PRODUCER: Final = "utilities.record_live_telemetry_run"
#: Pipeline name recorded in `WriterIdentity`.
PIPELINE_NAME: Final = "live-telemetry"
#: Task name recorded in `WriterIdentity`.
TASK_NAME: Final = "record"

logger = logging.getLogger("idhazh.live_telemetry_record")


def parse_trigger(raw: str) -> LiveTelemetryTrigger:
    """Normalize a GitHub Actions event name into `LiveTelemetryTrigger`."""
    normalized = raw.strip().lower()
    if not normalized:
        return LiveTelemetryTrigger.LOCAL
    try:
        return LiveTelemetryTrigger(normalized)
    except ValueError:
        return LiveTelemetryTrigger.OTHER


def _non_negative_int(payload: Mapping[str, Any] | None, key: str) -> int:
    if payload is None:
        return 0
    value = payload.get(key)
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        return 0
    return value


def _read_result_file(path: Path | None) -> dict[str, Any] | None:
    if path is None or not path.is_file():
        return None
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def build_live_telemetry_row(
    env: Mapping[str, str],
    *,
    source_git_sha: str,
    publish_result: Mapping[str, Any] | None = None,
    recorded_at: datetime | None = None,
) -> LiveTelemetryRunRow:
    """Build and validate one `LiveTelemetryRunRow` from publish output and step env."""
    instant = datetime.now(UTC) if recorded_at is None else recorded_at.astimezone(UTC)
    day = instant.date().isoformat()
    recorded_at_utc = instant.strftime("%Y-%m-%dT%H:%M:%SZ")

    run_id_raw = (env.get("LIVE_WORKFLOW_RUN_ID") or env.get("GITHUB_RUN_ID") or "0").strip()
    workflow_run_id = int(run_id_raw) if run_id_raw.isdigit() else 0

    attempt_raw = (
        env.get("LIVE_WORKFLOW_RUN_ATTEMPT") or env.get("GITHUB_RUN_ATTEMPT") or "1"
    ).strip()
    workflow_run_attempt = (
        int(attempt_raw) if attempt_raw.isdigit() and int(attempt_raw) >= 1 else 1
    )

    step_outcome = (env.get("LIVE_PUBLISH_OUTCOME") or "").strip().lower()
    publish_status = (
        str(publish_result.get("status", "")).strip().lower() if publish_result else ""
    )

    consented = _non_negative_int(publish_result, "consented_ledger_count")
    packed = min(_non_negative_int(publish_result, "ledgers_packed"), consented)
    changed = min(_non_negative_int(publish_result, "ledgers_changed"), packed)
    files_packed = _non_negative_int(publish_result, "files_packed")
    rows_packed = _non_negative_int(publish_result, "rows_packed")
    bytes_packed = _non_negative_int(publish_result, "bytes_packed")
    set_aside = _non_negative_int(publish_result, "set_aside_count")
    failed_ledgers = _non_negative_int(publish_result, "failed_ledger_count")
    duration_ms = _non_negative_int(publish_result, "duration_ms")

    if step_outcome == "cancelled":
        status = LiveTelemetryRunStatus.CANCELLED
        changed = 0
    elif step_outcome in {"failure", "timed_out"} or publish_result is None:
        status = LiveTelemetryRunStatus.FAILED
        changed = 0
    elif set_aside > 0 or failed_ledgers > 0:
        status = LiveTelemetryRunStatus.PARTIAL_FAILURE
    elif publish_status == "unchanged":
        status = LiveTelemetryRunStatus.UNCHANGED
        changed = 0
    else:
        status = LiveTelemetryRunStatus.PUSHED

    return LiveTelemetryRunRow(
        version=LiveTelemetryRunRow.schema_version(),
        date=day,
        workflow_run_id=workflow_run_id,
        workflow_run_attempt=workflow_run_attempt,
        trigger_event=parse_trigger(
            env.get("LIVE_TRIGGER_EVENT") or env.get("GITHUB_EVENT_NAME") or ""
        ),
        source_git_sha=source_git_sha,
        recorded_at_utc=recorded_at_utc,
        duration_ms=duration_ms,
        status=status,
        consented_ledger_count=consented,
        ledgers_packed=packed,
        ledgers_changed=changed,
        files_packed=files_packed,
        rows_packed=rows_packed,
        bytes_packed=bytes_packed,
        set_aside_count=set_aside,
        failed_ledger_count=failed_ledgers,
    )


def record_live_telemetry_run(
    *,
    repo_root: Path = REPO_ROOT,
    result_file: Path | None = None,
    env: Mapping[str, str] | None = None,
    dry_run: bool = False,
    recorded_at: datetime | None = None,
) -> PublicationResult | None:
    """Write one `LiveTelemetryRunRow` to `state/raw/live-telemetry-runs/` and land on main."""
    resolved_root = repo_root.resolve()
    values = os.environ if env is None else env
    git = Repository(resolved_root)
    source_tip = git.git("rev-parse", "HEAD").strip()
    publish_result = _read_result_file(result_file)
    row = build_live_telemetry_row(
        values,
        source_git_sha=source_tip,
        publish_result=publish_result,
        recorded_at=recorded_at,
    )

    if dry_run:
        logger.info("%s", row.to_json().strip())
        return None

    identity = WriterIdentity.for_pipeline_task(
        run_id=f"{row.date}-{row.workflow_run_id}",
        attempt=row.workflow_run_attempt,
        pipeline_name=PIPELINE_NAME,
        task_name=TASK_NAME,
        shard=0,
        producer=PRODUCER,
        git_sha=source_tip,
    )
    scopes = (staging.staged_path(LedgerName.LIVE_TELEMETRY_RUNS),)
    with completed_writes.collect() as observed:
        ledger.persist(
            resolved_root / "state",
            [row],
            ledger=LedgerName.LIVE_TELEMETRY_RUNS,
            covers=row.date,
            identity=identity,
        )
    hashes = {
        path.relative_to(resolved_root).as_posix(): digest for path, digest in observed.items()
    }
    publication_evidence.identified(resolved_root, identity, hashes)
    writes = publication_evidence.confirmed(
        git, hashes, source=source_tip, permissions=scopes
    )
    message = (
        f"live-telemetry: record {row.date} run {row.workflow_run_id} "
        f"({row.status.value}, {row.ledgers_packed} ledgers)"
    )
    request = PublicationRequest(
        identity=identity,
        message=message,
        source_tip=source_tip,
        write_permissions=scopes,
        delete_permissions=(),
        writes=writes,
    )
    result = publish_completed_main(
        request, repo=resolved_root, retry=load_retry(resolved_root / DEFAULT_CONFIG)
    )
    payload = {
        "event": "live-telemetry-record",
        "date": row.date,
        "workflow_run_id": row.workflow_run_id,
        "status": row.status.value,
        "ledgers_packed": row.ledgers_packed,
        "ledgers_changed": row.ledgers_changed,
        "set_aside_count": row.set_aside_count,
        "failed_ledger_count": row.failed_ledger_count,
        "publication": dataclasses.asdict(result),
    }
    logger.info("%s", json.dumps(payload, default=str, sort_keys=True, separators=(",", ":")))
    return result


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Record a Live telemetry snapshot run into state/raw/live-telemetry-runs/."
    )
    parser.add_argument(
        "--result-file",
        type=Path,
        default=None,
        help="Optional JSON result file written by publish_live_telemetry.py.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate and log the row without writing files or pushing.",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=REPO_ROOT,
        help="Checkout directory containing config/ and state/. Defaults to repository root.",
    )
    parser.add_argument(
        "--emit-record-revisions",
        action="store_true",
        help="Print workflow outputs naming the confirmed record commit and its base.",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point configuring structured stderr logging once."""
    configure_command_logging(logging.INFO)
    args = _parse_args(argv)
    result = record_live_telemetry_run(
        repo_root=args.repo_root,
        result_file=args.result_file,
        dry_run=args.dry_run,
    )
    if (
        args.emit_record_revisions
        and result is not None
        and result.status is Status.LANDED
        and result.base is not None
        and result.candidate is not None
    ):
        print(f"record_base={result.base}\nrecord_commit={result.candidate}")
    return 0 if result is None else result.exit_code


if __name__ == "__main__":
    raise SystemExit(main())

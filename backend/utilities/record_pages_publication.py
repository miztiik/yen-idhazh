"""Record one Pages publication workflow run into `state/raw/pages-publications/` on main.

Reads the `decide`, `build`, and `deploy` job outcomes from CLI flags or
`PAGES_*` environment variables, validates one `PagesPublicationRow`, writes a
raw Parquet file through the ledger door, and lands it through native
delivery with declared permission restricted to
`state/raw/pages-publications`.

Usage:
    python backend/utilities/record_pages_publication.py [--dry-run] [--repo-root PATH]
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import logging
import os
import re
import sys
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Final

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from idhazh import completed_writes, ledger
from idhazh.command_logging import configure_command_logging
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.pages_publication import (
    PagesDecisionReason,
    PagesJobConclusion,
    PagesOutcome,
    PagesPublicationRow,
    PagesTrigger,
)
from idhazh.ledger import staging
from utilities import publication_evidence
from utilities.native_publication import PublicationResult, publish_completed_main
from utilities.publication_git import Repository
from utilities.publication_request import PublicationRequest
from utilities.push_retry import DEFAULT_CONFIG, load_retry

#: Checkout root containing `config/` and `state/`.
REPO_ROOT: Final = Path(__file__).resolve().parents[2]
#: Producer identifier recorded in the raw Parquet file envelope.
PRODUCER: Final = "utilities.record_pages_publication"
#: Pipeline name recorded in `WriterIdentity`.
PIPELINE_NAME: Final = "pages-publication"
#: Task name recorded in `WriterIdentity`.
TASK_NAME: Final = "record"
#: Full 40-hex commit SHA grammar.
_COMMIT_SHA: Final = re.compile(r"^[0-9a-f]{40}$")

logger = logging.getLogger("idhazh.pages_publication")


def parse_trigger(raw: str) -> PagesTrigger:
    """Normalize a GitHub Actions event name into the closed `PagesTrigger` enum."""
    normalized = raw.strip().lower()
    try:
        return PagesTrigger(normalized)
    except ValueError:
        return PagesTrigger.OTHER


def parse_job_conclusion(raw: str) -> PagesJobConclusion:
    """Normalize a GitHub Actions `needs.<job>.result` string into `PagesJobConclusion`."""
    normalized = raw.strip().lower()
    if not normalized:
        return PagesJobConclusion.NOT_RUN
    try:
        return PagesJobConclusion(normalized)
    except ValueError:
        return PagesJobConclusion.OTHER


def parse_optional_bool(raw: str) -> bool | None:
    """Parse `'true'` / `'false'` job output, or return `None` when absent."""
    normalized = raw.strip().lower()
    if normalized == "true":
        return True
    if normalized == "false":
        return False
    return None


def parse_optional_count(raw: str) -> int | None:
    """Parse a non-negative integer string, or return `None` when empty or invalid."""
    cleaned = raw.strip()
    if not cleaned or not cleaned.isdigit():
        return None
    return int(cleaned)


def classify_decision_reason(
    raw: str, *, decide_conclusion: PagesJobConclusion
) -> PagesDecisionReason:
    """Map `publish_decision.py` reason prose into the closed `PagesDecisionReason` enum."""
    cleaned = raw.strip().lower()
    if not cleaned:
        if decide_conclusion is not PagesJobConclusion.SUCCESS:
            return PagesDecisionReason.NOT_EVALUATED
        return PagesDecisionReason.OTHER
    try:
        return PagesDecisionReason(cleaned)
    except ValueError:
        pass
    if "a person asked for a publish" in cleaned:
        return PagesDecisionReason.MANUAL_DISPATCH
    if "runs from" in cleaned and cleaned.endswith("only"):
        return PagesDecisionReason.NON_DEFAULT_BRANCH
    if "pending or failed" in cleaned:
        return PagesDecisionReason.CI_BLOCKED
    if "last successful deployment" in cleaned:
        return PagesDecisionReason.SAME_AS_DEPLOYED
    if "no successful ci verified" in cleaned:
        return PagesDecisionReason.CI_NOT_VERIFIED
    if "only data or documentation changed" in cleaned:
        return PagesDecisionReason.CI_VERIFIED_DATA_ONLY
    if "differs from the code ci verified" in cleaned:
        return PagesDecisionReason.CODE_DIFFERS_FROM_CI
    if "event does not publish" in cleaned:
        return PagesDecisionReason.UNSUPPORTED_EVENT
    return PagesDecisionReason.OTHER


def classify_outcome(
    *,
    decide: PagesJobConclusion,
    build: PagesJobConclusion,
    deploy: PagesJobConclusion,
    publish_decided: bool | None,
) -> PagesOutcome:
    """Derive one terminal `PagesOutcome` from the three workflow job conclusions."""
    if deploy is PagesJobConclusion.SUCCESS:
        return PagesOutcome.DEPLOYED
    if decide in {PagesJobConclusion.FAILURE, PagesJobConclusion.TIMED_OUT}:
        return PagesOutcome.DECIDE_FAILED
    if build in {PagesJobConclusion.FAILURE, PagesJobConclusion.TIMED_OUT}:
        return PagesOutcome.BUILD_FAILED
    if deploy in {PagesJobConclusion.FAILURE, PagesJobConclusion.TIMED_OUT}:
        return PagesOutcome.DEPLOY_FAILED
    if PagesJobConclusion.CANCELLED in {decide, build, deploy}:
        return PagesOutcome.CANCELLED
    if decide is PagesJobConclusion.SKIPPED:
        return PagesOutcome.IGNORED_TRIGGER
    if decide is PagesJobConclusion.SUCCESS and publish_decided is False:
        return PagesOutcome.SKIPPED_BY_DECIDE
    return PagesOutcome.OTHER


def build_pages_row(
    env: Mapping[str, str],
    *,
    fallback_sha: str,
    recorded_at: datetime | None = None,
) -> PagesPublicationRow:
    """Build and validate one `PagesPublicationRow` from workflow step variables."""
    instant = datetime.now(UTC) if recorded_at is None else recorded_at.astimezone(UTC)
    day = instant.date().isoformat()
    recorded_at_utc = instant.strftime("%Y-%m-%dT%H:%M:%SZ")

    run_id_raw = env.get("PAGES_WORKFLOW_RUN_ID") or env.get("GITHUB_RUN_ID") or ""
    if not run_id_raw.strip().isdigit() or int(run_id_raw.strip()) < 1:
        raise ValueError("PAGES_WORKFLOW_RUN_ID or GITHUB_RUN_ID must be a positive integer")
    workflow_run_id = int(run_id_raw.strip())

    attempt_raw = env.get("PAGES_WORKFLOW_RUN_ATTEMPT") or env.get("GITHUB_RUN_ATTEMPT") or "1"
    workflow_run_attempt = int(attempt_raw.strip()) if attempt_raw.strip().isdigit() else 1
    if workflow_run_attempt < 1:
        workflow_run_attempt = 1

    decide = parse_job_conclusion(env.get("PAGES_DECIDE_RESULT", ""))
    build = parse_job_conclusion(env.get("PAGES_BUILD_RESULT", ""))
    deploy = parse_job_conclusion(env.get("PAGES_DEPLOY_RESULT", ""))
    publish_decided = parse_optional_bool(env.get("PAGES_PUBLISH_DECIDED", ""))
    decision_reason = classify_decision_reason(
        env.get("PAGES_DECISION_REASON", ""), decide_conclusion=decide
    )
    outcome = classify_outcome(
        decide=decide, build=build, deploy=deploy, publish_decided=publish_decided
    )

    candidate_sha = (env.get("PAGES_TARGET_SHA") or env.get("GITHUB_SHA") or "").strip().lower()
    target_sha = candidate_sha if _COMMIT_SHA.fullmatch(candidate_sha) else fallback_sha

    raw_bytes = parse_optional_count(env.get("PAGES_SITE_BYTES", ""))
    raw_files = parse_optional_count(env.get("PAGES_SITE_FILES", ""))
    site_bytes = raw_bytes if raw_bytes is not None and raw_files is not None else None
    site_files = raw_files if raw_bytes is not None and raw_files is not None else None

    return PagesPublicationRow(
        version=PagesPublicationRow.schema_version(),
        date=day,
        workflow_run_id=workflow_run_id,
        workflow_run_attempt=workflow_run_attempt,
        trigger_event=parse_trigger(
            env.get("PAGES_TRIGGER_EVENT") or env.get("GITHUB_EVENT_NAME") or ""
        ),
        target_sha=target_sha,
        recorded_at_utc=recorded_at_utc,
        publish_decided=publish_decided,
        decision_reason=decision_reason,
        outcome=outcome,
        decide_conclusion=decide,
        build_conclusion=build,
        deploy_conclusion=deploy,
        site_bytes=site_bytes,
        site_files=site_files,
    )


def record_pages_publication(
    *,
    repo_root: Path = REPO_ROOT,
    env: Mapping[str, str] | None = None,
    dry_run: bool = False,
    recorded_at: datetime | None = None,
) -> PublicationResult | None:
    """Write one `PagesPublicationRow` to `state/raw/pages-publications/` and land on main."""
    resolved_root = repo_root.resolve()
    values = os.environ if env is None else env
    git = Repository(resolved_root)
    source_tip = git.git("rev-parse", "HEAD").strip()
    row = build_pages_row(values, fallback_sha=source_tip, recorded_at=recorded_at)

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
    scopes = (staging.staged_path(LedgerName.PAGES_PUBLICATIONS),)
    with completed_writes.collect() as observed:
        ledger.persist(
            resolved_root / "state",
            [row],
            ledger=LedgerName.PAGES_PUBLICATIONS,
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
        f"pages-publication: record {row.date} run {row.workflow_run_id} ({row.outcome.value})"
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
        "event": "pages-publication-record",
        "date": row.date,
        "workflow_run_id": row.workflow_run_id,
        "outcome": row.outcome.value,
        "decision_reason": row.decision_reason.value,
        "publication": dataclasses.asdict(result),
    }
    logger.info("%s", json.dumps(payload, default=str, sort_keys=True, separators=(",", ":")))
    return result


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Record a Pages publication run into state/raw/pages-publications/."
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
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point configuring structured stderr logging once."""
    configure_command_logging(logging.INFO)
    args = _parse_args(argv)
    result = record_pages_publication(repo_root=args.repo_root, dry_run=args.dry_run)
    return 0 if result is None else result.exit_code


if __name__ == "__main__":
    raise SystemExit(main())

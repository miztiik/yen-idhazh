"""Record the verified native work plan for a completed planner selection."""

from __future__ import annotations

import json
import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Final

from pydantic import TypeAdapter, ValidationError

from idhazh import assemble, config, ledger, run_context
from idhazh.contracts.base import ItemId, ServerJob
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.fan_out import shard_count
from idhazh.stages import common
from idhazh.stages.common import LOG, _load_day, _load_manifest

#: The plan runs once for the whole day, so its writer files are shard 0 of one.
#: A number rather than nothing, because every writer's identity names a shard
#: and a stage with one of them still has to say which.
PLAN_SHARD: Final = 0

#: The name a file this stage writes through the ledger door carries as its
#: producer: this module's own dotted name, less the package.
PRODUCER: Final = __name__.partition(".")[2]

_DIGEST_INPUT_COMMAND: Final = "services/feed-ingest-plan/scripts/export-digest-input.ts"
_FIXED_IDS_COMMAND: Final = "packages/common-contracts/scripts/derive-digest-item-ids.ts"
_ITEM_IDS = TypeAdapter(list[ItemId])


def derive_fixed_item_ids(
    keys: Sequence[str], *, maximum: int, timeout: float
) -> list[str]:
    """Use the digest ID codec for named tool inputs, with no acquisition or labels."""
    result = subprocess.run(
        ["bun", "run", "--no-install", "--no-env-file", _FIXED_IDS_COMMAND],
        cwd=config.REPO_ROOT,
        input=json.dumps({"url_keys": list(keys), "max_items": maximum}).encode(),
        stdout=subprocess.PIPE,
        timeout=timeout,
        check=True,
    )
    ids = _ITEM_IDS.validate_json(result.stdout)
    if len(ids) != len(keys):
        raise ValueError("digest item identities do not cover the named inputs")
    return ids


def export_digest_input(
    request: Mapping[str, object], *, timeout: float
) -> dict[str, object]:
    """Exchange the bounded projection privately with the TypeScript owner."""
    result = subprocess.run(
        ["bun", "run", "--no-install", "--no-env-file", _DIGEST_INPUT_COMMAND],
        cwd=config.REPO_ROOT,
        input=json.dumps(request, allow_nan=False).encode(),
        stdout=subprocess.PIPE,
        stderr=None,
        timeout=timeout,
        check=False,
    )
    if result.returncode != 0:
        raise ValueError("TypeScript refused the digest input")
    reply = json.loads(result.stdout)
    if not isinstance(reply, dict):
        raise ValueError("digest input must return one private object")
    return reply


def selected_plan_from(
    exported: object, *, settings: config.Settings, shards: int | None
) -> RunPlan:
    """Validate the native binding without printing potentially untrusted input."""
    if not isinstance(exported, dict):
        raise ValueError("verified selection has no native plan")
    items = exported.get("items")
    if not isinstance(items, list):
        raise ValueError("verified selection must enumerate its ordered items")
    tiers = {
        feed.id: feed.tier for feed in settings.sources.feeds
        if feed.status is LifecycleStatus.ACTIVE
    }
    projected = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("source_id"), str):
            raise ValueError("verified selection lacks its carrying feed")
        tier = tiers.get(item["source_id"])
        if tier is None:
            raise ValueError("verified selection names a feed that is not active")
        projected.append({**item, "tier": tier})
    width = shard_count(len(items), run=settings.app.run) if shards is None else shards
    try:
        plan = RunPlan.model_validate({
            **exported, "version": RunPlan.schema_version(), "items": projected, "shards": width,
        })
    except ValidationError:
        raise ValueError("verified selection does not satisfy the native plan") from None
    if plan.selected_input is None:
        raise ValueError("verified selection has no input binding")
    return plan


def stage_selected_plan(
    date: str,
    *,
    settings: config.Settings,
    commit_sha: str,
    execution: int,
    member: Path,
    member_sha256: str,
    state_dir: Path | None = None,
    article_limit: int | None = None,
    shards: int | None = None,
) -> RunPlan:
    """Persist the native projection of this attempt's one verified selection."""
    run_id = _run_id(date, execution)
    identity = plan_writer(run_id, commit_sha)
    state = common.STATE_ROOT if state_dir is None else state_dir
    maximum = settings.app.run.safety_ceiling_per_run
    result = export_digest_input(
        {
            "operation": "plan",
            "member": str(member.absolute()),
            "artifact_sha256": member_sha256,
            "run_id": run_id,
            "date": date,
            "attempt": identity.attempt,
            "producer_sha": commit_sha,
            "max_items": maximum if article_limit is None else min(maximum, article_limit),
            "max_body_bytes": settings.app.extract.max_body_bytes,
        },
        timeout=settings.app.extract.request_timeout_seconds,
    )
    plan = selected_plan_from(result.get("plan"), settings=settings, shards=shards)
    if plan.date != date or plan.run_id != run_id:
        raise ValueError("verified selection does not name its native run")
    _persist_plan(state, plan, identity)
    return plan


def _persist_plan(state: Path, plan: RunPlan, identity: WriterIdentity) -> None:
    plan_files = ledger.persist(
        state,
        [plan],
        ledger=LedgerName.DIGEST_RUN_PLAN,
        covers=plan.date,
        identity=identity,
    )
    if plan.selected_input is not None and len(plan_files) != 1:
        raise ValueError("selected intake requires one native plan record")
    LOG.info(
        "run plan recorded date=%s files=%s",
        plan.date,
        [f"{ledger.STATE_DIRNAME}/{path.relative_to(state).as_posix()}" for path in plan_files],
    )


def _next_run_n(date: str) -> int:
    """Number a local fingerprint when the caller names no run or execution."""
    target = assemble.day_dir(common.PUBLIC_ROOT, date)
    manifest = _load_manifest(target / "run.json", day=_load_day(target / "digest.json"))
    return manifest.runs[-1].n + 1 if manifest else 1


def _run_id(date: str, execution: int | None) -> str:
    """Use the execution's address in workflows; only local capture uses the fallback."""
    return f"{date}-{execution if execution is not None else _next_run_n(date)}"


def plan_writer(run_id: str, commit_sha: str) -> WriterIdentity:
    """Who files what the plan stage writes for one run: one run, one attempt, one commit.

    The bench files its cut of a run's plan under this writer too. One writer's
    later file replaces its earlier one when the ledger is read, so the run's
    later stages read the cut and not the whole plan.
    """
    return WriterIdentity(
        run_id=run_id,
        attempt=run_context.run_attempt(),
        job=ServerJob.PLAN,
        shard=PLAN_SHARD,
        producer=PRODUCER,
        git_sha=commit_sha,
    )

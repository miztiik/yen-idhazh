"""Record the verified native work plan for a completed planner selection."""

from __future__ import annotations

import json
import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Final

from pydantic import TypeAdapter, ValidationError

from idhazh import assemble, config, ledger, rank, run_context
from idhazh.contracts.base import ItemId, ServerJob
from idhazh.contracts.counterfactual_score import CounterfactualScoreRow
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.knobs.collect import CollectConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.embed import Embedder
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
    _require_edition_input(state, date)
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


def _require_edition_input(state: Path, date: str) -> None:
    held = ledger.load_days(state, LedgerName.DIGEST_RUN_PLAN, [date], model=RunPlan)
    if any(plan.selected_input is None for plan in held):
        raise ValueError("cannot change the digest input for an edition with a saved plan")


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


def _counterfactual_rows(
    pools: Mapping[str, Sequence[rank.Ranked]],
    items: Sequence[PlannedItem],
    *,
    date: str,
    run_id: str,
    lens_hits: Mapping[str, tuple[str, float]],
    multiplier: float,
    refused_per_desk: int,
) -> list[CounterfactualScoreRow]:
    """The bounded pool of candidates this run writes both scores for.

    Everything the run took, plus the highest-scoring refused candidates on each
    desk. The pool arrives in the order the take read it, so the refused ones a
    desk keeps are simply the first it meets - the band around the cut, where a
    bonus decides. A candidate far below the cut would not cross it under any
    weight the probe asks about, so its row would be bytes with no question in
    them.

    The bound is per run rather than per day or per archive, so this costs a
    five-year-old repository exactly what it costs a fresh clone (CLAUDE.md
    Guardrail #12). What the ledger holds in total is bounded at the other end,
    by its compaction's window, which keeps at least `lens_weights.window_days`.

    `taken` is read against the run's FINAL items rather than against what each
    desk took, so a story the day-wide duplicate fold or the run's safety
    ceiling removed after ranking reads as refused. That is what happened to it.

    **It is read per desk AND address, never per address alone.** One address
    can be carried by feeds on two desks, and then it is scored twice - once on
    each - while the day plans it once. Matching on the address alone marks both
    rows taken, and the ledger says the run took more stories than it did:
    measured on 2026-09-14, 87 rows claimed a day had reached its configured
    item ceiling.
    """
    taken = {(item.vertical, item.url_key) for item in items}
    rows: list[CounterfactualScoreRow] = []
    for vertical, pool in pools.items():
        refused = 0
        for ranked in pool:
            if ranked.score_counterfactual is None:
                continue
            key = ranked.candidate.url_key
            was_taken = (vertical, key) in taken
            if not was_taken:
                if refused >= refused_per_desk:
                    continue
                refused += 1
            lens_id, _ = lens_hits.get(key, ("", 0.0))
            rows.append(
                CounterfactualScoreRow(
                    version=CounterfactualScoreRow.schema_version(),
                    date=date,
                    run_id=run_id,
                    vertical=vertical,
                    url_key=key,
                    taken=was_taken,
                    lens_id=lens_id,
                    lens_bonus=ranked.lens_bonus,
                    lens_multiplier=multiplier,
                    score_committed=ranked.score,
                    score_counterfactual=ranked.score_counterfactual,
                )
            )
    return rows


def _record_plan_duplicates(
    items: list[PlannedItem],
    *,
    embedder: Embedder,
    leads: Mapping[str, str],
    collect: CollectConfig,
) -> list[PlannedItem]:
    """Write down the day's same-story repeats, and cut them only when enforcing.

    Record-only by default (`collect.dedup_enforce` is false): the pass computes
    what it WOULD collapse - a story an earlier, stronger telling already
    covers - logs each one against what it matched, and removes nothing. Turning
    the flag on cuts the weaker telling before the safety ceiling and changes
    nothing else, so enforcing is a config edit rather than a code change.

    A record pass never stops a run (`degrade, do not fail`): an encoder that
    will not load costs the run its duplicate record, never its plan.
    """
    if len(items) < 2 or not embedder.available:
        return items
    try:
        embedder.load()
        ids: list[str] = []
        texts: list[str] = []
        for item in items:
            text = rank.dedup_text(item.title, leads.get(item.url_key))
            if text is None:
                continue
            ids.append(item.item_id)
            texts.append(text)
        if len(ids) < 2:
            return items
        vectors = dict(zip(ids, embedder.encode(texts), strict=True))
        findings = rank.duplicates_within_plan(
            items, vectors, similarity_min=collect.dedup_similarity_min
        )
    except Exception as error:  # degrade, do not fail: a record pass never stops a run
        LOG.warning("plan dedup skipped reason=%s: %s", type(error).__name__, error)
        return items
    for finding in findings:
        LOG.info(
            "plan duplicate would-collapse item=%s vertical=%s source=%s of=%s "
            "matched_source=%s similarity=%.4f enforce=%s",
            finding.item.item_id,
            finding.item.vertical,
            finding.item.source_id,
            finding.duplicate_of.item_id,
            finding.duplicate_of.source_id,
            finding.similarity,
            collect.dedup_enforce,
        )
    LOG.info(
        "plan duplicates recorded count=%s enforce=%s",
        len(findings),
        collect.dedup_enforce,
    )
    if not collect.dedup_enforce:
        return items
    cut = {finding.item.item_id for finding in findings}
    return [item for item in items if item.item_id not in cut]


def _next_run_n(date: str) -> int:
    """A run id for a machine with no CI run to name it. Local and test use only.

    Reading the count off the last committed manifest cannot make an identifier
    two executions are unable to share, and on 2026-08-29 two of them did share
    one. `actions/checkout` pins a job to the commit its run was triggered at, so
    the manifest a second run reads is the manifest as it stood before the first
    run published - and both count the same number. Runs 33270983446 (dispatched
    19:29) and 33274853468 (scheduled 20:58) both derived `2026-08-29-3`, and the
    ledgers keyed on it then held six counter rows for four shards.

    CI passes `--execution ${{ github.run_id }}` instead. GitHub allocates that
    number, it is unique across every run of every workflow in the repository,
    and nothing a second execution can read will reproduce it. This is what is
    left: a developer machine has no such number, and a laptop cannot race
    itself.
    """
    target = assemble.day_dir(common.PUBLIC_ROOT, date)
    manifest = _load_manifest(target / "run.json", day=_load_day(target / "digest.json"))
    return manifest.runs[-1].n + 1 if manifest else 1


def _run_id(date: str, execution: int | None) -> str:
    """The run address every ledger row of this execution is filed under.

    Written once because two stages now need it - the plan, which opens the run,
    and the cleanup, which closes it - and a second spelling of it would file
    one run's rows under two names.
    """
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

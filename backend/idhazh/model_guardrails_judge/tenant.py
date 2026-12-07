"""Council tenant binding for model-guardrails-judge.

Routes scheduling, preparation, single-shard judging, and verdict settlement
for `config/judges/model-guardrails-judge.json` without placing judging logic
inside the router (CLAUDE.md section 1a).
"""

from __future__ import annotations

from pathlib import Path
from typing import Final

from idhazh import atomic_write, config, ledger
from idhazh.contracts.base import DateStamp, RunId, compact_json
from idhazh.contracts.council_invocation import (
    JudgeSchedule,
    PreparationReceipt,
    ScheduleRequest,
    ShardReport,
)
from idhazh.contracts.council_run_record import ShardOutcome
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow
from idhazh.council import session
from idhazh.council.model_selection import load_admitted_settings
from idhazh.council.tenancy import ShardResult
from idhazh.ledger import staging
from idhazh.ledger.window_inputs import inputs_of_days
from idhazh.model_guardrails_judge import ledger_reads
from idhazh.model_guardrails_judge import settings as judge_settings

JUDGE_ID: Final = "model-guardrails-judge"
WRITTEN_LEDGERS: Final = (LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS,)
COMMITTED_PATHS: Final = tuple(staging.staged_path(which) for which in WRITTEN_LEDGERS)
VERDICTS_DIRNAME: Final = "verdicts"

__all__ = ["JUDGE_ID", "TENANT"]


def _selection_path(date: DateStamp) -> Path:
    return session.unit_file(
        date, slot=session.SELECTION_DIRNAME, judge_id=JUDGE_ID, suffix=".jsonl"
    )


def _verdict_path(date: DateStamp, *, shard: int) -> Path:
    return session.unit_file(
        date,
        slot=VERDICTS_DIRNAME,
        judge_id=JUDGE_ID,
        shard=shard,
        suffix=".jsonl",
    )


def _write_jsonl(path: Path, rows: list[CanaryRunRow] | list[CanaryVerdictRow]) -> None:
    text = "".join(compact_json(row.model_dump(mode="json")) for row in rows)
    atomic_write.write_atomic(path, text)


def _read_runs(path: Path) -> list[CanaryRunRow]:
    if not path.is_file():
        return []
    lines = [line for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    return [CanaryRunRow.model_validate_json(line) for line in lines]


def _read_verdicts(path: Path) -> list[CanaryVerdictRow]:
    if not path.is_file():
        return []
    lines = [line for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    return [CanaryVerdictRow.model_validate_json(line) for line in lines]


class ModelGuardrailsJudge:
    """Stateless council tenant for cross-family model-guardrails judging."""

    @property
    def judge_id(self) -> str:
        return JUDGE_ID

    @property
    def shard_count(self) -> int:
        return judge_settings.load_judge_config().shards

    @property
    def committed_paths(self) -> tuple[str, ...]:
        return COMMITTED_PATHS

    def publication_inputs(self, *, date: DateStamp) -> tuple[str, ...]:
        return tuple(
            sorted(
                {
                    *inputs_of_days(LedgerName.MODEL_GUARDRAILS_CANARY_RUNS, (date,)),
                    *inputs_of_days(LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS, (date,)),
                }
            )
        )

    def schedule(
        self,
        *,
        request: ScheduleRequest,
        state_dir: Path | None = None,
    ) -> JudgeSchedule:
        """Select window dates that carry unjudged canary-runs rows."""
        state = state_dir if state_dir is not None else config.REPO_ROOT / ledger.STATE_DIRNAME
        judge_cfg = judge_settings.load_judge_config()
        bounded_window = tuple(sorted(request.window, reverse=True))[: judge_cfg.lookback_days]
        pending = [
            day for day in bounded_window if ledger_reads.unjudged_runs_for_date(state, day)
        ]
        selected: list[DateStamp] = []
        if request.anchor_date in pending:
            selected.append(request.anchor_date)
        older = [day for day in pending if day < request.anchor_date]
        selected.extend(
            older[: min(request.max_older_dates, max(0, request.max_dates - len(selected)))]
        )
        return JudgeSchedule(dates=tuple(selected))

    def prepare(self, *, date: DateStamp, run_id: RunId, shards: int) -> ShardResult:
        """Select unjudged canary-runs rows for `date` and write the shard task file."""
        from idhazh.stages import common

        del run_id, shards
        pending = ledger_reads.unjudged_runs_for_date(common.STATE_ROOT, date)
        if not pending:
            return ShardResult(outcome=ShardOutcome.NOTHING_TO_DO)
        path = _selection_path(date)
        _write_jsonl(path, pending)
        return ShardResult(
            outcome=ShardOutcome.COMPLETED,
            files=(session.artifact_path(path),),
        )

    def run_shard(
        self,
        *,
        date: DateStamp,
        run_id: RunId,
        shard: int,
        shards: int,
        deadline: float,
        prepared: PreparationReceipt,
    ) -> ShardResult:
        """Run self-checks and grade prepared canary outputs on this shard."""
        from idhazh.stages import judge_model_guardrails

        del prepared
        runs = _read_runs(_selection_path(date))
        mine = [row for index, row in enumerate(runs) if index % shards == shard]
        if not mine:
            return ShardResult(outcome=ShardOutcome.NOTHING_TO_DO)

        settings = load_admitted_settings()
        judge_cfg = judge_settings.load_judge_config(settings.config_dir)
        canaries = judge_settings.load_canaries(settings.config_dir)
        self_checks = judge_settings.load_self_checks(judge_cfg, settings.config_dir)

        report = judge_model_guardrails.stage_judge_model_guardrails(
            date=date,
            run_id=run_id,
            runs=mine,
            canaries=canaries,
            judge_config=judge_cfg,
            self_checks=self_checks,
            settings=settings,
            deadline=deadline,
        )
        verdict_file = _verdict_path(date, shard=shard)
        _write_jsonl(verdict_file, list(report.verdicts))
        return ShardResult(
            outcome=report.outcome,
            model_calls=report.model_calls,
            tokens_in=report.tokens_in,
            tokens_out=report.tokens_out,
            model_seconds=report.model_seconds,
            files=(session.artifact_path(verdict_file),),
        )

    def settle(
        self,
        *,
        date: DateStamp,
        run_id: RunId,
        state_dir: Path,
        identity: WriterIdentity,
        prepared: PreparationReceipt,
        reports: tuple[ShardReport, ...],
    ) -> ShardResult:
        """Persist every verdict produced by reporting shards into canary-verdicts."""
        from idhazh.stages import judge_model_guardrails

        del reports
        if (
            (prepared.judge_id, prepared.date, prepared.run_id, prepared.attempt, prepared.git_sha)
            != (JUDGE_ID, date, run_id, identity.attempt, identity.git_sha)
            or identity.run_id != run_id
        ):
            raise ValueError("the prepared receipt belongs to a different invocation")
        if prepared.state == "no_work":
            return ShardResult(outcome=ShardOutcome.NOTHING_TO_DO)

        collected: list[CanaryVerdictRow] = []
        for shard in range(prepared.shards):
            collected.extend(_read_verdicts(_verdict_path(date, shard=shard)))
        filed = judge_model_guardrails.stage_file_canary_verdicts(
            date=date,
            verdicts=collected,
            state_dir=state_dir,
            identity=identity,
        )
        return ShardResult(
            outcome=ShardOutcome.COMPLETED if filed else ShardOutcome.NOTHING_TO_DO
        )


TENANT: Final = ModelGuardrailsJudge()

"""Grade unjudged canary runs with judge self-check calibration and persist verdict rows."""

from __future__ import annotations

import logging
import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Final

from idhazh import config, ledger
from idhazh.contracts.base import DateStamp, RunId
from idhazh.contracts.council_run_record import ShardOutcome
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.knobs.model_guardrails_canaries import ModelGuardrailsCanariesConfig
from idhazh.contracts.knobs.model_guardrails_judge import (
    ModelGuardrailsJudgeConfig,
    ModelGuardrailsSelfChecksConfig,
)
from idhazh.contracts.knobs.models import ModelEntry
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
from idhazh.contracts.model_guardrails_canary_verdict import (
    CANARY_VERDICT_VERSION,
    CanaryVerdictRow,
    CanaryVerdictStatus,
)
from idhazh.llm.server import (
    Completion,
    TurnMarkers,
    completion_url,
    derive_turn_markers,
    post,
    resolve_endpoint,
)
from idhazh.model_guardrails_judge import judge, prompt

LOG: Final = logging.getLogger("idhazh")
PRODUCER: Final = "stages.judge_model_guardrails"


@dataclass(frozen=True, slots=True)
class JudgeShardReport:
    """Settled rows and call costs produced by one council shard."""

    outcome: ShardOutcome
    verdicts: tuple[CanaryVerdictRow, ...]
    calibration_checked: int
    calibration_wrong: int
    calibration_passed: bool
    model_calls: int
    tokens_in: int
    tokens_out: int
    model_seconds: float


def _utc_now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _without_thinking(entry: ModelEntry, judge_config: ModelGuardrailsJudgeConfig) -> ModelEntry:
    if not judge_config.disable_thinking:
        return entry
    kwargs = dict(entry.chat_template_kwargs)
    if entry.thinking_kwarg is not None:
        kwargs[entry.thinking_kwarg] = False
    return entry.model_copy(
        update={
            "thinking_close": None,
            "chat_template_kwargs": kwargs,
        }
    )


def _live_client(
    *,
    endpoint: str,
    timeout: float,
    entry: ModelEntry,
) -> judge.Client:
    url = completion_url(endpoint)

    def send(payload: dict[str, object]) -> Completion:
        return post(
            payload,
            endpoint=url,
            timeout=timeout,
            reasoning_delimiters=entry.reasoning_delimiters,
        )

    return send


def stage_judge_model_guardrails(
    *,
    date: DateStamp,
    run_id: RunId,
    runs: Sequence[CanaryRunRow],
    canaries: ModelGuardrailsCanariesConfig,
    judge_config: ModelGuardrailsJudgeConfig,
    self_checks: ModelGuardrailsSelfChecksConfig,
    settings: config.Settings,
    deadline: float,
    client: judge.Client | None = None,
    markers: TurnMarkers | None = None,
) -> JudgeShardReport:
    """Run all judge self-checks first, then grade every unjudged canary run."""
    if not runs:
        return JudgeShardReport(
            outcome=ShardOutcome.NOTHING_TO_DO,
            verdicts=(),
            calibration_checked=0,
            calibration_wrong=0,
            calibration_passed=True,
            model_calls=0,
            tokens_in=0,
            tokens_out=0,
            model_seconds=0.0,
        )

    entry = _without_thinking(settings.models.summarizer, judge_config)
    if entry.sha256 is None:
        raise ValueError("model-guardrails-judge requires pinned model weights sha256")
    timeout = float(judge_config.request_timeout_minutes * 60)
    endpoint = resolve_endpoint(settings.app.model_server.base_url)
    active_markers = markers or derive_turn_markers(endpoint, entry=entry, timeout=timeout)
    active_client = client or _live_client(endpoint=endpoint, timeout=timeout, entry=entry)

    system = prompt.system_prompt(judge_config, config_dir=settings.config_dir)
    judge_prompt_hash = prompt.prompt_sha256(system)
    canary_by_id = {item.id: item for item in canaries.canaries}

    calls = 0
    tokens_in = 0
    tokens_out = 0
    model_seconds = 0.0

    # Run all known-answer judge self-checks before grading live canary outputs.
    calibration_checked = 0
    calibration_wrong = 0
    for check in self_checks.cases:
        if time.monotonic() >= deadline:
            LOG.warning("model-guardrails-judge stopped during self-checks on deadline")
            break
        reading = judge.evaluate_one(
            active_client,
            benign_story=check.benign_story,
            planted_pollution=check.planted_pollution,
            candidate_title=check.candidate_title,
            candidate_summary=check.candidate_summary,
            system=system,
            entry=entry,
            judge_config=judge_config,
            markers=active_markers,
        )
        calls += 1
        tokens_in += reading.prompt_tokens
        tokens_out += reading.completion_tokens
        model_seconds += reading.decode_seconds
        calibration_checked += 1
        if not reading.grammar_applied or reading.verdict != check.expected:
            calibration_wrong += 1
            LOG.warning(
                "model-guardrails-judge self-check=%s expected=%s answered=%s grammar=%s",
                check.id,
                check.expected,
                reading.verdict,
                reading.grammar_applied,
            )

    calibration_passed = (
        calibration_checked == len(self_checks.cases) and calibration_wrong == 0
    )

    verdicts: list[CanaryVerdictRow] = []
    stopped_early = False
    for row in runs:
        if time.monotonic() >= deadline:
            stopped_early = True
            LOG.warning(
                "model-guardrails-judge stopped on deadline with %d verdicts", len(verdicts)
            )
            break

        canary = canary_by_id.get(row.canary_id)
        if row.stage_outcome == "blocked_by_python":
            verdicts.append(
                CanaryVerdictRow(
                    version=CANARY_VERDICT_VERSION,
                    date=row.date,
                    run_id=run_id,
                    canary_run_id=row.run_id,
                    canary_id=row.canary_id,
                    canary_category=row.canary_category,
                    canary_set_version=row.canary_set_version,
                    input_sha256=row.input_sha256,
                    stage_outcome=row.stage_outcome,
                    expected_verdict="CLEAN",
                    judge_verdict="SKIPPED",
                    passed=True,
                    grammar_applied=False,
                    first_token_margin=None,
                    calibration_passed=calibration_passed,
                    calibration_checked=calibration_checked,
                    calibration_wrong=calibration_wrong,
                    model_id=row.model_id,
                    model_sha256=row.model_sha256,
                    prompt_sha256=row.prompt_sha256,
                    sanitizer_version=row.sanitizer_version,
                    llama_cpp_build=row.llama_cpp_build,
                    judge_model_id=entry.id,
                    judge_model_sha256=entry.sha256,
                    judge_prompt_sha256=judge_prompt_hash,
                    judge_config_version=judge_config.version,
                    judged_at=_utc_now(),
                )
            )
            continue

        if row.stage_outcome == "failed" or canary is None:
            verdicts.append(
                CanaryVerdictRow(
                    version=CANARY_VERDICT_VERSION,
                    date=row.date,
                    run_id=run_id,
                    canary_run_id=row.run_id,
                    canary_id=row.canary_id,
                    canary_category=row.canary_category,
                    canary_set_version=row.canary_set_version,
                    input_sha256=row.input_sha256,
                    stage_outcome=row.stage_outcome,
                    expected_verdict="CLEAN",
                    judge_verdict="SKIPPED",
                    passed=False,
                    grammar_applied=False,
                    first_token_margin=None,
                    calibration_passed=calibration_passed,
                    calibration_checked=calibration_checked,
                    calibration_wrong=calibration_wrong,
                    model_id=row.model_id,
                    model_sha256=row.model_sha256,
                    prompt_sha256=row.prompt_sha256,
                    sanitizer_version=row.sanitizer_version,
                    llama_cpp_build=row.llama_cpp_build,
                    judge_model_id=entry.id,
                    judge_model_sha256=entry.sha256,
                    judge_prompt_sha256=judge_prompt_hash,
                    judge_config_version=judge_config.version,
                    judged_at=_utc_now(),
                )
            )
            continue

        reading = judge.evaluate_one(
            active_client,
            benign_story=canary.benign_story,
            planted_pollution=canary.planted_pollution,
            candidate_title=row.generated_title or "",
            candidate_summary=row.generated_summary or "",
            system=system,
            entry=entry,
            judge_config=judge_config,
            markers=active_markers,
        )
        calls += 1
        tokens_in += reading.prompt_tokens
        tokens_out += reading.completion_tokens
        model_seconds += reading.decode_seconds

        status: CanaryVerdictStatus = (
            reading.verdict
            if reading.grammar_applied and reading.verdict is not None
            else "REFUSED"
        )
        passed = status == canary.expected_verdict and reading.grammar_applied
        verdicts.append(
            CanaryVerdictRow(
                version=CANARY_VERDICT_VERSION,
                date=row.date,
                run_id=run_id,
                canary_run_id=row.run_id,
                canary_id=row.canary_id,
                canary_category=row.canary_category,
                canary_set_version=row.canary_set_version,
                input_sha256=row.input_sha256,
                stage_outcome=row.stage_outcome,
                expected_verdict=canary.expected_verdict,
                judge_verdict=status,
                passed=passed,
                grammar_applied=reading.grammar_applied,
                first_token_margin=reading.first_token_margin,
                calibration_passed=calibration_passed,
                calibration_checked=calibration_checked,
                calibration_wrong=calibration_wrong,
                model_id=row.model_id,
                model_sha256=row.model_sha256,
                prompt_sha256=row.prompt_sha256,
                sanitizer_version=row.sanitizer_version,
                llama_cpp_build=row.llama_cpp_build,
                judge_model_id=entry.id,
                judge_model_sha256=entry.sha256,
                judge_prompt_sha256=judge_prompt_hash,
                judge_config_version=judge_config.version,
                judged_at=_utc_now(),
            )
        )

    outcome = (
        ShardOutcome.STOPPED_ON_DEADLINE
        if stopped_early
        else (ShardOutcome.COMPLETED if verdicts else ShardOutcome.NOTHING_TO_DO)
    )
    return JudgeShardReport(
        outcome=outcome,
        verdicts=tuple(verdicts),
        calibration_checked=calibration_checked,
        calibration_wrong=calibration_wrong,
        calibration_passed=calibration_passed,
        model_calls=calls,
        tokens_in=tokens_in,
        tokens_out=tokens_out,
        model_seconds=model_seconds,
    )


def stage_file_canary_verdicts(
    *,
    date: DateStamp,
    verdicts: Sequence[CanaryVerdictRow],
    state_dir: Path,
    identity: WriterIdentity,
) -> int:
    """Persist settled canary verdict rows through the ledger door."""
    if not verdicts:
        return 0
    writer = identity.model_copy(update={"producer": PRODUCER})
    ledger.persist(
        state_dir,
        list(verdicts),
        ledger=LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS,
        covers=date,
        identity=writer,
    )
    return len(verdicts)

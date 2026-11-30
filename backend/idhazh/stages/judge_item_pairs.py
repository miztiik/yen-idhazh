"""Are these item pairs the same story? One shard's answers, one verdict file out.

One stage, one module. The router does not name it: the council reaches it
through the tenant that owns this judge (CLAUDE.md section 1a, "A router is the
sharpest case").

This shard opens no ledger, commits nothing, and decides nothing about the thresholds. It
reads the draw the scoring stage wrote, judges the rows this shard owns, and
leaves one file behind for the collecting job to pick up. Before the first of them it
judges the few known-answer pairs the dealing gave it (`judge_canary_pairs`), and ships their
answers beside the reading of its own instrument.

It is handed the instant it must stop by. Where stopping is safe is this shard's
own answer, because only it knows what a unit of work is here, and the file is
written as the shard goes so that stopping early costs the pairs it never started
rather than the ones it had already read.
"""

from __future__ import annotations

import csv
import io
import statistics
import time
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from idhazh import assemble, atomic_write, config
from idhazh.content_similarity_judge import settings as judge_settings
from idhazh.content_similarity_judge.model_reader import ModelReader
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.council_run_record import ShardOutcome
from idhazh.contracts.digest_day import DigestItem
from idhazh.contracts.knobs.content_similarity_canaries import CanaryPair
from idhazh.contracts.story_similarity_pair_verdict import (
    SameStoryVerdict,
    StorySimilarityPairVerdict,
)
from idhazh.contracts.story_similarity_runner_report import StorySimilarityRunnerReport
from idhazh.similarity import judge, stamps
from idhazh.similarity.statistics import reading_statistics
from idhazh.stages import judge_canary_pairs
from idhazh.stages.assemble import _earlier_days
from idhazh.stages.common import LOG, _load_day
from idhazh.telemetry import cpu_throttle, host_control


@dataclass(frozen=True, slots=True)
class ShardReport:
    """What one shard did, what its instrument read, and what its calls cost.

    One payload with three readers - the log line below, the collecting job's
    totals for the night, and the venue's record of the unit that ran. They are
    gathered here because only this loop observes timed-out calls, the
    known-answer calls, and the interval in which the drawn pairs ran.
    """

    date: str
    shard: int
    owned: int
    judged: int
    usable: int

    #: How many drawn pairs named an item the same-story window no longer reaches.
    unreadable: int

    #: How many judged pairs came back outside the grammar. Pairs rather than
    #: calls: a pair whose two readings both came apart is one refusal, and
    #: counting calls would put the funnel out on a real event.
    refused: int

    #: Drawn pairs dropped after an inference request timed out, not grammar refusals.
    timed_out: int

    path: Path

    #: How the shard ended. Reported rather than inferred: a shard that stopped on
    #: its clock and a shard that finished both leave a readable file, and only the
    #: shard knows which of the two it was.
    outcome: ShardOutcome

    #: How this judge's own instrument behaved over the unit, ready to ship. The
    #: tenant carries it to the venue's shipping capability and reads no cell of
    #: it by name.
    metrics: StorySimilarityRunnerReport

    #: What the calls cost, for the venue's own row. `model_calls` is counted at
    #: the seam rather than doubled from the pairs, because a pair read behind a
    #: reasoning span makes four calls and not two. The known-answer pairs' calls
    #: are in these four figures, because they are model time the unit spent, and in
    #: no figure of `metrics`, which describes the drawn pairs.
    model_calls: int
    tokens_in: int
    tokens_out: int
    model_seconds: float
    drawn_pairs_per_minute: float | None
    cgroup_nr_throttled: int | None
    cgroup_throttled_usec: int | None


def stage_judge_item_pairs(
    date: str,
    *,
    run_id: str,
    shard: int,
    shards: int,
    settings: config.Settings,
    digest_root: Path,
    draw_path: Path,
    verdict_path: Path,
    deadline: float,
    canary_pairs: Sequence[CanaryPair],
    base_url: str | None = None,
    reader: ModelReader | None = None,
) -> ShardReport:
    """Judge the rows this shard owns and write them as they are judged.

    `shards` is read rather than ignored. A draw taken at eight shards and judged
    by four would leave half its pairs unread, every shard would report success,
    and the day would be counted as though the missing pairs had never been drawn.

    **`run_id` is the council's own and is handed in.** It goes on the instrument
    row this shard ships. The pair rows keep the run id the draw wrote, which is the
    same council run, because the council mints one name in its planning job and
    hands it to the picking stage and to every unit alike.

    `deadline` is a `time.monotonic()` instant the caller hands over, and this
    shard reads no clock knob of its own. It is checked before a pair and never
    between that pair's two readings. If an inference request times out, the
    pair is abandoned with no verdict row, and the next pair uses the same
    deadline check. Startup probes and other inference failures are not caught here.

    `digest_root` and the window days resolve against the same tree: the earlier
    days come through `_earlier_days`, which reads `common.PUBLIC_ROOT`. A caller
    pointing one somewhere else has to move the other with it.

    **Both paths are handed in and this stage names no root.** The draw has to
    reach this runner from the job that wrote it and the verdicts have to reach
    the job that counts them, so where each one sits is the council's answer
    rather than this stage's.

    **The known-answer pairs this runner owns are judged before its own pairs**, by
    `judge_canary_pairs` and through the same reader. A wrong model, a runtime change that
    breaks the constrained answer or an edited prompt or grammar then shows before the first
    drawn pair; decay late in a run is not something it can find. Their answers go on the
    reading this stage ships and their calls into the cost figures, and no drawn pair, count,
    rate or clock of the reading includes them. `canary_pairs` is required and not defaulted: a
    caller that forgot it would run no check and say nothing, so the pairs a night checks itself
    with are the caller's to name, and a test that is not about them names none.
    """
    stamp = stamps.judge_inputs(settings)
    execution = judge_settings.load(settings.config_dir)
    flush_every = execution.flush_every_pairs
    drawn = _rows_this_shard_owns(draw_path, shard=shard, shards=shards)
    if reader is None:
        reader = ModelReader.from_settings(settings, base_url=base_url)
    items = _items_by_url_key(
        date,
        digest_root=digest_root,
        window_hours=settings.app.assemble.same_story_window_hours,
    )

    canaries = judge_canary_pairs.stage_judge_canary_pairs(
        date,
        shard=shard,
        shards=shards,
        settings=settings,
        deadline=deadline,
        reader=reader,
        canary_pairs=canary_pairs,
    )

    path = verdict_path
    judged: list[StorySimilarityPairVerdict] = []
    readings: list[judge.Judged] = []
    unreadable = 0
    timed_out = 0
    model_calls = canaries.model_calls
    tokens_in = canaries.tokens_in
    tokens_out = canaries.tokens_out
    decode_seconds = 0.0
    decode_seconds_max: float | None = None
    outcome = ShardOutcome.COMPLETED if drawn else ShardOutcome.NOTHING_TO_DO
    observe_host = host_control.enabled(settings.app.observability)
    draw_started = None
    throttle_start = None
    for row in drawn:
        if time.monotonic() >= deadline:
            outcome = ShardOutcome.STOPPED_ON_DEADLINE
            LOG.warning(
                "judge-item-pairs shard=%s date=%s stopped on its deadline with %s of %s "
                "pair(s) judged",
                shard,
                date,
                len(judged),
                len(drawn),
            )
            break
        if draw_started is None:
            throttle_start = cpu_throttle.sample() if observe_host else None
            draw_started = time.monotonic()
        left = items.get(row.left_url_key)
        right = items.get(row.right_url_key)
        if left is None or right is None:
            unreadable += 1
            continue
        cost: judge.Judged | judge.PairTimeoutError
        try:
            verdicts = reader.read_pair(left.summary, right.summary, settings=settings)
        except judge.PairTimeoutError as timeout:
            timed_out += 1
            cost = timeout
            LOG.warning(
                "judge-item-pairs shard=%s date=%s run=%s pair_key=%s inference timed out",
                shard,
                date,
                run_id,
                row.pair_key,
            )
        else:
            cost = verdicts
            readings.append(verdicts)
            judged.append(_with_the_verdict(row, verdicts, stamp=stamp))
            if len(judged) % flush_every == 0:
                atomic_write.write_atomic(path, _as_csv(judged))
        model_calls += cost.calls
        tokens_in += cost.prompt_tokens
        tokens_out += cost.completion_tokens
        decode_seconds += cost.decode_seconds
        decode_seconds_max = max(decode_seconds_max or 0.0, cost.decode_seconds_max)

    draw_seconds = time.monotonic() - draw_started if draw_started is not None else None
    throttle_end = cpu_throttle.sample() if throttle_start is not None else None
    nr_throttled, throttled_usec = (
        throttle_end.since(throttle_start) if throttle_end is not None else (None, None)
    )
    if unreadable:
        LOG.warning(
            "judge-item-pairs shard=%s date=%s skipped %s drawn pair(s) whose items the "
            "window no longer reaches",
            shard,
            date,
            unreadable,
        )

    # A refused pair is judged, written and counted here, and left out of the
    # record later for having no agreed verdict. It is warned about because the
    # shard is the only place that sees them arriving one after another: a
    # decoder that came loose refuses every pair after it, and that is worth
    # reading in the run's log rather than only in the file afterwards.
    refused = reading_statistics(readings).refused
    if refused:
        LOG.warning(
            "judge-item-pairs shard=%s date=%s recorded %s of %s judged pair(s) whose "
            "decode did not open inside the grammar",
            shard,
            date,
            refused,
            len(judged),
        )

    # Unconditional, and after the loop as well as inside it. It is what leaves a
    # header for a shard that judged nothing, and what catches the pairs of a group
    # the cadence had not closed.
    atomic_write.write_atomic(path, _as_csv(judged))
    report = ShardReport(
        date=date,
        shard=shard,
        owned=len(drawn),
        judged=len(judged),
        usable=sum(1 for row in judged if row.readings_agree),
        unreadable=unreadable,
        refused=refused,
        timed_out=timed_out,
        path=path,
        outcome=outcome,
        metrics=_instrument_reading(
            readings,
            date=date,
            run_id=run_id,
            shard=shard,
            dealt=len(drawn),
            unreadable=unreadable,
            timed_out=timed_out,
            stamp=stamp,
            canary_answers=canaries.answers,
            decode_seconds_total=decode_seconds if decode_seconds_max is not None else None,
            decode_seconds_max=decode_seconds_max,
        ),
        model_calls=model_calls,
        tokens_in=tokens_in,
        tokens_out=tokens_out,
        model_seconds=canaries.model_seconds + decode_seconds,
        drawn_pairs_per_minute=(
            len(judged) * 60 / draw_seconds
            if draw_seconds is not None and draw_seconds > 0 else None
        ),
        cgroup_nr_throttled=nr_throttled,
        cgroup_throttled_usec=throttled_usec,
    )
    LOG.info(
        "judge-item-pairs shard=%s date=%s run=%s owned=%s judged=%s usable=%s "
        "unreadable=%s refused=%s timed_out=%s outcome=%s",
        report.shard,
        report.date,
        run_id,
        report.owned,
        report.judged,
        report.usable,
        report.unreadable,
        report.refused,
        report.timed_out,
        report.outcome.value,
    )
    return report


def _instrument_reading(
    readings: Sequence[judge.Judged],
    *,
    date: str,
    run_id: str,
    shard: int,
    dealt: int,
    unreadable: int,
    timed_out: int,
    stamp: stamps.JudgeStamp,
    canary_answers: str | None,
    decode_seconds_total: float | None,
    decode_seconds_max: float | None,
) -> StorySimilarityRunnerReport:
    """How this runner's own instrument behaved, as the reading it ships.

    **`pairs_abandoned` is the remainder.** Neither a timed-out pair nor a pair
    the shard's deadline kept it from starting has a complete reading. Time
    spent on a timed-out pair still belongs in the runner's clocks.

    **A rate over no rows is empty rather than zero.** A shard that read nothing
    measured nothing, and a zero there would read as a shard that measured
    everything and found nothing wrong.

    **`canary_answers` is the one cell that is not about the drawn pairs.** It is what the
    judge said on the known-answer pairs this shard owns, already in the compact text the night's
    row keeps, and it is in none of the counts, rates or clocks here.
    """
    counts = reading_statistics(readings)
    margins = [one.first_token_margin for one in readings if one.first_token_margin is not None]
    payload: dict[str, Any] = {
        "judge_model": stamp.judge_model if decode_seconds_total is not None else None,
        "judge_temperature": stamp.judge_temperature,
        "thinking_spans": 1 if stamp.thinks else 0,
        "prompt_digest": stamp.prompt_digest,
        "grammar_digest": stamp.grammar_digest,
        "judge_policy_version": stamp.judge_policy_version,
        "date": date,
        "run_id": run_id,
        "work_part_index": shard,
        "pairs_dealt": dealt,
        "pairs_valid": counts.valid,
        "pairs_agreed": counts.agreed,
        "pairs_unreadable": unreadable,
        "pairs_refused": counts.refused,
        "pairs_abandoned": dealt - len(readings) - unreadable,
        "pairs_timed_out": timed_out,
        "disagreement_rate": counts.disagreement_rate,
        "unclear_rate": counts.unclear_rate,
        "first_token_margin_median": statistics.median(margins) if margins else None,
        "decode_seconds_total": decode_seconds_total,
        "decode_seconds_max": decode_seconds_max,
        "canary_answers": canary_answers,
    }
    return StorySimilarityRunnerReport.model_validate(payload)


def _rows_this_shard_owns(
    path: Path, *, shard: int, shards: int
) -> list[StorySimilarityPairVerdict]:
    """The draw, filtered to this shard, in the order it was drawn in.

    Read through the contract rather than by column index, so a draw written by a
    build that had one more column is refused here rather than judged under a
    shifted reading of what the score was.
    """
    if not path.exists():
        raise FileNotFoundError(
            f"{path} does not exist, so this shard has nothing to judge. The unit that "
            "picked the work wrote it on a different runner, so it reaches this one only "
            "inside the artifact the council carries between jobs - a draw written "
            "outside that root is gone by the time a shard looks for it"
        )
    with path.open("r", encoding="utf-8", newline="") as handle:
        rows = [StorySimilarityPairVerdict.from_csv_row(cells) for cells in csv.DictReader(handle)]
    beyond = sorted({row.work_part_index for row in rows if row.work_part_index >= shards})
    if beyond:
        raise ValueError(
            f"{path.name} was drawn for more shards than this run has: it carries "
            f"shard(s) {beyond} and this run judges {shards}. Those pairs would never "
            "be read and the day would be counted as though they had never been drawn"
        )
    return [row for row in rows if row.work_part_index == shard]


def _items_by_url_key(
    date: str, *, digest_root: Path, window_hours: float
) -> dict[str, DigestItem]:
    """Every item a drawn pair can name, keyed by the address key the row carries.

    **Guardrail #12 declaration.** Today's published day plus the days the
    same-story window still reaches, which is `ceil(window_hours / 24)` of them -
    two at the 36-hour default. It is the same work on the thousandth day as on
    the third, and it is exactly the read the draw was taken over: a pair the
    draw could name is a pair these days hold.

    Today wins a repeated address. One address published twice is one story, and
    the pair was drawn against today's copy of it.
    """
    found: dict[str, DigestItem] = {}
    for earlier in _earlier_days(date, window_hours=window_hours):
        for item in earlier.items:
            found[derive_url_key(item.source_url)] = item
    today = _load_day(assemble.day_dir(digest_root, date) / "digest.json")
    for item in today.items if today else ():
        found[derive_url_key(item.source_url)] = item
    return found


def _with_the_verdict(
    drawn: StorySimilarityPairVerdict,
    verdicts: judge.Judged,
    *,
    stamp: stamps.JudgeStamp,
) -> StorySimilarityPairVerdict:
    """The drawn row with the judging columns filled in, config stamp and all.

    Rebuilt through the contract rather than copied, so the rule that a verdict
    arrives with the judge that produced it is applied to what this shard wrote
    rather than to what the draw already carried.

    **Every value that describes the ask comes off one stamp.** The stamp reads
    the same entry the shard decodes with, so a row cannot name one model and be
    judged under another, and the temperature written here is the number that
    went out rather than the number the config holds.

    **A refused reading writes an empty verdict rather than raising.** The row
    still carries its clock, its window and `grammar_applied` false, and that is
    the whole point of recording the refusal: a shard that raised here left the
    pair absent, and absent already means nothing drew it.

    **The slice columns are left as the draw wrote them.** The slice, how many pairs
    it held and how many the draw took are known when the draw is made. How many of
    them came back usable, and the chance that follows, are not known to any one
    shard, and the collecting job fills them once it has every reading.
    """
    return StorySimilarityPairVerdict.model_validate(
        drawn.model_dump(mode="json")
        | {
            "version": StorySimilarityPairVerdict.schema_version(),
            "verdict": _word(verdicts.verdict),
            "verdict_swapped": _word(verdicts.verdict_swapped),
            "readings_agree": verdicts.usable,
            "first_token_margin": verdicts.first_token_margin,
            "judge_model": stamp.judge_model,
            "prompt_digest": stamp.prompt_digest,
            "grammar_digest": stamp.grammar_digest,
            "decode_seconds": verdicts.decode_seconds,
            "tokens_in": verdicts.prompt_tokens if verdicts.usage_reported else None,
            "tokens_out": verdicts.completion_tokens if verdicts.usage_reported else None,
            "judge_temperature": stamp.judge_temperature,
            "grammar_applied": verdicts.grammar_applied,
            "first_token_probabilities": verdicts.first_token_window or None,
            "thinking_spans": verdicts.thinking_spans,
            "judge_policy_version": stamp.judge_policy_version,
        }
    )


def _word(verdict: SameStoryVerdict | None) -> str | None:
    """The verdict as the column holds it, and empty where there is none.

    A reading the grammar did not hold has no verdict, and reaching for `.value`
    on it would raise in the one place that exists to write the refusal down.
    """
    return None if verdict is None else verdict.value


def _as_csv(rows: list[StorySimilarityPairVerdict]) -> str:
    """The shard's whole file, header first, written even when the shard judged nothing.

    An empty file with a header is what says the shard ran and found no pair it
    owned. A missing file says the shard died, and the collecting job counts the
    shards that left a file, so the two have to look different.
    """
    columns = StorySimilarityPairVerdict.csv_columns()
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=columns, lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow(row.csv_row())
    return buffer.getvalue()

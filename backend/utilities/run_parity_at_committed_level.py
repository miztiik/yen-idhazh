"""Read the statistics of the standing reading: the service's ids, vectors and recall.

The service runs at the graph level committed in `config/text-encoder/search-settings.json`, which
is what production writes vectors with. It encodes every named text once; the statistics are read
from those vectors, the readers' token ids and the production ranking. Last, it encodes again -
reversed and regrouped - so a reading from an encoder that lets a text's vector depend on its
neighbours is caught before anyone reads it.

`run.statistics` says which of P1, P2, P3 and P5 are read; a run that names fewer reads fewer texts.
"""

from __future__ import annotations

from typing import Any

from utilities.check_arm_reproduces_itself import Reproduction, check_reproduction
from utilities.compare_token_ids import InputIds, compare_input, read_separator_id
from utilities.compare_vector_pairs import CommittedComparison, compare_with_committed
from utilities.count_dropped_tokens import CapReading, read_caps
from utilities.describe_parity_run import ParityRun
from utilities.encode_named_texts import (
    BOUNDARY,
    DAY,
    DEV_ARTICLES,
    RETRIEVAL_DAYS,
    NamedTexts,
    bytes_by_key,
    encode_all,
    name_texts,
)
from utilities.encode_with_service_arm import service_encoder
from utilities.judge_parity_readings import (
    Verdict,
    judge_day_vectors,
    judge_recall,
    judge_token_ids,
)
from utilities.measure_recall_by_arm import RecallReading, measure_recall
from utilities.read_named_token_ids import SOURCES, read_named_token_ids
from utilities.read_untruncated_lengths import read_untruncated_lengths


def _read_vectors(
    run: ParityRun, named: NamedTexts, service_vectors: dict[str, list[float]]
) -> CommittedComparison:
    """P2: the service's bytes against the committed bytes, over the named day's keys."""
    day_texts = named.groups[DAY]
    return compare_with_committed(
        list(day_texts),
        run.inputs.day.committed_by_key(),
        bytes_by_key(day_texts, service_vectors),
    )


def _read_recall(
    run: ParityRun,
    named: NamedTexts,
    query_vectors: list[list[float]],
    service_vectors: dict[str, list[float]],
) -> RecallReading:
    return measure_recall(
        run.inputs.retrieval_days,
        run.inputs.queries,
        query_vectors,
        service_bytes=bytes_by_key(named.groups[RETRIEVAL_DAYS], service_vectors),
        limit=run.assist.result_limit,
        floor=run.assist.similarity_floor,
    )


def _read_token_ids(
    run: ParityRun, named: NamedTexts
) -> tuple[dict[str, InputIds], dict[str, str]]:
    """P1: the service's and the readers' ids over every named text, compared per named input."""
    ids_by_text, reader_runtimes = read_named_token_ids(
        run.root, named.unique(), run.cap, timeout_seconds=run.subprocess_timeout_seconds
    )
    separator_id = read_separator_id(
        run.root / run.encoding.asset_directory / run.encoding.tokenizer_file
    )
    return (
        {
            group: compare_input(
                list(texts),
                {
                    source: {key: ids_by_text[source][text] for key, text in texts.items()}
                    for source in SOURCES
                },
                cap=run.cap,
                separator_id=separator_id,
            )
            for group, texts in named.groups.items()
        },
        reader_runtimes,
    )


def _read_dropped(run: ParityRun, named: NamedTexts) -> dict[str, tuple[CapReading, ...]]:
    """P5: what each cap drops, from one untruncated pass over the named items and articles."""
    return {
        group: read_caps(
            read_untruncated_lengths(
                run.root,
                list(named.groups[group].values()),
                timeout_seconds=run.subprocess_timeout_seconds,
            ),
            run.reported_caps,
        )
        for group in (DAY, RETRIEVAL_DAYS, DEV_ARTICLES)
    }


def _reproduction_verdict(reproduction: Reproduction) -> Verdict:
    reproduced = f"{reproduction.identical} of {reproduction.texts_checked}"
    extended = " (extended to every text it encoded)" if reproduction.extended_to_every_text else ""
    return Verdict(
        "Oracle",
        "instrument reproduces itself",
        reproduction.reproduces,
        "",
        f"asked again in reverse order and in other groups, {reproduction.arm} reproduced "
        f"{reproduced} texts{extended}",
    )


def measure_at_committed_level(run: ParityRun) -> dict[str, Any]:
    """The statistics `run.statistics` names, and whether the instrument reproduces itself."""
    wanted = run.statistics
    service = service_encoder(run.cap, run.settings.config_dir)
    named = name_texts(run.inputs)
    measured: dict[str, Any] = {}
    verdicts: list[Verdict] = []
    vectors: dict[str, list[float]] = {}
    cited: set[str] = set()

    if "p1" in wanted:
        # First: it is cheap and depends most on what this machine has installed, so a fault in a
        # reader's runtime stops the run before the encoding is paid for.
        token_ids, reader_runtimes = _read_token_ids(run, named)
        measured["token_ids"] = token_ids
        measured["reader_runtimes"] = reader_runtimes
        verdicts.append(judge_token_ids(token_ids, run.thresholds))
    if wanted & {"p2", "p3"}:
        vectors = encode_all(service, named.search_texts(), "service search vectors")
    if "p2" in wanted:
        comparison = _read_vectors(run, named, vectors)
        measured["day_vectors"] = comparison
        verdicts.append(judge_day_vectors(comparison, run.thresholds))
        cited |= {
            named.groups[DAY][row.key]
            for row in comparison.service_against_committed.worst_rows
            if row.key in named.groups[DAY]
        }
    if "p3" in wanted:
        query_vectors = service.encode([query.query for query in run.inputs.queries])
        recall = _read_recall(run, named, query_vectors, vectors)
        measured["recall"] = recall
        verdicts.append(judge_recall(recall, run.thresholds))
        cited |= {
            named.groups[RETRIEVAL_DAYS][moved.key]
            for moved in recall.moved
            if moved.key in named.groups[RETRIEVAL_DAYS]
        }
    if "p5" in wanted:
        measured["dropped_tokens"] = _read_dropped(run, named)
    if vectors:
        second_pass = [
            *named.groups[DAY].values(),
            *named.groups[BOUNDARY].values(),
            *sorted(cited),
        ]
        reproduction = check_reproduction("service", service, vectors, second_pass)
        measured["reproduces_itself"] = reproduction
        verdicts.insert(0, _reproduction_verdict(reproduction))
    measured["verdicts"] = verdicts
    return measured

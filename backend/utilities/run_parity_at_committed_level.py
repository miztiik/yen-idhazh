"""Read the statistics of Table P that the committed graph level answers.

The service runs at the graph level committed in `config/text-encoder/search-settings.json`, which
is what production writes vectors with. Each arm encodes every named text once; the statistics are
read from those vectors, the readers' token ids and the production decision code. Last, each arm
encodes again - reversed and regrouped - so a reading from an encoder that lets a text's vector
depend on its neighbours is caught before anyone reads it.

`run.statistics` says which of P1, P2, P3, P4, P5 and P7 are read; a run that names fewer reads
fewer texts. Timings are taken before the second pass, from the calls the statistics used.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from idhazh.classification import ClassificationContext
from utilities.check_arm_reproduces_itself import Reproduction, check_reproduction
from utilities.compare_summary_coherence import compare_coherence
from utilities.compare_tag_decisions import DecisionReading, compare_decisions
from utilities.compare_token_ids import InputIds, compare_input, read_separator_id
from utilities.compare_vector_pairs import ArmComparison, compare_arms
from utilities.count_dropped_tokens import CapReading, read_caps
from utilities.decide_dev_labels import decide_for_arm, load_tag_context
from utilities.describe_parity_run import ParityRun
from utilities.encode_named_texts import (
    BOUNDARY,
    DAY,
    DEV_ARTICLES,
    FIRST_PASS_GROUP,
    RETRIEVAL_DAYS,
    NamedTexts,
    bytes_by_key,
    encode_all,
    name_texts,
)
from utilities.encode_with_python_arm import python_encoder, python_untruncated_lengths
from utilities.encode_with_service_arm import service_encoder
from utilities.judge_parity_readings import (
    Verdict,
    judge_coherence,
    judge_day_vectors,
    judge_recall,
    judge_tag_decisions,
    judge_token_ids,
)
from utilities.measure_recall_by_arm import RecallReading, measure_recall
from utilities.read_named_token_ids import SOURCES, read_named_token_ids
from utilities.read_parity_inputs import BOUNDARY_TEXTS
from utilities.time_encoder_calls import TimedEncoder, describe_timings, time_passes, warmed


@dataclass(frozen=True, slots=True)
class _Arms:
    python_search: TimedEncoder
    service_search: TimedEncoder
    python_tags: TimedEncoder
    service_tags: TimedEncoder


def _arms(run: ParityRun) -> _Arms:
    """Each encoder is warmed with one text first, so loading is not counted against it."""
    warm = BOUNDARY_TEXTS[0]
    config_dir = run.settings.config_dir
    return _Arms(
        python_search=warmed(python_encoder(run.root, run.assist, run.cap), warm),
        service_search=warmed(service_encoder(run.cap, config_dir), warm),
        python_tags=warmed(python_encoder(run.root, run.assist, run.encoding.max_tokens), warm),
        service_tags=warmed(service_encoder(run.encoding.max_tokens, config_dir), warm),
    )


def _read_vectors(
    run: ParityRun,
    named: NamedTexts,
    python_vectors: dict[str, list[float]],
    service_vectors: dict[str, list[float]],
) -> ArmComparison:
    """P2, and P5's byte and neighbour readings: the named day, three pairs over its keys."""
    day = run.inputs.day
    day_texts = named.groups[DAY]
    return compare_arms(
        list(day_texts),
        day.committed_by_key(),
        bytes_by_key(day_texts, python_vectors),
        bytes_by_key(day_texts, service_vectors),
        python_floats={key: python_vectors[text] for key, text in day_texts.items()},
        service_floats={key: service_vectors[text] for key, text in day_texts.items()},
    )


def _read_recall(
    run: ParityRun,
    named: NamedTexts,
    arms: _Arms,
    python_vectors: dict[str, list[float]],
    service_vectors: dict[str, list[float]],
) -> RecallReading:
    retrieval_texts = named.groups[RETRIEVAL_DAYS]
    return measure_recall(
        run.inputs.retrieval_days,
        run.inputs.queries,
        arms.python_search.encode([query.query for query in run.inputs.queries]),
        python_bytes=bytes_by_key(retrieval_texts, python_vectors),
        service_bytes=bytes_by_key(retrieval_texts, service_vectors),
        limit=run.assist.result_limit,
        floor=run.assist.similarity_floor,
    )


def _read_tag_decisions(
    run: ParityRun, arms: _Arms, context: ClassificationContext
) -> DecisionReading:
    ceiling = run.settings.app.run.safety_ceiling_per_run
    articles = run.inputs.dev_articles
    return compare_decisions(
        context,
        [article.url_key for article in articles],
        decide_for_arm(
            context,
            arms.python_tags,
            articles,
            max_items=ceiling,
            timeout_seconds=run.subprocess_timeout_seconds,
        ),
        decide_for_arm(
            context,
            arms.service_tags,
            articles,
            max_items=ceiling,
            timeout_seconds=run.subprocess_timeout_seconds,
        ),
    )


def _read_token_ids(
    run: ParityRun, named: NamedTexts
) -> tuple[dict[str, InputIds], dict[str, str]]:
    """P1: the four readers' ids over every named text, compared per named input."""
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
            python_untruncated_lengths(run.root, list(named.groups[group].values())),
            run.reported_caps,
        )
        for group in (DAY, RETRIEVAL_DAYS, DEV_ARTICLES)
    }


def _reproduction_verdict(reproductions: list[Reproduction]) -> Verdict:
    checked = "; ".join(
        f"{r.arm} reproduced {r.identical} of {r.texts_checked} texts"
        + (" (extended to every text it encoded)" if r.extended_to_every_text else "")
        for r in reproductions
    )
    return Verdict(
        "Oracle",
        "instrument reproduces itself",
        all(r.reproduces for r in reproductions),
        "",
        f"asked again in reverse order and in other groups, {checked}",
    )


def measure_at_committed_level(run: ParityRun) -> dict[str, Any]:
    """The statistics `run.statistics` names, and whether the instrument reproduces itself."""
    wanted = run.statistics
    arms = _arms(run)
    context, target_texts = load_tag_context(run.settings, run.encoding, run.root)
    named = name_texts(run.inputs, target_texts)
    measured: dict[str, Any] = {"phase": "committed graph level"}
    verdicts: list[Verdict] = []
    python_vectors: dict[str, list[float]] = {}
    service_vectors: dict[str, list[float]] = {}
    cited: set[str] = set()

    if "p1" in wanted:
        # First: it is cheap and depends most on what this machine has installed, so a fault in a
        # reader's runtime stops the run before the hour of encoding is paid for.
        token_ids, reader_runtimes = _read_token_ids(run, named)
        measured["token_ids"] = token_ids
        measured["reader_runtimes"] = reader_runtimes
        verdicts.append(judge_token_ids(token_ids, run.thresholds))
    if wanted & {"p2", "p3"}:
        search_texts = named.search_texts()
        python_vectors = encode_all(arms.python_search, search_texts, "python search vectors")
        service_vectors = encode_all(arms.service_search, search_texts, "service search vectors")
    if "p2" in wanted:
        vectors = _read_vectors(run, named, python_vectors, service_vectors)
        measured["day_vectors"] = vectors
        verdicts.append(judge_day_vectors(vectors, run.thresholds))
        cited |= {
            named.groups[DAY][row.key]
            for row in vectors.service_against_python.worst_rows
            if row.key in named.groups[DAY]
        }
    if "p3" in wanted:
        recall = _read_recall(run, named, arms, python_vectors, service_vectors)
        measured["recall"] = recall
        verdicts.append(judge_recall(recall, run.thresholds))
        cited |= {
            named.groups[RETRIEVAL_DAYS][moved.key]
            for moved in recall.moved
            if moved.key in named.groups[RETRIEVAL_DAYS]
        }
    if "p4" in wanted:
        tags = _read_tag_decisions(run, arms, context)
        measured["tag_decisions"] = tags
        verdicts.append(judge_tag_decisions(tags, run.thresholds))
    if "p7" in wanted:
        coherence = compare_coherence(
            run.inputs.day, run.inputs.eval_rows, arms.python_search, arms.service_search
        )
        measured["coherence"] = coherence
        verdicts.append(judge_coherence(coherence, run.thresholds))
    measured["timings"] = describe_timings(
        python_search=arms.python_search,
        service_search=arms.service_search,
        python_tags=arms.python_tags,
        service_tags=arms.service_tags,
    )
    day_texts = list(named.groups[DAY].values())
    measured["day_text_timing"] = {
        "python": time_passes(arms.python_search, day_texts, run.timing_passes, FIRST_PASS_GROUP),
        "service": time_passes(arms.service_search, day_texts, run.timing_passes, FIRST_PASS_GROUP),
    }
    if "p5" in wanted:
        measured["dropped_tokens"] = _read_dropped(run, named)
    if python_vectors:
        second_pass = [
            *named.groups[DAY].values(),
            *named.groups[BOUNDARY].values(),
            *sorted(cited),
        ]
        reproductions = [
            check_reproduction("python", arms.python_search, python_vectors, second_pass),
            check_reproduction("service", arms.service_search, service_vectors, second_pass),
        ]
        measured["reproduces_itself"] = reproductions
        verdicts.insert(0, _reproduction_verdict(reproductions))
    measured["verdicts"] = verdicts
    return measured

"""Read P6: what the engine's basic graph level does to vectors, recall and tag decisions.

The service must be running at `basic` (its settings file edited on the measurement branch, never
here); the instrument refuses to run this phase against any other level. Python is read twice: at
the level the service runs at, which is what the byte comparison needs, and at production's own
level, which is the corpus a reader has today and so the baseline for recall and tag decisions.
Option R4 of the plan re-encodes every published vector at this level, so the question is how far
that corpus is from the one in use.
"""

from __future__ import annotations

import dataclasses
from typing import Any

from utilities.compare_tag_decisions import compare_decisions
from utilities.compare_vector_pairs import compare_arms, compare_bytes
from utilities.decide_dev_labels import decide_for_arm, load_tag_context
from utilities.describe_parity_run import ParityRun
from utilities.encode_named_texts import (
    DAY,
    FIRST_PASS_GROUP,
    RETRIEVAL_DAYS,
    bytes_by_key,
    encode_all,
    name_texts,
)
from utilities.encode_with_python_arm import python_encoder, python_encoder_at_level
from utilities.encode_with_service_arm import service_encoder
from utilities.judge_parity_readings import Verdict, judge_recall, judge_tag_decisions
from utilities.measure_recall_by_arm import measure_recall
from utilities.read_parity_inputs import BOUNDARY_TEXTS
from utilities.time_encoder_calls import describe_timings, time_passes, warmed

BASIC = "basic"


def _diagnostic(verdict: Verdict, statistic: str) -> Verdict:
    return dataclasses.replace(verdict, statistic=statistic, role="diagnostic: prices option R4")


def measure_at_basic_level(run: ParityRun) -> dict[str, Any]:
    """The service at basic against Python at basic, and against Python at production's level."""
    assist, encoding, cap = run.assist, run.encoding, run.cap
    inputs = run.inputs
    config_dir = run.settings.config_dir
    warm = BOUNDARY_TEXTS[0]
    python_search = warmed(python_encoder(run.root, assist, cap), warm)
    python_basic = warmed(python_encoder_at_level(run.root, cap, BASIC), warm)
    service_basic = warmed(service_encoder(cap, config_dir), warm)
    python_tags = warmed(python_encoder(run.root, assist, encoding.max_tokens), warm)
    service_tags = warmed(service_encoder(encoding.max_tokens, config_dir), warm)
    context, target_texts = load_tag_context(run.settings, encoding, run.root)
    named = name_texts(inputs, target_texts)
    day_texts, retrieval_texts = named.groups[DAY], named.groups[RETRIEVAL_DAYS]
    needed = [*day_texts.values(), *retrieval_texts.values()]

    python_vectors = encode_all(python_search, needed, "python at production's level")
    service_vectors = encode_all(service_basic, needed, "service at basic")
    python_basic_vectors = encode_all(python_basic, list(day_texts.values()), "python at basic")

    python_day = bytes_by_key(day_texts, python_vectors)
    service_day = bytes_by_key(day_texts, service_vectors)
    basic_against_basic = compare_bytes(
        list(day_texts),
        service_day,
        bytes_by_key(day_texts, python_basic_vectors),
        left_floats={key: service_vectors[text] for key, text in day_texts.items()},
        right_floats={key: python_basic_vectors[text] for key, text in day_texts.items()},
    )
    committed = inputs.day.committed_by_key()
    against_production = compare_arms(
        list(day_texts),
        committed,
        python_day,
        service_day,
        python_floats={key: python_vectors[text] for key, text in day_texts.items()},
        service_floats={key: service_vectors[text] for key, text in day_texts.items()},
    )
    recall = measure_recall(
        inputs.retrieval_days,
        inputs.queries,
        python_search.encode([query.query for query in inputs.queries]),
        python_bytes=bytes_by_key(retrieval_texts, python_vectors),
        service_bytes=bytes_by_key(retrieval_texts, service_vectors),
        limit=assist.result_limit,
        floor=assist.similarity_floor,
    )
    max_items = run.settings.app.run.safety_ceiling_per_run
    tags = compare_decisions(
        context,
        [article.url_key for article in inputs.dev_articles],
        decide_for_arm(
            context,
            python_tags,
            inputs.dev_articles,
            max_items=max_items,
            timeout_seconds=run.subprocess_timeout_seconds,
        ),
        decide_for_arm(
            context,
            service_tags,
            inputs.dev_articles,
            max_items=max_items,
            timeout_seconds=run.subprocess_timeout_seconds,
        ),
    )
    timings = describe_timings(
        python_at_production_level=python_search,
        python_at_basic=python_basic,
        service_at_basic=service_basic,
        python_tags=python_tags,
        service_tags_at_basic=service_tags,
    )
    day_text_list = list(day_texts.values())
    day_text_timing = {
        name: time_passes(encoder, day_text_list, run.timing_passes, FIRST_PASS_GROUP)
        for name, encoder in (
            ("python_at_production_level", python_search),
            ("python_at_basic", python_basic),
            ("service_at_basic", service_basic),
        )
    }
    return {
        "phase": "basic graph level",
        "verdicts": [
            _diagnostic(judge_recall(recall, run.thresholds), "P6 recall (P3 at basic)"),
            _diagnostic(
                judge_tag_decisions(tags, run.thresholds), "P6 tag decisions (P4 at basic)"
            ),
        ],
        "service_at_basic_against_python_at_basic": basic_against_basic,
        "service_at_basic_against_python_and_committed": against_production,
        "recall": recall,
        "tag_decisions": tags,
        "timings": timings,
        "day_text_timing": day_text_timing,
    }

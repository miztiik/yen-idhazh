"""Define what editorial classification Turn 1 may write and where it belongs."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from string import Template
from typing import Any, NamedTuple

from idhazh.contracts.item_health import STANCE_COLUMNS, editorial_classification_cells
from idhazh.contracts.knobs.prompts import PromptFile
from idhazh.contracts.taxonomy import Taxonomy
from idhazh.load_prompt_text import load_prompt_text

item_health_cells = editorial_classification_cells
__all__ = [
    "STANCE_COLUMNS",
    "ClassificationProseError",
    "EditorialClassification",
    "apply_stance_gate",
    "classification_prompt_block",
    "classification_schema",
    "clean_classification_prose",
    "has_classification_vocabulary",
    "item_health_cells",
]


class EditorialClassification(NamedTuple):
    """Turn 1's validated classification with both untouched raw stances and gated values."""

    article_kind: str | None
    sentiment: str
    raw_stances: dict[str, str]
    stances: dict[str, str] | None
    stance_gate_open: bool


class ClassificationProseError(ValueError):
    """Classification appears in a reader field and cannot be safely removed."""


def has_classification_vocabulary(taxonomy: Taxonomy | None) -> bool:
    """True when the taxonomy declares active article_kinds, sentiments, and stance_axes."""
    if taxonomy is None:
        return False
    return bool(
        taxonomy.active_article_kinds()
        and taxonomy.active_sentiments()
        and taxonomy.active_stance_axes()
    )


def classification_prompt_block(
    taxonomy: Taxonomy | None, *, prompt_file: PromptFile, config_dir: Path,
) -> str:
    """Render the classification instructions using only the active taxonomy."""
    if not has_classification_vocabulary(taxonomy):
        return ""
    assert taxonomy is not None
    axes = taxonomy.active_stance_axes()
    stance_lines: list[str] = []
    for axis in axes:
        poles = "; ".join(f"{pole.id}: {pole.definition}" for pole in axis.poles)
        stance_lines.append(f"- {axis.id} ({axis.question}): {poles} (else {axis.decline_id})")
    # The file terminator is not part of the inline system prompt.
    template = Template(load_prompt_text(config_dir, prompt_file).removesuffix("\n"))
    return template.substitute(
        article_kinds="\n".join(
            f"- {entry.id}: {entry.definition}" for entry in taxonomy.active_article_kinds()
        ),
        sentiments="\n".join(
            f"- {entry.id}: {entry.definition}" for entry in taxonomy.active_sentiments()
        ),
        stance_axes="\n".join(stance_lines),
        stance_questions="\n".join(
            f"- {axis.id}: {axis.question} (else {axis.decline_id})" for axis in axes
        ),
    )


def classification_schema(taxonomy: Taxonomy | None) -> dict[str, Any] | None:
    """Closed-enum JSON Schema for Turn 1's classification object, derived from Taxonomy."""
    if not has_classification_vocabulary(taxonomy):
        return None
    assert taxonomy is not None
    kinds = [entry.id for entry in taxonomy.active_article_kinds()]
    sentiments = [entry.id for entry in taxonomy.active_sentiments()]
    axes = taxonomy.active_stance_axes()
    stance_props = {
        axis.id: {
            "type": "string",
            "enum": [*(pole.id for pole in axis.poles), axis.decline_id],
        }
        for axis in axes
    }
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["article_kind", "sentiment", "stances"],
        "properties": {
            "article_kind": {"type": "string", "enum": kinds},
            "sentiment": {"type": "string", "enum": sentiments},
            "stances": {
                "type": "object",
                "additionalProperties": False,
                "required": [axis.id for axis in axes],
                "properties": stance_props,
            },
        },
    }


def apply_stance_gate(
    raw: object,
    *,
    taxonomy: Taxonomy,
) -> EditorialClassification:
    """Validate Turn 1's classification against Taxonomy and gate stances by story format."""
    if not isinstance(raw, Mapping):
        raise ValueError("classification must be a JSON object")
    if set(raw) - {"article_kind"} != {"sentiment", "stances"}:
        raise ValueError(
            "classification must carry sentiment, stances, and optionally article_kind"
        )

    active_kinds = {entry.id for entry in taxonomy.active_article_kinds()}
    active_sentiments = {entry.id for entry in taxonomy.active_sentiments()}
    active_axes = taxonomy.active_stance_axes()

    reported_kind = raw.get("article_kind")
    if reported_kind is not None and not isinstance(reported_kind, str):
        raise ValueError("article_kind must be a string or null")
    article_kind = reported_kind if reported_kind in active_kinds else None

    sentiment = raw["sentiment"]
    if not isinstance(sentiment, str) or sentiment not in active_sentiments:
        raise ValueError("unknown sentiment")

    raw_stances_obj = raw["stances"]
    if not isinstance(raw_stances_obj, Mapping):
        raise ValueError("classification.stances must be a JSON object")
    expected_axes = {axis.id for axis in active_axes}
    if set(raw_stances_obj.keys()) != expected_axes:
        raise ValueError("classification.stances must carry every active stance axis")

    raw_stances: dict[str, str] = {}
    for axis in active_axes:
        allowed = {*(pole.id for pole in axis.poles), axis.decline_id}
        value = raw_stances_obj[axis.id]
        if not isinstance(value, str) or value not in allowed:
            raise ValueError(f"unknown stance value for {axis.id}")
        raw_stances[axis.id] = value

    gate_open = taxonomy.stance_gate_opens(article_kind)
    stances = None
    if article_kind is not None:
        stances = (
            dict(raw_stances)
            if gate_open
            else {axis.id: axis.decline_id for axis in active_axes}
        )
    return EditorialClassification(
        article_kind=article_kind,
        sentiment=sentiment,
        raw_stances=raw_stances,
        stances=stances,
        stance_gate_open=gate_open,
    )


def _metadata_assignment(line: str, keys: set[str]) -> tuple[str, str] | None:
    key, colon, value = line.partition(":")
    key = key.strip()
    if colon and key.strip("\"'") in keys:
        return key, value.strip()
    return None


def clean_classification_prose(
    *,
    title: str,
    summary: str,
    classified: EditorialClassification | None,
    taxonomy: Taxonomy,
) -> str:
    """Remove only trailing assignments that duplicate validated classification."""
    values = (
        {
            **classified.raw_stances,
            "article_kind": classified.article_kind,
            "sentiment": classified.sentiment,
        }
        if classified is not None
        else {}
    )
    keys = {
        "article_kind", "sentiment", "classification", "stances",
        *(axis.id for axis in taxonomy.active_stance_axes()),
    }
    if any(_metadata_assignment(line, keys) for line in title.splitlines()):
        raise ClassificationProseError("the title contains classification metadata")

    lines = summary.rstrip().splitlines(keepends=True)
    end = len(lines)
    while end:
        assignment = _metadata_assignment(lines[end - 1], keys)
        if assignment is None or values.get(assignment[0]) != assignment[1]:
            break
        end -= 1
        while end and not lines[end - 1].strip():
            end -= 1

    if any(_metadata_assignment(line, keys) for line in lines[:end]):
        raise ClassificationProseError("the summary contains unmatched classification metadata")
    if end == len(lines):
        return summary
    if not end:
        raise ClassificationProseError("the summary contains only classification metadata")
    return "".join(lines[:end]).rstrip()

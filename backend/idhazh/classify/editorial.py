"""Build Turn 1 classification prompt/schema from Taxonomy and apply the stance filter."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, NamedTuple

from idhazh.contracts.taxonomy import Taxonomy

#: Axis slug to flat ItemHealthRow column stem.
STANCE_COLUMNS: tuple[tuple[str, str], ...] = (
    ("stance-on-change", "stance_on_change"),
    ("stance-on-economic-power", "stance_on_economic_power"),
    ("stance-on-state-power", "stance_on_state_power"),
    ("stance-on-borders", "stance_on_borders"),
    ("stance-on-personal-sphere", "stance_on_personal_sphere"),
)


class EditorialClassification(NamedTuple):
    """Turn 1's validated classification with both untouched raw stances and gated values."""

    article_kind: str
    sentiment: str
    raw_stances: dict[str, str]
    stances: dict[str, str]
    stance_gate_open: bool


def has_classification_vocabulary(taxonomy: Taxonomy | None) -> bool:
    """True when the taxonomy declares active article_kinds, sentiments, and stance_axes."""
    if taxonomy is None:
        return False
    return bool(
        taxonomy.active_article_kinds()
        and taxonomy.active_sentiments()
        and taxonomy.active_stance_axes()
    )


def classification_prompt_block(taxonomy: Taxonomy | None) -> str:
    """Turn 1 classification addendum rendered directly from config/taxonomy.json."""
    if not has_classification_vocabulary(taxonomy):
        return ""
    assert taxonomy is not None
    return (
        "CLASSIFICATION (decode after \"summary\"; never mention, explain, or defend "
        "classification choices inside \"title\" or \"summary\"):\n"
        + taxonomy.classification_definition_block()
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
    raw: Mapping[str, Any],
    *,
    taxonomy: Taxonomy,
    source_kind: str | None = None,
) -> EditorialClassification:
    """Validate Turn 1's classification against Taxonomy and gate stances by story format."""
    if not isinstance(raw, Mapping):
        raise ValueError("classification must be a JSON object")
    expected_top = {"article_kind", "sentiment", "stances"}
    if set(raw.keys()) != expected_top:
        raise ValueError("classification must carry exactly article_kind, sentiment, and stances")

    active_kinds = {entry.id for entry in taxonomy.active_article_kinds()}
    active_sentiments = {entry.id for entry in taxonomy.active_sentiments()}
    active_axes = taxonomy.active_stance_axes()

    article_kind = raw["article_kind"]
    if not isinstance(article_kind, str) or article_kind not in active_kinds:
        raise ValueError(f"unknown article_kind: {article_kind!r}")

    sentiment = raw["sentiment"]
    if not isinstance(sentiment, str) or sentiment not in active_sentiments:
        raise ValueError(f"unknown sentiment: {sentiment!r}")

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
            raise ValueError(f"unknown stance value for {axis.id}: {value!r}")
        raw_stances[axis.id] = value

    gate_open = taxonomy.stance_gate_opens(article_kind, source_kind)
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


def item_health_cells(
    *,
    article_kind: str | None,
    sentiment: str | None,
    stance_gate_open: bool | None,
    stances: Mapping[str, str] | None,
    raw_stances: Mapping[str, str] | None,
) -> dict[str, Any]:
    """Flatten effective and raw classification values into ItemHealthRow columns."""
    cells: dict[str, Any] = {
        "article_kind": article_kind,
        "sentiment": sentiment,
        "stance_gate_open": stance_gate_open,
    }
    for axis_id, column in STANCE_COLUMNS:
        cells[column] = None if stances is None else stances.get(axis_id)
    for axis_id, column in STANCE_COLUMNS:
        cells[f"raw_{column}"] = None if raw_stances is None else raw_stances.get(axis_id)
    return cells

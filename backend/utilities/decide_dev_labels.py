"""What does one encoder decide for each dev-split article, with the code production decides with?

Each arm encodes the comparison groups' target texts and every article for itself, scores each
article against each target with the dot product production uses (unquantised floats, no int8
rounding) and hands the scores to the code production decides with: the TypeScript command that
chooses a section and the lenses (`decide-digest-labels.ts`, driven through `work.py`) and
`classification._semantic_fields` for events and entities.

The three names this module takes from `work.py` and `classification.py` are module-private there.
They are taken on purpose: the measurement is only worth reading if the decision code is the
production code and not a copy of it, and Row #15 swaps the encoder in `ClassificationContext`
without touching them. `test_measure_encoder_parity.py` holds the Python arm's scores and decisions
equal to what `collect_label_evidence` makes for the same text.
"""

from __future__ import annotations

import dataclasses
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from idhazh import classification
from idhazh.classification import ClassificationContext, Group, Target
from idhazh.classification import _semantic_fields as decide_events_and_entities
from idhazh.config import Settings
from idhazh.contracts.knobs.classification_encoding import ClassificationEncodingConfig
from idhazh.evals.embedding_metrics import Encoder
from idhazh.pack_vectors import cosine
from idhazh.stages.work import _bind_label_reply as bind_label_reply
from idhazh.stages.work import _label_json as label_json
from idhazh.stages.work import _run_label_command as run_label_command
from utilities.read_parity_inputs import DevArticle

#: What one article is decided on, in the order they are reported.
DECISION_GROUPS: Final = ("sections", "tags", "events", "entities")
#: A reply is a few dozen bytes an article; this bounds a runaway command and decides nothing.
_REPLY_BYTES_PER_ITEM: Final = 4096

Assigned = str | tuple[str, ...] | None


@dataclass(frozen=True, slots=True)
class Decision:
    sections: str | None
    tags: tuple[str, ...]
    events: tuple[str, ...]
    entities: tuple[str, ...]

    def of(self, group: str) -> Assigned:
        assigned: Assigned = getattr(self, group)
        return assigned


@dataclass(frozen=True, slots=True)
class ArmDecisions:
    decisions: Mapping[str, Decision]
    #: Scores by article key, then comparison group id, then target id: what decisions came from.
    scores: Mapping[str, Mapping[str, Mapping[str, float]]]


def _strings(value: object) -> tuple[str, ...]:
    if not isinstance(value, list) or not all(isinstance(entry, str) for entry in value):
        raise ValueError("a decided set must be a list of strings")
    return tuple(value)


def _section(value: object) -> str | None:
    if value is not None and not isinstance(value, str):
        raise ValueError("a decided section must be a string or none")
    return value


def load_tag_context(
    settings: Settings, encoding: ClassificationEncodingConfig, root: Path
) -> tuple[ClassificationContext, dict[str, str]]:
    """The production context for the committed groups, and each target's text by key."""
    context = classification.load_context(
        config=encoding,
        repo_root=root,
        config_dir=settings.config_dir,
        taxonomy=settings.taxonomy,
        watchlist=settings.watchlist,
    )
    targets = {
        f"{group.config.id}/{target.id}": target.text
        for group in context.groups
        for target in group.targets
    }
    return context, targets


def arm_context(context: ClassificationContext, encoder: Encoder) -> ClassificationContext:
    """The production groups, each target carrying this encoder's own vector for its text."""
    texts = [target.text for group in context.groups for target in group.targets]
    vectors = iter(encoder.encode(texts))
    groups = tuple(
        Group(
            config=group.config,
            targets=tuple(
                Target(
                    id=target.id,
                    text=target.text,
                    evidence_phrases=target.evidence_phrases,
                    vector=tuple(next(vectors)),
                )
                for target in group.targets
            ),
        )
        for group in context.groups
    )
    return dataclasses.replace(context, groups=groups)


def _decide_sections_and_tags(
    context: ClassificationContext,
    scores: Mapping[str, Mapping[str, Mapping[str, float]]],
    *,
    max_items: int,
    timeout_seconds: float,
) -> dict[str, dict[str, object]]:
    """The section and the lenses, from the command production runs, in batches it accepts."""
    sections, tags = classification.current_label_groups(context)
    section_ids = [target.id for target in sections.targets]
    tag_ids = [target.id for target in tags.targets]
    keys = list(scores)
    # The command names items by an item id; the position stands in for one.
    item_ids = {key: f"dev-{position:04d}" for position, key in enumerate(keys, start=1)}
    decided: dict[str, dict[str, object]] = {}
    for start in range(0, len(keys), max_items):
        window = keys[start : start + max_items]
        request = label_json(
            {
                "max_items": max_items,
                "sections": {
                    "ids": section_ids,
                    "floor": sections.config.minimum_similarity,
                    "margin": sections.config.ambiguity_margin,
                },
                "tags": {"ids": tag_ids, "floor": tags.config.minimum_similarity},
                "items": [
                    {
                        "item_id": item_ids[key],
                        "kind": "semantic",
                        "sections": scores[key][sections.config.id],
                        "tags": scores[key][tags.config.id],
                    }
                    for key in window
                ],
            }
        )
        reply = run_label_command(
            request,
            deadline=time.monotonic() + timeout_seconds,
            reply_limit=_REPLY_BYTES_PER_ITEM * len(window),
        )
        by_item = bind_label_reply(
            reply,
            item_ids={item_ids[key] for key in window},
            sections=section_ids,
            tags=tag_ids,
        )
        decided.update({key: by_item[item_ids[key]] for key in window})
    return decided


def decide_for_arm(
    context: ClassificationContext,
    encoder: Encoder,
    articles: Sequence[DevArticle],
    *,
    max_items: int,
    timeout_seconds: float,
) -> ArmDecisions:
    """Encode this arm's targets and each article alone, as production does, and decide them."""
    arm = arm_context(context, encoder)
    scores: dict[str, dict[str, dict[str, float]]] = {}
    fields: dict[str, dict[str, object]] = {}
    for article in articles:
        (vector,) = encoder.encode([article.text])
        by_group = {
            group.config.id: {
                target.id: cosine(vector, list(target.vector or ())) for target in group.targets
            }
            for group in arm.groups
        }
        scores[article.url_key] = by_group
        fields[article.url_key] = decide_events_and_entities(
            arm, by_group, article.text, legacy=False
        )
    labels = _decide_sections_and_tags(
        arm, scores, max_items=max_items, timeout_seconds=timeout_seconds
    )
    return ArmDecisions(
        decisions={
            key: Decision(
                sections=_section(labels[key]["section_id"]),
                tags=_strings(labels[key]["tags"]),
                events=_strings(fields[key]["events"]),
                entities=_strings(fields[key]["entities"]),
            )
            for key in scores
        },
        scores=scores,
    )

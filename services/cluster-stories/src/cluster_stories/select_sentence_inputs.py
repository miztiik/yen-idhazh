"""Which exact original sentences and corpus-only weights represent an eligible article?"""

import math
import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING

from cluster_stories.declare_representation_contracts import (
    Representation,
    RepresentationFailure,
    SentenceSettings,
)
from cluster_stories.read_sentence_evidence import SentenceEvidence

if TYPE_CHECKING:
    from text_analysis.declare_api_contracts import EvidenceSpan, SentenceSpan

# Unicode word boundaries are a text-format rule, not an operator vocabulary.
TERM_PATTERN = re.compile(r"\b[^\W_]+\b")


@dataclass(frozen=True, slots=True)
class SentenceInput:
    texts: tuple[str, ...]
    weights: tuple[float, ...]
    fallback: bool = False


def validate_sentence_evidence(
    text: str, evidence: SentenceEvidence, settings: SentenceSettings
) -> tuple["SentenceSpan", ...]:
    if len(evidence.sentences) > settings.max_sentences_per_article:
        raise RepresentationFailure("SENTENCE_LIMIT")
    previous_end = 0
    for index, sentence in enumerate(evidence.sentences):
        if (
            sentence.sentence_index != index
            or sentence.start_char < previous_end
            or not _valid_span(text, sentence)
            or text[previous_end : sentence.start_char].strip()
        ):
            raise RepresentationFailure("INVALID_SPANS")
        previous_end = sentence.end_char
    if not evidence.sentences or text[previous_end:].strip():
        raise RepresentationFailure("INVALID_SPANS")
    for relation in evidence.relations:
        if relation.sentence_index >= len(evidence.sentences):
            raise RepresentationFailure("INVALID_SPANS")
        sentence = evidence.sentences[relation.sentence_index]
        for span in (
            relation.action,
            *relation.actors,
            *relation.objects,
            *relation.times,
            *relation.places,
        ):
            if (
                span.sentence_index != relation.sentence_index
                or not _valid_span(text, span)
                or not sentence.start_char <= span.start_char < span.end_char <= sentence.end_char
            ):
                raise RepresentationFailure("INVALID_SPANS")
    return evidence.sentences


def _valid_span(text: str, span: "EvidenceSpan") -> bool:
    return (
        0 <= span.start_char < span.end_char <= len(text)
        and text[span.start_char : span.end_char] == span.text
    )


def terms(text: str, settings: SentenceSettings) -> set[str]:
    return {
        term.casefold()
        for term in TERM_PATTERN.findall(text)
        if len(term) >= settings.min_term_chars and any(char.isalpha() for char in term)
    }


def corpus_distinctiveness(
    summaries: Sequence[str], settings: SentenceSettings
) -> dict[str, float]:
    frequency = Counter(term for summary in summaries for term in terms(summary, settings))
    smoothing = settings.document_frequency_smoothing
    return {
        term: math.log((len(summaries) + smoothing) / (count + smoothing))
        for term, count in frequency.items()
    }


def select_sentence_inputs(
    headline: str,
    summary: str,
    evidence: SentenceEvidence,
    representation: Representation,
    settings: SentenceSettings,
    distinctiveness: dict[str, float],
) -> SentenceInput:
    sentences = validate_sentence_evidence(summary, evidence, settings)
    chosen = sentences
    fallback = False
    if representation == "plain-lead":
        chosen = sentences[:1]
    elif representation == "event-sentence":
        qualifying = {
            relation.sentence_index
            for relation in evidence.relations
            if any(char.isalpha() for char in relation.action.text)
            and any(any(char.isalpha() for char in actor.text) for actor in relation.actors)
            and len(sentences[relation.sentence_index].text.split()) >= settings.min_event_words
        }
        fallback = not qualifying
        chosen = (sentences[min(qualifying)],) if qualifying else sentences[:1]
    weights = [settings.sentence_base_weight] * len(chosen)
    if representation == "distinctive-sentence-mean":
        distinctive = sorted(
            terms(summary, settings),
            key=lambda term: (-distinctiveness.get(term, 0.0), term),
        )[: settings.max_distinctive_terms]
        selected = set(distinctive)
        weights = [
            settings.sentence_base_weight
            + settings.distinctive_term_weight
            * sum(
                distinctiveness.get(term, 0.0) for term in terms(sentence.text, settings) & selected
            )
            for sentence in chosen
        ]
    return SentenceInput(
        texts=tuple(
            f"{headline}. {summary[sentence.start_char : sentence.end_char]}" for sentence in chosen
        ),
        weights=tuple(weights),
        fallback=fallback,
    )


def mean_sentence_vectors(
    vectors: Sequence[tuple[float, ...]], weights: Sequence[float]
) -> tuple[float, ...]:
    if (
        not vectors
        or len(vectors) != len(weights)
        or len({len(vector) for vector in vectors}) != 1
        or any(not math.isfinite(weight) or weight <= 0 for weight in weights)
    ):
        raise ValueError("Sentence vectors require matching finite positive weights")
    total = math.fsum(weights)
    mean = tuple(
        math.fsum(vector[index] * weight for vector, weight in zip(vectors, weights, strict=True))
        / total
        for index in range(len(vectors[0]))
    )
    if not any(mean) or not all(math.isfinite(value) for value in mean):
        raise ValueError("A sentence mean must remain a finite nonzero vector")
    return mean

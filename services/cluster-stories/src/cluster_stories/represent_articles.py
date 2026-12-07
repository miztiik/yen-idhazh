"""How is one bounded article window encoded through the owned HTTP contract?"""

import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Protocol

from text_encoder.declare_contracts import (
    EncodeTextsRequest,
    EncodeTextsResult,
    TextResult,
    Vector,
    Work,
)
from text_encoder.declare_contracts import (
    Settings as EncoderSettings,
)

from cluster_stories.declare_contracts import ArticleWindow, Placement, Recipe, Settings, Skip
from cluster_stories.declare_representation_contracts import RepresentationAccounting
from cluster_stories.read_sentence_evidence import SentenceReader, SpacySentenceReader
from cluster_stories.select_sentence_inputs import (
    SentenceInput,
    corpus_distinctiveness,
    mean_sentence_vectors,
    select_sentence_inputs,
)


class EncoderBoundary(Protocol):
    @property
    def settings(self) -> EncoderSettings: ...

    def encode(
        self, request: EncodeTextsRequest, *, timeout_ms: float | None = None
    ) -> EncodeTextsResult: ...


@dataclass(frozen=True, slots=True)
class RepresentedWindow:
    articles: tuple[Placement, ...]
    full_vectors: dict[str, tuple[float, ...]]
    title_vectors: dict[str, tuple[float, ...]]
    skips: tuple[Skip, ...]
    accounting: RepresentationAccounting | None = None


def represent_articles(
    request: ArticleWindow,
    recipe: Recipe,
    settings: Settings,
    encoder: EncoderBoundary,
    *,
    deadline: float | None = None,
    sentence_reader: SentenceReader | None = None,
) -> RepresentedWindow:
    if (
        len(request.articles) > settings.max_articles
        or len(request.articles) * (len(request.articles) - 1) // 2 > settings.max_pairs
    ):
        raise ValueError("Article window exceeds the configured work bound")
    eligible: list[Placement] = []
    skipped: list[Skip] = []
    for placement in request.articles:
        article = placement.article
        code: str | None = None
        if not any(character.isalnum() for character in article.summary):
            code = "EMPTY_TEXT"
        elif len(article.title) + len(article.summary) > settings.max_article_chars:
            code = "TEXT_TOO_LARGE"
        elif article.published_at is None:
            code = "MISSING_TIME"
        else:
            appeared = datetime.fromisoformat(article.published_at.replace("Z", "+00:00"))
            if not (
                request.cutoff - timedelta(hours=recipe.window_hours) <= appeared <= request.cutoff
            ):
                code = "OUT_OF_WINDOW"
        if code is not None:
            skipped.append(Skip.model_validate({"item_id": article.item_id, "code": code}))
        else:
            eligible.append(placement)
    inputs: list[SentenceInput] = []
    reader = sentence_reader or SpacySentenceReader(recipe.sentences)
    distinctiveness = (
        corpus_distinctiveness([one.article.summary for one in eligible], recipe.sentences)
        if recipe.representation == "distinctive-sentence-mean"
        else {}
    )
    for placement in eligible:
        article = placement.article
        if recipe.representation == "headline-summary":
            inputs.append(
                SentenceInput(texts=(f"{article.title}. {article.summary}",), weights=(1.0,))
            )
        else:
            evidence = reader.analyze(
                article.summary,
                relations=recipe.representation == "event-sentence",
                timeout_ms=_remaining_ms(
                    deadline, recipe.sentences.analysis.request_timeout_seconds * 1000
                ),
            )
            inputs.append(
                select_sentence_inputs(
                    article.title,
                    article.summary,
                    evidence,
                    recipe.representation,
                    recipe.sentences,
                    distinctiveness,
                )
            )
    texts = [text for source in inputs for text in source.texts]
    full_text_count = len(texts)
    if recipe.policy.use_title_vectors:
        texts.extend(one.article.title for one in eligible)
    if len(texts) > settings.max_work_texts:
        raise ValueError("Article representation exceeds the configured work bound")
    results: list[TextResult] = []
    work: list[Work] = []
    for start in range(0, len(texts), encoder.settings.max_texts):
        result = encoder.encode(
            EncodeTextsRequest(texts=tuple(texts[start : start + encoder.settings.max_texts])),
            timeout_ms=_remaining_ms(deadline, encoder.settings.request_timeout_ms),
        )
        if len(result.results) != len(texts[start : start + encoder.settings.max_texts]):
            raise ValueError("Encoder response lost required representation positions")
        results.extend(result.results)
        work.append(result.work)
    full: dict[str, tuple[float, ...]] = {}
    titles: dict[str, tuple[float, ...]] = {}
    offset = 0
    completed = 0
    skipped_sentences = 0
    for index, (placement, source) in enumerate(zip(eligible, inputs, strict=True)):
        encoded = results[offset : offset + len(source.texts)]
        offset += len(source.texts)
        item_id = placement.article.item_id
        failed_positions = [one for one in encoded if not isinstance(one, Vector)]
        if not failed_positions:
            full[item_id] = mean_sentence_vectors(
                [one.vector for one in encoded if isinstance(one, Vector)], source.weights
            )
        else:
            skipped.extend(Skip(item_id=item_id, code=one.code) for one in failed_positions)
            if recipe.representation != "headline-summary":
                skipped_sentences += len(failed_positions)
        complete = not failed_positions
        if recipe.policy.use_title_vectors:
            title = results[full_text_count + index]
            if isinstance(title, Vector):
                titles[item_id] = title.vector
            else:
                skipped.append(Skip(item_id=item_id, role="title", code=title.code))
                complete = False
        completed += complete
    return RepresentedWindow(
        articles=tuple(one for one in eligible if one.article.item_id in full),
        full_vectors=full,
        title_vectors=titles,
        skips=tuple(skipped),
        accounting=RepresentationAccounting(
            eligible_articles=len(eligible),
            completed_articles=completed,
            required_texts=len(texts),
            successful_texts=sum(isinstance(one, Vector) for one in results),
            skipped_texts=sum(not isinstance(one, Vector) for one in results),
            required_sentences=(
                full_text_count if recipe.representation != "headline-summary" else 0
            ),
            skipped_sentences=skipped_sentences,
            plain_lead_fallbacks=sum(source.fallback for source in inputs),
            work=_sum_work(work),
        ),
    )


def _remaining_ms(deadline: float | None, bound_ms: float) -> float:
    remaining = (deadline - time.monotonic()) * 1000 if deadline is not None else bound_ms
    if remaining <= 0:
        raise TimeoutError("Article work exceeded its configured deadline")
    return min(remaining, bound_ms)


def _sum_work(work: Sequence[Work]) -> Work:
    return Work(
        tokens_in=sum(one.tokens_in for one in work),
        successful_texts=sum(one.successful_texts for one in work),
        forwards=sum(one.forwards for one in work),
        model_seconds=sum(one.model_seconds for one in work),
        elapsed_ms=sum(one.elapsed_ms for one in work),
        skips=sum(one.skips for one in work),
    )

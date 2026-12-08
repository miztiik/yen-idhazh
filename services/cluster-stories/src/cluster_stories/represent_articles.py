"""How is one bounded article window encoded through the owned HTTP contract?"""

import time
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from cluster_stories.declare_contracts import (
    Article,
    ArticleWindow,
    Placement,
    Recipe,
    Settings,
    Skip,
)
from cluster_stories.declare_encoder_client_contracts import EncodeTextsRequest, TextResult, Vector
from cluster_stories.read_encoder import EncoderClient


@dataclass(frozen=True, slots=True)
class RepresentedWindow:
    articles: tuple[Placement, ...]
    full_vectors: dict[str, tuple[float, ...]]
    title_vectors: dict[str, tuple[float, ...]]
    skips: tuple[Skip, ...]


def article_skip(
    article: Article, cutoff: datetime, recipe: Recipe, settings: Settings
) -> Skip | None:
    if not any(character.isalnum() for character in article.summary):
        return Skip(item_id=article.item_id, code="EMPTY_TEXT")
    if len(article.title) + len(article.summary) > settings.max_article_chars:
        return Skip(item_id=article.item_id, code="TEXT_TOO_LARGE")
    if article.published_at is None:
        return Skip(item_id=article.item_id, code="MISSING_TIME")
    appeared = datetime.fromisoformat(article.published_at.replace("Z", "+00:00"))
    if not cutoff - timedelta(hours=recipe.window_hours) <= appeared <= cutoff:
        return Skip(item_id=article.item_id, code="OUT_OF_WINDOW")
    return None


def encode_batches(texts: Sequence[str], encoder: EncoderClient) -> Iterator[EncodeTextsRequest]:
    """Bound worst-case padded-free work and wire bytes without splitting a text."""
    budget = encoder.budget
    if budget is None:
        raise ValueError("Encoder request budget has not been configured")
    max_count = min(encoder.max_texts, budget.max_work_tokens // encoder.expected.max_tokens)
    if max_count == 0:
        raise ValueError("Encoder request budget cannot fit one complete context")
    pending: list[str] = []
    byte_limit = budget.max_body_bytes
    for text in texts:
        request = EncodeTextsRequest(texts=(*pending, text))
        if len(pending) == max_count or len(request.model_dump_json().encode()) > byte_limit:
            if pending:
                yield EncodeTextsRequest(texts=tuple(pending))
            request = EncodeTextsRequest(texts=(text,))
            if len(request.model_dump_json().encode()) > byte_limit:
                raise ValueError("One complete text exceeds the encoder request body bound")
            pending.clear()
        pending.append(text)
    if pending:
        yield EncodeTextsRequest(texts=tuple(pending))


def represent_articles(
    request: ArticleWindow,
    recipe: Recipe,
    settings: Settings,
    encoder: EncoderClient,
    *,
    deadline: float | None = None,
) -> RepresentedWindow:
    if (
        len(request.articles) > settings.max_articles
        or len(request.articles) * (len(request.articles) - 1) // 2 > settings.max_pairs
    ):
        raise ValueError("Article window exceeds the configured work bound")
    eligible: list[Placement] = []
    skipped: list[Skip] = []
    for placement in request.articles:
        skip = article_skip(placement.article, request.cutoff, recipe, settings)
        if skip is not None:
            skipped.append(skip)
        else:
            eligible.append(placement)
    texts = [f"{one.article.title}. {one.article.summary}" for one in eligible]
    if recipe.policy.use_title_vectors:
        texts.extend(one.article.title for one in eligible)
    if len(texts) > settings.max_work_texts:
        raise ValueError("Article representation exceeds the configured work bound")
    results: list[TextResult] = []
    timeout_ms = encoder.binding.request_timeout_ms
    for request_batch in encode_batches(texts, encoder):
        remaining_ms = (
            (deadline - time.monotonic()) * 1000 if deadline is not None else timeout_ms
        )
        if remaining_ms <= 0:
            raise TimeoutError("Article work exceeded its configured deadline")
        result = encoder.encode(
            request_batch,
            timeout_ms=min(remaining_ms, timeout_ms),
        )
        results.extend(result.results)
    full: dict[str, tuple[float, ...]] = {}
    titles: dict[str, tuple[float, ...]] = {}
    for index, placement in enumerate(eligible):
        encoded = results[index]
        item_id = placement.article.item_id
        if isinstance(encoded, Vector):
            full[item_id] = encoded.vector
        else:
            skipped.append(Skip(item_id=item_id, code=encoded.code))
        if recipe.policy.use_title_vectors:
            title = results[len(eligible) + index]
            if isinstance(title, Vector):
                titles[item_id] = title.vector
            else:
                skipped.append(Skip(item_id=item_id, role="title", code=title.code))
    return RepresentedWindow(
        articles=tuple(one for one in eligible if one.article.item_id in full),
        full_vectors=full,
        title_vectors=titles,
        skips=tuple(skipped),
    )

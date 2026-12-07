"""How is one bounded article window encoded through the owned HTTP contract?"""

import time
from dataclasses import dataclass
from datetime import datetime, timedelta

from text_encoder.declare_contracts import EncodeTextsRequest, TextResult, Vector
from text_encoder.own_encoder import EncoderClient

from cluster_stories.declare_contracts import ArticleWindow, Placement, Recipe, Settings, Skip


@dataclass(frozen=True, slots=True)
class RepresentedWindow:
    articles: tuple[Placement, ...]
    full_vectors: dict[str, tuple[float, ...]]
    title_vectors: dict[str, tuple[float, ...]]
    skips: tuple[Skip, ...]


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
    texts = [f"{one.article.title}. {one.article.summary}" for one in eligible]
    if recipe.policy.use_title_vectors:
        texts.extend(one.article.title for one in eligible)
    if len(texts) > settings.max_work_texts:
        raise ValueError("Article representation exceeds the configured work bound")
    results: list[TextResult] = []
    for start in range(0, len(texts), encoder.settings.max_texts):
        remaining_ms = (
            (deadline - time.monotonic()) * 1000
            if deadline is not None
            else encoder.settings.request_timeout_ms
        )
        if remaining_ms <= 0:
            raise TimeoutError("Article work exceeded its configured deadline")
        result = encoder.encode(
            EncodeTextsRequest(texts=tuple(texts[start : start + encoder.settings.max_texts])),
            timeout_ms=min(remaining_ms, encoder.settings.request_timeout_ms),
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

"""Which articles can the Digest client admit as fresh cluster evidence?"""

from datetime import datetime, timedelta

from cluster_stories.declare_contracts import Article, Recipe, Settings, Skip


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

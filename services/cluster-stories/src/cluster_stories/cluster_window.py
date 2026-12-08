"""Which complete guarded groups and lead signals describe this encoded window?"""

from collections import defaultdict
from dataclasses import asdict

from idhazh.contracts.digest_day import DigestItem
from idhazh.similarity.group_story_window import EarlierDay, group_same_story

from cluster_stories.declare_contracts import ArticleWindow, Cluster, Recipe
from cluster_stories.represent_articles import RepresentedWindow


def split_window(
    request: ArticleWindow, represented: RepresentedWindow
) -> tuple[list[DigestItem], tuple[EarlierDay, ...]]:
    today: list[DigestItem] = []
    before: dict[str, list[DigestItem]] = defaultdict(list)
    for placement in represented.articles:
        data = placement.article.model_dump()
        if placement.article.vertical is None:
            # The scoring view needs the current label keys, not the published labels.
            data.update(section_id=None, tags=[])
        article = DigestItem.model_validate(data)
        if placement.day == request.date:
            today.append(article)
        else:
            before[placement.day.isoformat()].append(article)
    return today, tuple(
        EarlierDay(date=day, items=articles, embeddings=None)
        for day, articles in sorted(before.items())
    )


def cluster_window(
    request: ArticleWindow,
    represented: RepresentedWindow,
    recipe: Recipe,
    *,
    deadline: float | None = None,
) -> tuple[Cluster, ...]:
    today, earlier = split_window(request, represented)
    _, signals = group_same_story(
        today,
        None,
        same_story=recipe.policy,
        group_identical_titles=recipe.group_identical_titles,
        window_hours=recipe.window_hours,
        earlier=earlier,
        title_vectors=represented.title_vectors,
        full_vectors=represented.full_vectors,
        emit_diagnostics=False,
        deadline=deadline,
    )
    return tuple(Cluster.model_validate(asdict(signal)) for signal in signals)

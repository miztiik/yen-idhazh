"""Which articles does this dispatch run, and what selected-articles file do they make?

`pick` draws the addresses from `config/pipeline-tests.json`. `plan` reads every
drawn page once, with the pipeline's own fetcher and extractor, and writes the
planner's selected-articles file for them. Every runner of every test case hands
that one file to `work` and `record`, so they all work the same text.

A draw names its articles and ranks none: the position in the draw is the
editorial rank, every score is zero and no article has an age. A drawn page that
cannot be read fails the draw. The file has no way to carry an article without
text, and a stale address is for whoever keeps the candidate list to replace.

Nothing the page says reaches a path, a URL or a command: the address and the
headline are the config's, the item id is derived from the address, and the
page's text is written into the file as data.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import uuid
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Final, NamedTuple

from idhazh import assemble, atomic_write, config, discover, extract, run_context, sanitize
from idhazh.contracts.article import ArticleStatus
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.knobs.extract import ExtractConfig
from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from idhazh.contracts.run_plan import PlannedItem
from idhazh.contracts.selected_articles_file import SELECTED_ARTICLES_VERSION
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.derive_item_ids import derive_item_ids
from idhazh.stages import common
from utilities.pipeline_test_case import SELECTED_ARTICLES_FILE, UNNAMED_COMMIT

TESTS_FILE = Path("config/pipeline-tests.json")

#: The planner's five rating adjustments, in the order its schema requires them.
#: A draw rates nothing, so every adjustment is zero and the score arithmetic the
#: schema checks holds. A test holds the file this makes to the planner's schema.
_ADJUSTMENT_TERMS: Final = (
    "article_pass_rate",
    "substance_quality_score",
    "domain_diversity_penalty",
    "feed_diversity_penalty",
    "novelty_bonus",
)


class ReadPage(NamedTuple):
    """One drawn article, once its page was fetched and its text cut out."""

    item: PlannedItem
    fetched_at: str
    text: str


class UnreadablePageError(ValueError):
    """A drawn page gave no text to work on. Says why in the pipeline's words, never the page's."""


def _tests_file(config_root: Path) -> Path:
    return config_root / TESTS_FILE.name


def _tests(config_root: Path) -> PipelineTestsConfig:
    return PipelineTestsConfig.from_json(_tests_file(config_root).read_text(encoding="utf-8"))


def pick(args: argparse.Namespace) -> int:
    drawn = _tests(args.config_root).draw(args.seed)
    print(f"seed={args.seed}")
    print("addresses=" + " ".join(candidate.url for candidate in drawn))
    print("feeds=" + " ".join(candidate.source_id for candidate in drawn))
    return 0


def _selected_article(
    page: ReadPage, *, position: int, evaluated_at: str, shard_count: int
) -> dict[str, Any]:
    """One drawn article as the planner writes a selected one.

    The planner's schema asks for what a ranking knows. A draw ranks nothing, so
    it gives a zero or an absence for each of those. The one thing it does say is
    when it selected the article, named as that: the schema wants a publication
    instant, and `selection` is how it says that this one is not the source's.
    """
    item = page.item
    words = len(page.text.split())
    return {
        "url_key": item.url_key,
        "feed_id": item.source_id,
        "publisher_id": None,
        "canonical_url": item.canonical_url,
        "title": item.title,
        "categories": [],
        "author": None,
        "published_at": evaluated_at,
        "published_at_source": "selection",
        "weight": 1,
        "word_count": words,
        "substance_word_count": words,
        "editorial_rank": position + 1,
        "estimated_work": words,
        "worker_assignment": position % shard_count,
        "ratings": {
            "base_article_score": 0,
            "marginal_score": 0,
            "adjustments": [{"term": term, "value": 0} for term in _ADJUSTMENT_TERMS],
            "recency_score": 0,
            "feed_authority_score": 0,
        },
        "timing_at": None,
        "timing_basis": "unavailable",
        "age_hours": None,
        "freshness_cutoff_at": evaluated_at,
        "occurrence_id": str(uuid.uuid4()),
        "fetched_at": page.fetched_at,
        "extractor_version": extract.EXTRACTOR_VERSION,
        "sanitizer_version": sanitize.sanitizer_version(),
        "article_text": page.text,
        "tier": item.tier,
        "item_id": item.item_id,
    }


def build_selected_articles_file(
    pages: Sequence[ReadPage],
    *,
    execution: int,
    evaluated_at: str,
    producer_sha: str,
    config_sha256: str,
    shard_count: int,
) -> dict[str, Any]:
    """The planner's selected-articles file for pages already read, in the order drawn.

    Position decides the worker, round robin, so the articles spread over the
    shards as a production day's do. The day and the run id both come from
    `evaluated_at` (UTC) and `execution`, so the file cannot name two days.
    """
    date = evaluated_at[:10]
    return {
        "schema_version": SELECTED_ARTICLES_VERSION,
        "run_id": common._run_id(date, execution),
        "attempt": run_context.run_attempt(),
        "date": date,
        "evaluated_at": evaluated_at,
        "producer_sha": producer_sha,
        "config_sha256": config_sha256,
        "rank_offset": 0,
        "articles": [
            _selected_article(
                page, position=position, evaluated_at=evaluated_at, shard_count=shard_count
            )
            for position, page in enumerate(pages)
        ],
    }


def _drawn_items(
    args: argparse.Namespace, settings: config.Settings, tests: PipelineTestsConfig
) -> list[PlannedItem]:
    """The item for every address the draw named, bound to its active feed and its derived id."""
    feeds = {
        feed.id: feed for feed in settings.sources.feeds
        if feed.status is LifecycleStatus.ACTIVE
    }
    # These addresses fell out of their feeds' windows long ago, so the headline
    # comes off the list - a missing one raises here rather than degrading later.
    candidates = {candidate.url: candidate for candidate in tests.candidates}
    named = []
    for address, source_id in zip(args.addresses.split(), args.feeds.split(), strict=True):
        candidate = candidates.get(address)
        feed = feeds.get(source_id)
        if candidate is None or candidate.source_id != source_id or feed is None:
            raise ValueError("a draw requires the named article and its active catalog feed")
        canonical = discover.canonicalise(address)
        named.append((canonical, derive_url_key(canonical), feed, candidate.title))
    ids = derive_item_ids(
        [key for _, key, _, _ in named],
        maximum=len(tests.candidates),
        timeout=settings.app.extract.request_timeout_seconds,
    )
    return [
        PlannedItem(
            item_id=item_id,
            url_key=key,
            canonical_url=canonical,
            source_id=feed.id,
            tier=feed.tier,
            title=title,
            rank_score=0.0,
        )
        for (canonical, key, feed, title), item_id in zip(named, ids, strict=True)
    ]


def _read_page(item: PlannedItem, *, read: common.Fetcher, extraction: ExtractConfig) -> ReadPage:
    """One drawn address, fetched and extracted as production fetches and extracts it."""
    result = read(item.canonical_url)
    fetched_at = assemble.utc_now()
    extracted = extract.to_article_with_source(
        item, result, config=extraction, fetched_at=fetched_at
    )
    article = extracted.article
    if article.status is not ArticleStatus.OK:
        code = "" if article.failure_code is None else f": {article.failure_code.value}"
        raise UnreadablePageError(f"{item.canonical_url} ({article.status.value}{code})")
    if not extracted.source_text.strip():
        raise UnreadablePageError(f"{item.canonical_url} (no usable text)")
    return ReadPage(item=item, fetched_at=fetched_at, text=extracted.source_text)


def plan(args: argparse.Namespace, *, fetcher: common.Fetcher | None = None) -> int:
    evaluated_at = assemble.utc_now()
    settings = config.load(args.config_root)
    tests = _tests(args.config_root)
    items = _drawn_items(args, settings, tests)

    read = fetcher if fetcher is not None else common.live_fetcher(settings)
    pages: list[ReadPage] = []
    unreadable: list[str] = []
    for item in items:
        try:
            pages.append(_read_page(item, read=read, extraction=settings.app.extract))
        except UnreadablePageError as error:
            unreadable.append(str(error))
    if unreadable:
        print("a drawn page could not be read: " + "; ".join(unreadable), file=sys.stderr)
        return 1

    written = build_selected_articles_file(
        pages,
        execution=args.execution,
        evaluated_at=evaluated_at,
        producer_sha=args.commit,
        config_sha256=hashlib.sha256(_tests_file(args.config_root).read_bytes()).hexdigest(),
        shard_count=tests.shard_count(),
    )
    atomic_write.write_atomic(SELECTED_ARTICLES_FILE, json.dumps(written, indent=2))
    # The workflow appends stdout to the step's outputs, so only `key=value` lines go here.
    print(f"date={written['date']}")
    print("item_ids=" + " ".join(article["item_id"] for article in written["articles"]))
    return 0


def main(argv: list[str] | None = None, *, fetcher: common.Fetcher | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config-root", type=Path, default=Path("config"))
    sub = parser.add_subparsers(dest="command", required=True)

    drawn = sub.add_parser("pick", help="Draw the addresses for this run.")
    drawn.add_argument("--seed", default=os.environ.get("GITHUB_RUN_ID", ""))

    made = sub.add_parser(
        "plan", help="Read the drawn pages and write the selected-articles file all test cases run."
    )
    made.add_argument("--addresses", required=True)
    made.add_argument("--feeds", required=True)
    made.add_argument("--execution", type=int, required=True)
    made.add_argument(
        "--commit",
        default=UNNAMED_COMMIT,
        help="the commit that produced the file; workflow dispatches pass the real SHA",
    )

    args = parser.parse_args(argv)
    return pick(args) if args.command == "pick" else plan(args, fetcher=fetcher)


if __name__ == "__main__":
    raise SystemExit(main())

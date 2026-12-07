"""Integration-tier tests for the plan stage - the day, decided before any weights load.

`stage_plan` is the one stage that reads the open web and the one stage nothing
tested. Every rule about freshness, identity and feed health is written into it,
so it keeps a safety net around all of them.

The three seams `cli` exposes are what make this possible. The fetcher is a
callable, so a test drives it from `tests/fixtures/feeds/` - a real function
reading a real captured file, not a mock (Guardrail #7). The clock is a callable,
so a rule about how old an article is has a fixed `now` and cannot change its
answer at midnight. The state directory is a path, so a test appends its sight
ledgers to a temp directory rather than to the repository's own.
"""

from __future__ import annotations

import dataclasses
import json
import tempfile
from datetime import date as date_type
from datetime import timedelta
from pathlib import Path

import pytest
from support.config import collect_config
from support.copy_config import copy_config
from support.ledger import (
    seed_feed_health,
    seed_item_health,
    seed_publication_inventory,
    writer_identity,
)
from support.paths import CONFIG_DIR, FIXTURES_DIR, read_text

from idhazh import cli, config, fetch, ledger
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.feed_health import (
    FeedHealthRow,
    FetchOutcome,
    RobotsOutcome,
    derive_endpoint_key,
)
from idhazh.contracts.feed_retirement import RetirementCause
from idhazh.contracts.item_health import (
    FAILURE_CODE_STAGES,
    FailureCode,
    ItemHealthRow,
    ItemOutcome,
    ItemStage,
    TimeSource,
)
from idhazh.contracts.knobs.run import RunConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_manifest import RunRecord, RunStatus
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.seen import PublishedRow
from idhazh.contracts.sources import FeedDef, SalienceFeedDef, Sources
from idhazh.contracts.taxonomy import LifecycleStatus, SourceTier, VerticalDef
from idhazh.fan_out import shard_count
from idhazh.stages import common
from idhazh.stages.common import Fetcher, shard_of
from idhazh.stages.plan import RETIRED_DETAIL, _within_ceiling, stage_plan

FEEDS = FIXTURES_DIR / "feeds"

LAB_URL = "https://blog.example-lab.org/feed"
TRADE_URL = "https://trade.example-press.net/feed"
COMMUNITY_URL = "https://community.example.org/feed"
QUIET_URL = "https://quiet.example.org/feed"
NOTICES_URL = "https://notices.example.gov/feed"
FORWARD_URL = "https://forward.example-press.net/feed"
DUPLICATE_URL = "https://energy.example-wire.net/feed"
PROLIFIC_URL = "https://prolific.example-wire.net/feed"
REPEAT_FIRST_URL = "https://repeat.example-wire.net/feed"
REPEAT_SECOND_URL = "https://rerun.example-wire.net/feed"
FRONT_PAGE_URL = "https://salience.example.org/feed"

MODEL_RELEASE = "https://blog.example-lab.org/2026/08/model-release"

LAB = FeedDef(
    id="lab-blog",
    vertical="ai",
    title="Example Lab",
    url=LAB_URL,
    tier=1,
)
TRADE = FeedDef(
    id="trade-press",
    vertical="ai",
    title="Example Trade Press",
    url=TRADE_URL,
    tier=2,
)
COMMUNITY = FeedDef(
    id="community",
    vertical="ai",
    title="Example Community",
    url=COMMUNITY_URL,
    tier=3,
)
QUIET = FeedDef(
    id="quiet-desk",
    vertical="ai",
    title="Example Quiet Desk",
    url=QUIET_URL,
    tier=2,
)
NOTICES = FeedDef(
    id="notices",
    vertical="ai",
    title="Example Undated Notices",
    url=NOTICES_URL,
    tier=1,
)
FORWARD = FeedDef(
    id="forward",
    vertical="ai",
    title="Example Forward Dating",
    url=FORWARD_URL,
    tier=2,
)
DUPLICATE = FeedDef(
    id="energy-wire",
    vertical="energy",
    title="Example Energy Wire",
    url=DUPLICATE_URL,
    tier=1,
)
PROLIFIC = FeedDef(
    id="prolific-wire",
    vertical="ai",
    title="Example Prolific Wire",
    url=PROLIFIC_URL,
    tier=2,
)
#: Two feeds of one masthead. `title` is the masthead, so these two are one
#: outlet however many feed ids they hold - which is the whole point of the
#: same-outlet check they exist to drive.
REPEAT_FIRST = FeedDef(
    id="repeat-wire",
    vertical="ai",
    title="Example Repeat Wire",
    url=REPEAT_FIRST_URL,
    tier=1,
)
REPEAT_SECOND = FeedDef(
    id="repeat-wire-rerun",
    vertical="ai",
    title="Example Repeat Wire",
    url=REPEAT_SECOND_URL,
    tier=3,
)
FRONT_PAGE = SalienceFeedDef(
    id="front-page",
    title="Example Front Page",
    url=FRONT_PAGE_URL,
)

#: Every entry a vocabulary offers carries its definition, so a taxonomy built
#: from these is one `config.load` can read back off disk
#: (`docs/concepts/taxonomy.md`).
DEFINITION = "A fixture desk, defined so the vocabulary it sits in still validates."

AI = VerticalDef(id="ai", display_name="AI", definition=DEFINITION)

#: A fixed morning. Every date in the fixtures is placed relative to it.
NOW = "2026-08-22T06:00:00Z"
DATE = "2026-08-22"

BODIES = {
    LAB_URL: "lab-blog.xml",
    TRADE_URL: "trade-press.xml",
    COMMUNITY_URL: "community.atom",
    QUIET_URL: "empty.xml",
    NOTICES_URL: "undated.xml",
    FORWARD_URL: "future-dated.xml",
    DUPLICATE_URL: "cross-vertical-duplicate.xml",
    PROLIFIC_URL: "prolific-outlet.xml",
    REPEAT_FIRST_URL: "outlet-repeat-first.xml",
    REPEAT_SECOND_URL: "outlet-repeat-second.xml",
    FRONT_PAGE_URL: "front-page.xml",
}


# --- the harness -------------------------------------------------------------


def served(name: str) -> fetch.FetchResult:
    """A captured feed, answered as a live host would answer it."""
    return fetch.FetchResult(
        outcome=FetchOutcome.OK,
        status=200,
        body=(FEEDS / name).read_bytes(),
    )


def fetcher_over(*urls: str) -> Fetcher:
    """Serve exactly these addresses from the fixtures, and refuse every other one.

    Refusing rather than returning empty is deliberate. The plan stage must read
    the feed list and nothing else; an address that shows up here uncovered is a
    request nobody authorized, and the test says so by name.
    """
    table = {url: served(BODIES[url]) for url in urls}

    def read(url: str) -> fetch.FetchResult:
        if url not in table:
            raise AssertionError(f"the plan stage read an address no fixture covers: {url}")
        return table[url]

    return read


def failing(url: str, result: fetch.FetchResult, *serve: str) -> Fetcher:
    """One address that answers badly, the rest served from the fixtures."""
    healthy = fetcher_over(*serve)

    def read(target: str) -> fetch.FetchResult:
        return result if target == url else healthy(target)

    return read


def settings_for(
    feeds: list[FeedDef],
    *,
    salience: list[SalienceFeedDef] | None = None,
    verticals: list[VerticalDef] | None = None,
    retired: list[FeedDef] | None = None,
    vertical_feed_floors: dict[str, int] | None = None,
) -> config.Settings:
    """Production ranking settings with fixture feeds, verticals and feed floors.

    Weights and source quotas come from `config/`. Each fixture vertical needs
    three feeds unless a test explicitly sets its floor.
    """
    base = config.load()
    planned_verticals = verticals or [AI]
    collect = base.app.collect.model_copy(
        update={
            "vertical_feed_floors": vertical_feed_floors
            if vertical_feed_floors is not None
            else {vertical.id: 3 for vertical in planned_verticals}
        }
    )
    app = base.app.model_copy(update={"collect": collect})
    return dataclasses.replace(
        base,
        app=app,
        sources=Sources(
            version=Sources.schema_version(),
            feeds=feeds,
            salience=salience or [],
            retired=retired or [],
        ),
        taxonomy=base.taxonomy.model_copy(update={"verticals": planned_verticals}),
    )


def story_supply(
    count: int, *, vertical: str = "ai", tier: SourceTier = 2
) -> tuple[list[FeedDef], dict[str, fetch.FetchResult]]:
    """One distinct story per newsroom, with no source quota to hide a lost story."""
    feeds = [
        FeedDef(
            id=f"{vertical}-supply-{index}",
            vertical=vertical,
            title=f"Example {vertical} newsroom {index}",
            url=f"https://{vertical}-supply-{index}.example.org/feed",
            tier=tier,
        )
        for index in range(count)
    ]
    replies = {
        feed.url: fetch.FetchResult(
            FetchOutcome.OK,
            status=200,
            body=(
                "<rss version='2.0'><channel><title>Reports</title><item>"
                f"<title>{vertical} field report {index}</title>"
                f"<link>https://{vertical}-supply-{index}.example.org/story</link>"
                "</item></channel></rss>"
            ).encode(),
        )
        for index, feed in enumerate(feeds)
    }
    return feeds, replies


def plan(
    feeds: list[FeedDef],
    *,
    salience: list[SalienceFeedDef] | None = None,
    verticals: list[VerticalDef] | None = None,
    retired: list[FeedDef] | None = None,
    fetcher: Fetcher | None = None,
    now: str = NOW,
    run_n: int = 1,
    state: Path | None = None,
    safety_ceiling: int | None = None,
    day_ceiling: int | None = None,
    max_age_hours: float | None = None,
    source_share: float | None = None,
    cap: int | None = None,
    article_limit: int | None = None,
    shards: int | None = None,
    run: RunConfig | None = None,
    vertical_feed_floors: dict[str, int] | None = None,
) -> RunPlan:
    settings = settings_for(
        feeds,
        salience=salience,
        verticals=verticals,
        retired=retired,
        vertical_feed_floors=vertical_feed_floors,
    )
    if run is not None:
        settings = dataclasses.replace(settings, app=settings.app.model_copy(update={"run": run}))
    if safety_ceiling is not None:
        settings = dataclasses.replace(
            settings,
            app=settings.app.model_copy(
                update={
                    "run": settings.app.run.model_copy(
                        update={"safety_ceiling_per_run": safety_ceiling}
                    )
                }
            ),
        )
    if day_ceiling is not None:
        settings = dataclasses.replace(
            settings,
            app=settings.app.model_copy(
                update={
                    "run": settings.app.run.model_copy(
                        update={"safety_ceiling_per_day": day_ceiling}
                    )
                }
            ),
        )
    if max_age_hours is not None:
        settings = dataclasses.replace(
            settings,
            app=settings.app.model_copy(
                update={
                    "collect": settings.app.collect.model_copy(
                        update={"max_age_hours": max_age_hours}
                    )
                }
            ),
        )
    if source_share is not None:
        settings = dataclasses.replace(
            settings,
            app=settings.app.model_copy(
                update={
                    "collect": settings.app.collect.model_copy(
                        update={"max_source_share_per_day": source_share}
                    )
                }
            ),
        )
    # A retired feed's address is deliberately left out of the fetcher's table,
    # so reading one is an AssertionError rather than something to remember to
    # assert against.
    urls = [feed.url for feed in feeds] + [feed.url for feed in (salience or [])]
    return stage_plan(
        DATE,
        settings=settings,
        commit_sha="a" * 40,
        fetcher=fetcher or fetcher_over(*urls),
        now=lambda: now,
        execution=run_n,
        state_dir=state if state is not None else Path(tempfile.mkdtemp()),
        cap=cap,
        article_limit=article_limit,
        shards=shards,
    )


def titles(built: RunPlan) -> list[str | None]:
    """Every planned headline, for the assertions that care about which story landed."""
    return [item.title for item in built.items]


# --- what the stage counts ---------------------------------------------------


def test_a_healthy_feed_is_read_and_its_entries_are_planned() -> None:
    built = plan([LAB, TRADE, COMMUNITY])
    assert (built.feeds_read, built.feeds_failed) == (3, 0)
    assert built.verticals[0].id == "ai"
    assert titles(built)[0] == "Example Lab releases a smaller model", (
        "the story three feeds carried leads the day"
    )
    assert built.items[0].source_id == LAB.id


def test_the_plan_records_an_operator_shard_count_even_when_it_exceeds_the_derivation() -> None:
    built = plan([LAB, TRADE, COMMUNITY], article_limit=1, shards=8)
    derived = shard_count(len(built.items), run=config.load(CONFIG_DIR).app.run)

    assert derived < 8
    assert built.shards == 8


def test_the_plan_derives_its_shard_count_from_its_final_items() -> None:
    run = RunConfig.model_validate(
        {
            **config.load().app.run.model_dump(),
            "shard_size": 2,
            "max_parallel": 4,
            "safety_ceiling_per_run": 12,
            "safety_ceiling_per_day": 12,
        }
    )
    feeds, replies = story_supply(6)
    full = plan(feeds, fetcher=replies.__getitem__, run=run)
    built = plan(feeds, fetcher=replies.__getitem__, run=run, article_limit=3)

    assert len(full.items) == 6
    assert full.shards == 3
    assert len(built.items) == 3
    assert built.shards == 2, "three final items need two workers, not the pool's three"


def test_a_feed_that_answers_two_hundred_with_nothing_in_it_counts_as_read() -> None:
    """The failure HTTP cannot see, and the one that killed eight real feeds.

    `feeds_read` counts a reply, not an article. A desk that has been silent for
    a month is indistinguishable here from a desk that is working, which is
    exactly why the health ledger records every feed's result: you cannot
    quarantine what you never measured.
    """
    built = plan([LAB, TRADE, QUIET])
    assert (built.feeds_read, built.feeds_failed) == (3, 0)
    assert not any(item.source_id == "quiet-desk" for item in built.items)


def test_an_unreachable_feed_is_counted_as_failed_and_never_stops_the_run() -> None:
    """Degrade, do not fail. One dead host must not cost the day its other sources."""
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=failing(
            TRADE_URL,
            fetch.FetchResult(outcome=FetchOutcome.TRANSIENT, status=503, detail="503"),
            LAB_URL,
            COMMUNITY_URL,
        ),
    )
    assert (built.feeds_read, built.feeds_failed) == (2, 1)
    assert built.items, "the surviving feeds still made a day"
    assert not any(item.source_id == "trade-press" for item in built.items)


def test_a_feed_that_robots_refuses_is_a_failure_not_a_silent_skip() -> None:
    """A refusal is a measurement. Counting it as read would hide a source we may never fetch."""
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=failing(
            COMMUNITY_URL,
            fetch.FetchResult(outcome=FetchOutcome.ROBOTS_DENIED, detail="robots.txt"),
            LAB_URL,
            TRADE_URL,
        ),
    )
    assert (built.feeds_read, built.feeds_failed) == (2, 1)


def test_the_plan_stage_reads_the_feed_list_and_nothing_else() -> None:
    """Every outbound address comes from committed config, never from fetched text.

    `fetcher_over` refuses an uncovered address, so a feed body that talked the
    stage into a request would fail this test by name (Guardrail #11).
    """
    built = plan([LAB, TRADE, COMMUNITY], salience=[FRONT_PAGE])
    assert built.feeds_read == 3


# --- retired feeds -----------------------------------------------------------


def retire(feed: FeedDef) -> FeedDef:
    return feed.model_copy(update={"status": LifecycleStatus.RETIRED, "retired_on": "2026-08-01"})


def test_a_retired_feed_is_never_fetched_and_never_reaches_a_reader() -> None:
    """Item 2. Retirement is enforced by the shape of the config, not by a filter.

    `stage_plan` loops `sources.feeds`, and a retired entry is no longer in it.
    That is the whole mechanism: there is nothing to remember to filter, and
    nothing that can be forgotten.

    The retired feed's address is absent from the fetcher's table on purpose.
    `fetcher_over` raises on an address no fixture covers, so "the request was
    never made" is the harness rather than an assertion.
    """
    built = plan([TRADE, COMMUNITY, NOTICES], retired=[retire(LAB)])
    assert built.feeds_read == 3, "a retired feed costs no request"
    assert built.verticals[0].eligible_feeds == 3
    assert built.items, "the live feeds still made a day"
    assert not any(item.source_id == "lab-blog" for item in built.items)


def test_a_retired_feed_does_not_count_toward_the_feed_floor() -> None:
    """A tombstone is not a source, even when the vertical needs one.

    The same feed, live, is the difference between a desk that renders and one
    that goes dark. Retiring it is a decision with a visible cost, not a piece
    of bookkeeping.
    """
    dark = plan([LAB, TRADE], retired=[retire(COMMUNITY)])
    assert dark.verticals[0].eligible_feeds == 2
    assert dark.verticals[0].below_feed_floor
    assert dark.items == [], "a vertical under its floor plans nothing"

    lit = plan([LAB, TRADE, COMMUNITY])
    assert lit.verticals[0].eligible_feeds == 3
    assert not lit.verticals[0].below_feed_floor
    assert lit.items, "the same feed, live, is what the floor was waiting for"


# --- the vertical floor ------------------------------------------------------


def test_a_vertical_below_its_feed_floor_is_counted_but_renders_nothing() -> None:
    built = plan([LAB, TRADE])
    vertical = built.verticals[0]
    assert vertical.eligible_feeds == 2
    assert vertical.below_feed_floor
    assert vertical.considered > 0, "it is still collected - the desk is built in the open"
    assert vertical.planned == 0
    assert built.items == []


def test_a_desk_that_goes_silent_on_its_floor_says_so_in_the_run(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The silence is the defect the line exists for.

    A desk under its floor plans nothing and raises nothing, so the run
    succeeds, the digest publishes, and one section is simply absent. Retiring
    40 feeds that had never published took `ai` to 28 against a floor of 35 and
    `business-economy` to 12 against 21 on 2026-08-29 - 34 percent of that day's
    items, gone quietly - and nothing in the repository said so.

    This is the run's own report, not a check over `config/`. A floor is crossed
    by a source outage, a retirement or a curator's edit, and none of those is a
    commit - so a test that read the committed config and health went red on a
    pull request that touched neither (`CLAUDE.md` section 13).
    """
    caplog.set_level("WARNING", logger="idhazh")
    dark = plan([LAB, TRADE])

    assert dark.verticals[0].below_feed_floor
    assert "desk silent on its feed floor" in caplog.text
    assert f"askable=2 floor={dark.verticals[0].feed_floor}" in caplog.text

    caplog.clear()
    lit = plan([LAB, TRADE, COMMUNITY])

    assert not lit.verticals[0].below_feed_floor
    assert "desk silent" not in caplog.text, "a desk that cleared its floor is not news"


def test_a_second_vertical_with_no_feeds_still_appears_in_the_plan() -> None:
    """A desk that planned nothing is a fact about the day, not an absence."""
    energy = VerticalDef(id="energy", display_name="Energy", definition=DEFINITION)
    built = plan([LAB, TRADE, COMMUNITY], verticals=[AI, energy])
    assert [vertical.id for vertical in built.verticals] == ["ai", "energy"]
    assert built.verticals[1].eligible_feeds == 0
    assert built.verticals[1].planned == 0


# --- what bounds the size ----------------------------------------------------


def test_supply_decides_the_size_of_the_day() -> None:
    """No per-vertical cap. What the feeds offered is what the day is."""
    run = RunConfig.model_validate(
        {
            **config.load().app.run.model_dump(),
            "safety_ceiling_per_run": 12,
            "safety_ceiling_per_day": 12,
        }
    )
    for count in (6, 9):
        feeds, replies = story_supply(count)
        built = plan(feeds, fetcher=replies.__getitem__, run=run)
        assert {item.canonical_url for item in built.items} == {
            f"https://ai-supply-{index}.example.org/story" for index in range(count)
        }
        assert len(built.items) == built.verticals[0].planned == count


def test_no_single_feed_becomes_the_vertical(tmp_path: Path) -> None:
    """All three lab stories are young enough to compete for the live source allowance."""
    lab_supply = {
        MODEL_RELEASE,
        "https://blog.example-lab.org/2026/08/decoding-notes",
        "https://blog.example-lab.org/2026/08/supply-agreement",
    }
    settings = settings_for([LAB, TRADE, COMMUNITY])
    collect = settings.app.collect
    available_collect = collect_config(
        **{
            **collect.model_dump(),
            "max_age_hours": 48,
            "max_per_source": len(lab_supply),
        }
    )
    available = stage_plan(
        DATE,
        settings=dataclasses.replace(
            settings, app=settings.app.model_copy(update={"collect": available_collect})
        ),
        commit_sha="a" * 40,
        fetcher=fetcher_over(LAB_URL, TRADE_URL, COMMUNITY_URL),
        now=lambda: NOW,
        state_dir=tmp_path / "available",
    )
    assert {
        item.canonical_url for item in available.items if item.source_id == LAB.id
    } == lab_supply, "all three authored stories must reach selection before testing the quota"
    built = plan([LAB, TRADE, COMMUNITY], max_age_hours=48)
    from_lab = [item for item in built.items if item.source_id == "lab-blog"]
    assert {item.canonical_url for item in from_lab} <= lab_supply
    assert len(from_lab) == min(len(lab_supply), collect.max_per_source)


def test_the_safety_ceiling_is_a_crash_guard_not_a_reading_budget() -> None:
    """A mis-parsed feed cannot hand the workers ten thousand articles.

    It drops the weakest items across the whole day rather than truncating one
    vertical, and a normal day never comes near it.
    """
    every = []
    for vertical, identity, score in (
        ("ai", "ai-90", 1.0),
        ("energy", "energy-80", 4.0),
        ("energy", "energy-02", 8.0),
        ("ai", "ai-03", 8.0),
        ("energy", "energy-01", 10.0),
    ):
        url = f"https://example.org/{identity}"
        every.append(
            PlannedItem(
                item_id=identity,
                url_key=derive_url_key(url),
                source_url=url,
                canonical_url=url,
                source_id=f"{vertical}-wire",
                tier=2,
                vertical=vertical,
                rank_score=score,
            )
        )
    trimmed = _within_ceiling(every, ceiling=2)
    assert [item.item_id for item in trimmed] == ["ai-03", "energy-01"], (
        "score chooses across desks, item ID breaks the tie, and survivors keep input order"
    )
    assert _within_ceiling(every, ceiling=len(every) + 1) == every


def test_cross_vertical_duplicate_drops_once_before_the_safety_ceiling(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """One address may arrive through two desks. It still gets one planned item."""
    energy = VerticalDef(id="energy", display_name="Energy", definition=DEFINITION)
    caplog.set_level("INFO", logger="idhazh")

    built = plan(
        [LAB, TRADE, COMMUNITY, DUPLICATE],
        verticals=[AI, energy],
        vertical_feed_floors={"ai": 3, "energy": 1},
        safety_ceiling=2,
    )

    matching = [item for item in built.items if item.canonical_url == MODEL_RELEASE]
    assert len(matching) == 1
    assert matching[0].source_id == "lab-blog", "the highest-ranked duplicate wins"
    assert len(built.items) == 2, (
        "dedupe happens before the ceiling, so a duplicate does not eat a slot"
    )
    assert len({item.url_key for item in built.items}) == len(built.items)
    assert built.verticals[0].planned == 2
    assert built.verticals[1].planned == 0
    assert not built.verticals[1].below_feed_floor

    key = matching[0].url_key
    assert f"plan duplicates dropped count=1 url_keys={key} source_ids=energy-wire" in caplog.text


def test_one_outlet_never_runs_the_identical_piece_twice(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Two addresses, two feeds, one masthead, one story. It plans once.

    The two headlines are not byte-identical - one writes `$12.9 billion` and
    the other `$12.93bn!` - so what joins them is the reduction the published
    day already uses, not string equality.
    """
    caplog.set_level("INFO", logger="idhazh")

    built = plan([REPEAT_FIRST, REPEAT_SECOND, LAB, TRADE, COMMUNITY])

    from_outlet = [
        item for item in built.items if item.source_id in {"repeat-wire", "repeat-wire-rerun"}
    ]
    assert len(from_outlet) == 1, "one newsroom's second copy of its own piece is not planned"
    assert from_outlet[0].source_id == "repeat-wire", "the stronger telling survives"
    assert "plan same-outlet repeats dropped count=1 outlets=Example Repeat Wire" in caplog.text


def test_two_outlets_on_one_story_are_both_planned() -> None:
    """The same rule, with the one thing changed that is allowed to change it.

    The two feeds carry the identical pair of headlines as the check above. Only
    the masthead differs, and both pieces plan - because two newsrooms running
    one story is the digest working, not a repeat.
    """
    built = plan(
        [REPEAT_FIRST, REPEAT_SECOND.model_copy(update={"title": "Example Rival Wire"}), LAB],
    )

    from_outlets = [
        item for item in built.items if item.source_id in {"repeat-wire", "repeat-wire-rerun"}
    ]
    assert len(from_outlets) == 2


def test_an_outlet_running_two_different_stories_keeps_both() -> None:
    """The check reads the headline, so two pieces from one masthead are two."""
    built = plan([PROLIFIC, LAB, TRADE])
    from_prolific = [item for item in built.items if item.source_id == "prolific-wire"]
    assert len(from_prolific) > 1


def test_the_committed_ceiling_is_far_above_any_real_day() -> None:
    built = plan([LAB, TRADE, COMMUNITY])
    assert len(built.items) < config.load().app.run.safety_ceiling_per_run


def test_the_day_ceiling_binds_with_every_run_still_under_its_own(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The second run of a day stops short, and its own run ceiling never fires.

    This is the case one knob could not answer. Each run is well inside
    `safety_ceiling_per_run`; what stops the second one is what the first one
    already put in front of a reader.
    """
    caplog.set_level("INFO", logger="idhazh")
    state = Path(tempfile.mkdtemp())
    desk = [LAB, TRADE, COMMUNITY]

    first = plan(desk, state=state, day_ceiling=99)
    seed_item_health(state, DATE, [_carried(item) for item in first.items])
    room = 2

    again = plan(desk, state=state, run_n=2, day_ceiling=len(first.items) + room)

    assert len(again.items) == room
    assert len(again.items) < config.load().app.run.safety_ceiling_per_run, (
        "the run ceiling is nowhere near, so the day ceiling is what bound"
    )
    assert f"day ceiling reached published={len(first.items)}" in caplog.text


def test_a_full_day_refuses_the_next_run_outright() -> None:
    """No room left is not a negative number of slots. It is nothing planned."""
    state = Path(tempfile.mkdtemp())
    desk = [LAB, TRADE, COMMUNITY]

    first = plan(desk, state=state, day_ceiling=99)
    seed_item_health(state, DATE, [_carried(item) for item in first.items])

    again = plan(desk, state=state, run_n=2, day_ceiling=len(first.items))

    assert again.items == []


def test_a_day_under_its_ceiling_is_untouched() -> None:
    """A guardrail that refuses nothing has changed nothing."""
    state = Path(tempfile.mkdtemp())
    desk = [LAB, TRADE, COMMUNITY]

    first = plan(desk, state=state, day_ceiling=99)
    seed_item_health(state, DATE, [_carried(item) for item in first.items])

    again = plan(desk, state=state, run_n=2, day_ceiling=99)
    loose = plan(desk, state=state, run_n=3, day_ceiling=10_000)

    assert [item.item_id for item in again.items] == [item.item_id for item in loose.items]


def test_a_cap_takes_the_best_of_each_vertical_and_leaves_the_ceiling_alone() -> None:
    """The validation knob, which was parsed and then dropped on the floor.

    It bounds a vertical rather than the day, so it is a different lever from
    `run.safety_ceiling_per_run`, and a run that does not ask for it plans
    exactly what it planned before.
    """
    full = plan([LAB, TRADE, COMMUNITY])
    assert len(full.items) > 1, "the fixture pool has to be big enough to show a trim"

    capped = plan([LAB, TRADE, COMMUNITY], cap=1)
    assert [item.item_id for item in capped.items] == [full.items[0].item_id]
    assert capped.verticals[0].planned == 1
    assert plan([LAB, TRADE, COMMUNITY], cap=None).to_json() == full.to_json()


def test_an_article_limit_keeps_the_best_stories_of_the_whole_run() -> None:
    """A short test run plans fewer stories, chosen across every vertical.

    Unset, it plans exactly what it planned before. It can lower the crash
    guard and never raise it.
    """
    run = RunConfig.model_validate(
        {
            **config.load().app.run.model_dump(),
            "safety_ceiling_per_run": 12,
            "safety_ceiling_per_day": 12,
        }
    )
    ai_feeds, ai_replies = story_supply(3, tier=3)
    energy_feeds, energy_replies = story_supply(3, vertical="energy", tier=1)
    feeds = [*ai_feeds, *energy_feeds]
    replies = {**ai_replies, **energy_replies}
    verticals = [
        AI,
        VerticalDef(id="energy", display_name="Energy", definition=DEFINITION),
    ]
    full = plan(feeds, fetcher=replies.__getitem__, verticals=verticals, run=run)
    assert len(full.items) == 6
    strongest = sorted(full.items, key=lambda item: (-item.rank_score, item.item_id))[:2]
    assert {item.vertical for item in strongest} == {"energy"}
    winners = {item.item_id for item in strongest}
    expected = [item.item_id for item in full.items if item.item_id in winners]
    assert expected != [item.item_id for item in full.items[:2]]

    limited = plan(
        feeds, fetcher=replies.__getitem__, verticals=verticals, run=run, article_limit=2
    )
    assert [item.item_id for item in limited.items] == expected
    for limit in (None, len(full.items) + 1):
        assert (
            plan(
                feeds,
                fetcher=replies.__getitem__,
                verticals=verticals,
                run=run,
                article_limit=limit,
            ).to_json()
            == full.to_json()
        )

    guarded = plan(
        feeds,
        fetcher=replies.__getitem__,
        verticals=verticals,
        run=run,
        safety_ceiling=1,
        article_limit=len(full.items),
    )
    assert len(guarded.items) == 1, "the limit never raises the safety ceiling"


def test_an_article_limit_below_one_is_refused_before_any_feed_is_read() -> None:
    with pytest.raises(ValueError, match="at least 1"):
        plan([LAB, TRADE, COMMUNITY], article_limit=0, fetcher=fetcher_over())


def test_plan_refuses_a_nonpositive_shard_count_before_loading_config_or_reading_feeds(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(
        common,
        "live_fetcher",
        lambda _settings: pytest.fail("the invalid count must stop before feed setup"),
    )
    with pytest.raises(SystemExit) as error:
        cli.main(["plan", "--date", DATE, "--shards", "0"])

    assert error.value.code == 2
    assert "--shards must be at least 1" in capsys.readouterr().err


@pytest.mark.parametrize("flag", ["--cap", "--article-limit"])
def test_the_cap_flag_reaches_the_plan_stage(
    flag: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """`--cap` was declared, parsed, and read by nothing at all.

    A validation run therefore planned a whole day and could outrun the job it
    was given. `--article-limit` is the whole-run twin a short digest test run
    uses, and it must reach the stage the same way. The fetcher is the same
    fixture seam every other test here uses; only the way it is reached changes,
    because `main` builds its own.
    """
    settings = settings_for([LAB, TRADE, COMMUNITY])
    config_dir = copy_config(tmp_path)
    (config_dir / "sources.json").write_text(settings.sources.to_json(), encoding="utf-8")
    (config_dir / "taxonomy.json").write_text(settings.taxonomy.to_json(), encoding="utf-8")
    # `main` builds its own clock from the wall, not from DATE, so the captured
    # feeds age by a day for every real day that passes. The window is widened
    # here so this stays a test of `--cap` and not a calendar.
    tuned = config_dir / "idhazh.json"
    app = settings.app
    tuned.write_text(
        app.model_copy(
            update={"collect": app.collect.model_copy(update={"max_age_hours": 24.0 * 365 * 50})}
        ).to_json(),
        encoding="utf-8",
    )
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")
    seed_publication_inventory(tmp_path / "public")
    monkeypatch.setattr(common, "PUBLIC_ROOT", tmp_path / "public" / "digest")
    monkeypatch.setattr(common, "STATE_ROOT", tmp_path / "state")
    monkeypatch.setattr(
        common, "live_fetcher", lambda _settings: fetcher_over(LAB_URL, TRADE_URL, COMMUNITY_URL)
    )

    assert cli.main(["plan", "--date", DATE, "--config", str(config_dir), flag, "1"]) == 0

    written = ledger.load_days(
        tmp_path / "state",
        LedgerName.DIGEST_RUN_PLAN,
        [DATE],
        model=RunPlan,
    )[0]
    assert len(written.items) == 1
    assert len(plan([LAB, TRADE, COMMUNITY]).items) > 1, "the same day is bigger uncapped"


# --- salience: a vote, never a discovery -------------------------------------


def test_a_salience_feed_records_a_vote_on_a_story_the_pool_already_had() -> None:
    """The vote is published on the item and no longer moves its place.

    It was worth `collect.front_page_bonus` until 2026-09-13, when the term was
    removed: it fired on 8 of 5,682 published stories. The fact survives so the
    page can still say another desk led with the story.
    """
    without = plan([LAB, TRADE, COMMUNITY])
    with_vote = plan([LAB, TRADE, COMMUNITY], salience=[FRONT_PAGE])
    voted = next(item for item in with_vote.items if item.canonical_url == MODEL_RELEASE)
    unvoted = next(item for item in without.items if item.canonical_url == MODEL_RELEASE)
    assert voted.on_front_page
    assert not unvoted.on_front_page
    assert voted.rank_score == unvoted.rank_score


def test_a_salience_feed_never_puts_a_new_address_in_the_pool() -> None:
    """The front page carries a story no feed did. It must not become an item."""
    built = plan([LAB, TRADE, COMMUNITY], salience=[FRONT_PAGE])
    assert not any("elsewhere.example.net" in item.canonical_url for item in built.items)


def test_a_salience_feed_that_fails_costs_the_day_nothing() -> None:
    built = plan(
        [LAB, TRADE, COMMUNITY],
        salience=[FRONT_PAGE],
        fetcher=failing(
            FRONT_PAGE_URL,
            fetch.FetchResult(outcome=FetchOutcome.TRANSIENT, status=504),
            LAB_URL,
            TRADE_URL,
            COMMUNITY_URL,
        ),
    )
    assert built.items
    assert not any(item.on_front_page for item in built.items)
    assert built.feeds_failed == 0, "a salience feed is not a source, so it is not counted as one"


# --- the same day, twice -----------------------------------------------------


def test_two_runs_over_the_same_feeds_produce_the_identical_plan() -> None:
    """No model, no randomness, and now no clock either - so this is byte equality."""
    first = plan([LAB, TRADE, COMMUNITY], salience=[FRONT_PAGE])
    second = plan([LAB, TRADE, COMMUNITY], salience=[FRONT_PAGE])
    assert first.to_json() == second.to_json()


def test_the_feed_order_in_config_does_not_decide_the_day() -> None:
    forward = plan([LAB, TRADE, COMMUNITY])
    reversed_order = plan([COMMUNITY, TRADE, LAB])
    assert [item.canonical_url for item in forward.items] == [
        item.canonical_url for item in reversed_order.items
    ]


def test_generated_at_comes_from_the_clock_it_was_handed(tmp_path: Path) -> None:
    built = plan([LAB, TRADE, COMMUNITY], now="2026-08-22T06:00:00Z")
    assert built.generated_at == "2026-08-22T06:00:00Z"
    for name, captured in (("seconds", "2026-08-22T06:00:00Z"), ("milliseconds", "2026-08-22T06:00:00.123Z")):
        state = tmp_path / name
        precise = plan([LAB, TRADE, COMMUNITY], now=captured, state=state)
        assert precise.generated_at == "2026-08-22T06:00:00Z"
        assert {row.checked_at for row in health_after(state)} == {captured}


def test_a_plan_round_trips_through_its_own_schema() -> None:
    built = plan([LAB, TRADE, COMMUNITY])
    assert RunPlan.from_json(built.to_json()) == built
    assert json.loads(built.to_json())["version"] == RunPlan.schema_version()


# --- freshness, identity, and the two ledgers --------------------------------


def test_a_date_too_far_in_the_future_is_not_a_date() -> None:
    """A feed that stamps tomorrow would otherwise lead its vertical every day.

    The fixture carries all three cases against a 06:00 clock: 20:00 the same
    day (14 hours ahead, impossible), 09:00 (three hours ahead, ordinary clock
    skew), and 05:00 (already published). Only the impossible one is replaced,
    and it is replaced rather than dropped - a bad date is not a reason to lose
    a story. `max_per_source` is 2, so the oldest of the three does not land.
    """
    pair = VerticalDef(id="ai", display_name="AI", definition=DEFINITION)
    built = plan(
        [FORWARD, TRADE],
        verticals=[pair],
        vertical_feed_floors={"ai": 2},
    )
    dated = {item.title: item.published_at for item in built.items}
    assert dated["Datacentre build announced for the northern corridor"] == NOW, (
        "14 hours ahead is not a date - first sight replaces it"
    )
    assert dated["Quarterly capex guidance raised on accelerator demand"] == (
        "2026-08-22T09:00:00Z"
    ), "three hours ahead is clock skew, and is left alone"
    assert all((at or "") <= "2026-08-22T09:00:00Z" for at in dated.values()), (
        "and no reader is shown a time the run does not believe"
    )


def test_a_small_forward_skew_is_left_alone() -> None:
    """Clocks drift. A feed a few minutes ahead is not lying."""
    built = plan([LAB, TRADE, COMMUNITY], now="2026-08-21T05:55:00Z")
    early = next(item for item in built.items if item.canonical_url == MODEL_RELEASE)
    assert early.published_at == "2026-08-21T06:00:00Z", "five minutes ahead is inside the window"


def test_a_story_older_than_the_window_is_not_planned_at_all() -> None:
    """The gate that stops a back catalogue reaching a reader.

    Measured 2026-08-30 over the 2,900 items published from 2026-08-22: the
    oldest was 6,474 days old when its run added it. Age used to be a bonus
    only, so nothing had a lower bound and a 2008 stock note outranked a
    three-day-old news story on tier weight alone.
    """
    fresh = plan([LAB, TRADE, COMMUNITY], now="2026-08-21T12:00:00Z")
    assert fresh.items, "the same feeds read on the day do publish"
    stale = plan([LAB, TRADE, COMMUNITY], now="2027-01-01T06:00:00Z")
    assert stale.items == [], "four months later, none of it is news"
    assert sum(vertical.too_old for vertical in stale.verticals) > 0, (
        "and the plan says the age gate is why, not a dead feed"
    )


def test_the_window_is_a_knob_and_a_wider_one_takes_the_same_day() -> None:
    """Guardrail #6: what counts as too old is config, never a literal."""
    late = "2026-08-24T06:00:00Z"
    inside_a_day = plan([LAB, TRADE, COMMUNITY], now=late)
    inside_a_week = plan([LAB, TRADE, COMMUNITY], now=late, max_age_hours=24.0 * 7)
    assert inside_a_day.items == [], "two days on, a one-day window keeps nothing"
    assert inside_a_week.items, "a one-week window keeps the same stories"


def test_an_item_at_the_edge_of_the_window_is_still_taken() -> None:
    """The gate refuses what is past the window, not what is near it."""
    published = "2026-08-21T06:00:00Z"
    just_inside = plan([LAB, TRADE, COMMUNITY], now="2026-08-22T05:59:00Z")
    just_outside = plan([LAB, TRADE, COMMUNITY], now="2026-08-22T06:01:00Z")
    urls = {item.canonical_url for item in just_inside.items}
    assert MODEL_RELEASE in urls, f"{published} is 23 h 59 old and inside the window"
    assert MODEL_RELEASE not in {item.canonical_url for item in just_outside.items}, (
        "two minutes later the same story is a day and a minute old, and is refused"
    )


def test_an_undated_story_is_never_too_old() -> None:
    """First sight is the only age it has, so it gets the run that found it.

    Dropping an undated article would silently retire every feed that omits a
    date, which is a different decision from refusing a back catalogue.
    """
    state = Path(tempfile.mkdtemp())
    built = plan([LAB, TRADE, NOTICES], state=state, max_age_hours=1.0)
    assert [item for item in built.items if item.source_id == "notices"], (
        "an undated entry is planned even under a one-hour window"
    )


def test_an_undated_entry_gets_the_age_we_first_saw_it() -> None:
    """First sight is the only honest age an undated article has."""
    state = Path(tempfile.mkdtemp())
    built = plan([LAB, TRADE, NOTICES], state=state)
    from_notices = [item for item in built.items if item.source_id == "notices"]
    assert from_notices, "an undated entry is planned"
    for item in from_notices:
        assert item.published_at == NOW

    recorded = ledger.load_seen(state, today=DATE, within_days=90)
    assert all(recorded[item.url_key] == NOW for item in from_notices)


def test_first_sight_survives_the_run_that_saw_it() -> None:
    """The second run of a later day reads the age the first run wrote down."""
    state = Path(tempfile.mkdtemp())
    plan([LAB, TRADE, NOTICES], now="2026-08-22T06:00:00Z", state=state)
    later = plan([LAB, TRADE, NOTICES], now="2026-08-22T18:00:00Z", run_n=2, state=state)
    undated = [item for item in later.items if item.source_id == "notices"]
    assert undated
    for item in undated:
        assert item.published_at == "2026-08-22T06:00:00Z", "twelve hours old, not brand new"


def test_a_dated_entry_says_the_time_is_the_feeds_own() -> None:
    """The common case, and the one a page has to be able to state."""
    built = plan([LAB, TRADE, COMMUNITY], now="2026-08-21T12:00:00Z")
    assert built.items, "the feeds do publish on the day"
    for item in built.items:
        assert item.time_source is TimeSource.FEED


def test_an_undated_entry_says_the_time_is_our_first_sight() -> None:
    """The fallback is silent in `published_at` alone, so the label is the only tell."""
    state = Path(tempfile.mkdtemp())
    built = plan([LAB, TRADE, NOTICES], state=state)
    undated = [item for item in built.items if item.source_id == "notices"]
    assert undated, "an undated entry is planned"
    for item in undated:
        assert item.published_at == NOW
        assert item.time_source is TimeSource.FIRST_SEEN
    dated = [item for item in built.items if item.source_id != "notices"]
    assert dated, "and the same run's dated entries are labelled differently"
    assert all(item.time_source is TimeSource.FEED for item in dated)


def test_a_date_too_far_ahead_is_labelled_as_our_clock_not_the_feeds() -> None:
    """A replaced date is our time under the feed's name unless the item says so.

    This is the case a time caption has to be able to carry. The stamp
    the reader sees is `NOW`, and without the label nothing on the payload says
    it is ours rather than the publisher's.
    """
    pair = VerticalDef(id="ai", display_name="AI", definition=DEFINITION)
    built = plan(
        [FORWARD, TRADE],
        verticals=[pair],
        vertical_feed_floors={"ai": 2},
    )
    labelled = {item.title: item.time_source for item in built.items}
    assert (
        labelled["Datacentre build announced for the northern corridor"] is TimeSource.FIRST_SEEN
    ), "14 hours ahead is not a date - the time printed is ours"
    assert labelled["Quarterly capex guidance raised on accelerator demand"] is TimeSource.FEED, (
        "three hours ahead is clock skew, and the feed's time stands"
    )


def test_an_item_id_survives_a_second_run_of_the_same_day() -> None:
    """The id is the address. Run 2 must recognise what run 1 already published."""
    first = plan([LAB, TRADE, COMMUNITY])
    second = plan([LAB, TRADE, COMMUNITY, FORWARD])
    known = {item.canonical_url: item.item_id for item in first.items}
    shared = [item for item in second.items if item.canonical_url in known]
    assert shared, "the two runs overlap"
    for item in shared:
        assert known[item.canonical_url] == item.item_id


def test_a_published_address_is_never_planned_again() -> None:
    """A freshness window cannot do this on its own.

    An article published at 23:00 is seven hours old at 06:00 the next morning,
    so any window wide enough to be useful is wide enough to republish it.
    """
    state = Path(tempfile.mkdtemp())
    first = plan([LAB, TRADE, COMMUNITY], state=state)
    ran = first.items[0]
    ledger.append_published(
        state,
        DATE,
        [
            PublishedRow(
                version=PublishedRow.schema_version(),
                url_key=ran.url_key,
                published_on=DATE,
                item_id=ran.item_id,
            )
        ],
        identity=writer_identity(f"{DATE}-1"),
    )
    again = plan([LAB, TRADE, COMMUNITY], state=state)
    assert ran.url_key not in {item.url_key for item in again.items}
    assert again.verticals[0].considered == first.verticals[0].considered - 1, (
        "and it is not counted as considered either - it was settled, not weighed"
    )


def _published_days_ago(state: Path, item: PlannedItem, *, days: int) -> str:
    """File one published row under the day its own date names."""
    on = (date_type.fromisoformat(DATE) - timedelta(days=days)).isoformat()
    ledger.append_published(
        state,
        on,
        [
            PublishedRow(
                version=PublishedRow.schema_version(),
                url_key=item.url_key,
                published_on=on,
                item_id=item.item_id,
            )
        ],
        identity=writer_identity(f"{on}-1"),
    )
    return on


def test_a_plan_records_what_the_published_guard_refused_and_how_old_it_was() -> None:
    """The count says the guard fired. The bands say whether a cover would have helped.

    Both addresses are built here rather than read off the committed ledger. That
    ledger spans 16 days, so it can never carry the case the question is actually
    about - an address old enough that a finite cover would have forgotten it
    (Guardrail #12, section 13).
    """
    state = Path(tempfile.mkdtemp())
    first = plan([LAB, TRADE, COMMUNITY], state=state)
    _published_days_ago(state, first.items[0], days=200)
    _published_days_ago(state, first.items[1], days=1)

    again = plan([LAB, TRADE, COMMUNITY], state=state)
    assert again.dropped_published == 2, "both were offered again, and both were refused"
    assert again.dropped_published_ages is not None
    held = {(band.from_days, band.to_days): band.addresses for band in again.dropped_published_ages}
    assert held[(1, 7)] == 1, "the one published yesterday"
    assert held[(180, 365)] == 1, "the one published 200 days ago"
    assert sum(held.values()) == 2, "and the bands account for both, the rest measured empty"
    assert sum(n for (low, _), n in held.items() if low >= 90) == 1, (
        "one of the two is older than the narrowest cover the config would accept, "
        "which is exactly the number the width of that cover turns on"
    )


def _settled(item: PlannedItem, code: FailureCode, *, date: str = DATE) -> ItemHealthRow:
    """One item-health row saying this address failed on `date` with `code`.

    The stage comes from the code rather than from this function's opinion:
    `ItemHealthRow` refuses a pair the contract does not allow, so naming a
    stage here would be a second answer that could disagree with the first.
    """
    return ItemHealthRow(
        version=ItemHealthRow.schema_version(),
        date=date,
        run_id=f"{date}-1",
        item_id=item.item_id,
        url_key=item.url_key,
        canonical_url=item.canonical_url,
        vertical=item.vertical,
        source_id=item.source_id,
        stage=sorted(FAILURE_CODE_STAGES[code])[0],
        outcome=ItemOutcome.FAILED,
        code=code,
    )


def test_an_address_that_failed_today_behind_a_paywall_is_not_planned_again_today() -> None:
    """The published ledger cannot do this: a failure is never published.

    Measured over 2026-08-24 to 2026-08-29, 403 same-day repeats of a settled
    failure produced 2 items, and 231 of the 233 repeated addresses never
    succeeded on any attempt. Run 2 was re-reading a locked door.
    """
    state = Path(tempfile.mkdtemp())
    first = plan([LAB, TRADE, COMMUNITY], state=state)
    blocked = first.items[0]
    seed_item_health(state, DATE, [_settled(blocked, FailureCode.PAYWALLED)])

    again = plan([LAB, TRADE, COMMUNITY], state=state, run_n=2)

    assert blocked.url_key not in {item.url_key for item in again.items}
    assert again.verticals[0].considered == first.verticals[0].considered - 1


def test_an_address_that_hit_a_rate_limit_today_is_planned_again_today() -> None:
    """The other direction, so the rule cannot pass by dropping everything.

    A paywall answers the same at 02:20 and at 18:20. A rate limit does not, so
    `http_rate_limited` is deliberately absent from `collect.settled_failure_codes`
    and the address comes back.
    """
    state = Path(tempfile.mkdtemp())
    first = plan([LAB, TRADE, COMMUNITY], state=state)
    throttled = first.items[0]
    seed_item_health(state, DATE, [_settled(throttled, FailureCode.HTTP_RATE_LIMITED)])

    again = plan([LAB, TRADE, COMMUNITY], state=state, run_n=2)

    assert throttled.url_key in {item.url_key for item in again.items}
    assert again.verticals[0].considered == first.verticals[0].considered


def test_yesterdays_paywall_does_not_bind_today() -> None:
    """A day is the window. A metered paywall resets, and so does this."""
    state = Path(tempfile.mkdtemp())
    first = plan([LAB, TRADE, COMMUNITY], state=state)
    blocked = first.items[0]
    yesterday = "2026-08-20"
    seed_item_health(state, yesterday, [_settled(blocked, FailureCode.PAYWALLED, date=yesterday)])

    again = plan([LAB, TRADE, COMMUNITY], state=state, run_n=2)

    assert blocked.url_key in {item.url_key for item in again.items}


def test_an_empty_settled_code_list_plans_the_failure_again() -> None:
    """The knob can be turned off, and off is what the pipeline did before."""
    state = Path(tempfile.mkdtemp())
    first = plan([LAB, TRADE, COMMUNITY], state=state)
    blocked = first.items[0]
    seed_item_health(state, DATE, [_settled(blocked, FailureCode.PAYWALLED)])

    assert ledger.load_settled_failures(state, DATE, codes=()) == set()
    assert ledger.load_settled_failures(state, DATE, codes=(FailureCode.PAYWALLED,)) == {
        blocked.url_key
    }


# --- how much of a day one feed may hold -------------------------------------


def _carried(item: PlannedItem) -> ItemHealthRow:
    """One item-health row saying this address reached a reader today.

    The address stays in the pool, because nothing published it - what these
    rows carry is the count, and the count is all a day-wide source ceiling
    reads. Not planning an address twice is a different gate with its own
    ledger and its own tests.
    """
    return ItemHealthRow(
        version=ItemHealthRow.schema_version(),
        date=DATE,
        run_id=f"{DATE}-1",
        item_id=item.item_id,
        url_key=item.url_key,
        canonical_url=item.canonical_url,
        vertical=item.vertical,
        source_id=item.source_id,
        stage=ItemStage.PUBLISH,
        outcome=ItemOutcome.OK,
    )


DESK = [LAB, TRADE, COMMUNITY, PROLIFIC]
#: A share that puts the ceiling one item above `collect.max_per_source` on
#: this desk, which is the only place a day ceiling has anything to say: below
#: that it is the per-desk rule, and far above it nothing is crowded.
CROWDED_SHARE = 0.4


def _from(built: RunPlan, feed_id: str) -> int:
    return sum(1 for item in built.items if item.source_id == feed_id)


def test_a_feed_that_filled_its_share_of_today_takes_less_of_the_next_run() -> None:
    """The wiring, end to end: the ledger is read and the plan answers to it.

    `collect.max_per_source` counts one desk in one run, and a feed sits on one
    desk, so a feed's ceiling for the whole day was that count times the runs
    the day had. Nothing turned it into a share of the day a reader sees.
    """
    state = Path(tempfile.mkdtemp())
    first = plan(DESK, state=state, source_share=CROWDED_SHARE)
    lab_first = [item for item in first.items if item.source_id == "lab-blog"]
    assert lab_first, "the fixture desk must give the lab something to fill the day with"
    seed_item_health(state, DATE, [_carried(item) for item in lab_first])

    again = plan(DESK, state=state, run_n=2, source_share=CROWDED_SHARE)

    assert _from(again, "lab-blog") < _from(first, "lab-blog")
    assert _from(again, "prolific-wire") > _from(first, "prolific-wire"), (
        "the slot goes to the next candidate on the desk"
    )
    assert len(again.items) == len(first.items), "and the day is not one story shorter"


def test_fresh_state_roots_produce_the_same_plan_items() -> None:
    """The same supply and settings produce the same items without prior history."""
    state = Path(tempfile.mkdtemp())
    first = plan(DESK, state=state, source_share=CROWDED_SHARE)
    again = plan(DESK, state=Path(tempfile.mkdtemp()), source_share=CROWDED_SHARE)

    assert [item.model_dump() for item in again.items] == [
        item.model_dump() for item in first.items
    ]


def test_the_ceiling_yields_rather_than_costing_the_day_a_story() -> None:
    """The desk with nothing held back is where the two rules disagree.

    Without `PROLIFIC` no feed files more than `collect.max_per_source`
    stories, so there is no next candidate to promote. The ceiling then keeps
    the story: a reader cannot see what was left out, so an omission is the
    failure this is not allowed to trade for.
    """
    state = Path(tempfile.mkdtemp())
    thin = [LAB, TRADE, COMMUNITY]
    first = plan(thin, state=state, source_share=CROWDED_SHARE)
    lab_first = [item for item in first.items if item.source_id == "lab-blog"]
    seed_item_health(state, DATE, [_carried(item) for item in lab_first])

    again = plan(thin, state=state, run_n=2, source_share=CROWDED_SHARE)

    assert len(again.items) == len(first.items)
    assert _from(again, "lab-blog") == _from(first, "lab-blog")


def test_a_weighted_down_feed_ranks_below_a_full_one_of_the_same_tier() -> None:
    """Weight is soft retirement: drop it, watch what it costs, then decide."""
    full = plan([LAB, TRADE, COMMUNITY])
    halved = plan([LAB.model_copy(update={"weight": 0.2}), TRADE, COMMUNITY])
    strong = next(item for item in full.items if item.source_id == "lab-blog")
    weakened = next(item for item in halved.items if item.source_id == "lab-blog")
    assert weakened.rank_score < strong.rank_score


# --- what every feed did -----------------------------------------------------


def health_after(built_with: Path) -> list[FeedHealthRow]:
    """Whatever the run just wrote about its feeds, read back through the contract."""
    return ledger.load_health(built_with, today=DATE, within_days=1)


def test_every_feed_gets_a_row_whether_it_answered_or_not() -> None:
    """A source is only quarantinable if its silence was written down.

    Recording only the failures would make a feed that has never been tried look
    the same as a feed that has never failed.
    """
    state = Path(tempfile.mkdtemp())
    plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=failing(
            TRADE_URL,
            fetch.FetchResult(outcome=FetchOutcome.TRANSIENT, status=503, detail="HTTP 503"),
            LAB_URL,
            COMMUNITY_URL,
        ),
        state=state,
    )
    rows = health_after(state)
    assert {row.feed_id for row in rows} == {"lab-blog", "trade-press", "community"}
    dead = next(row for row in rows if row.feed_id == "trade-press")
    assert (dead.outcome, dead.status, dead.items) == (FetchOutcome.TRANSIENT, 503, 0)
    assert dead.failing


def test_an_alternate_state_root_does_not_update_the_site_inventory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    state = tmp_path / "state"
    public = tmp_path / "public"
    monkeypatch.setattr(common, "PUBLIC_ROOT", public / "digest")

    plan([LAB], state=state)

    assert health_after(state)
    assert not (public / "publication.json").exists()


def test_a_feed_that_answered_with_nothing_is_recorded_as_failing() -> None:
    """200 with an empty body is the failure that killed eight real feeds quietly."""
    state = Path(tempfile.mkdtemp())
    plan([LAB, TRADE, QUIET], state=state)
    quiet = next(row for row in health_after(state) if row.feed_id == "quiet-desk")
    assert (quiet.outcome, quiet.items) == (FetchOutcome.OK, 0)
    assert quiet.failing, "an ok read that parsed to no entries still counts against the feed"


def test_a_working_feed_records_what_it_yielded() -> None:
    state = Path(tempfile.mkdtemp())
    plan([LAB, TRADE, COMMUNITY], state=state)
    rows = health_after(state)
    assert all(row.outcome is FetchOutcome.OK for row in rows)
    assert all(row.items > 0 for row in rows)
    assert not any(row.failing for row in rows)


def test_the_record_never_carries_the_response_body() -> None:
    """The health record clips our detail and never substitutes the supplied body."""
    body = b"PRIVATE_RESPONSE_BODY"
    for supplied_length, recorded_length in ((199, 199), (201, 200)):
        state = Path(tempfile.mkdtemp())
        plan(
            [LAB, TRADE, COMMUNITY],
            fetcher=failing(
                LAB_URL,
                fetch.FetchResult(
                    outcome=FetchOutcome.PERMANENT,
                    status=404,
                    detail="x" * supplied_length,
                    body=body,
                ),
                TRADE_URL,
                COMMUNITY_URL,
            ),
            state=state,
        )
        row = next(r for r in health_after(state) if r.feed_id == "lab-blog")
        assert row.detail == "x" * recorded_length
        assert len(row.detail) <= 200
        assert body.decode() not in row.to_json()


def test_two_runs_on_one_day_both_leave_a_record() -> None:
    """Quarantine counts runs, so a run that wrote nothing would be a run that never failed."""
    state = Path(tempfile.mkdtemp())
    plan([LAB, TRADE, COMMUNITY], state=state, run_n=1)
    plan([LAB, TRADE, COMMUNITY], state=state, run_n=2)
    rows = health_after(state)
    assert len(rows) == 6
    assert [row.run_id for row in rows[:3]] == ["2026-08-22-1"] * 3, "oldest run first"
    assert [row.run_id for row in rows[3:]] == ["2026-08-22-2"] * 3


def test_the_same_run_planned_twice_still_leaves_one_row_per_feed() -> None:
    """Two runs are two records; one run run twice is one record written down twice.

    A job that is re-run keeps its `run_id`, and its second try files its own
    verdict for every feed it read. Both tries are one work unit of the ledger
    door, so the reader keeps the later file whole. Counted raw, one bad run
    would read as two failures and a five-failure rest would arrive after three.
    """
    state = Path(tempfile.mkdtemp())
    plan([LAB, TRADE, COMMUNITY], state=state, run_n=1)
    plan([LAB, TRADE, COMMUNITY], state=state, run_n=1)
    rows = health_after(state)
    assert len(rows) == 3
    assert sorted(row.feed_id for row in rows) == ["community", "lab-blog", "trade-press"]
    filed = ledger.list_raw_files(state, LedgerName.FEED_HEALTH, days=[DATE])
    assert len(filed) == 2, "each try files a raw file of its own"
    for held in filed:
        keys = [(row.run_id, row.feed_id) for row in ledger.load([held.path], model=FeedHealthRow)]
        assert len(keys) == len(set(keys)), f"{held.path.name} holds one feed's verdict twice"


def test_reading_a_history_that_was_never_written_is_empty_not_an_error() -> None:
    """A fresh clone has no history, and that is a run where no feed has a record yet."""
    assert ledger.load_health(Path(tempfile.mkdtemp()), today=DATE, within_days=30) == []


# --- quarantine --------------------------------------------------------------


def a_failed_read(feed_id: str, run_n: int, *, day: str = DATE) -> FeedHealthRow:
    """One run's account of one feed that would not answer."""
    return FeedHealthRow(
        version=FeedHealthRow.schema_version(),
        run_id=f"{day}-{run_n}",
        date=day,
        feed_id=feed_id,
        checked_at=f"{day}T0{run_n}:00:00Z",
        outcome=FetchOutcome.TRANSIENT,
        status=503,
        items=0,
        detail="HTTP 503",
    )


def seed_failures(state: Path, feed_id: str, runs: int) -> None:
    """A complete bounded history ending in failed reads.

    One run writes one file holding every feed it read, and a second write under
    that run's identity replaces the first, so a second feed's history joins the
    rows already on disk for that run rather than replacing them. Successful
    reads fill the earlier represented dates so the final failures are a
    complete lifecycle window.
    """
    for offset in range(ledger.HEALTH_WINDOW_DAYS - 1, 0, -1):
        day = (date_type.fromisoformat(DATE) - timedelta(days=offset)).isoformat()
        run_id = f"{day}-1"
        already = [
            row
            for row in ledger.load_days(state, LedgerName.FEED_HEALTH, [day], model=FeedHealthRow)
            if row.run_id == run_id
        ]
        success = FeedHealthRow(
            version=FeedHealthRow.schema_version(),
            run_id=run_id,
            date=day,
            feed_id=feed_id,
            checked_at=f"{day}T06:00:00Z",
            outcome=FetchOutcome.OK,
            status=200,
            items=1,
        )
        seed_feed_health(state, day, [*already, success], run_id=run_id)
    for run_n in range(1, runs + 1):
        run_id = f"{DATE}-{run_n}"
        already = [
            row
            for row in ledger.load_days(state, LedgerName.FEED_HEALTH, [DATE], model=FeedHealthRow)
            if row.run_id == run_id
        ]
        seed_feed_health(
            state, DATE, [*already, a_failed_read(feed_id, run_n)], run_id=run_id
        )


def failures_to_rest() -> int:
    """The committed threshold, so this test moves when the config does."""
    return config.load().app.collect.availability_strikes_before_rest


def test_a_feed_that_has_failed_enough_is_not_even_asked() -> None:
    """The saving is the request. `fetcher_over` refuses an address it does not cover,
    so asking a rested feed would fail this test by name rather than by a count."""
    state = Path(tempfile.mkdtemp())
    seed_failures(state, "trade-press", failures_to_rest())
    history = ledger.load_health_history(
        state, today=DATE, within_days=ledger.HEALTH_WINDOW_DAYS
    )
    assert history.complete
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL),
        state=state,
        run_n=failures_to_rest() + 1,
    )
    assert (built.feeds_read, built.feeds_failed, built.feeds_skipped) == (2, 0, 1)
    assert built.items, "the run still makes a day out of the feeds that work"


def test_partial_health_history_does_not_rest_a_feed() -> None:
    state = Path(tempfile.mkdtemp())
    threshold = failures_to_rest()
    for run_n in range(1, threshold + 1):
        seed_feed_health(
            state,
            DATE,
            [a_failed_read("trade-press", run_n)],
            run_id=f"{DATE}-{run_n}",
        )
    history = ledger.load_health_history(
        state, today=DATE, within_days=ledger.HEALTH_WINDOW_DAYS
    )
    assert not history.complete
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=fetcher_over(LAB_URL, TRADE_URL, COMMUNITY_URL),
        state=state,
        run_n=threshold + 1,
    )
    assert built.feeds_skipped == 0


def test_unreadable_health_file_does_not_make_a_complete_rest_window() -> None:
    state = Path(tempfile.mkdtemp())
    threshold = failures_to_rest()
    seed_failures(state, "trade-press", threshold)
    first_day = (
        date_type.fromisoformat(DATE) - timedelta(days=ledger.HEALTH_WINDOW_DAYS - 1)
    ).isoformat()
    seed_feed_health(
        state,
        first_day,
        [
            FeedHealthRow(
                version=FeedHealthRow.schema_version(),
                run_id=f"{first_day}-2",
                date=first_day,
                feed_id="lab-blog",
                checked_at=f"{first_day}T07:00:00Z",
                outcome=FetchOutcome.OK,
                status=200,
                items=1,
            )
        ],
        run_id=f"{first_day}-2",
        shard=1,
    )
    trade_file = next(
        held
        for held in ledger.list_registered_raw_files(
            state, LedgerName.FEED_HEALTH, days=[first_day]
        )
        if held.envelope.identity.run_id == f"{first_day}-1"
    )
    trade_file.path.write_text("not a ledger file", encoding="utf-8")

    history = ledger.load_health_history(
        state, today=DATE, within_days=ledger.HEALTH_WINDOW_DAYS
    )
    assert not history.complete
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=fetcher_over(LAB_URL, TRADE_URL, COMMUNITY_URL),
        state=state,
        run_n=threshold + 1,
    )
    assert built.feeds_skipped == 0


def test_a_rested_feed_still_leaves_a_row_that_run() -> None:
    """A run that left no trace would keep the old failures newest forever."""
    state = Path(tempfile.mkdtemp())
    seed_failures(state, "trade-press", failures_to_rest())
    plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL),
        state=state,
        run_n=failures_to_rest() + 1,
    )
    rows = [row for row in health_after(state) if row.feed_id == "trade-press"]
    assert rows[-1].outcome is FetchOutcome.SKIPPED
    assert not rows[-1].failing, "a question we did not ask is not an answer against the source"


def test_the_rest_ends_and_the_feed_is_asked_again() -> None:
    """Run the plan until the quarantine lifts. It must lift, or this loops forever."""
    state = Path(tempfile.mkdtemp())
    threshold = failures_to_rest()
    seed_failures(state, "trade-press", threshold)
    asked = False
    for run_n in range(threshold + 1, threshold * 3 + 2):
        built = plan([LAB, TRADE, COMMUNITY], state=state, run_n=run_n)
        if built.feeds_skipped == 0:
            asked = True
            break
    assert asked, "a quarantine that never lifts is a retirement no person voted for"


def test_one_sick_feed_never_quarantines_a_healthy_one() -> None:
    state = Path(tempfile.mkdtemp())
    seed_failures(state, "trade-press", failures_to_rest())
    seed_failures(state, "lab-blog", failures_to_rest() - 1)
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL),
        state=state,
        run_n=failures_to_rest() + 1,
    )
    assert built.feeds_skipped == 1


def test_quarantine_never_touches_the_committed_source_list() -> None:
    """Retiring a feed is a person's decision. A run may rest one, never delete one."""
    state = Path(tempfile.mkdtemp())
    before = read_text(CONFIG_DIR / "sources.json")
    seed_failures(state, "trade-press", failures_to_rest())
    plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL),
        state=state,
        run_n=failures_to_rest() + 1,
    )
    assert read_text(CONFIG_DIR / "sources.json") == before


# --- retiring an address the server says is gone ------------------------------


def seed_gone(state: Path, feed: FeedDef, runs: int) -> None:
    """A history of nothing but `410 Gone`, one row per run, keyed on the address."""
    seed_feed_health(
        state,
        DATE,
        [
            FeedHealthRow(
                version=FeedHealthRow.schema_version(),
                run_id=f"{DATE}-{n}",
                date=DATE,
                feed_id=feed.id,
                checked_at=f"2026-08-22T{n:02d}:00:00Z",
                outcome=FetchOutcome.PERMANENT,
                status=410,
                items=0,
                detail="HTTP 410",
                endpoint_key=derive_endpoint_key(feed.url),
                robots_outcome=RobotsOutcome.ALLOWED,
                target_attempted=True,
            )
            for n in range(1, runs + 1)
        ],
    )


def seed_rest_skips(state: Path, feed: FeedDef, *, first_run: int, runs: int) -> None:
    """Seed the exact skip count that makes a rest expire."""
    seed_feed_health(
        state,
        DATE,
        [
            FeedHealthRow(
                version=FeedHealthRow.schema_version(),
                run_id=f"{DATE}-{first_run + offset}",
                date=DATE,
                feed_id=feed.id,
                checked_at="2026-08-22T06:00:00Z",
                outcome=FetchOutcome.SKIPPED,
                status=None,
                items=0,
                endpoint_key=derive_endpoint_key(feed.url),
            )
            for offset in range(runs)
        ],
        run_id=f"{DATE}-{first_run}",
    )


def runs_to_retire() -> int:
    """The committed threshold, so this test moves when the config does."""
    return config.load().app.collect.feed_http_410_runs_before_retirement


def retire_after_gone(state: Path) -> RunPlan:
    """The run that reads the evidence. `trade-press` is absent from the fetcher.

    `fetcher_over` raises on an address no fixture covers, so "zero requests to
    that address" is the harness rather than an assertion nobody would notice
    going stale. `NOTICES` is here to keep the desk on its floor once the dead
    address stops counting.
    """
    seed_gone(state, TRADE, runs_to_retire())
    return plan(
        [LAB, TRADE, COMMUNITY, NOTICES],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL, NOTICES_URL),
        state=state,
        run_n=runs_to_retire() + 1,
    )


def test_five_runs_of_gone_retire_the_address_and_stop_asking_it() -> None:
    """The oracle. One row, no request, and the day still gets made."""
    state = Path(tempfile.mkdtemp())
    built = retire_after_gone(state)

    rows = ledger.load_retirements(state)
    assert len(rows) == 1
    assert rows[0].feed_id == "trade-press"
    assert rows[0].endpoint_key == derive_endpoint_key(TRADE_URL)
    assert rows[0].cause is RetirementCause.HTTP_410
    assert rows[0].decided_by_run == built.run_id
    assert len(rows[0].evidence_run_ids) == runs_to_retire()
    assert built.feeds_skipped == 1
    assert built.items, "the feeds that answer still make a day"


def test_a_retirement_is_filed_once_however_many_runs_read_the_same_evidence() -> None:
    """The decision is permanent for one address, so it is written down once."""
    state = Path(tempfile.mkdtemp())
    retire_after_gone(state)
    plan(
        [LAB, TRADE, COMMUNITY, NOTICES],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL, NOTICES_URL),
        state=state,
        run_n=runs_to_retire() + 2,
    )
    assert len(ledger.load_retirements(state)) == 1


def test_a_retired_address_leaves_a_row_that_run_and_says_which_reason() -> None:
    """One row per feed per run holds, or the console's denominator counts a desk
    it never asked. The detail is what separates a rest that lifts itself from a
    retirement that does not."""
    state = Path(tempfile.mkdtemp())
    retire_after_gone(state)
    rows = [row for row in health_after(state) if row.feed_id == "trade-press"]
    assert rows[-1].outcome is FetchOutcome.SKIPPED
    assert rows[-1].detail == RETIRED_DETAIL
    assert not rows[-1].failing


def test_four_runs_of_gone_retire_nothing_and_the_address_is_still_asked() -> None:
    """One short of the rule is not the rule."""
    state = Path(tempfile.mkdtemp())
    seed_gone(state, TRADE, runs_to_retire() - 1)
    built = plan([LAB, TRADE, COMMUNITY], state=state, run_n=runs_to_retire())
    assert ledger.load_retirements(state) == []
    assert built.feeds_skipped == 0


def test_a_permanent_failure_that_is_not_gone_never_retires_an_address() -> None:
    """A 404 says something about today. Only `410` says the address is not coming back.

    Retiring on anything softer eventually removes unique primary or regional
    reporting over one bad week, and nothing here puts it back without a person
    noticing it went.
    """
    state = Path(tempfile.mkdtemp())
    seed_feed_health(
        state,
        DATE,
        [
            FeedHealthRow(
                version=FeedHealthRow.schema_version(),
                run_id=f"{DATE}-{n}",
                date=DATE,
                feed_id="trade-press",
                checked_at=f"2026-08-22T{n:02d}:00:00Z",
                outcome=FetchOutcome.PERMANENT,
                status=404,
                items=0,
                endpoint_key=derive_endpoint_key(TRADE_URL),
            )
            for n in range(1, runs_to_retire() + 1)
        ],
    )
    plan([LAB, TRADE, COMMUNITY], state=state, run_n=runs_to_retire() + 1)
    assert ledger.load_retirements(state) == []


def test_retirement_never_touches_the_committed_source_list() -> None:
    """The run writes evidence about curation and never writes curation.

    The feed keeps its entry, so every `source_id` a published day carries still
    resolves to a title. What changed is a row under `state/`.
    """
    state = Path(tempfile.mkdtemp())
    before = read_text(CONFIG_DIR / "sources.json")
    retire_after_gone(state)
    assert read_text(CONFIG_DIR / "sources.json") == before
    assert TRADE.title == "Example Trade Press"


def test_editing_the_configured_url_makes_the_feed_askable_again() -> None:
    """The reversal path, and it is one line of curated config.

    The retirement and rest belong to the old address. After the exact skip
    count that ends a rest, one run asks the changed address.
    """
    state = Path(tempfile.mkdtemp())
    retire_after_gone(state)
    moved = TRADE.model_copy(update={"url": QUIET_URL})
    rest_skips = config.load().app.collect.availability_strikes_before_rest
    first_skip_run = runs_to_retire() + 2
    seed_rest_skips(state, TRADE, first_run=first_skip_run, runs=rest_skips)

    built = plan(
        [LAB, moved, COMMUNITY, NOTICES],
        fetcher=fetcher_over(LAB_URL, QUIET_URL, COMMUNITY_URL, NOTICES_URL),
        state=state,
        run_n=first_skip_run + rest_skips,
    )

    assert built.feeds_skipped == 0, "the moved address is asked like any other"
    assert len(ledger.load_retirements(state)) == 1, "and no second row is filed"


def test_a_retirement_outranks_a_rest() -> None:
    """Both say "not asked"; only one of them ever ends.

    A rest lifts itself after `availability_rest_runs` skips, so an address that
    is both resting and retired would come back if the rest were the rule that
    decided. It is not.
    """
    state = Path(tempfile.mkdtemp())
    retire_after_gone(state)
    rest_skips = config.load().app.collect.availability_strikes_before_rest
    first_skip_run = runs_to_retire() + 2
    seed_rest_skips(state, TRADE, first_run=first_skip_run, runs=rest_skips)
    built = plan(
        [LAB, TRADE, COMMUNITY, NOTICES],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL, NOTICES_URL),
        state=state,
        run_n=first_skip_run + rest_skips,
    )

    retired_row = next(
        row for row in health_after(state) if row.run_id == built.run_id and row.feed_id == TRADE.id
    )
    assert retired_row.detail == RETIRED_DETAIL, "retirement still skips after the rest expires"


def test_a_history_with_no_endpoint_key_can_never_retire_anything() -> None:
    """Every row committed before 2026-09-02 carries an empty cell.

    Backfilling one from today's config was refused when the column landed, so
    the first automatic retirement can only rest on rows written after the
    writer started filling it. This is that rule, at the stage that files.
    """
    state = Path(tempfile.mkdtemp())
    seed_feed_health(
        state,
        DATE,
        [
            FeedHealthRow(
                version=FeedHealthRow.schema_version(),
                run_id=f"{DATE}-{n}",
                date=DATE,
                feed_id="trade-press",
                checked_at=f"2026-08-22T{n:02d}:00:00Z",
                outcome=FetchOutcome.PERMANENT,
                status=410,
                items=0,
            )
            for n in range(1, runs_to_retire() + 1)
        ],
    )
    plan([LAB, TRADE, COMMUNITY], state=state, run_n=runs_to_retire() + 1)
    assert ledger.load_retirements(state) == []


# --- what the plan records about a feed --------------------------------------


def test_a_run_records_which_address_it_asked_and_under_what_permission() -> None:
    """`feed_id` names a line of config, so an address that changed and an address
    that died read identically without the key beside it."""
    state = Path(tempfile.mkdtemp())
    plan([LAB, TRADE, COMMUNITY], state=state)
    row = next(r for r in health_after(state) if r.feed_id == "lab-blog")
    assert row.endpoint_key == derive_endpoint_key(LAB_URL)
    assert row.target_attempted is True


def test_a_refusal_records_that_the_feed_itself_was_never_asked() -> None:
    """Evidence about permission is not evidence about the address."""
    state = Path(tempfile.mkdtemp())
    plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=failing(
            COMMUNITY_URL,
            fetch.refused(RobotsOutcome.DENIED),
            LAB_URL,
            TRADE_URL,
        ),
        state=state,
    )
    row = next(r for r in health_after(state) if r.feed_id == "community")
    assert row.robots_outcome is RobotsOutcome.DENIED
    assert row.target_attempted is False
    assert row.endpoint_key == derive_endpoint_key(COMMUNITY_URL)


def test_an_address_robots_refuses_does_not_count_toward_the_feed_floor() -> None:
    """The floor counts the sources a desk may lawfully ask.

    `ai` has a floor of three, so refusing one of its three feeds takes the desk
    under it and the desk plans nothing - which is the same visible cost a
    curated tombstone has, for the same reason.
    """
    state = Path(tempfile.mkdtemp())
    plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=failing(COMMUNITY_URL, fetch.refused(RobotsOutcome.DENIED), LAB_URL, TRADE_URL),
        state=state,
        run_n=1,
    )
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=failing(COMMUNITY_URL, fetch.refused(RobotsOutcome.DENIED), LAB_URL, TRADE_URL),
        state=state,
        run_n=2,
    )
    assert built.verticals[0].eligible_feeds == 2
    assert built.verticals[0].feed_floor == 3
    assert built.verticals[0].below_feed_floor
    assert built.items == []


def test_a_resting_feed_still_counts_toward_the_feed_floor() -> None:
    """A rest lifts itself, so it may not take a desk dark on its way past."""
    state = Path(tempfile.mkdtemp())
    seed_failures(state, "trade-press", failures_to_rest())
    built = plan(
        [LAB, TRADE, COMMUNITY],
        fetcher=fetcher_over(LAB_URL, COMMUNITY_URL),
        state=state,
        run_n=failures_to_rest() + 1,
    )
    assert built.feeds_skipped == 1
    assert built.verticals[0].eligible_feeds == 3
    assert not built.verticals[0].below_feed_floor
    assert built.items, "a resting source is still a source the desk has"


def test_a_plan_records_the_floor_it_was_measured_against() -> None:
    """So a payload can be read without the config that produced it."""
    built = plan([LAB, TRADE, COMMUNITY])
    assert built.verticals[0].feed_floor == 3


# --- sharding ----------------------------------------------------------------


def built_plan() -> RunPlan:
    return plan([LAB, TRADE, COMMUNITY], verticals=[AI])


def test_a_single_shard_takes_the_whole_plan() -> None:
    built = built_plan()
    assert shard_of(built, shard=0, shards=1) == list(built.items)


@pytest.mark.parametrize("shards", [2, 3, 4, 8])
def test_every_item_lands_in_exactly_one_shard(shards: int) -> None:
    """A lost item is a missing summary; a duplicated one is two runs of the model."""
    built = built_plan()
    landed = [
        item.item_id
        for shard in range(shards)
        for item in shard_of(built, shard=shard, shards=shards)
    ]
    assert sorted(landed) == sorted(item.item_id for item in built.items)


def test_shards_are_round_robin_so_the_long_articles_spread() -> None:
    """Contiguous blocks would hand one worker a whole vertical, and its timeout."""
    built = built_plan()
    assert len(built.items) >= 3, "the real fixture plan must distinguish blocks from strides"
    assert shard_of(built, shard=0, shards=2) == list(built.items[0::2])
    assert shard_of(built, shard=1, shards=2) == list(built.items[1::2])


def test_a_shard_beyond_the_item_count_is_empty_rather_than_an_error() -> None:
    """Four workers on a two-item day is normal, and two of them must exit cleanly."""
    built = built_plan()
    assert shard_of(built, shard=len(built.items) + 1, shards=len(built.items) + 2) == []


def run_config(**overrides: int) -> RunConfig:
    return config.load().app.run.model_copy(update=overrides)


@pytest.mark.parametrize(
    ("items", "expected"),
    [(0, 1), (1, 1), (5, 1), (6, 2), (10, 2), (11, 3), (15, 3), (16, 4), (149, 4)],
)
def test_the_shard_count_honours_the_configured_shard_size(items: int, expected: int) -> None:
    """`run.shard_size` read as configuration and behaved as decoration.

    Five URLs is what one worker is sized to carry, so a day that needs fewer
    workers must get fewer: every extra job restores the weights again, and that
    restore is the largest fixed cost in the pipeline.
    """
    run = run_config(shard_size=5, max_parallel=4)
    assert shard_count(items, run=run) == expected


def test_the_shard_count_never_exceeds_max_parallel() -> None:
    """The matrix cannot run a job the strategy will not start."""
    run = run_config(shard_size=5, max_parallel=4)
    assert shard_count(10_000, run=run) == run.max_parallel
    assert shard_count(10_000, run=run_config(shard_size=1, max_parallel=2)) == 2


def test_the_shard_count_is_at_least_one_so_an_empty_day_still_runs() -> None:
    """An empty matrix skips every worker, and the run publishes nothing without saying why."""
    assert shard_count(0, run=run_config(shard_size=5, max_parallel=4)) == 1


def test_the_worst_case_day_still_fits_the_configured_fan_out() -> None:
    """The ceiling is what sizes a worker's worst shard, so the two are read together."""
    run = config.load().app.run
    shards = shard_count(run.safety_ceiling_per_run, run=run)
    assert shards == run.max_parallel == 8
    worst_shard = -(-run.safety_ceiling_per_run // shards)
    assert worst_shard == 10, "a worker's worst shard at the 80-item ceiling across eight workers"


def test_the_manifest_records_the_count_it_was_handed_and_never_a_derived_one() -> None:
    """The denominator is carried, not recomputed. That is the whole point of it.

    The plan step records an operator's choice or derives the count from its
    final items. The manifest carries that value unchanged; recounting it from
    anything the run produced would erase a difference the check needs to find
    (`CLAUDE.md` Guardrail #10).

    Null is also a designed state: a plan without a count says nothing rather
    than claiming a run of one shard.
    """
    run = run_config(shard_size=5, max_parallel=4)
    built = built_plan()

    handed = shard_count(len(built.items), run=run)
    recorded = RunRecord(
        run_id=f"{built.date}-1",
        n=1,
        started_at=f"{built.date}T06:00:00Z",
        completed_at=f"{built.date}T06:30:00Z",
        status=RunStatus.COMPLETED,
        commit_sha="0" * 40,
        runner="test-cpu",
        shards=handed,
        items_planned=len(built.items),
        items_succeeded=len(built.items),
        items_failed=0,
        site_bytes=1,
        site_files=1,
    )

    assert recorded.shards == handed
    assert recorded.model_copy(update={"shards": None}).shards is None

    older = recorded.model_dump(mode="json")
    del older["shards"]
    assert RunRecord.model_validate(older).shards is None, (
        "a manifest written before the cell has to read, not fail the build"
    )

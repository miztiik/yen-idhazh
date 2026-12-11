"""Does `ask_top_stories` and `stage_assemble` integrate cleanly with the real TypeScript API?"""

from __future__ import annotations

import json
import math
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from pytest import MonkeyPatch
from support.paths import CONFIG_DIR
from support.top_stories_service import closed_loopback_origin

from idhazh import ask_top_stories, assemble, completed_writes, config, ledger, rank
from idhazh.contracts.base import (
    ServerJob,
    derive_output_digest,
    derive_text_digest,
    derive_url_key,
)
from idhazh.contracts.digest_day import EARLIER_OUTLETS_MAX, DigestEmbeddings, DigestItem
from idhazh.contracts.eval_row import ConfidenceBand
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.knobs.placement import PlacementConfig, SameStoryConfig, TopStoriesApiConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_plan import PlannedItem, RunPlan, VerticalPlan
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.summary import Summary
from idhazh.contracts.watchlist import EntityDef, Watchlist
from idhazh.embed import DIMENSIONS, DTYPE, EMBEDDER_ID, to_base64
from idhazh.evals import metrics
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from idhazh.telemetry.publish import top_stories

from ._builders import article, isolate_ledgers, plan, summary

DAY = "2026-12-05"
NOW = "2026-12-05T16:00:00Z"
DESK_NAMES = {
    "ai": "AI",
    "business-economy": "Business",
    "energy": "Energy",
    "india": "India",
    "world": "World",
}


def _unit_vector(degrees: float) -> str:
    radians = math.radians(degrees)
    return to_base64([math.cos(radians), math.sin(radians)] + [0.0] * (DIMENSIONS - 2))


def _embeddings(vectors: dict[str, str]) -> DigestEmbeddings:
    return DigestEmbeddings(
        model_id=EMBEDDER_ID, dimensions=DIMENSIONS, dtype=DTYPE, vectors=vectors
    )


def _item(
    item_id: str,
    *,
    vertical: str = "world",
    source_id: str,
    source_name: str,
    title: str,
    summary_text: str = (
        "Four independent newsrooms reported the agreement after regulators published "
        "the final binding order in the afternoon session."
    ),
    rank_score: float = 1.0,
    band: ConfidenceBand = ConfidenceBand.HIGH,
    published_at: str = "2026-12-05T14:00:00Z",
    time_source: TimeSource | None = TimeSource.FEED,
    truncated: bool = False,
    carried_by: int = 1,
) -> DigestItem:
    return DigestItem(
        item_id=item_id,
        vertical=vertical,
        title=title,
        source_url=f"https://example.test/{item_id}",
        source_id=source_id,
        source_name=source_name,
        published_at=published_at,
        time_source=time_source,
        summary=summary_text,
        band=band,
        truncated=truncated,
        rank_score=rank_score,
        carried_by=carried_by,
        introduced_by_run=1,
    )


def _reply_server(status: int, body: bytes) -> tuple[ThreadingHTTPServer, str]:
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 0:
                self.rfile.read(length)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            del format, args

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]
    return server, f"http://127.0.0.1:{port}"


def test_group_same_story_prefers_lead_eligible_anchor_and_preserves_uncapped_earlier_outlets() -> None:
    low_stronger = _item(
        "world-01",
        source_id="feed-low",
        source_name="Low Wire",
        title="Central bank raises benchmark rate",
        rank_score=2.5,
        band=ConfidenceBand.LOW,
        summary_text="Central bank raised its benchmark rate by twenty five basis points today.",
    )
    high_member = _item(
        "world-02",
        source_id="feed-high",
        source_name="High Paper",
        title="Central bank raises benchmark rate",
        rank_score=1.4,
        band=ConfidenceBand.HIGH,
        summary_text="Monetary committee approved a twenty five basis point rate increase today.",
    )
    medium_member = _item(
        "world-03",
        source_id="feed-med",
        source_name="Medium Daily",
        title="Central bank raises benchmark rate",
        rank_score=1.2,
        band=ConfidenceBand.MEDIUM,
        summary_text="Central bank increased benchmark borrowing rates following inflation data.",
    )
    earlier_items = [
        _item(
            f"world-9{idx}",
            source_id=f"prev-feed-{idx}",
            source_name=f"Earlier Outlet {idx}",
            title="Central bank raises benchmark rate",
            published_at="2026-12-04T20:00:00Z",
        )
        for idx in range(5)
    ]
    today_items = [low_stronger, high_member, medium_member]
    stamped, clusters = assemble.group_same_story(
        today_items,
        _embeddings({item.item_id: _unit_vector(idx * 2.0) for idx, item in enumerate(today_items)}),
        same_story=SameStoryConfig(floor_min=0.85, use_title_vectors=False),
        window_hours=36.0,
        earlier=[
            assemble.EarlierDay(
                date="2026-12-04",
                items=earlier_items,
                embeddings=_embeddings({item.item_id: _unit_vector(0.0) for item in earlier_items}),
            )
        ],
    )

    assert len(clusters) == 1
    cluster = clusters[0]
    assert cluster.anchor_item_id == "world-02"
    assert cluster.member_item_ids == ("world-02", "world-03", "world-01")
    assert cluster.faithful_outlets_today == 2
    assert cluster.total_outlets_today == 3
    assert cluster.earlier_outlets_36h == 5
    assert cluster.centroid_mean_cosine is not None and 0.99 < cluster.centroid_mean_cosine <= 1.0
    assert cluster.centroid_min_cosine is not None and 0.99 < cluster.centroid_min_cosine <= 1.0
    assert cluster.unique_summary_count == 3
    assert cluster.median_summary_words == 11

    by_id = {item.item_id: item for item in stamped}
    assert by_id["world-02"].same_story_as is None
    assert by_id["world-01"].same_story_as == "world-02"
    assert len(by_id["world-02"].also_ran_earlier) == EARLIER_OUTLETS_MAX


def test_real_top_stories_api_promotes_multi_outlet_cluster_and_excludes_folded_and_boilerplate(
    live_top_stories_api: str,
) -> None:
    breaking = [
        _item(
            "world-10",
            vertical="world",
            source_id="feed-low",
            source_name="Low Wire",
            title="Parliament approves grid resilience pact",
            rank_score=2.4,
            band=ConfidenceBand.LOW,
            summary_text="Lawmakers voted to pass the grid resilience bill after overnight talks.",
        ),
        _item(
            "world-11",
            vertical="world",
            source_id="feed-b1",
            source_name="Newsroom One",
            title="Parliament approves grid resilience pact",
            rank_score=1.15,
            band=ConfidenceBand.HIGH,
            summary_text="Lawmakers approved a nationwide grid resilience pact targeting storage links.",
        ),
        _item(
            "world-12",
            vertical="world",
            source_id="feed-b2",
            source_name="Newsroom Two",
            title="Parliament approves grid resilience pact",
            rank_score=1.0,
            band=ConfidenceBand.HIGH,
            summary_text="The energy ministry confirmed passage of the grid resilience legislation today.",
        ),
        _item(
            "world-13",
            vertical="world",
            source_id="feed-b3",
            source_name="Newsroom Three",
            title="Parliament approves grid resilience pact",
            rank_score=0.95,
            band=ConfidenceBand.MEDIUM,
            summary_text="Grid operators welcomed parliamentary approval of the cross-border reliability pact.",
        ),
    ]
    boilerplate = [
        _item(
            f"energy-2{idx}",
            vertical="energy",
            source_id=f"boiler-feed-{idx}",
            source_name=f"Boiler Outlet {idx}",
            title="Market notice update",
            rank_score=2.2 - idx * 0.05,
            summary_text="Short notice.",
        )
        for idx in range(3)
    ]
    singles = [
        _item(
            "ai-30",
            vertical="ai",
            source_id="feed-ai-1",
            source_name="AI Dispatch",
            title="Nvidia expands sovereign compute cluster",
            rank_score=1.55,
            carried_by=2,
        ),
        _item(
            "india-40",
            vertical="india",
            source_id="feed-in-1",
            source_name="India Desk",
            title="Port authority automates coastal terminals",
            rank_score=1.45,
            carried_by=2,
        ),
    ]
    items = [*breaking, *boilerplate, *singles]
    vectors = {
        **{item.item_id: _unit_vector(0.0 + idx) for idx, item in enumerate(breaking)},
        **{item.item_id: _unit_vector(45.0) for item in boilerplate},
        "ai-30": _unit_vector(90.0),
        "india-40": _unit_vector(135.0),
    }
    stamped, clusters = assemble.group_same_story(
        items,
        _embeddings(vectors),
        same_story=SameStoryConfig(floor_min=0.85, use_title_vectors=False),
    )

    result = ask_top_stories.select_top_stories(
        date=DAY,
        now=NOW,
        items=stamped,
        story_clusters=[
            ask_top_stories.StoryClusterPayload(
                anchor_item_id=cluster.anchor_item_id,
                member_item_ids=list(cluster.member_item_ids),
                faithful_outlets_today=cluster.faithful_outlets_today,
                total_outlets_today=cluster.total_outlets_today,
                earlier_outlets_36h=cluster.earlier_outlets_36h,
                centroid_mean_cosine=cluster.centroid_mean_cosine,
                centroid_min_cosine=cluster.centroid_min_cosine,
                unique_summary_count=cluster.unique_summary_count,
                median_summary_words=cluster.median_summary_words,
            )
            for cluster in clusters
        ],
        watchlist=Watchlist(
            version=Watchlist.schema_version(),
            entities=[EntityDef(id="nvidia", display_name="Nvidia", aliases=["nvidia"])],
        ),
        desk_names=DESK_NAMES,
        ui=UiConfig(lead_multi_outlet_floor=3, lead_multi_outlet_weight=0.5, lead_multi_outlet_cap=1.5),
        placement=PlacementConfig(),
        api=TopStoriesApiConfig(enabled=True),
        origin=live_top_stories_api,
    )

    assert result.algorithm == ask_top_stories.TOP_STORIES_ALGORITHM
    assert result.algorithm_version == ask_top_stories.TOP_STORIES_CONTRACT_VERSION
    assert result.date == DAY
    assert [lead.item_id for lead in result.leads] == ["ai-30", "world-11", "india-40"]
    breaking_lead = next(lead for lead in result.leads if lead.item_id == "world-11")
    assert breaking_lead.reason_kind == "multi-outlet-cluster"
    assert breaking_lead.reason == "Three of our sources covered this story today."
    assert breaking_lead.faithful_outlets_today == 3
    assert breaking_lead.also_covered_by == 3
    assert breaking_lead.multi_outlet_term == pytest.approx(0.5 * math.log1p(1))
    assert breaking_lead.rank_term == pytest.approx(1.15)
    assert breaking_lead.age_hours == pytest.approx(2.0)
    assert breaking_lead.primary_subject_id is None
    ai_lead = next(lead for lead in result.leads if lead.item_id == "ai-30")
    assert ai_lead.primary_subject_id == "nvidia"
    assert result.stats.items_in == len(stamped)
    assert result.stats.eligible_multi_outlet_clusters == 1
    assert result.stats.selected_multi_outlet_clusters == 1
    assert result.stats.omitted_band_low == 1
    assert result.stats.omitted_folded_into_cluster == 4
    assert result.stats.omitted_boilerplate_cluster == 1
    assert result.stats.cutoff_score == pytest.approx(result.leads[-1].score)

    omitted = {entry.item_id: entry.refusal for entry in result.omitted}
    assert omitted["world-10"] == "band-low"
    assert omitted["world-12"] == "folded-into-cluster"
    assert omitted["energy-20"] == "collapsed-boilerplate-cluster"


def test_stage_assemble_fails_fast_when_enabled_and_falls_back_when_disabled(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    run_plan = plan(item_count=1)
    isolate_ledgers(tmp_path, monkeypatch)
    items = common.VAR_ROOT / run_plan.date / "items"
    items.mkdir(parents=True)
    source = "Officials approved twelve grid substations."
    extracted = article().model_copy(
        update={
            "text": source,
            "word_count": metrics.word_count(source),
            "source_word_count": metrics.word_count(source),
            "truncated": False,
        }
    )
    original = summary()
    written = Summary.model_validate(
        {
            **original.model_dump(),
            "summary": source,
            "output_digest": derive_output_digest(source, title=original.title),
        }
    )
    item_id = run_plan.items[0].item_id
    (items / f"{item_id}.article.json").write_text(extracted.to_json(), encoding="utf-8")
    (items / f"{item_id}.summary.json").write_text(written.to_json(), encoding="utf-8")

    committed = config.load(CONFIG_DIR)
    closed = closed_loopback_origin()
    assert committed.app.assemble.top_stories_api.enabled is True

    with pytest.raises(ask_top_stories.TopStoriesApiError):
        stage_assemble(
            run_plan,
            settings=committed,
            commit_sha="a" * 40,
            runner="fixture",
            top_stories_origin=closed,
        )

    disabled_assemble = committed.app.assemble.model_copy(
        update={"top_stories_api": TopStoriesApiConfig(enabled=False)}
    )
    disabled_settings = config.Settings(
        **{
            field: getattr(committed, field)
            for field in committed.__dataclass_fields__
            if field != "app"
        },
        app=committed.app.model_copy(update={"assemble": disabled_assemble}),
    )
    with completed_writes.collect() as fallback_evidence:
        day = stage_assemble(
            run_plan,
            settings=disabled_settings,
            commit_sha="a" * 40,
            runner="fixture",
            top_stories_origin=closed,
        )
    assert len(day.items) == 1
    assert not ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
    ).exists()
    fallback_run_dir = ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTION_RUNS
    ) / day.date.replace("-", "/")
    (fallback_run_path,) = [
        path for path in fallback_evidence if path.parent == fallback_run_dir
    ]
    (fallback_run,) = ledger.load([fallback_run_path], model=SelectionRunRow)
    assert fallback_run.selection_mode == "fallback-legacy"
    assert fallback_run.items_in == 1
    assert fallback_run.selected_count == 0
    assert fallback_run.under_leading_min is True
    assert fallback_run.eligible_items is None


@pytest.mark.parametrize(
    ("status", "mutation", "expected_error"),
    [
        (500, None, "HTTP 500"),
        (200, {"date": "2026-12-04"}, "returned date"),
        (200, {"lead_item_id": "world-99"}, "unknown or folded"),
        (200, {"lead_item_id": "world-52"}, "unknown or folded"),
    ],
    ids=["http-500", "wrong-date", "unknown-item", "folded-item"],
)
def test_client_refuses_bad_status_wrong_date_and_unknown_or_folded_lead_ids(
    status: int,
    mutation: dict[str, Any] | None,
    expected_error: str,
) -> None:
    anchor = _item("world-51", source_id="feed-1", source_name="One", title="Grid vote passes")
    folded = _item(
        "world-52", source_id="feed-2", source_name="Two", title="Grid vote passes"
    ).model_copy(update={"same_story_as": "world-51", "also_covered_by": 1})
    payload: dict[str, Any] = {
        "version": ask_top_stories.TOP_STORIES_CONTRACT_VERSION,
        "algorithm": ask_top_stories.TOP_STORIES_ALGORITHM,
        "algorithm_version": ask_top_stories.TOP_STORIES_CONTRACT_VERSION,
        "date": DAY,
        "leads": [
            {
                "position": 1,
                "item_id": "world-51",
                "reason": "The lead story on our World desk.",
                "reason_kind": "desk-fallback",
                "section_id": "world",
                "source_id": "feed-1",
                "score": 1.0,
                "rank_score": 1.0,
                "rank_term": 1.0,
                "shared_subject_term": 0.0,
                "multi_outlet_term": 0.0,
                "also_covered_by": 1,
                "faithful_outlets_today": 2,
                "age_hours": 2.0,
                "freshness": 1.0,
                "from_yesterday": False,
                "from_desk_fallback": True,
                "cluster_anchor_item_id": "world-51",
                "primary_subject_id": None,
                "matched_subjects": [],
            }
        ],
        "omitted": [],
        "stats": {
            "items_in": 2,
            "eligible_items": 1,
            "candidate_count": 1,
            "selected_count": 1,
            "real_reason_count": 0,
            "from_yesterday_count": 0,
            "yesterday_overflow_count": 0,
            "under_leading_min": False,
            "eligible_multi_outlet_clusters": 0,
            "selected_multi_outlet_clusters": 0,
            "omitted_band_low": 0,
            "omitted_truncated": 0,
            "omitted_clock_not_feed": 0,
            "omitted_folded_into_cluster": 1,
            "omitted_degenerate_text": 0,
            "omitted_boilerplate_cluster": 0,
            "omitted_no_reason": 0,
            "omitted_desk_full": 0,
            "omitted_source_cap": 0,
            "omitted_cluster_cap": 0,
            "omitted_subject_cap": 0,
            "omitted_block_full": 0,
            "cutoff_score": 1.0,
            "best_uncapped_omitted_score": None,
            "capped_above_cutoff_count": 0,
            "best_capped_score": None,
        },
    }
    if mutation is not None:
        if "date" in mutation:
            payload["date"] = mutation["date"]
        if "lead_item_id" in mutation:
            payload["leads"][0]["item_id"] = mutation["lead_item_id"]

    server, origin = _reply_server(status, json.dumps(payload).encode("utf-8"))
    try:
        with pytest.raises(ask_top_stories.TopStoriesApiError, match=expected_error):
            ask_top_stories.select_top_stories(
                date=DAY,
                now=NOW,
                items=[anchor, folded],
                story_clusters=[],
                watchlist=Watchlist(version=Watchlist.schema_version(), entities=[]),
                desk_names=DESK_NAMES,
                ui=UiConfig(),
                placement=PlacementConfig(),
                api=TopStoriesApiConfig(enabled=True),
                origin=origin,
            )
    finally:
        server.shutdown()
        server.server_close()


def test_client_refuses_non_loopback_origin_and_env_redirection(
    monkeypatch: MonkeyPatch,
) -> None:
    for bad in ("http://192.168.1.5:8790", "https://127.0.0.1:8790", "http://127.0.0.1:8790/api"):
        with pytest.raises(ask_top_stories.TopStoriesApiError):
            ask_top_stories.resolve_assembly_address(config_dir=CONFIG_DIR, origin=bad)

    monkeypatch.setenv(ask_top_stories.ORIGIN_ENV, "http://127.0.0.1:9999")
    with pytest.raises(ask_top_stories.TopStoriesApiError, match="does not match committed"):
        ask_top_stories.resolve_assembly_address(config_dir=CONFIG_DIR)

    oversized = b"{" + (b" " * 5000) + b"}"
    server, origin = _reply_server(200, oversized)
    try:
        with pytest.raises(ask_top_stories.TopStoriesApiError, match="max_response_bytes"):
            ask_top_stories.select_top_stories(
                date=DAY,
                now=NOW,
                items=[],
                story_clusters=[],
                watchlist=Watchlist(version=Watchlist.schema_version(), entities=[]),
                desk_names=DESK_NAMES,
                ui=UiConfig(),
                placement=PlacementConfig(),
                api=TopStoriesApiConfig(enabled=True, max_response_bytes=4096),
                origin=origin,
            )
    finally:
        server.shutdown()
        server.server_close()


def test_stage_assemble_writes_selected_top_stories_parquet_and_skips_zero_lead_runs(
    tmp_path: Path, monkeypatch: MonkeyPatch, live_top_stories_api: str
) -> None:
    isolate_ledgers(tmp_path, monkeypatch)
    committed = config.load(CONFIG_DIR)
    day_stamp = DAY
    run_id = f"{day_stamp}-1"
    generated_at = f"{day_stamp}T12:00:00Z"
    entries = (
        ("ai", "Nvidia opens regional compute hub in Europe"),
        ("world", "Parliament approves cross border energy treaty"),
        ("energy", "Grid operator expands battery storage fleet"),
    )
    planned_items: list[PlannedItem] = []
    items_dir = common.VAR_ROOT / day_stamp / "items"
    items_dir.mkdir(parents=True)
    for idx, (vertical, title) in enumerate(entries, start=1):
        url = f"https://example.test/{vertical}-{idx}"
        url_key = derive_url_key(url)
        item_id = rank.item_id(vertical, url_key)
        planned_items.append(
            PlannedItem(
                item_id=item_id,
                url_key=url_key,
                source_url=url,
                canonical_url=url,
                source_id=f"feed-{vertical}",
                tier=1,
                vertical=vertical,
                rank_score=1.8 - idx * 0.1,
                carried_by=2,
                published_at=f"{day_stamp}T10:00:00Z",
                time_source=TimeSource.FEED,
            )
        )
        source_text = (
            f"{title}. Officials published the final technical schedule and budget "
            "allocations after completing regulatory reviews across participating sites."
        )
        extracted = article().model_copy(
            update={
                "item_id": item_id,
                "url_key": url_key,
                "source_url": url,
                "canonical_url": url,
                "source_id": f"feed-{vertical}",
                "vertical": vertical,
                "title": title,
                "published_at": f"{day_stamp}T10:00:00Z",
                "fetched_at": generated_at,
                "text": source_text,
                "word_count": metrics.word_count(source_text),
                "source_word_count": metrics.word_count(source_text),
                "truncated": False,
            }
        )
        written_summary = Summary.model_validate(
            {
                **summary().model_dump(),
                "item_id": item_id,
                "url_key": url_key,
                "title": title,
                "summary": source_text,
                "output_digest": derive_output_digest(source_text, title=title),
                "generated_at": generated_at,
            }
        )
        (items_dir / f"{item_id}.article.json").write_text(extracted.to_json(), encoding="utf-8")
        (items_dir / f"{item_id}.summary.json").write_text(
            written_summary.to_json(), encoding="utf-8"
        )

    run_plan = RunPlan(
        version=RunPlan.schema_version(),
        date=day_stamp,
        run_id=run_id,
        generated_at=generated_at,
        shards=1,
        verticals=[
            VerticalPlan(id=vertical, considered=1, planned=1, eligible_feeds=1)
            for vertical, _ in entries
        ],
        items=planned_items,
    )
    identity = WriterIdentity(
        run_id=run_id,
        attempt=1,
        job=ServerJob.ASSEMBLE,
        shard=0,
        producer="stages.assemble",
        git_sha="a" * 40,
    )
    with completed_writes.collect() as evidence:
        day = stage_assemble(
            run_plan,
            settings=committed,
            commit_sha=identity.git_sha,
            runner="fixture",
            writer_identity=identity,
            top_stories_origin=live_top_stories_api,
        )

    assert len(day.leads) == 3
    raw_day_dir = ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
    ) / day_stamp.replace("-", "/")
    (parquet_path,) = [path for path in evidence if path.parent == raw_day_dir]
    assert parquet_path.is_file()
    rows = ledger.load([parquet_path], model=SelectedTopStoryRow)
    digest_json = (
        common.PUBLIC_ROOT / day_stamp.replace("-", "/") / "digest.json"
    ).read_text(encoding="utf-8")
    expected_digest_sha = derive_text_digest(digest_json)
    expected_config_sha = top_stories.selection_config_digest(
        committed.app.ui, committed.app.placement
    )
    expected_age_hours = (
        datetime.fromisoformat(day.generated_at)
        - datetime.fromisoformat(f"{day_stamp}T10:00:00+00:00")
    ).total_seconds() / 3600.0
    assert [row.position for row in rows] == [1, 2, 3]
    assert [row.item_id for row in rows] == [lead.item_id for lead in day.leads]
    assert all(
        row.date == day_stamp
        and row.run_id == run_id
        and row.digest_revision == 1
        and row.digest_sha256 == expected_digest_sha
        and row.assembly_git_sha == identity.git_sha
        and row.selection_config_sha256 == expected_config_sha
        and row.leads_selected == 3
        and row.rank_term is not None
        and row.age_hours == pytest.approx(expected_age_hours)
        for row in rows
    )
    nvidia_row = next(row for row in rows if row.desk == "ai")
    world_row = next(row for row in rows if row.desk == "world")
    assert nvidia_row.primary_subject_id == "nvidia"
    assert world_row.primary_subject_id is None

    run_raw_day_dir = ledger.raw_root(
        common.STATE_ROOT, LedgerName.TOP_STORIES_SELECTION_RUNS
    ) / day_stamp.replace("-", "/")
    (run_parquet_path,) = [path for path in evidence if path.parent == run_raw_day_dir]
    assert run_parquet_path.is_file()
    (run_row,) = ledger.load([run_parquet_path], model=SelectionRunRow)
    assert run_row.date == day_stamp
    assert run_row.run_id == run_id
    assert run_row.digest_revision == 1
    assert run_row.digest_sha256 == expected_digest_sha
    assert run_row.assembly_git_sha == identity.git_sha
    assert run_row.selection_mode == "api"
    assert run_row.algorithm == ask_top_stories.TOP_STORIES_ALGORITHM
    assert run_row.algorithm_version == ask_top_stories.TOP_STORIES_CONTRACT_VERSION
    assert run_row.selection_config_sha256 == expected_config_sha
    assert run_row.items_in == 3
    assert run_row.eligible_items == 3
    assert run_row.candidate_count == 3
    assert run_row.selected_count == 3
    assert run_row.real_reason_count == 3
    assert run_row.from_yesterday_count == 0
    assert run_row.yesterday_overflow_count == 0
    assert run_row.under_leading_min is False
    assert run_row.cutoff_score == pytest.approx(rows[-1].score)
    assert run_row.best_uncapped_omitted_score is None
    assert run_row.capped_above_cutoff_count == 0
    assert run_row.best_capped_score is None

    replay_selection = ask_top_stories.TopStoriesSelectionResult(
        version=ask_top_stories.TOP_STORIES_CONTRACT_VERSION,
        algorithm=ask_top_stories.TOP_STORIES_ALGORITHM,
        algorithm_version=ask_top_stories.TOP_STORIES_CONTRACT_VERSION,
        date=day_stamp,
        leads=[
            ask_top_stories.SelectedTopStory(
                position=row.position,
                item_id=row.item_id,
                reason="Verified lead.",
                reason_kind=row.reason_kind,
                section_id=row.desk,
                source_id=row.source_id,
                score=row.score,
                rank_score=row.rank_score,
                rank_term=row.rank_term if row.rank_term is not None else 0.0,
                shared_subject_term=row.shared_subject_term,
                multi_outlet_term=row.multi_outlet_term,
                also_covered_by=row.also_covered_by,
                faithful_outlets_today=row.faithful_outlets_today,
                age_hours=row.age_hours,
                freshness=row.freshness,
                from_yesterday=row.from_yesterday,
                from_desk_fallback=row.from_desk_fallback,
                cluster_anchor_item_id=row.cluster_anchor_item_id,
                primary_subject_id=row.primary_subject_id,
                matched_subjects=(
                    [row.primary_subject_id] if row.primary_subject_id is not None else []
                ),
            )
            for row in rows
        ],
        omitted=[],
        stats=ask_top_stories.TopStoriesStats(
            items_in=3,
            eligible_items=3,
            candidate_count=3,
            selected_count=3,
            real_reason_count=3,
            from_yesterday_count=0,
            yesterday_overflow_count=0,
            under_leading_min=False,
            eligible_multi_outlet_clusters=0,
            selected_multi_outlet_clusters=0,
            omitted_band_low=0,
            omitted_truncated=0,
            omitted_clock_not_feed=0,
            omitted_folded_into_cluster=0,
            omitted_degenerate_text=0,
            omitted_boilerplate_cluster=0,
            omitted_no_reason=0,
            omitted_desk_full=0,
            omitted_source_cap=0,
            omitted_cluster_cap=0,
            omitted_subject_cap=0,
            omitted_block_full=0,
            cutoff_score=rows[-1].score,
            best_uncapped_omitted_score=None,
            capped_above_cutoff_count=0,
            best_capped_score=None,
        ),
    )
    replayed = top_stories.record(
        common.STATE_ROOT,
        day,
        digest_json,
        selection=replay_selection,
        ui=committed.app.ui,
        placement=committed.app.placement,
        identity=identity,
        reuse_draft=True,
    )
    assert replayed == parquet_path
    replayed_run = top_stories.record_selection_run(
        common.STATE_ROOT,
        day,
        digest_json,
        selection=replay_selection,
        ui=committed.app.ui,
        placement=committed.app.placement,
        identity=identity,
        reuse_draft=True,
    )
    assert replayed_run == run_parquet_path

    empty_state = tmp_path / "zero-leads-state"
    blackout_day = day.model_copy(update={"leads": []})
    blackout_json = blackout_day.to_json()
    zero_selection = ask_top_stories.TopStoriesSelectionResult(
        version=ask_top_stories.TOP_STORIES_CONTRACT_VERSION,
        algorithm=ask_top_stories.TOP_STORIES_ALGORITHM,
        algorithm_version=ask_top_stories.TOP_STORIES_CONTRACT_VERSION,
        date=day_stamp,
        leads=[],
        omitted=[],
        stats=ask_top_stories.TopStoriesStats(
            items_in=3,
            eligible_items=2,
            candidate_count=1,
            selected_count=0,
            real_reason_count=0,
            from_yesterday_count=0,
            yesterday_overflow_count=0,
            under_leading_min=True,
            eligible_multi_outlet_clusters=0,
            selected_multi_outlet_clusters=0,
            omitted_band_low=1,
            omitted_truncated=0,
            omitted_clock_not_feed=0,
            omitted_folded_into_cluster=0,
            omitted_degenerate_text=0,
            omitted_boilerplate_cluster=0,
            omitted_no_reason=1,
            omitted_desk_full=0,
            omitted_source_cap=0,
            omitted_cluster_cap=0,
            omitted_subject_cap=0,
            omitted_block_full=0,
            cutoff_score=None,
            best_uncapped_omitted_score=None,
            capped_above_cutoff_count=0,
            best_capped_score=None,
        ),
    )
    assert (
        top_stories.record(
            empty_state,
            blackout_day,
            blackout_json,
            selection=zero_selection,
            ui=committed.app.ui,
            placement=committed.app.placement,
            identity=identity,
        )
        is None
    )
    assert (
        top_stories.record(
            empty_state,
            day,
            digest_json,
            selection=None,
            ui=committed.app.ui,
            placement=committed.app.placement,
            identity=identity,
        )
        is None
    )
    assert not ledger.raw_root(
        empty_state, LedgerName.TOP_STORIES_SELECTED_TOP_STORIES
    ).exists()

    blackout_run_path = top_stories.record_selection_run(
        empty_state,
        blackout_day,
        blackout_json,
        selection=zero_selection,
        ui=committed.app.ui,
        placement=committed.app.placement,
        identity=identity,
    )
    assert blackout_run_path is not None and blackout_run_path.is_file()
    (blackout_run,) = ledger.load([blackout_run_path], model=SelectionRunRow)
    assert blackout_run.selection_mode == "api"
    assert blackout_run.items_in == 3
    assert blackout_run.eligible_items == 2
    assert blackout_run.candidate_count == 1
    assert blackout_run.selected_count == 0
    assert blackout_run.under_leading_min is True
    assert blackout_run.omitted_band_low == 1
    assert blackout_run.omitted_no_reason == 1
    assert blackout_run.cutoff_score is None
    assert blackout_run.digest_sha256 == derive_text_digest(blackout_json)

    legacy_state = tmp_path / "legacy-state"
    legacy_items = [
        day.items[0].model_copy(update={"published_at": "2026-12-04T22:00:00Z"}),
        day.items[1],
        day.items[2],
    ]
    legacy_leads = [
        day.leads[0].model_copy(update={"reason": "Nvidia is on our watchlist."}),
        day.leads[1].model_copy(update={"reason": "The lead story on our World desk."}),
        day.leads[2].model_copy(
            update={"reason": "The same report reached us through two of our feeds."}
        ),
    ]
    legacy_day = day.model_copy(update={"items": legacy_items, "leads": legacy_leads})
    legacy_json = legacy_day.to_json()
    legacy_run_path = top_stories.record_selection_run(
        legacy_state,
        legacy_day,
        legacy_json,
        selection=None,
        ui=committed.app.ui,
        placement=committed.app.placement,
        identity=identity,
    )
    assert legacy_run_path is not None and legacy_run_path.is_file()
    (legacy_run,) = ledger.load([legacy_run_path], model=SelectionRunRow)
    assert legacy_run.selection_mode == "fallback-legacy"
    assert legacy_run.algorithm == top_stories.LEGACY_TOP_STORIES_ALGORITHM
    assert legacy_run.items_in == 3
    assert legacy_run.selected_count == 3
    assert legacy_run.real_reason_count == 2
    assert legacy_run.from_yesterday_count == 1
    assert legacy_run.under_leading_min is False
    assert legacy_run.eligible_items is None
    assert legacy_run.candidate_count is None
    assert legacy_run.omitted_band_low is None
    assert legacy_run.omitted_desk_full is None
    assert legacy_run.cutoff_score is None
    assert legacy_run.capped_above_cutoff_count is None
    assert legacy_run.digest_sha256 == derive_text_digest(legacy_json)


def test_selected_top_stories_settlement_preserves_runs_and_avoids_ghost_positions(
    tmp_path: Path,
) -> None:
    state = tmp_path / "state"

    def make_row(run_id: str, position: int, total: int, digest_revision: int) -> SelectedTopStoryRow:
        return SelectedTopStoryRow(
            version=SelectedTopStoryRow.schema_version(),
            date=DAY,
            run_id=run_id,
            digest_revision=digest_revision,
            digest_sha256="a" * 64,
            assembly_git_sha="b" * 40,
            algorithm=ask_top_stories.TOP_STORIES_ALGORITHM,
            algorithm_version=ask_top_stories.TOP_STORIES_CONTRACT_VERSION,
            selection_config_sha256="c" * 64,
            position=position,
            leads_selected=total,
            item_id=f"world-0{position}",
            desk="world",
            source_id=f"feed-{position}",
            cluster_anchor_item_id=f"world-0{position}",
            score=2.0 - position * 0.2,
            rank_score=1.5,
            shared_subject_term=0.0,
            multi_outlet_term=0.5,
            also_covered_by=3,
            faithful_outlets_today=3,
            freshness=1.0,
            reason_kind="multi-outlet-cluster",
            from_yesterday=False,
            from_desk_fallback=False,
        )

    run1_attempt1 = WriterIdentity(
        run_id=f"{DAY}-1",
        attempt=1,
        job=ServerJob.ASSEMBLE,
        shard=0,
        producer="stages.assemble",
        git_sha="b" * 40,
    )
    run1_attempt2 = run1_attempt1.model_copy(update={"attempt": 2})
    run2_attempt1 = run1_attempt1.model_copy(update={"run_id": f"{DAY}-2"})

    ledger.persist(
        state,
        [make_row(f"{DAY}-1", pos, 3, 1) for pos in (1, 2, 3)],
        ledger=LedgerName.TOP_STORIES_SELECTED_TOP_STORIES,
        covers=DAY,
        identity=run1_attempt1,
    )
    ledger.persist(
        state,
        [make_row(f"{DAY}-1", pos, 2, 1) for pos in (1, 2)],
        ledger=LedgerName.TOP_STORIES_SELECTED_TOP_STORIES,
        covers=DAY,
        identity=run1_attempt2,
    )
    ledger.persist(
        state,
        [make_row(f"{DAY}-2", 1, 1, 2)],
        ledger=LedgerName.TOP_STORIES_SELECTED_TOP_STORIES,
        covers=DAY,
        identity=run2_attempt1,
    )

    settled = ledger.load_days(
        state,
        LedgerName.TOP_STORIES_SELECTED_TOP_STORIES,
        [DAY],
        model=SelectedTopStoryRow,
    )
    by_run: dict[str, list[SelectedTopStoryRow]] = {}
    for row in settled:
        by_run.setdefault(row.run_id, []).append(row)

    assert sorted(row.position for row in by_run[f"{DAY}-1"]) == [1, 2]
    assert all(row.leads_selected == 2 for row in by_run[f"{DAY}-1"])
    assert [row.position for row in by_run[f"{DAY}-2"]] == [1]
    assert by_run[f"{DAY}-2"][0].leads_selected == 1

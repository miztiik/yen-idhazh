"""Does `ask_top_stories` and `stage_assemble` integrate cleanly with the real TypeScript API?"""

from __future__ import annotations

import json
import math
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from pytest import MonkeyPatch
from support.paths import CONFIG_DIR
from support.top_stories_service import closed_loopback_origin

from idhazh import ask_top_stories, assemble, config
from idhazh.contracts.base import derive_output_digest
from idhazh.contracts.digest_day import EARLIER_OUTLETS_MAX, DigestEmbeddings, DigestItem
from idhazh.contracts.eval_row import ConfidenceBand
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.knobs.placement import PlacementConfig, SameStoryConfig, TopStoriesApiConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.summary import Summary
from idhazh.contracts.watchlist import EntityDef, Watchlist
from idhazh.embed import DIMENSIONS, DTYPE, EMBEDDER_ID, to_base64
from idhazh.evals import metrics
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble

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
        story_clusters=clusters,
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
    day = stage_assemble(
        run_plan,
        settings=disabled_settings,
        commit_sha="a" * 40,
        runner="fixture",
        top_stories_origin=closed,
    )
    assert len(day.items) == 1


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
                "desk": "world",
                "source_id": "feed-1",
                "score": 1.0,
                "rank_score": 1.0,
                "shared_subject_term": 0.0,
                "multi_outlet_term": 0.0,
                "also_covered_by": 1,
                "faithful_outlets_today": 2,
                "freshness": 1.0,
                "from_yesterday": False,
                "from_desk_fallback": True,
                "cluster_anchor_item_id": "world-51",
                "matched_subjects": [],
            }
        ],
        "omitted": [],
        "stats": {
            "candidate_count": 1,
            "selected_count": 1,
            "real_reason_count": 0,
            "from_yesterday_count": 0,
            "under_leading_min": False,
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

"""Do real owned sockets serve membership and the canonical draw without publication?"""

import json
import socket
import subprocess
from dataclasses import replace
from datetime import UTC, date, datetime
from http.client import HTTPResponse
from pathlib import Path
from typing import get_args

import httpx
import psutil
import pytest
from fastapi.testclient import TestClient
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice, ResolveClusterIdsRequest
from idhazh.rank import item_id
from pydantic import BaseModel

from cluster_stories.cluster_window import cluster_window
from cluster_stories.create_app import create_app
from cluster_stories.declare_contracts import (
    CLUSTER_PATH,
    DRAW_PATH,
    HEALTH_PATH,
    LEASE_HEADER,
    SCHEMA_PATH,
    Article,
    ClusterEvent,
    ClusterStoriesRequest,
    DrawStoryPairsRequest,
    Placement,
)
from cluster_stories.declare_encoder_client_contracts import (
    SCHEMA_PATH as ENCODER_SCHEMA_PATH,
)
from cluster_stories.declare_encoder_client_contracts import (
    EncoderBinding,
    EncoderIdentity,
    EncodeTextsRequest,
    EncodeTextsResult,
    ErrorCode,
    Health,
    Refusal,
    Skip,
    TextSkipCode,
    Vector,
    Work,
)
from cluster_stories.draw_story_pairs import draw_story_pairs
from cluster_stories.load_settings import identify_recipe, load_recipe, load_settings
from cluster_stories.own_services import own_cluster
from cluster_stories.propose_cluster_state import propose_cluster_state
from cluster_stories.read_encoder import (
    EncoderClient,
    EncoderOwnershipError,
    read_encoder_binding,
    read_encoder_budget,
)
from cluster_stories.represent_articles import encode_batches, represent_articles

ROOT = Path(__file__).resolve().parents[3]
SETTINGS = ROOT / "config/cluster-stories/settings.json"
NOW = datetime(2026, 12, 6, 13, tzinfo=UTC)


@pytest.fixture(scope="module")
def encoder(encoder_binding: Path) -> EncoderClient:
    recipe = load_recipe(ROOT, load_settings(SETTINGS))
    return EncoderClient(
        read_encoder_binding(ROOT, recipe.encoder_preset_file, encoder_binding),
        budget=read_encoder_budget(ROOT),
    )


def test_cluster_batches_whole_texts_within_native_work_limit(encoder: EncoderClient) -> None:
    budget = read_encoder_budget(ROOT)
    caller = replace(encoder.verify_ready(), budget=budget.model_copy(
        update={"max_work_tokens": encoder.expected.max_tokens}
    ))
    texts = ["A whole article.", "Another whole article."]
    assert [batch.texts for batch in encode_batches(texts, caller)] == [(text,) for text in texts]


def request() -> ClusterStoriesRequest:
    articles = tuple(
        Article.model_validate_json(
            json.dumps(
                {
                    **({"item_id": item_id("article", derive_url_key("https://example.test/0"))}
                       if index == 0 else {"item_id": f"world-{index:02}", "vertical": "world"}),
                    "title": "Central bank raises rate" if index < 2 else "Flood closes airport",
                    "summary": "The monetary committee approved a rate increase."
                    if index < 2
                    else "Heavy rainfall flooded the runway and cancelled flights.",
                    "source_url": f"https://example.test/{index}",
                    "source_id": f"feed-{index}",
                    "source_name": f"Newsroom {index}",
                    "published_at": (
                        "2026-12-05T14:00:00Z" if index == 1 else "2026-12-06T12:00:00Z"
                    ),
                    "time_source": "feed",
                    "band": "high",
                    "truncated": False,
                    "rank_score": 1.0,
                    "introduced_by_run": 1,
                }
            )
        )
        for index in range(3)
    )
    return ClusterStoriesRequest(
        date=date(2026, 12, 6),
        cutoff=NOW,
        articles=tuple(
            Placement(day=date(2026, 12, 5 if index == 1 else 6), article=one)
            for index, one in enumerate(articles)
        ),
        uuid=ResolveClusterIdsRequest(
            accepted_base="accepted-base",
            source_delivery="delivery",
            cutoff=NOW,
            admitted_fresh_keys=tuple(
                derive_url_key(one.source_url) for index, one in enumerate(articles) if index != 1
            ),
            accepted=AcceptedActiveSlice(cutoff=NOW, clusters=()),
        ),
    )


def draw_request(source: ClusterStoriesRequest) -> DrawStoryPairsRequest:
    return DrawStoryPairsRequest(
        date=source.date,
        cutoff=source.cutoff,
        articles=source.articles,
        lower_threshold=0.5,
        run_id="2026-12-06-130000",
        attempt=1,
        gaps=(),
    )


def test_real_owned_exchange_membership_draw_parity_and_cluster_only_cleanup(
    tmp_path: Path, settings_file: Path, encoder_binding: Path, encoder: EncoderClient
) -> None:
    settings = load_settings(settings_file)
    recipe = load_recipe(ROOT, settings)
    caller = encoder.verify_ready()
    source = request()
    draw = draw_request(source)
    with (tmp_path / "cluster-events.jsonl").open("w+b") as stream:
        with own_cluster(ROOT, settings_file, encoder_binding, stderr=stream) as client:
            health = json.loads(client.read(HEALTH_PATH))
            result = client.cluster(source)
            current, legacy, _ = (one.article.item_id for one in source.articles)
            cluster = next(one for one in result.clusters if one.anchor_item_id == current)
            assert cluster.member_item_ids == (current,)
            assert cluster.full_member_item_ids == (current, legacy)
            represented = represent_articles(source, recipe, settings, caller)
            assert result.recipe == identify_recipe(recipe, caller.expected)
            assert result.clusters == cluster_window(source, represented, recipe)
            candidate = propose_cluster_state(source, result.clusters, recipe, settings)
            assert result.candidate == candidate
            assert result.skips == represented.skips
            assert result.candidate.accepted_base == "accepted-base"
            assert len(result.candidate.active.clusters) == 2
            accepted = source.model_copy(
                update={
                    "uuid": source.uuid.model_copy(
                        update={
                            "accepted_base": "landed-base",
                            "admitted_fresh_keys": (),
                            "accepted": result.candidate.active,
                        }
                    )
                }
            )
            repeated = client.cluster(accepted)
            assert repeated.candidate.active == result.candidate.active
            assert repeated.candidate.lifecycle == ()
            drawn = client.draw(draw)
            assert sum(drawn.histogram.counts) == 3
            assert len(drawn.pairs) <= drawn.sampling.pair_budget
            assert "vectors" not in drawn.model_dump_json()
            schema = json.loads(client.read(SCHEMA_PATH))
            assert set(schema["paths"]) == {CLUSTER_PATH, DRAW_PATH, HEALTH_PATH}
            expected = draw_story_pairs(draw, represented, recipe, result.recipe)
            assert drawn == expected
            subprocess.run(
                ["bun", "services/content-similarity-judge/test/compare-owned-draw-artifacts.ts"],
                input=json.dumps({
                    "window": [{"article": {
                        "item_id": one.article.item_id, "source_url": one.article.source_url,
                    }} for one in source.articles],
                    "reference": expected.model_dump(mode="json"),
                    "candidate": drawn.model_dump(mode="json"),
                    "cosine_weight": recipe.policy.cosine_weight,
                    "versions": {settings.recipe_file: recipe.version},
                }),
                text=True,
                check=True,
                cwd=ROOT,
                timeout=30,
            )
            invalid = draw.model_dump(mode="json")
            invalid["articles"][1]["article"]["vertical"] = "local"
            reference = create_app(settings, recipe, result.recipe, caller, client.lease)
            with (
                TestClient(
                    reference, base_url=client.base_url, headers={LEASE_HEADER: client.lease},
                ) as old,
                httpx.Client(
                    base_url=client.base_url, headers={LEASE_HEADER: client.lease}, trust_env=False,
                ) as new,
            ):
                before, after = (host.post(DRAW_PATH, json=invalid) for host in (old, new))
                assert before.status_code == after.status_code == 422
                assert before.json() == after.json()
                assert after.json()["code"] == "INVALID_REQUEST"
        stream.seek(0)
        events = [ClusterEvent.model_validate_json(line) for line in stream.read().splitlines()]
        assert events[-1].data.phase == "stopped"
    assert not psutil.pid_exists(health["pid"])
    assert encoder.check_health().pid == encoder.binding.pid


def test_native_http_refusals_and_input_deadline(
    settings_file: Path, encoder_binding: Path, encoder: EncoderClient,
) -> None:
    settings = load_settings(settings_file)
    listener = settings.host.listener.model_copy(update={"body_read_timeout_ms": 100})
    settings = settings.model_copy(update={"host": settings.host.model_copy(
        update={"listener": listener},
    )})
    settings_file.write_text(settings.model_dump_json(), encoding="utf-8")
    with own_cluster(ROOT, settings_file, encoder_binding) as cluster:
        headers = {LEASE_HEADER: cluster.lease, "content-type": "application/json"}
        with httpx.Client(base_url=cluster.base_url, headers=headers, trust_env=False) as client:
            for route, method, extra, body, code, status in (
                (HEALTH_PATH, "GET", {"origin": cluster.base_url}, None, "ORIGIN_FORBIDDEN", 403),
                (HEALTH_PATH, "GET", {"host": "foreign.test"}, None, "HOST_FORBIDDEN", 403),
                (HEALTH_PATH, "GET", {LEASE_HEADER: "foreign"}, None, "LEASE_FORBIDDEN", 403),
                (HEALTH_PATH + "/", "GET", {}, None, "NOT_FOUND", 404),
                (CLUSTER_PATH, "GET", {}, None, "METHOD_NOT_ALLOWED", 405),
                (DRAW_PATH, "POST", {"content-encoding": "gzip"}, b"{}", "UNSUPPORTED_MEDIA", 422),
                (DRAW_PATH, "POST", {"content-type": "application/json; charset=latin-1"},
                 b"{}", "UNSUPPORTED_MEDIA", 422),
                (DRAW_PATH, "POST", {}, b"\xff", "UNSUPPORTED_MEDIA", 422),
                (DRAW_PATH, "POST", {}, b"{}", "INVALID_REQUEST", 422),
                (DRAW_PATH, "POST", {}, b"x" * (settings.host.listener.max_body_bytes + 1),
                 "BODY_TOO_LARGE", 413),
            ):
                reply = client.request(method, route, headers=extra, content=body)
                assert reply.status_code == status
                assert reply.json() == {
                    "version": "2026-12-06", "status": "refused", "code": code,
                }
                assert reply.headers["cache-control"] == "no-store"
        with socket.create_connection((listener.host, listener.port), timeout=2) as upload:
            upload.sendall((
                f"POST {DRAW_PATH} HTTP/1.1\r\nHost: {listener.host}:{listener.port}\r\n"
                f"{LEASE_HEADER}: {cluster.lease}\r\nContent-Type: application/json\r\n"
                "Transfer-Encoding: chunked\r\n\r\n1\r\n{\r\n"
            ).encode("ascii"))
            with HTTPResponse(upload) as reply:
                reply.begin()
                assert reply.status == 422
                assert json.loads(reply.read())["code"] == "INPUT_TIMEOUT"
        assert json.loads(cluster.read(HEALTH_PATH))["status"] == "ready"
    assert encoder.check_health().pid == encoder.binding.pid


def test_native_refusals_trace_and_body_free_events(
    settings_file: Path,
    encoder: EncoderClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    settings = load_settings(settings_file)
    recipe = load_recipe(ROOT, settings)
    identity = identify_recipe(recipe, encoder.expected)
    lease = "a" * 64
    caplog.set_level("INFO", logger="cluster_stories.events")
    foreign_pid = encoder.binding.model_copy(update={"pid": encoder.binding.pid + 1})
    foreign_encoder = encoder.binding.model_copy(
        update={"encoder": encoder.expected.model_copy(update={"revision": "0" * 40})}
    )
    for binding in (foreign_pid, foreign_encoder):
        bound_identity = identify_recipe(recipe, binding.encoder)
        wrong = create_app(
            settings, recipe, bound_identity, EncoderClient(binding), lease
        )
        with pytest.raises(EncoderOwnershipError, match="owned pinned encoder"), TestClient(wrong):
            pass
    trace_id, parent_span_id = "1" * 32, "2" * 16
    app = create_app(settings, recipe, identity, encoder, lease)
    with TestClient(
        app,
        base_url=f"http://127.0.0.1:{settings.host.listener.port}",
        headers={LEASE_HEADER: lease},
    ) as client:
        response = client.post(
            CLUSTER_PATH,
            content=request().model_dump_json(),
            headers={
                "content-type": "application/json",
                "traceparent": f"00-{trace_id}-{parent_span_id}-01",
            },
        )
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        span_id = response.headers["traceparent"].split("-")[2]
        for bad in (
            {"extra": "https://example.invalid"},
            request().model_dump(mode="json") | {"model": "foreign"},
        ):
            assert client.post(CLUSTER_PATH, json=bad).status_code == 422
        assert client.get(HEALTH_PATH, headers={"origin": str(client.base_url)}).status_code == 403
        assert client.get(HEALTH_PATH, headers={"host": "example.invalid"}).status_code == 403
        assert client.get(HEALTH_PATH, headers={LEASE_HEADER: "foreign"}).status_code == 403
        assert client.get(HEALTH_PATH + "/").status_code == 404
        assert client.get(CLUSTER_PATH).status_code == 405
        assert (
            client.post(
                DRAW_PATH,
                content=b"x" * (settings.host.listener.max_body_bytes + 1),
                headers={"content-type": "application/json"},
            ).status_code
            == 413
        )
    events = [
        ClusterEvent.model_validate_json(record.message)
        for record in caplog.records
        if record.name == "cluster_stories.events"
    ]
    completed = [one.operation for one in events if one.data.phase == "completed"]
    assert [(one.trace_id, one.span_id, one.parent_span_id) for one in completed] == [
        (trace_id, span_id, parent_span_id),
    ]
    assert events[-1].data.phase == "stopped"
    assert all(
        "world-0" not in one.model_dump_json() and lease not in one.model_dump_json()
        for one in events
    )


def test_cluster_cancellation_reaps_its_child_and_preserves_failure(
    settings_file: Path, encoder_binding: Path, encoder: EncoderClient
) -> None:
    with (
        pytest.raises(RuntimeError, match="cancel"),
        own_cluster(ROOT, settings_file, encoder_binding) as client,
    ):
        pid = json.loads(client.read(HEALTH_PATH))["pid"]
        raise RuntimeError("cancel")
    assert not psutil.pid_exists(pid)
    encoder.check_health()


def test_encoder_response_failure_is_explicit_without_stopping_the_encoder(
    settings_file: Path, encoder: EncoderClient
) -> None:
    settings = load_settings(settings_file)
    recipe = load_recipe(ROOT, settings)
    limited = replace(
        encoder,
        binding=encoder.binding.model_copy(
            update={"max_response_bytes": len(encoder.read(ENCODER_SCHEMA_PATH))}
        ),
    )
    app = create_app(settings, recipe, identify_recipe(recipe, encoder.expected), limited, "a" * 64)
    with TestClient(
        app,
        base_url=f"http://127.0.0.1:{settings.host.listener.port}",
        headers={LEASE_HEADER: "a" * 64},
    ) as client:
        response = client.post(
            CLUSTER_PATH,
            content=request().model_dump_json(),
            headers={"content-type": "application/json"},
        )
        assert response.status_code == 503
        assert response.json()["code"] == "ENCODER_FAILED"
        assert client.get(HEALTH_PATH).json()["status"] == "failed"
    encoder.check_health()


def test_served_encoder_schema_binds_strict_reader_fields(encoder: EncoderClient) -> None:
    schemas = json.loads(encoder.read(ENCODER_SCHEMA_PATH))["components"]["schemas"]
    result = schemas["EncodeTextsResult"]["properties"]
    branches = {
        shape["properties"]["status"]["const"]: shape
        for shape in result["results"]["items"]["oneOf"]
    }
    fields: tuple[tuple[dict, type[BaseModel]], ...] = (
        (schemas["EncodeTextsRequest"], EncodeTextsRequest),
        (schemas["EncodeTextsResult"], EncodeTextsResult),
        (schemas["EncoderBinding"], EncoderBinding),
        (schemas["EncoderHealth"], Health),
        (schemas["EncoderRefusal"], Refusal),
        (result["encoder"], EncoderIdentity),
        (result["work"], Work),
        (branches["encoded"], Vector),
        (branches["skipped"], Skip),
    )
    for schema, model in fields:
        assert schema["additionalProperties"] is False
        assert set(schema["properties"]) == set(model.model_fields)
        assert set(schema["required"]) == {
            name for name, field in model.model_fields.items() if field.is_required()
        }


def test_served_encoder_schema_binds_skip_and_refusal_codes(encoder: EncoderClient) -> None:
    schemas = json.loads(encoder.read(ENCODER_SCHEMA_PATH))["components"]["schemas"]
    results = schemas["EncodeTextsResult"]["properties"]["results"]["items"]["oneOf"]
    skipped = next(
        shape for shape in results if shape["properties"]["status"]["const"] == "skipped"
    )
    assert set(skipped["properties"]["code"]["enum"]) == set(get_args(TextSkipCode))
    assert set(schemas["EncoderRefusal"]["properties"]["code"]["enum"]) == set(get_args(ErrorCode))
    foreign = replace(
        encoder,
        binding=encoder.binding.model_copy(update={"lease": "0" * len(encoder.binding.lease)}),
    )
    with pytest.raises(EncoderOwnershipError, match="LEASE_FORBIDDEN"):
        foreign.check_health()

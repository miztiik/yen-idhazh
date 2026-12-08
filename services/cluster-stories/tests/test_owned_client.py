"""Does the Python client use and reap only its owned Bun listener?"""

import json
import socket
from dataclasses import replace
from datetime import UTC, date, datetime
from http.client import HTTPResponse
from pathlib import Path
from typing import get_args
from uuid import UUID

import httpx
import psutil
import pytest
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.digest_day import DigestItem
from idhazh.contracts.story_cluster_identity import (
    AcceptedActiveSlice,
    CandidateClusterIds,
    ResolveClusterIdsRequest,
)
from idhazh.rank import item_id
from idhazh.similarity.assemble_story_clusters import AssemblyStoryBase
from pydantic import ValidationError

from cluster_stories.declare_contracts import (
    API_PREFIX,
    CLUSTER_PATH,
    HEALTH_PATH,
    LEASE_HEADER,
    SCHEMA_PATH,
    Article,
    ClusterStoriesRequest,
    ClusterStoriesResult,
    Placement,
)
from cluster_stories.declare_encoder_client_contracts import (
    SCHEMA_PATH as ENCODER_SCHEMA_PATH,
)
from cluster_stories.declare_encoder_client_contracts import (
    EncoderBinding,
    EncoderIdentity,
    ErrorCode,
    Health,
    Refusal,
)
from cluster_stories.group_assembled_digest import DigestClusterService
from cluster_stories.load_settings import load_recipe, load_settings
from cluster_stories.own_services import own_cluster
from cluster_stories.read_encoder import EncoderClient, EncoderOwnershipError, read_encoder_binding

ROOT = Path(__file__).resolve().parents[3]
SETTINGS = ROOT / "config/cluster-stories/settings.json"
DRAW_PATH = f"{API_PREFIX}/draw-story-pairs"
NOW = datetime(2026, 12, 6, 13, tzinfo=UTC)


@pytest.fixture(scope="module")
def encoder(encoder_binding: Path) -> EncoderClient:
    recipe = load_recipe(ROOT, load_settings(SETTINGS))
    return EncoderClient(read_encoder_binding(ROOT, recipe.encoder_preset_file, encoder_binding))


def membership_request() -> ClusterStoriesRequest:
    articles = tuple(
        Article.model_validate_json(json.dumps({
            **({"item_id": item_id("article", derive_url_key("https://example.test/0"))}
               if index == 0 else {"item_id": f"world-{index:02}", "vertical": "world"}),
            "title": "Central bank raises rate",
            "summary": "The monetary committee approved a rate increase.",
            "source_url": f"https://example.test/{index}",
            "source_id": f"feed-{index}",
            "source_name": f"Newsroom {index}",
            "published_at": "2026-12-06T12:00:00Z" if index == 0 else "2026-12-05T14:00:00Z",
            "time_source": "feed",
            "band": "high",
            "truncated": False,
            "rank_score": 1.0,
            "introduced_by_run": 1,
        }))
        for index in range(2)
    )
    return ClusterStoriesRequest(
        date=NOW.date(),
        cutoff=NOW,
        articles=(
            Placement(day=NOW.date(), article=articles[0]),
            Placement(day=date(2026, 12, 5), article=articles[1]),
        ),
        uuid=ResolveClusterIdsRequest(
            accepted_base="accepted-base",
            source_delivery="delivery",
            cutoff=NOW,
            admitted_fresh_keys=(derive_url_key(articles[0].source_url),),
            accepted=AcceptedActiveSlice(cutoff=NOW, clusters=()),
        ),
    )


def test_owned_membership_preserves_placement_ids_and_emits_body_free_trace(
    tmp_path: Path, settings_file: Path, encoder_binding: Path, encoder: EncoderClient,
) -> None:
    source = membership_request()
    current, legacy = (one.article.item_id for one in source.articles)
    trace_id, parent_span_id = "1" * 32, "2" * 16
    with (tmp_path / "cluster-events.jsonl").open("w+b") as stream:
        with own_cluster(ROOT, settings_file, encoder_binding, stderr=stream) as client:
            pid = json.loads(client.read(HEALTH_PATH))["pid"]
            result = client.cluster(source)
            (cluster,) = result.clusters
            assert cluster.anchor_item_id == current
            assert cluster.member_item_ids == (current,)
            assert cluster.full_member_item_ids == (current, legacy)
            assert len(result.candidate.active.clusters) == 1
            (group,) = result.candidate.groups
            with pytest.raises(ValidationError, match="Group UUID must be active"):
                CandidateClusterIds.model_validate(result.candidate.model_dump() | {
                    "groups": (group.model_dump() | {"cluster_id": UUID(int=0)},),
                })
            assert set(json.loads(client.read(SCHEMA_PATH))["paths"]) == {
                CLUSTER_PATH, DRAW_PATH, HEALTH_PATH,
            }
            accepted = source.model_copy(update={
                "uuid": source.uuid.model_copy(update={
                    "accepted_base": "landed-base", "admitted_fresh_keys": (),
                    "accepted": result.candidate.active,
                }),
            })
            response = httpx.post(
                client.base_url + CLUSTER_PATH,
                content=accepted.model_dump_json(),
                headers={
                    LEASE_HEADER: client.lease,
                    "content-type": "application/json",
                    "traceparent": f"00-{trace_id}-{parent_span_id}-01",
                },
                timeout=client.settings.request_timeout_ms / 1000,
                trust_env=False,
            )
            assert response.status_code == 200
            repeated = ClusterStoriesResult.model_validate_json(response.content)
            assert repeated.candidate.active == result.candidate.active
            assert repeated.candidate.lifecycle == ()
        stream.seek(0)
        log = stream.read().decode("utf-8")
    events = [json.loads(line) for line in log.splitlines()]
    (completed,) = [
        one for one in events
        if one["data"]["phase"] == "completed" and one["operation"]["traceId"] == trace_id
    ]
    assert completed["operation"]["spanId"] == response.headers["traceparent"].split("-")[2]
    assert completed["operation"]["parentSpanId"] == parent_span_id
    assert events[-1]["data"]["phase"] == "stopped"
    article = source.articles[0].article
    leaked = any(value in log for value in (
        current, legacy, client.lease, article.title, article.summary, str(article.source_url),
    ))
    assert not leaked, "cluster events must not carry request bodies, item identities or leases"
    assert not psutil.pid_exists(pid)
    assert encoder.check_health().pid == encoder.binding.pid


def test_digest_admits_only_scoring_eligible_completed_reports(
    settings_file: Path, encoder_binding: Path,
) -> None:
    article = membership_request().articles[0].article
    fields = article.model_dump() | {"section_id": "markets", "tags": []}
    eligible = DigestItem.model_validate(fields)
    skipped_url = "https://example.test/placeholder"
    skipped_key = derive_url_key(skipped_url)
    skipped = DigestItem.model_validate(fields | {
        "item_id": item_id("article", skipped_key),
        "source_url": skipped_url,
        "summary": "...",
    })
    service = DigestClusterService(ROOT, settings_file, encoder_binding)
    base = AssemblyStoryBase("accepted-base", NOW.date(), NOW, None, frozenset(), True)
    result = service.cluster(
        base, "delivery", [eligible, skipped], [],
        frozenset({eligible.item_id, skipped.item_id}), deadline=None,
    )
    assert result.candidate.admitted_fresh_keys == (derive_url_key(eligible.source_url),)
    assert tuple(group.anchor_item_id for group in result.groups) == (eligible.item_id,)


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


def test_cluster_cancellation_reaps_its_child_and_preserves_failure(
    settings_file: Path, encoder_binding: Path, encoder: EncoderClient,
) -> None:
    with (
        pytest.raises(RuntimeError, match="cancel"),
        own_cluster(ROOT, settings_file, encoder_binding) as client,
    ):
        pid = json.loads(client.read(HEALTH_PATH))["pid"]
        raise RuntimeError("cancel")
    assert not psutil.pid_exists(pid)
    encoder.check_health()


def test_served_encoder_schema_binds_strict_ownership_fields(encoder: EncoderClient) -> None:
    schemas = json.loads(encoder.read(ENCODER_SCHEMA_PATH))["components"]["schemas"]
    for schema, model in (
        (schemas["EncoderBinding"], EncoderBinding),
        (schemas["EncoderHealth"], Health),
        (schemas["EncoderRefusal"], Refusal),
        (schemas["EncoderHealth"]["properties"]["encoder"], EncoderIdentity),
    ):
        assert schema["additionalProperties"] is False
        assert set(schema["properties"]) == set(model.model_fields)
        assert set(schema["required"]) == {
            name for name, field in model.model_fields.items() if field.is_required()
        }
    assert set(schemas["EncoderRefusal"]["properties"]["code"]["enum"]) == set(get_args(ErrorCode))


def test_encoder_health_refuses_a_foreign_lease_or_identity(encoder: EncoderClient) -> None:
    binding = encoder.binding
    foreign = replace(encoder, binding=binding.model_copy(update={
        "lease": "0" * len(binding.lease),
    }))
    with pytest.raises(EncoderOwnershipError, match="LEASE_FORBIDDEN"):
        foreign.check_health()
    for changed in (
        binding.model_copy(update={"pid": binding.pid + 1}),
        binding.model_copy(update={"encoder": binding.encoder.model_copy(update={
            "revision": "0" * 40,
        })}),
    ):
        with pytest.raises(EncoderOwnershipError, match="owned pinned encoder"):
            EncoderClient(changed).check_health()

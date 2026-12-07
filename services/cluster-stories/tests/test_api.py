"""Do real owned sockets serve membership and the canonical draw without publication?"""

import json
import socket
import tempfile
from contextlib import ExitStack
from datetime import UTC, date, datetime
from pathlib import Path

import psutil
import pytest
from fastapi.testclient import TestClient
from idhazh.contracts.base import derive_url_key
from text_encoder.declare_contracts import HEALTH_PATH as ENCODER_HEALTH_PATH
from text_encoder.declare_contracts import EncoderEvent
from text_encoder.declare_contracts import Health as EncoderHealth
from text_encoder.load_preset import load_settings as encoder_settings
from text_encoder.own_encoder import EncoderOwnershipError, own_encoder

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
from cluster_stories.declare_uuid_contracts import AcceptedActiveSlice, ResolveClusterIdsRequest
from cluster_stories.draw_story_pairs import draw_story_pairs
from cluster_stories.load_settings import identify_recipe, load_recipe, load_settings
from cluster_stories.own_services import (
    own_cluster,
    own_services,
)
from cluster_stories.represent_articles import represent_articles

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / "frontend/static/assist/models/all-minilm-l6-v2-quantized/2026-08-22"
NOW = datetime(2026, 12, 6, 13, tzinfo=UTC)


def free_port() -> int:
    with socket.socket() as bound:
        bound.bind(("127.0.0.1", 0))
        return int(bound.getsockname()[1])


def prepare(root: Path) -> Path:
    cluster = load_settings(ROOT / "config/cluster-stories/settings.json")
    recipe = load_recipe(ROOT, cluster).model_copy(
        update={
            "encoder_preset_file": "config/text-encoder/presets/minilm-replay.json",
        }
    )
    encoder = encoder_settings(ROOT / "config/text-encoder/settings.json")
    encoder = encoder.model_copy(
        update={
            "host": encoder.host.model_copy(
                update={"listener": encoder.host.listener.model_copy(update={"port": free_port()})}
            ),
        }
    )
    cluster = cluster.model_copy(
        update={
            "host": cluster.host.model_copy(
                update={"listener": cluster.host.listener.model_copy(update={"port": free_port()})}
            ),
        }
    )
    for relative, content in (
        ("config/cluster-stories/settings.json", cluster.model_dump_json()),
        ("config/cluster-stories/presets/initial.json", recipe.model_dump_json()),
        ("config/text-encoder/settings.json", encoder.model_dump_json()),
        (
            "config/text-encoder/presets/minilm-replay.json",
            (ROOT / "config/text-encoder/presets/minilm-replay.json").read_text(),
        ),
    ):
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    return root / "config/cluster-stories/settings.json"


def request() -> ClusterStoriesRequest:
    articles = tuple(
        Article.model_validate_json(
            json.dumps(
                {
                    "item_id": f"world-{index:02}",
                    "vertical": "world",
                    "title": "Central bank raises rate" if index < 2 else "Flood closes airport",
                    "summary": "The monetary committee approved a rate increase."
                    if index < 2
                    else "Heavy rainfall flooded the runway and cancelled flights.",
                    "source_url": f"https://example.test/{index}",
                    "source_id": f"feed-{index}",
                    "source_name": f"Newsroom {index}",
                    "published_at": "2026-12-06T12:00:00Z",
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
        articles=tuple(Placement(day=date(2026, 12, 6), article=one) for one in articles),
        uuid=ResolveClusterIdsRequest(
            accepted_base="accepted-base",
            source_delivery="delivery",
            cutoff=NOW,
            admitted_fresh_keys=tuple(derive_url_key(one.source_url) for one in articles),
            accepted=AcceptedActiveSlice(cutoff=NOW, clusters=()),
        ),
    )


def draw_request() -> DrawStoryPairsRequest:
    source = request()
    return DrawStoryPairsRequest(
        date=source.date,
        cutoff=source.cutoff,
        articles=source.articles,
        lower_threshold=0.5,
        run_id="2026-12-06-130000",
        attempt=1,
        gaps=(),
    )


def test_real_owned_exchange_draw_parity_and_reverse_cleanup(tmp_path: Path) -> None:
    settings_file = prepare(tmp_path)
    observed: list[int] = []
    with tempfile.TemporaryFile() as stream:
        with own_services(tmp_path, settings_file, ASSETS, stderr=stream) as client:
            health = json.loads(client.read(HEALTH_PATH))
            observed.append(health["pid"])
            result = client.cluster(request())
            assert sorted(len(one.member_item_ids) for one in result.clusters) == [1, 2]
            assert result.candidate.accepted_base == "accepted-base"
            assert len(result.candidate.active.clusters) == 2
            replay = client.cluster(request())
            assert replay == result
            accepted = request().model_copy(
                update={
                    "uuid": request().uuid.model_copy(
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
            drawn = client.draw(draw_request())
            assert sum(drawn.histogram.counts) == 3
            assert len(drawn.pairs) <= drawn.sampling.pair_budget
            assert "vectors" not in drawn.model_dump_json()
            schema = json.loads(client.read(SCHEMA_PATH))
            assert set(schema["paths"]) == {CLUSTER_PATH, DRAW_PATH, HEALTH_PATH}
        stream.seek(0)
        events = [
            ClusterEvent.model_validate_json(line)
            if json.loads(line)["source"] == "/services/cluster-stories"
            else EncoderEvent.model_validate_json(line)
            for line in stream.read().splitlines()
        ]
        stopped = [one.source for one in events if one.data.phase == "stopped"]
        assert stopped == ["/services/cluster-stories", "/services/text-encoder"]
        completed = [
            one.operation
            for one in events
            if isinstance(one, ClusterEvent) and one.data.phase == "completed"
        ]
        assert all(
            any(
                isinstance(one, EncoderEvent)
                and one.data.phase == "completed"
                and one.operation.trace_id == parent.trace_id
                and one.operation.parent_span_id == parent.span_id
                for one in events
            )
            for parent in completed
        )
    assert all(not psutil.pid_exists(pid) for pid in observed)

    settings = load_settings(settings_file)
    recipe = load_recipe(tmp_path, settings)
    with (
        own_encoder(
            tmp_path / "config/text-encoder/settings.json",
            tmp_path / recipe.encoder_preset_file,
            ASSETS,
        ) as encoder,
        own_cluster(tmp_path, settings_file, encoder) as client,
    ):
        represented = represent_articles(draw_request(), recipe, settings, encoder)
        expected = draw_story_pairs(
            draw_request(), represented, recipe, identify_recipe(tmp_path, recipe)
        )
        assert client.draw(draw_request()) == expected


def test_native_refusals_trace_and_body_free_events(
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    settings_file = prepare(tmp_path)
    settings = load_settings(settings_file)
    recipe = load_recipe(tmp_path, settings)
    identity = identify_recipe(tmp_path, recipe)
    caplog.set_level("INFO", logger="cluster_stories.events")
    with own_encoder(
        tmp_path / "config/text-encoder/settings.json",
        tmp_path / recipe.encoder_preset_file,
        ASSETS,
    ) as encoder:
        pid = EncoderHealth.model_validate_json(encoder.read(ENCODER_HEALTH_PATH)).pid
        wrong = create_app(settings, recipe, identity, encoder, pid + 1, "a" * 64)
        with pytest.raises(EncoderOwnershipError, match="owned pinned encoder"), TestClient(wrong):
            pass
        app = create_app(settings, recipe, identity, encoder, pid, "a" * 64)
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
            assert response.status_code == 200
            assert response.headers["cache-control"] == "no-store"
            assert "traceparent" in response.headers
            for bad in (
                {"extra": "https://example.invalid"},
                request().model_dump(mode="json") | {"model": "foreign"},
            ):
                assert client.post(CLUSTER_PATH, json=bad).status_code == 422
            assert (
                client.get(HEALTH_PATH, headers={"origin": client.base_url.__str__()}).status_code
                == 403
            )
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
        completed = [one.data for one in events if one.data.phase == "completed"]
        assert len(completed) == 1
        assert completed[0].representation is not None
        assert completed[0].representation.completed_articles == len(request().articles)
        assert completed[0].representation.required_texts == len(request().articles) * 2
        assert events[-1].data.phase == "stopped"
        assert all(
            "world-0" not in one.model_dump_json() and "a" * 64 not in one.model_dump_json()
            for one in events
        )


def test_encoder_loss_is_explicit_and_cleanup_preserves_failure(tmp_path: Path) -> None:
    settings_file = prepare(tmp_path)
    with (
        pytest.raises(RuntimeError, match="cancel"),
        own_services(tmp_path, settings_file, ASSETS) as client,
    ):
        pid = json.loads(client.read(HEALTH_PATH))["pid"]
        raise RuntimeError("cancel")
    assert not psutil.pid_exists(pid)
    settings = load_settings(settings_file)
    recipe = load_recipe(tmp_path, settings)
    with ExitStack() as owned:
        encoder = owned.enter_context(
            own_encoder(
                tmp_path / "config/text-encoder/settings.json",
                tmp_path / recipe.encoder_preset_file,
                ASSETS,
            )
        )
        encoder_pid = EncoderHealth.model_validate_json(encoder.read(ENCODER_HEALTH_PATH)).pid
        app = create_app(
            settings,
            recipe,
            identify_recipe(tmp_path, recipe),
            encoder,
            encoder_pid,
            "a" * 64,
        )
        with TestClient(
            app,
            base_url=f"http://127.0.0.1:{settings.host.listener.port}",
            headers={LEASE_HEADER: "a" * 64},
        ) as client:
            owned.close()
            response = client.post(
                CLUSTER_PATH,
                content=request().model_dump_json(),
                headers={"content-type": "application/json"},
            )
            assert response.status_code == 503
            assert response.json()["code"] == "ENCODER_FAILED"
            assert client.get(HEALTH_PATH).json()["status"] == "failed"

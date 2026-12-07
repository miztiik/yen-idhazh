"""Do real owned sockets serve membership and the canonical draw without publication?"""

import json
import socket
import tempfile
from contextlib import ExitStack
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import psutil
import pytest
from fastapi.testclient import TestClient
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice, ResolveClusterIdsRequest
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


def prepare(root: Path, *, max_work_tokens: int | None = None) -> Path:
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
    if max_work_tokens is not None:
        encoder = encoder.model_copy(update={"max_work_tokens": max_work_tokens})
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


def test_full_inputs_fit_individually_even_when_the_joint_work_would_not(tmp_path: Path) -> None:
    settings = prepare(tmp_path, max_work_tokens=256)
    source = request()
    articles = tuple(
        placement.model_copy(update={
            "article": placement.article.model_copy(update={"summary": " confirmed" * 150}),
        })
        for placement in source.articles
    )
    with own_services(tmp_path, settings, ASSETS) as cluster:
        result = cluster.cluster(source.model_copy(update={"articles": articles}))
    assert not result.skips
    assert {
        member for group in result.clusters for member in group.member_item_ids
    } == {one.article.item_id for one in articles}


def test_loser_rebuild_adopts_winner_uuid_without_crediting_the_same_report_twice(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    monkeypatch.syspath_prepend(str(ROOT / "backend/tests"))
    from gardener._garden import an_origin, git, quiet_git, write
    from idhazh import completed_writes, config
    from idhazh.contracts.article import Article as SavedArticle
    from idhazh.contracts.base import ServerJob
    from idhazh.contracts.file_envelope import WriterIdentity
    from idhazh.contracts.item_health import TimeSource
    from idhazh.contracts.publication_inventory import PublicationInventory
    from idhazh.contracts.run_plan import RunPlan
    from idhazh.stages import common
    from idhazh.stages.assemble import stage_assemble
    from idhazh.telemetry.publish.story_clusters import read_accepted
    from utilities import digest_assemble, digest_publish, publication_evidence
    from utilities.publication_git import Repository
    from utilities.publication_request import IntegrityError
    from utilities.publish_to_repo import Status
    from workflows.test_digest_publication import save_chart_worker_output

    quiet_git(tmp_path, monkeypatch)
    monkeypatch.setenv("GITHUB_RUN_ATTEMPT", "1")
    origin, loser = an_origin(tmp_path, {
        "config/push-retry.json": (ROOT / "config/push-retry.json").read_text(),
        "frontend/public/publication.json": PublicationInventory(
            version=PublicationInventory.schema_version(), dates=[],
        ).to_json(),
    })
    winner = tmp_path / "winner"
    git(tmp_path, "clone", "--quiet", str(origin), str(winner))
    from cluster_stories.group_assembled_digest import DigestClusterService

    service = DigestClusterService(tmp_path, prepare(tmp_path), ASSETS)
    settings = config.load(ROOT / "config")
    settings.app.assemble.top_stories_api.enabled = False
    now = datetime.now(UTC)
    day = now.date()
    appeared = (now - timedelta(seconds=1)).isoformat(timespec="seconds").replace("+00:00", "Z")
    stamp = day.isoformat()

    def prepare_delivery(repo: Path, sequence: int):
        monkeypatch.setattr(config, "REPO_ROOT", repo)
        monkeypatch.setattr(common, "STATE_ROOT", repo / "state")
        monkeypatch.setattr(common, "PUBLIC_ROOT", repo / "frontend/public/digest")
        monkeypatch.setattr(common, "VAR_ROOT", repo / "backend/var/run")
        run = RunPlan(
            version=RunPlan.schema_version(), date=stamp, run_id=f"{stamp}-{sequence}",
            generated_at=appeared, shards=1,
        )
        items = common.VAR_ROOT / stamp / "items"
        planned, _ = save_chart_worker_output(run, items, "New verified report")
        run.items = [planned]
        article_file = items / f"{planned.item_id}.article.json"
        article = SavedArticle.read(article_file).model_copy(update={
            "published_at": appeared, "time_source": TimeSource.FEED,
        })
        write(article_file, article.to_json())
        identity = WriterIdentity(
            run_id=run.run_id, attempt=1, job=ServerJob.ASSEMBLE, shard=0,
            producer="test", git_sha=git(repo, "rev-parse", "HEAD").strip(),
        )
        context = digest_publish.clustering_for(repo, stamp, settings, service)
        with completed_writes.collect() as writes:
            stage_assemble(run, settings=settings, commit_sha=identity.git_sha,
                           writer_identity=identity, clustering=context)
        publication_evidence.save(repo, identity, "assemble", writes)
        row = read_accepted(repo / "state", day, config_dir=settings.config_dir)
        assert row is not None and row.observation_revision == 1
        try:
            request = digest_publish.request_for(
                repo=repo, identity=identity, date=stamp, source_plan=run, story_service=service,
                settings=settings,
            )
        except IntegrityError as error:
            pytest.fail(f"{error}: {error.paths}")
        (path,) = [name for name in request.writes if name.startswith(
            digest_assemble.story_clusters_scope(stamp) + "/"
        )]
        return request, row, path

    pending, loser_row, draft_path = prepare_delivery(loser, 101)
    accepted, winner_row, _ = prepare_delivery(winner, 102)
    assert loser_row.active.clusters[0].cluster_id != winner_row.active.clusters[0].cluster_id
    assert digest_publish.deliver(winner, accepted).status is Status.LANDED
    monkeypatch.setattr(common, "VAR_ROOT", loser / "backend/var/run")
    result = digest_publish.deliver(loser, pending)
    assert result.status is Status.LANDED and result.prepared, result
    assert Repository(origin, git_dir=origin).entry("main", draft_path) is None
    restart = tmp_path / "restart"
    git(tmp_path, "clone", "--quiet", str(origin), str(restart))
    settled = read_accepted(restart / "state", day, config_dir=settings.config_dir)
    assert settled is not None and settled.observation_revision == 2
    assert settled.active.clusters == winner_row.active.clusters
    assert settled.lifecycle == winner_row.lifecycle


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
        assert any(one.data.phase == "completed" for one in events)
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

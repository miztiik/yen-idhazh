"""Does an Assembly retry adopt the winner's accepted UUID without refreshing it?"""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from cluster_stories.group_assembled_digest import DigestClusterService

ROOT = Path(__file__).resolve().parents[3]


def test_loser_rebuild_adopts_winner_uuid_without_crediting_the_same_report_twice(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, settings_file: Path, encoder_binding: Path,
) -> None:
    monkeypatch.syspath_prepend(str(ROOT / "backend"))
    monkeypatch.syspath_prepend(str(ROOT / "backend/tests"))
    from gardener._garden import an_origin, git, quiet_git, write
    from idhazh import completed_writes, config
    from idhazh.contracts.article import Article
    from idhazh.contracts.base import ServerJob
    from idhazh.contracts.file_envelope import WriterIdentity
    from idhazh.contracts.item_health import TimeSource
    from idhazh.contracts.publication_inventory import PublicationInventory
    from idhazh.contracts.run_plan import RunPlan
    from idhazh.stages import common
    from idhazh.stages.assemble import stage_assemble
    from idhazh.telemetry.publish.story_clusters import read_accepted
    from utilities import digest_assemble, digest_publish, digest_recover, publication_evidence
    from utilities.digest_recovery_download import SourceRun
    from utilities.publication_git import Repository
    from utilities.publish_to_repo import Status
    from workflows.test_digest_publication import save_chart_worker_output

    quiet_git(tmp_path, monkeypatch)
    monkeypatch.setenv("GITHUB_RUN_ATTEMPT", "1")
    origin, loser = an_origin(tmp_path, {
        "config/push-retry.json": (ROOT / "config/push-retry.json").read_text(encoding="utf-8"),
        "frontend/public/publication.json": PublicationInventory(
            version=PublicationInventory.schema_version(), dates=[],
        ).to_json(),
    })
    winner = tmp_path / "winner"
    git(tmp_path, "clone", "--quiet", str(origin), str(winner))
    service = DigestClusterService(ROOT, settings_file, encoder_binding)
    settings = config.load(ROOT / "config")
    settings.app.assemble.top_stories_api.enabled = False
    now = datetime.now(UTC)
    day = now.date()
    appeared = (now - timedelta(seconds=1)).isoformat(timespec="seconds").replace("+00:00", "Z")
    stamp = day.isoformat()

    def prepare_delivery(repo: Path, sequence: int, *, recovery: bool = False):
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
        article = Article.read(article_file).model_copy(update={
            "published_at": appeared, "time_source": TimeSource.FEED,
        })
        write(article_file, article.to_json())
        identity = WriterIdentity(
            run_id=run.run_id, attempt=1, job=ServerJob.ASSEMBLE, shard=0,
            producer="test", git_sha=git(repo, "rev-parse", "HEAD").strip(),
        )
        if recovery:
            digest_recover.assemble_outputs(
                repo, run, source=SourceRun(
                    id=sequence, run_attempt=1, head_sha=identity.git_sha,
                    path=".github/workflows/digest.yml",
                    status="completed", conclusion="success", run_started_at=appeared,
                ),
                identity=identity, settings=settings, story_service=service,
            )
        else:
            context = digest_publish.clustering_for(repo, stamp, settings, service)
            with completed_writes.collect() as writes:
                stage_assemble(
                    run, settings=settings, commit_sha=identity.git_sha,
                    writer_identity=identity, clustering=context,
                )
            publication_evidence.save(repo, identity, "assemble", writes)
        row = read_accepted(repo / "state", day, config_dir=settings.config_dir)
        assert row is not None and row.observation_revision == 1
        request = digest_publish.request_for(
            repo=repo, identity=identity, date=stamp, plan=run,
            source_commit=identity.git_sha, story_service=service, settings=settings,
        )
        (path,) = [name for name in request.writes if name.startswith(
            digest_assemble.story_clusters_scope(stamp) + "/"
        )]
        return request, row, path

    pending, loser_row, draft_path = prepare_delivery(loser, 101)
    accepted, winner_row, _ = prepare_delivery(winner, 102, recovery=True)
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

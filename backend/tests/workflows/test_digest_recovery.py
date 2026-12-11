"""Can saved worker output complete real assembly and Git delivery without another worker?"""

from __future__ import annotations

from pathlib import Path

import pytest
from gardener._garden import an_origin, git, quiet_git
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import config
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import FileEnvelope, WriterIdentity
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.publication_receipt import PublicationReceipt
from idhazh.contracts.run_manifest import RunManifest
from idhazh.ledger import parquet
from idhazh.stages import common
from utilities import digest_recover, publication_evidence
from utilities.digest_recovery_inputs import restore
from utilities.publication_git import Repository
from utilities.publish_to_repo import Status

from ._harness import _copy_config
from ._recovery_inputs import saved_inputs

pytestmark = pytest.mark.workflow

#: What the publication check runs, from a checkout's frontend, to project a selected day for
#: serving. The projector imports nothing else when it runs.
PROJECTOR_FILES = (
    "frontend/asset-base.js",
    "frontend/scripts/stage-publication.mjs",
    "frontend/scripts/staged-publication.mjs",
    "frontend/src/lib/payload/project.ts",
)


def copy_projector(repo: Path) -> None:
    """Copy only the named projector files, so the checkout can project a day as a site does."""
    for name in PROJECTOR_FILES:
        destination = repo / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes((REPO_ROOT / name).read_bytes())


def test_real_partial_assembly_and_delivery_keep_source_and_writer_separate(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, repo = an_origin(
        tmp_path,
        {
            "seed": "seed\n",
            "frontend/public/publication.json": PublicationInventory(
                version=PublicationInventory.schema_version(),
                dates=[],
            ).to_json(),
        },
    )
    _copy_config(repo / "config")
    for name in ("gardener/config/idhazh_gardener.json",):
        (repo / "config" / name).parent.mkdir(parents=True, exist_ok=True)
        (repo / "config" / name).write_bytes((CONFIG_DIR / name).read_bytes())
    copy_projector(repo)
    git(repo, "add", "config", "frontend")
    git(repo, "commit", "--quiet", "-m", "fixture config")
    git(repo, "push", "--quiet", "origin", "main")
    source_commit = git(repo, "rev-parse", "HEAD").strip()
    selected, source_run, archives = saved_inputs(tmp_path, source_commit)
    saved = selected.plan
    (repo / "current-code").write_text("recovery code\n")
    git(repo, "add", "current-code")
    git(repo, "commit", "--quiet", "-m", "current recovery code")
    current_commit = git(repo, "rev-parse", "HEAD").strip()
    scratch = tmp_path / "restore"
    scratch.mkdir()
    restored = restore(repo, scratch, archives, failed_shards=frozenset({1}))
    assert restored.plan == saved
    monkeypatch.setattr(config, "REPO_ROOT", repo)
    monkeypatch.setattr(common, "VAR_ROOT", repo / "backend" / "var" / "run")
    monkeypatch.setattr(common, "STATE_ROOT", repo / "state")
    monkeypatch.setattr(common, "PUBLIC_ROOT", repo / "frontend" / "public" / "digest")
    settings = config.load(repo / "config")
    identity = WriterIdentity(
        run_id=f"{saved.date}-99",
        attempt=2,
        job=ServerJob.ASSEMBLE,
        shard=0,
        producer="utilities.digest_recover",
        git_sha=current_commit,
    )
    digest_recover.assemble_outputs(
        repo,
        restored.plan,
        source=source_run,
        identity=identity,
        settings=settings,
    )
    result = digest_recover.publish_outputs(
        repo,
        restored,
        digest_recover.CheckedDay(saved.date),
        source=source_run,
        identity=identity,
    )
    assert result.status is Status.LANDED, result
    remote = Repository(origin, git_dir=origin)
    manifest_path = f"frontend/public/digest/{saved.date.replace('-', '/')}/run.json"
    entry = remote.entry("main", manifest_path)
    assert entry is not None
    published = RunManifest.model_validate_json(remote.blob(entry.oid))
    record = next(run for run in published.runs if run.run_id == saved.run_id)
    assert record.commit_sha == source_commit
    assert (record.items_succeeded, record.items_failed, record.shards) == (1, 1, 2)

    receipt = PublicationReceipt.read(publication_evidence.receipt_path(repo, identity, "assemble"))
    (health_path,) = (
        path for path in receipt.writes
        if path.startswith("state/raw/item-health/") and path.endswith(".parquet")
    )
    health = remote.entry("main", health_path)
    assert health is not None
    metadata, _ = parquet.read(remote.blob(health.oid))
    assert FileEnvelope.from_metadata(metadata).identity == identity
    assert git(repo, "rev-parse", "HEAD").strip() == current_commit
    assert not (
        repo
        / "backend"
        / "var"
        / "run"
        / saved.date
        / "items"
        / f"{saved.items[1].item_id}.article.json"
    ).exists()

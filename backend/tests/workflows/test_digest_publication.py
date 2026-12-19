"""Do independent corpus and measurement consumers preserve their exact evidence?"""

import dataclasses
import hashlib
import json
import shlex
import shutil
import socket
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

import pytest
from gardener._garden import an_origin, git, quiet_git, write
from support.native_performance import capture_openings
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import completed_writes, config, ledger, rank
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.article_corpus import (
    ArticleCorpusPart,
    ArticleCorpusRow,
    ArticleCorpusSnapshot,
)
from idhazh.contracts.base import ServerJob, derive_url_key
from idhazh.contracts.corpus_handoff import CORPUS_HANDOFF_PATH, CorpusHandoff
from idhazh.contracts.digest_day import DigestDay, DigestRunRef
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.sources import FeedDef, PublisherDef, Sources
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.ledger import staging
from idhazh.llm.serving_metrics import serving_measurement
from idhazh.telemetry import machine_api, machine_evidence
from utilities import (
    digest_performance,
    publication_evidence,
    run_digest_corpus,
)
from utilities.digest_recovery_download import Artifact
from utilities.download_digest_items import WorkJob, current_artifact, stage_articles
from utilities.prepare_corpus_publication import preparation as corpus_preparation
from utilities.publication_git import Repository
from utilities.publication_identity import git_identity_env, load_publication_identity
from utilities.publication_inputs import materialize
from utilities.publication_request import IntegrityError, PublicationRequest, Write
from utilities.publish_to_repo import Status, _optional_candidate, _verify_preparation, publish
from utilities.push_retry import DEFAULT_CONFIG, load_retry

DATASET = "corpus/test-articles"
MANIFEST = f"{DATASET}/corpus.meta.json"

def part_path(digest: str) -> str:
    return f"{DATASET}/active/{digest}.jsonl"


def native_corpus_request(repo: Path, *, run: int, input_kind: str = "article") -> PublicationRequest:
    """Prepare through the real supervised native API, not a fabricated success seal."""
    day = datetime.now(UTC).date().isoformat()
    source = git(repo, "rev-parse", "HEAD").strip()
    identity = WriterIdentity(
        run_id=f"{day}-{run}", attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="utilities.digest_publish", git_sha=source,
    )
    scratch = f"backend/var/corpus-test-{run}"
    input_root = f"{scratch}-input" if input_kind in {"article", "invalid-input"} else None
    hashes = {}
    if input_kind == "article":
        assert input_root is not None
        url = f"https://example.test/article-{run}"
        key = derive_url_key(url)
        text = f"Saved sanitized article number {run}."
        article = Article(
            version=Article.schema_version(), item_id=rank.item_id("world", key),
            url_key=key, source_url=url, canonical_url=url, source_id="feed",
            tier=1, vertical="world", title="Saved article", rank_score=1.0, carried_by=1,
            fetched_at=f"{day}T12:00:00Z", text=text, word_count=len(text.split()),
            status=ArticleStatus.OK, extractor_version="test", sanitizer_version="test",
        )
        name = f"{article.item_id}.article.json"
        article_file = repo / input_root / name
        write(article_file, article.to_json())
        hashes[name] = hashlib.sha256(article_file.read_bytes()).hexdigest()
    elif input_kind == "invalid-input":
        write(repo / str(input_root) / "foreign-layout.json", "{}")
    handoff = CorpusHandoff(
        version="2026-12-06", identity=identity, digest_date=day, trigger="manual",
        source_tip=source, input_root=input_root, input_hashes=hashes, scratch_root=scratch,
    )
    write(repo / CORPUS_HANDOFF_PATH, handoff.to_json())
    assert run_digest_corpus.invoke(repo, handoff) == (1 if input_kind == "invalid-input" else 0)
    seal = repo / scratch / "seal.json"
    if input_kind == "bad-seal":
        seal.write_text("{}", encoding="utf-8")
        completed = CorpusHandoff.model_validate_json((repo / CORPUS_HANDOFF_PATH).read_bytes())
        write(
            repo / CORPUS_HANDOFF_PATH,
            completed.model_copy(update={"seal_sha256": hashlib.sha256(seal.read_bytes()).hexdigest()})
            .to_json(),
        )
    digest = DigestDay(
        version=DigestDay.schema_version(), date=day, generated_at=f"{day}T12:00:00Z",
        partial=False, items_planned=0,
        runs=[DigestRunRef(n=1, at=f"{day}T12:00:00Z", items_added=0)],
        verticals=[], items=[],
    )
    path = f"frontend/public/digest/{day.replace('-', '/')}/digest.json"
    write(repo / path, digest.to_json())
    request = PublicationRequest(
        identity, "digest", source, (path,), (),
        {path: Write(hashlib.sha256((repo / path).read_bytes()).hexdigest(), None)},
    )
    return dataclasses.replace(
        request, optional_prepare=corpus_preparation(repo, request, date=day),
    )


def corpus_origin(tmp_path: Path) -> tuple[Path, Path]:
    day = datetime.now(UTC).date().isoformat()
    rows = [
        ArticleCorpusRow(
            version="2026-12-06", url_key=hashlib.sha256(f"old-{n}".encode()).hexdigest(),
            captured_at=f"{day}T12:00:00.500Z" if n == 199 else f"{day}T01:00:00Z",
            text=f"Old sanitized article {n}.", truncated=False,
        )
        for n in range(200)
    ]
    data = "".join(row.model_dump_json() + "\n" for row in rows)
    key = hashlib.sha256(data.encode()).hexdigest()
    manifest = ArticleCorpusSnapshot(
        version="2026-12-06", rows=200,
        parts=[ArticleCorpusPart(sha256=key, rows=200, bytes=len(data))],
        rotation_month=day[:7], month_capacity_rows=200, month_refresh_percent=10,
        opening_rows_remaining=200, evicted_keys_this_month=[],
    )
    settings = json.loads((CONFIG_DIR / "corpus-harvester/harvest-corpus.json").read_bytes())
    settings.update(dataset_root=DATASET, capacity_rows=200, monthly_refresh_percent=10)
    server = json.loads((CONFIG_DIR / "hono-server.json").read_bytes())
    sources = Sources(
        version=Sources.schema_version(),
        feeds=[FeedDef(
            id="feed", title="Test feed", tier=1, status=LifecycleStatus.ACTIVE,
            url="https://example.test/feed", publisher_id="publisher",
        )],
        salience=[],
        publishers=[PublisherDef(id="publisher", display_name="Test publisher")],
    )
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        server["listeners"]["corpus"]["port"] = listener.getsockname()[1]
    return an_origin(tmp_path, {
        MANIFEST: manifest.to_json(), part_path(key): data,
        f"{DATASET}/corpus-squash.meta.json": '{"version":"2026-12-06","last_run":null}\n',
        "config/corpus-harvester/harvest-corpus.json": json.dumps(settings),
        "config/hono-server.json": json.dumps(server),
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
        "config/sources.json": sources.to_json(),
    })


@pytest.mark.parametrize("input_kind", ["article", "no-input", "invalid-input", "bad-seal"])
def test_native_corpus_group_is_optional_and_lands_atomically(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, input_kind: str,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, repo = corpus_origin(tmp_path)
    before = (repo / MANIFEST).read_bytes()
    request = native_corpus_request(repo, run=41, input_kind=input_kind)
    index = (repo / ".git/index").read_bytes()
    result = publish(request, repo=repo, retry=load_retry(repo / DEFAULT_CONFIG))
    assert result.status is Status.LANDED, result
    assert (repo / MANIFEST).read_bytes() == before
    assert (repo / ".git/index").read_bytes() == index
    remote = Repository(origin, git_dir=origin)
    entry = remote.entry("main", MANIFEST)
    assert entry is not None
    landed = ArticleCorpusSnapshot.model_validate_json(remote.blob(entry.oid))
    assert remote.entry("main", "corpus/corpus.meta.json") is None
    assert remote.entry("main", f"{DATASET}/corpus-squash.meta.json") == remote.entry(
        request.source_tip, f"{DATASET}/corpus-squash.meta.json",
    )
    assert len(landed.evicted_keys_this_month) == (1 if input_kind == "article" else 0)
    output = tmp_path / "observed"
    day = datetime.now(UTC).date().isoformat()
    from utilities.publication_inputs import ledger_window

    materialize(
        remote, "main", ledger_window(LedgerName.HARVEST_CORPUS_RUNS, through=day, days=1), output,
    )
    receipts = ledger.load_days(
        output / "state", LedgerName.HARVEST_CORPUS_RUNS, (day,), model=HarvestCorpusRun,
    )
    if input_kind == "bad-seal":
        assert receipts == []
    else:
        assert [row.status for row in receipts] == (
            ["applied"] if input_kind == "article" else (
                ["failed"] if input_kind == "invalid-input" else ["no_input"]
            )
        )
    if input_kind == "article":
        for part in landed.parts:
            held = remote.entry("main", part_path(part.sha256))
            assert held is not None
            assert hashlib.sha256(remote.blob(held.oid)).hexdigest() == part.sha256


@pytest.mark.parametrize("retry", [False, True], ids=["first-parent", "rejected-push-retry"])
def test_competing_native_corpus_draft_is_not_replayed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, retry: bool,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, first = corpus_origin(tmp_path)
    second = tmp_path / "second"
    git(tmp_path, "clone", "--quiet", str(origin), str(second))
    first_request = native_corpus_request(first, run=51)
    second_request = native_corpus_request(second, run=52)
    if retry:
        first_git = Repository(first)
        effective, entries = _optional_candidate(
            first_git, first_request.source_tip, first_request, first_git.objects(first_request),
        )
        candidate = first_git.candidate(
            first_request.source_tip, effective, entries,
            commit_env=git_identity_env(load_publication_identity(first)),
        )
        # A real local-origin race changes main between preparation and push.
        script = (
            "#!/bin/sh\n"
            f"git -C {shlex.quote(first.as_posix())} push --quiet origin "
            f"{candidate}:refs/heads/main || exit 1\n"
            'rm -- "$0"\n'
        )
        write(second / ".git/hooks/pre-push", script)
        (second / ".git/hooks/pre-push").chmod(0o755)
    else:
        first_result = publish(first_request, repo=first, retry=load_retry(first / DEFAULT_CONFIG))
        assert first_result.status is Status.LANDED
    # A separate mandatory file permits both completed digests to coexist.
    original_path, original_write = next(iter(second_request.writes.items()))
    other_path = original_path.replace("digest.json", "run.json")
    write(second / other_path, (second / original_path).read_text(encoding="utf-8"))
    second_request = dataclasses.replace(
        second_request, writes={other_path: original_write}, write_permissions=(other_path,),
    )
    result = publish(second_request, repo=second, retry=load_retry(second / DEFAULT_CONFIG))
    assert result.status is Status.LANDED, result
    assert result.push_count == (2 if retry else 1)
    remote = Repository(origin, git_dir=origin)
    entry = remote.entry("main", MANIFEST)
    assert entry is not None
    manifest = ArticleCorpusSnapshot.model_validate_json(remote.blob(entry.oid))
    assert len(manifest.evicted_keys_this_month) == 1, "only one of twenty positions was spent"
    assert remote.entry("main", other_path) is not None
    day = datetime.now(UTC).date().isoformat()
    from utilities.publication_inputs import ledger_window

    output = tmp_path / "receipts"
    materialize(
        remote, "main", ledger_window(LedgerName.HARVEST_CORPUS_RUNS, through=day, days=1), output,
    )
    receipts = ledger.load_days(
        output / "state", LedgerName.HARVEST_CORPUS_RUNS, (day,), model=HarvestCorpusRun,
    )
    assert {row.run_id: row.status for row in receipts} == {
        first_request.identity.run_id: "applied", second_request.identity.run_id: "corpus_changed",
    }


def test_optional_handoff_refusal_preserves_mandatory_worker_output_and_delivery(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    _, repo = corpus_origin(tmp_path)
    request = native_corpus_request(repo, run=61, input_kind="no-input")
    day = datetime.now(UTC).date().isoformat()
    worker = repo / f"backend/var/run/{day}/items/saved.article.json"
    write(worker, '{"text":"Mandatory downloaded Article remains unchanged."}')
    before = worker.read_bytes()
    handoff = CorpusHandoff.model_validate_json((repo / CORPUS_HANDOFF_PATH).read_bytes())
    (repo / CORPUS_HANDOFF_PATH).unlink()
    (repo / CORPUS_HANDOFF_PATH).mkdir()

    with pytest.raises(IntegrityError):
        stage_articles(
            repo, handoff.model_copy(update={"input_root": "backend/var/optional-input"}),
            {"saved.article.json": before},
        )

    assert worker.read_bytes() == before
    assert publish(request, repo=repo, retry=load_retry(repo / DEFAULT_CONFIG)).status is Status.LANDED


def test_accepted_digest_survives_a_corpus_only_advance_before_verification(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, first = corpus_origin(tmp_path)
    request = native_corpus_request(first, run=71)
    first_git = Repository(first)
    effective, entries = _optional_candidate(
        first_git, request.source_tip, request, first_git.objects(request),
    )
    candidate = first_git.candidate(
        request.source_tip, effective, entries,
        commit_env=git_identity_env(load_publication_identity(first)),
    )
    # Let the second preparation read the first candidate without landing it on the raced origin.
    preparation_origin = tmp_path / "preparation.git"
    git(tmp_path, "init", "--quiet", "--bare", "-b", "main", str(preparation_origin))
    git(first, "push", "--quiet", str(preparation_origin), f"{candidate}:refs/heads/main")
    second = tmp_path / "second"
    git(tmp_path, "clone", "--quiet", str(preparation_origin), str(second))
    second_request = native_corpus_request(second, run=72)
    second_request = dataclasses.replace(second_request, writes={}, write_permissions=())
    second_git = Repository(second)
    successor_request, successor_entries = _optional_candidate(
        second_git, candidate, second_request, {},
    )
    successor = second_git.candidate(
        candidate, successor_request, successor_entries,
        commit_env=git_identity_env(load_publication_identity(second)),
    )
    tree = git(second, "rev-parse", f"{successor}^{{tree}}").strip()
    git(second, "push", "--quiet", str(origin), f"{successor}:refs/heads/corpus-successor")
    # A real accepted push is followed by a corpus-only commit before Git returns.
    script = (
        "#!/bin/sh\n"
        "while read old new ref; do\n"
        '  if [ "$ref" = refs/heads/main ]; then\n'
        f"    advanced=$(git -c user.name=tests -c user.email=tests@example.test "
        f'commit-tree {tree} -p "$new" -m "advance corpus only") || exit 1\n'
        '    git update-ref refs/heads/main "$advanced" "$new" || exit 1\n'
        "  fi\n"
        "done\n"
    )
    write(origin / "hooks/post-receive", script)
    (origin / "hooks/post-receive").chmod(0o755)

    result = publish(request, repo=first, retry=load_retry(first / DEFAULT_CONFIG))

    assert result.status is Status.LANDED, result
    assert result.detail == "mandatory output verified; optional outcome not asserted"
    assert result.push_count == 1
    remote = Repository(origin, git_dir=origin)
    advanced = remote.git("rev-parse", "main").strip()
    assert remote.git("rev-parse", f"{advanced}^").strip() == result.candidate
    mandatory_path = next(iter(request.writes))
    held = remote.entry(advanced, mandatory_path)
    assert held is not None
    assert hashlib.sha256(remote.blob(held.oid)).hexdigest() == request.writes[mandatory_path].sha256
    corpus_entry = remote.entry(advanced, MANIFEST)
    assert corpus_entry is not None
    manifest = ArticleCorpusSnapshot.model_validate_json(remote.blob(corpus_entry.oid))
    assert len(manifest.evicted_keys_this_month) == 2


@pytest.mark.parametrize("foreign", ["earlier-attempt", "different-revision", "missing-job"])
def test_corpus_download_requires_current_attempt_producer_evidence(foreign: str) -> None:
    artifact = Artifact.model_validate({
        "id": 1, "name": "items-0", "expired": False,
        "created_at": "2026-12-06T12:05:00Z", "digest": f"sha256:{'a' * 64}",
        "workflow_run": {"id": 2, "head_sha": "b" * 40},
    })
    job = WorkJob(
        name="work (0)", status="completed",
        started_at="2026-12-06T12:00:00Z", completed_at="2026-12-06T12:10:00Z",
    )
    assert current_artifact(artifact, [job], execution=2, commit="b" * 40)
    jobs = [job]
    if foreign == "earlier-attempt":
        jobs = [job.model_copy(update={"started_at": "2026-12-06T12:06:00Z"})]
    elif foreign == "different-revision":
        artifact = artifact.model_copy(update={
            "workflow_run": artifact.workflow_run.model_copy(update={"head_sha": "c" * 40}),
        })
    else:
        jobs = []
    assert not current_artifact(artifact, jobs, execution=2, commit="b" * 40)


def test_preparation_cannot_change_immutable_counts_inside_its_scope() -> None:
    source, fresh = "a" * 40, "b" * 40
    scope = f"{staging.staged_path(LedgerName.RUN_SHARDS)}/2026/08/21"
    path = f"{scope}/completed.parquet"
    identity = WriterIdentity(
        run_id="2026-08-21-1", attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="tests.publisher", git_sha=source,
    )
    original = PublicationRequest(
        identity, "assembled", source, (scope,), (),
        {path: Write("c" * 64, None, immutable=True)},
        preparation_scopes=(scope,),
    )
    changed = dataclasses.replace(
        original, source_tip=fresh, writes={path: Write("d" * 64, None, immutable=True)}
    )
    with pytest.raises(IntegrityError, match="changed completed artifact"):
        _verify_preparation(original, changed, fresh)


def test_native_digest_work_and_serving_receipts_share_the_verified_opening(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    _, repo = an_origin(tmp_path, {
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
    })
    monkeypatch.setattr(config, "REPO_ROOT", repo)
    source = git(repo, "rev-parse", "HEAD").strip()
    day = "2026-11-26"
    job = WriterIdentity(
        run_id=f"{day}-123", attempt=2, job=ServerJob.WORK, shard=3,
        producer="utilities.digest_publish", git_sha=source,
    )
    private = tmp_path / "native"
    host = digest_performance.opening_file(job, day)
    (unscoped_opening,) = capture_openings(((tmp_path / "unscoped-host", host),))
    with completed_writes.collect() as unscoped:
        unscoped_opening.place(repo)
    publication_evidence.save(repo, job, "fingerprint", unscoped)
    assert digest_performance.read_opening(repo, job, day) is None
    store = digest_performance.bundle(repo, job)
    (opening,) = capture_openings(((store, host),))
    assert isinstance(opening.row, HostHardwareRow)
    assert (opening.row.job, opening.row.pipeline_name, opening.row.task_name, opening.row.shard) == (
        "work", "digest", "work", job.shard,
    )
    opening.place(private)
    host_unit = str(opening.envelope.unit_id)

    raw_counters = "llamacpp:prompt_tokens_total 139\nllamacpp:prompt_seconds_total 2.25\n"
    measurement = serving_measurement(raw_counters, subject_id="test-model", outcome="success")
    assert measurement is not None

    bun = shutil.which("bun")
    assert bun, "Install Bun to exercise the native record route"
    commands = REPO_ROOT / "services" / "host-probes"
    profile_reply = tmp_path / "native-stop.json"
    run = subprocess.run(
        [bun, "run", "--no-install", "test/write-digest-performance.ts"],
        input=json.dumps({
            "private_root": str(private / "state"), "execution": {
                "run_id": job.run_id, "attempt": job.attempt, "pipeline_name": "digest",
                "shard": job.shard, "git_sha": source, "accounting_days": [day], "runner_job": "work",
            },
            "host_unit_id": host_unit,
            "profile_reply": str(profile_reply),
            "serving": measurement,
        }), cwd=commands, check=False, capture_output=True, text=True, timeout=30,
    )
    assert run.returncode == 0, run.stderr
    work, serving = [machine_api.Written.model_validate_json(line) for line in run.stdout.splitlines()]
    stopped = profile_reply.read_bytes()
    measured = machine_api.closed_measurement(
        stopped, handle=UUID(json.loads(stopped)["handle"]), identity=machine_api.ProfileIdentity(
            run_id=job.run_id, pipeline_name="digest", task_name="work",
        ), outcome="success",
    )
    assert measured == work.row.model_dump(mode="json", include=set(measured))
    assert (measured["machine_memory_available_min_kib"], measured["machine_memory_total_kib"]) == (
        4000, 16000,
    )
    for reply in (work, serving):
        expected = digest_performance.task_file(job, reply.row.task_name, day)
        proof = machine_evidence.verify_file(private, f"state/{reply.files[0].path}", expected)
        assert proof.row == reply.row
        proof.save_receipt(store, expected)
        stored = machine_evidence.read_receipt(store, expected)
        assert stored is not None and stored.data == proof.data
        assert stored.row == reply.row
        assert reply.row.host_unit_id == host_unit
    assert work.row.elapsed_ms is not None
    assert work.row.work_window == "ready-work"
    assert work.row.worker_cpu_time_ms is None and work.row.worker_rss_peak_kib is None
    assert work.row.process_inventory_coverage == "partial"
    assert work.row.process_measurements is not None
    assert [row.role for row in work.row.process_measurements] == ["digest-worker", "model-server"]
    assert serving.row.elapsed_ms is None and serving.row.model_load_ms is None
    assert serving.row.work_window is None and serving.row.completed_count is None
    assert serving.row.process_measurements is None
    assert (serving.row.prompt_tokens_total, serving.row.prompt_seconds_total) == (139, 2.25)

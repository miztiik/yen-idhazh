"""Does digest publication preserve immutable inputs and stop invalid work?"""

import dataclasses
import hashlib
import json
import shlex
import shutil
import socket
import subprocess
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest
from gardener._garden import an_origin, git, quiet_git, write
from retention._trees import health_row
from support.native_performance import capture_openings
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import assemble, completed_writes, config, ledger, publication, rank
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.article_corpus import (
    ArticleCorpusPart,
    ArticleCorpusRow,
    ArticleCorpusSnapshot,
)
from idhazh.contracts.base import ServerJob, derive_output_digest, derive_url_key
from idhazh.contracts.corpus_handoff import CORPUS_HANDOFF_PATH, CorpusHandoff
from idhazh.contracts.digest_day import DigestDay, DigestRunRef
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.file_envelope import Period, WriterIdentity
from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.item_health import ItemStage, TimeSource
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_manifest import RunManifest, RunRecord, RunStatus
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.selected_articles_file import SELECTED_ARTICLES_VERSION
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.sources import FeedDef, PublisherDef, Sources
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.contracts.taxonomy import LifecycleStatus
from idhazh.contracts.visual import EncodingRole
from idhazh.contracts.visual_data import RENDERER_VERSION, VisualData
from idhazh.contracts.visual_decision import PAYLOAD_SUFFIX, VisualDecision, VisualKind, VisualState
from idhazh.ledger import paths
from idhazh.llm.serving_metrics import serving_measurement
from idhazh.render.write import asset_relpath
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from idhazh.telemetry import machine_api, machine_evidence
from utilities import (
    digest_assemble,
    digest_performance,
    digest_publish,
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
from utilities.publish_to_repo import Status, _optional_candidate, _verify_preparation

from ._harness import projector_files

DATASET = "corpus/test-articles"
MANIFEST = f"{DATASET}/corpus.meta.json"

#: What the planner names its scoring for a selection read from its current file.
RANK_VERSION = f"selected-articles-{SELECTED_ARTICLES_VERSION}"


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
    result = digest_publish.deliver(repo, request)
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
        assert digest_publish.deliver(first, first_request).status is Status.LANDED
    # A separate mandatory file permits both completed digests to coexist.
    original_path, original_write = next(iter(second_request.writes.items()))
    other_path = original_path.replace("digest.json", "run.json")
    write(second / other_path, (second / original_path).read_text(encoding="utf-8"))
    second_request = dataclasses.replace(
        second_request, writes={other_path: original_write}, write_permissions=(other_path,),
    )
    result = digest_publish.deliver(second, second_request)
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
    assert digest_publish.deliver(repo, request).status is Status.LANDED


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

    result = digest_publish.deliver(first, request)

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


def a_repository(root: Path, files: dict[str, str]) -> tuple[Path, str]:
    repo = root / "checkout"
    repo.mkdir()
    git(repo, "init", "--quiet", "-b", "main")
    for name, text in files.items():
        write(repo / name, text)
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "-m", "seed")
    return repo, git(repo, "rev-parse", "HEAD").strip()


def test_preparation_cannot_change_immutable_counts_inside_its_scope() -> None:
    source, fresh = "a" * 40, "b" * 40
    scope = digest_assemble.count_scope("2026-08-21")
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


def test_native_band_inputs_include_both_spans_without_retired_projection_roots() -> None:
    settings = config.load(CONFIG_DIR)
    through = "2026-10-09"
    widest = max(settings.appearance.console.window_presets)
    first = (date.fromisoformat(through) - timedelta(days=2 * widest - 1)).isoformat()
    inputs = digest_assemble.input_paths(date=through, settings=settings)
    day = first.replace("-", "/")
    assert f"frontend/public/digest/{day}/run.json" in inputs
    assert f"state/day-metrics/{day}.json" in inputs
    assert f"frontend/public/digest/{day}/digest.json" not in inputs
    assert not any(
        path.startswith(f"frontend/public/{root}/")
        for path in inputs for root in ("machine", "run-days", "day-metrics")
    )


def test_inputs_include_the_full_seen_and_published_consumer_windows() -> None:
    settings = config.load(CONFIG_DIR)
    settings.app.collect.seen_window_days = 900
    settings.app.collect.published_window_days = 1000
    through = "2026-10-09"
    inputs = digest_assemble.input_paths(date=through, settings=settings)

    for which, window in ((LedgerName.SEEN, 900), (LedgerName.PUBLISHED, 1000)):
        first = (date.fromisoformat(through) - timedelta(days=window)).isoformat()
        expected = (ledger.raw_root(Path("state"), which) / first.replace("-", "/")).as_posix()
        assert expected in inputs, "the reader includes the boundary day"
        excluded = (date.fromisoformat(first) - timedelta(days=1)).isoformat()
        outside = (ledger.raw_root(Path("state"), which) / excluded.replace("-", "/")).as_posix()
        assert outside not in inputs


@pytest.mark.parametrize("raw_only", [False, True], ids=["packed-and-raw", "raw-only"])
def test_unbounded_published_inputs_use_the_declared_start_and_all_index_heads(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, raw_only: bool
) -> None:
    quiet_git(tmp_path, monkeypatch)
    which = LedgerName.PUBLISHED
    gardener = json.loads((CONFIG_DIR / "gardener/config/idhazh_gardener.json").read_text(encoding="utf-8"))
    gardener["first_ledger_year"] = "2023"
    seed = {
        "config/gardener/config/idhazh_gardener.json": json.dumps(gardener),
        "state/raw/published/2023/01/01/older-than-the-index.json": "old raw\n",
        "state/raw/published/2022/01/01/foreign-archive.json": "outside the declared start\n",
    }
    heads: set[str] = set()
    if not raw_only:
        for period, covers in (
            (Period.DAILY, "2024-02-01"),
            (Period.MONTHLY, "2024-03"),
            (Period.YEARLY, "2024"),
        ):
            head = paths.compact_path(Path("state"), which, period, covers).as_posix()
            heads.add(head)
            seed[head] = "head\n"
            index = CompactIndex.from_period_entries(
                ledger=which,
                period=period,
                entries=[CompactEntry(covers=covers, rows=1, bytes=5)],
            )
            seed[paths.compact_index_path(Path("state"), which, period).as_posix()] = index.to_json()
    repo, tip = a_repository(tmp_path, seed)
    settings = config.load(CONFIG_DIR)
    settings.app.collect.published_window_days = -1

    inputs = digest_assemble.resolved_inputs(
        Repository(repo), tip, date="2026-10-09", settings=settings
    )

    assert "state/raw/published/2023/01/01" in inputs
    assert not any(path.startswith("state/raw/published/2022") for path in inputs)
    assert heads <= set(inputs)
    assert "state/raw/published" not in inputs


def test_work_adapter_lands_exact_completed_raw_not_pre_staged_state(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    retry = {
        "deadline_seconds": {"default": 300},
        "base_step_seconds": 0.001,
        "ceiling_seconds": 0.001,
        "ceiling_after": 1,
    }
    origin, repo = an_origin(
        tmp_path, {"seed": "seed\n", "config/push-retry.json": json.dumps(retry) + "\n"}
    )
    source = git(repo, "rev-parse", "HEAD").strip()
    identity = WriterIdentity(
        run_id="2026-10-09-123",
        attempt=1,
        job=ServerJob.WORK,
        shard=0,
        producer="utilities.digest_publish",
        git_sha=source,
    )
    with completed_writes.collect() as evidence:
        ledger.persist(
            repo / "state",
            [health_row(day="2026-10-09", run=123, number=1, stage=ItemStage.PUBLISH)],
            ledger=LedgerName.ITEM_HEALTH,
            covers="2026-10-09",
            identity=identity,
        )
    publication_evidence.save(repo, identity, "record", evidence)
    write(repo / "state/foreign-staged.json", "foreign staged bytes\n")
    git(repo, "add", "state/foreign-staged.json")
    index = (repo / ".git/index").read_bytes()
    result = digest_publish.land(repo=repo, identity=identity, date="2026-10-09")
    assert result.status is Status.LANDED, result
    assert git(repo, "rev-parse", "HEAD").strip() == source
    assert (repo / ".git/index").read_bytes() == index
    remote = Repository(origin, git_dir=origin)
    assert remote.entry("main", "state/foreign-staged.json") is None
    for target in evidence:
        entry = remote.entry("main", target.relative_to(repo).as_posix())
        assert entry is not None and entry.mode == "100644"
        assert remote.blob(entry.oid) == target.read_bytes()


def test_native_digest_work_and_serving_land_together_without_widening_authority(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    monkeypatch.setenv("GITHUB_JOB", "work")
    monkeypatch.setenv("GITHUB_RUN_ATTEMPT", "2")
    monkeypatch.delenv(machine_api.ORIGIN_ENV, raising=False)
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    origin, repo = an_origin(tmp_path, {
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
    })
    monkeypatch.setattr(config, "REPO_ROOT", repo)
    source = git(repo, "rev-parse", "HEAD").strip()
    day = "2026-11-26"
    job = WriterIdentity(
        run_id=f"{day}-123", attempt=2, job=ServerJob.WORK, shard=3,
        producer="utilities.digest_publish", git_sha=source,
    )
    state = repo / "state"
    private = tmp_path / "native"
    scope = ["--date", day, "--execution", "123", "--commit", source, "--shard", str(job.shard)]
    assert digest_publish.run(["fingerprint", *scope]) == 0
    assert "no listener" in caplog.text
    assert not ledger.raw_root(state, LedgerName.HOST_FINGERPRINT).exists()
    host = digest_performance.opening_file(job, day)
    (unscoped_opening,) = capture_openings(((tmp_path / "unscoped-host", host),))
    with completed_writes.collect() as unscoped:
        unscoped_opening.place(repo)
    publication_evidence.save(repo, job, "fingerprint", unscoped)
    assert digest_performance.read_opening(repo, job, day) is None
    store = digest_performance.bundle(repo, job)
    (opening,) = capture_openings(((store, host),))
    caplog.clear()
    assert digest_publish.run(["fingerprint", *scope]) == 0
    assert "no listener" not in caplog.text, "the same job must not try to capture twice"
    assert isinstance(opening.row, HostHardwareRow)
    assert (opening.row.job, opening.row.pipeline_name, opening.row.task_name, opening.row.shard) == (
        "work", "digest", "work", job.shard,
    )
    opening.place(private)
    host_unit, host_path = str(opening.envelope.unit_id), opening.path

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

    serve_path = "state/" + serving.files[0].path
    landed = store / serve_path
    original = landed.read_bytes()
    landed.write_bytes(original + b"byte changed")
    with pytest.raises(IntegrityError, match="completed write bytes changed"):
        digest_publish.request_for(repo=repo, identity=job, date=day)
    landed.write_bytes(original)
    serve_receipt = store / digest_performance.task_file(job, "serve-summarizer", day).receipt
    exact_receipt = serve_receipt.read_bytes()
    receipt = json.loads(exact_receipt)
    receipt["identity"]["git_sha"] = "f" * 40
    serve_receipt.write_text(json.dumps(receipt), encoding="utf-8")
    with pytest.raises(IntegrityError, match="exact writer"):
        digest_publish.request_for(repo=repo, identity=job, date=day)

    foreign = next(iter(unscoped))
    receipt = json.loads(exact_receipt)
    receipt["writes"] = {
        foreign.relative_to(repo).as_posix(): hashlib.sha256(foreign.read_bytes()).hexdigest(),
    }
    serve_receipt.write_text(json.dumps(receipt), encoding="utf-8")
    with pytest.raises(IntegrityError, match="outside its admitted raw day"):
        digest_publish.request_for(repo=repo, identity=job, date=day)
    serve_receipt.write_bytes(exact_receipt)
    host_receipt = store / host.receipt
    recorded_host = host_receipt.read_bytes()
    host_receipt.unlink()
    with pytest.raises(IntegrityError, match="lacks verified opening evidence"):
        digest_publish.request_for(repo=repo, identity=job, date=day)
    host_receipt.write_bytes(recorded_host)

    result = digest_publish.land(repo=repo, identity=job, date=day)
    assert result.status is Status.LANDED, result
    remote = Repository(origin, git_dir=origin)
    published_host = remote.entry("main", host_path)
    assert published_host is not None
    assert remote.blob(published_host.oid) == opening.data
    assert remote.entry("main", foreign.relative_to(repo).as_posix()) is None
    for reply in (work, serving):
        native = reply.files[0].path
        entry = remote.entry("main", "state/" + native)
        assert entry is not None and entry.mode == "100644"
        published = remote.blob(entry.oid)
        assert published == (private / "state" / native).read_bytes()
        readback = tmp_path / (reply.row.task_name + ".parquet")
        readback.write_bytes(published)
        (stored,) = ledger.load_stored([readback], model=TaskPerformanceRow)
        assert stored.row == reply.row
        assert stored.identity.attempt == job.attempt
        assert stored.row.host_unit_id == host_unit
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


def test_an_opening_only_assemble_can_publish_without_the_planners_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, repo = an_origin(tmp_path, {
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
    })
    job = WriterIdentity(
        run_id="2026-11-26-123", attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="utilities.digest_publish", git_sha=git(repo, "rev-parse", "HEAD").strip(),
    )
    day = "2026-11-26"
    (opening,) = capture_openings((
        (digest_performance.bundle(repo, job), digest_performance.opening_file(job, day)),
    ))

    result = digest_publish.land(repo=repo, identity=job, date=day)

    assert result.status is Status.LANDED
    remote = Repository(origin, git_dir=origin)
    committed = remote.entry("main", opening.path)
    assert committed is not None and remote.blob(committed.oid) == opening.data


def save_chart_worker_output(
    items: Path, title: str, *, date: str, at: str
) -> tuple[PlannedItem, VisualDecision]:
    url = f"https://example.test/{title.lower().replace(' ', '-')}"
    url_key = derive_url_key(url)
    item_id = f"article-{url_key[:16]}"
    identity = {
        "item_id": item_id, "url_key": url_key, "canonical_url": url,
        "source_id": "example", "tier": 1, "rank_score": 1.0,
    }
    article = Article.model_validate(
        identity | {
            "version": Article.schema_version(), "text": "The plant generated 10 MW.",
            "status": ArticleStatus.OK, "fetched_at": at, "section_id": "energy", "tags": [],
            "extractor_version": "test", "sanitizer_version": "test",
        }
    )
    summary = Summary(
        version=Summary.schema_version(), item_id=item_id, url_key=url_key, title=title,
        summary=article.text, output_digest=derive_output_digest(article.text, title=title),
        model_id="test-model", generated_at=at, status=SummaryStatus.OK,
    )
    mark = {"unit": None, "source_text": None, "derived": None}
    chart = VisualData.model_validate({
        "version": VisualData.schema_version(), "item_id": item_id, "type": "bar",
        "renderer_version": RENDERER_VERSION, "declared_whole": None,
        "declared_whole_element_id": None, "title": title, "caption": None,
        "emphasized_mark_id": "m2",
        "marks": [
            mark | {"mark_id": "m1", "text": "Plant", "value": None, "element_id": "entity-4-9"},
            mark | {"mark_id": "m2", "text": None, "value": "10", "element_id": "quantity-20-25"},
        ],
        "encoding": {role.value: [] for role in EncodingRole}
        | {"category": ["m1"], "quantity": ["m2"]},
    })
    decision = VisualDecision(
        version=VisualDecision.schema_version(), item_id=item_id, url_key=url_key,
        kind=VisualKind.CHART, visual_state=VisualState.RENDERED, spec=chart.to_json(),
        data_path=asset_relpath(date, item_id), model_id=summary.model_id, decided_at=at,
    )
    write(items / f"{item_id}.article.json", article.to_json())
    write(items / f"{item_id}.summary.json", summary.to_json())
    write(items / f"{item_id}{PAYLOAD_SUFFIX}", decision.to_json())
    return PlannedItem.model_validate(identity), decision


def land_earlier_run(
    rival: Path, earlier: DigestRunFragment, settings: config.Settings,
    *, files: dict[str, str] | None = None,
) -> None:
    """Push what an earlier run of the day leaves on main from `rival`'s checkout.

    The run's block, the day made of it, the manifest and the inventory entries that name
    them, so a candidate meets a base edition as whole as a published one. `files` are further
    public files the run published, by their path under `frontend/public/`.
    """
    public = rival / "frontend" / "public"
    day = assemble.assemble_day(
        [earlier], taxonomy=settings.taxonomy,
        retention_window_months=settings.app.retention.image_months,
    )
    folder = f"digest/{earlier.date.replace('-', '/')}"
    write(public / folder / "digest.json", day.to_json())
    write(
        assemble.fragment_path(rival / "state", date=earlier.date, run_id=earlier.run_id),
        earlier.to_json(),
    )
    for name, text in (files or {}).items():
        write(public / name, text)
    record = RunRecord(
        run_id=earlier.run_id, n=1, started_at=earlier.completed_at,
        completed_at=earlier.completed_at, status=RunStatus.COMPLETED,
        commit_sha=git(rival, "rev-parse", "HEAD").strip(), runner="fixture", shards=1,
        items_planned=earlier.items_planned, items_succeeded=len(earlier.items),
        items_failed=earlier.items_planned - len(earlier.items), rank_version=RANK_VERSION,
        site_bytes=0, site_files=0,
    )
    manifest = RunManifest(version=RunManifest.schema_version(), date=earlier.date, runs=[record])
    write(public / folder / "run.json", manifest.to_json())
    publication.record_day(public, day)
    publication.record_files(public, paths=[f"{folder}/run.json"])
    git(rival, "add", "frontend", "state")
    git(rival, "commit", "--quiet", "-m", "publish earlier run")
    git(rival, "push", "--quiet", "origin", "main")


def test_fresh_main_rebuild_publishes_only_charts_the_day_names(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, repo = an_origin(tmp_path, {
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
        "frontend/public/publication.json": PublicationInventory(
            version=PublicationInventory.schema_version(), dates=[]
        ).to_json(),
        **projector_files(),
    })
    settings = config.load(CONFIG_DIR)
    monkeypatch.setattr(config, "REPO_ROOT", repo)
    monkeypatch.setattr(common, "STATE_ROOT", repo / "state")
    monkeypatch.setattr(common, "PUBLIC_ROOT", repo / "frontend" / "public" / "digest")
    monkeypatch.setattr(common, "VAR_ROOT", repo / "backend" / "var" / "run")
    covers = "2026-10-09"
    generated_at = f"{covers}T03:00:00Z"
    items = common.VAR_ROOT / covers / "items"
    duplicate, unused = save_chart_worker_output(
        items, "Earlier chartless story", date=covers, at=generated_at
    )
    retained, drawn = save_chart_worker_output(
        items, "Earlier charted story", date=covers, at=generated_at
    )
    added, incoming = save_chart_worker_output(items, "New story", date=covers, at=generated_at)
    run = RunPlan(
        date=covers, run_id=f"{covers}-2", generated_at=generated_at, rank_version=RANK_VERSION,
        shards=1, items=[duplicate, retained, added],
    )
    identity = WriterIdentity(
        run_id=run.run_id, attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="idhazh.stages.assemble", git_sha=git(repo, "rev-parse", "HEAD").strip(),
    )
    with completed_writes.collect() as evidence:
        initial = stage_assemble(run, settings=settings, commit_sha=identity.git_sha, writer_identity=identity)
    publication_evidence.save(repo, identity, "assemble", evidence)
    assert unused.data_path is not None and drawn.data_path is not None and incoming.data_path is not None
    assert drawn.spec is not None and incoming.spec is not None
    assert (common.PUBLIC_ROOT.parent / unused.data_path) in evidence

    rival = tmp_path / "rival"
    git(tmp_path, "clone", "--quiet", str(origin), str(rival))
    by_id = {item.item_id: item for item in initial.items}
    earlier = DigestRunFragment(
        version=DigestRunFragment.schema_version(), date=covers, run_id=f"{covers}-1",
        completed_at=f"{covers}T02:00:00Z", items_planned=2,
        items=[by_id[duplicate.item_id].model_copy(update={"visual": None}), by_id[retained.item_id]],
    )
    saved_chart = VisualData.from_json(drawn.spec).model_copy(update={"title": "Published chart"}).to_json()
    land_earlier_run(rival, earlier, settings, files={drawn.data_path: saved_chart})
    digest_path = f"digest/{covers.replace('-', '/')}/digest.json"

    result = digest_publish.land(repo=repo, identity=identity, date=covers, plan=run)
    assert result.status is Status.LANDED and result.prepared, result
    remote = Repository(origin, git_dir=origin)

    def committed(path: str) -> bytes:
        entry = remote.entry("main", f"frontend/public/{path}")
        assert entry is not None, path
        return remote.blob(entry.oid)

    digest = DigestDay.model_validate_json(committed(digest_path))
    assert digest.runs[-1].n == 2
    assert next(item for item in digest.items if item.item_id == duplicate.item_id).visual is None
    assert remote.entry("main", f"frontend/public/{unused.data_path}") is None
    inventory = PublicationInventory.model_validate_json(committed("publication.json"))
    names = {entry.path for entry in inventory.entries}
    assert unused.data_path not in names
    assert {drawn.data_path, incoming.data_path} <= names
    assert committed(drawn.data_path) == saved_chart.encode()
    assert committed(incoming.data_path) == incoming.spec.encode()


def test_top_stories_rebase_replaces_stale_draft_and_refuses_mismatched_digest_hash(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, repo = an_origin(
        tmp_path,
        {
            "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(
                encoding="utf-8"
            ),
            "frontend/public/publication.json": PublicationInventory(
                version=PublicationInventory.schema_version(), dates=[]
            ).to_json(),
            **projector_files(),
        },
    )
    settings = config.load(CONFIG_DIR)
    monkeypatch.setattr(config, "REPO_ROOT", repo)
    monkeypatch.setattr(common, "STATE_ROOT", repo / "state")
    monkeypatch.setattr(common, "PUBLIC_ROOT", repo / "frontend" / "public" / "digest")
    monkeypatch.setattr(common, "VAR_ROOT", repo / "backend" / "var" / "run")

    covers = "2026-12-05"
    generated_at = f"{covers}T12:00:00Z"
    items_dir = common.VAR_ROOT / covers / "items"
    stories = (
        ("ai", "Nvidia opens regional compute cluster"),
        ("world", "Parliament signs energy resilience pact"),
        ("energy", "Grid operator expands battery fleet"),
    )
    planned: list[PlannedItem] = []
    for idx, (section, title) in enumerate(stories, start=1):
        url = f"https://example.test/{section}-lead-{idx}"
        url_key = derive_url_key(url)
        item_id = f"article-{url_key[:16]}"
        text = (
            f"{title}. Regulators published the binding schedule and funding totals "
            "for every participating utility across the grid."
        )
        article_obj = Article(
            version=Article.schema_version(),
            item_id=item_id,
            url_key=url_key,
            canonical_url=url,
            source_id=f"feed-{section}",
            tier=1,
            section_id=section,
            tags=[],
            title=title,
            rank_score=1.8 - idx * 0.1,
            published_at=f"{covers}T10:00:00Z",
            fetched_at=generated_at,
            text=text,
            status=ArticleStatus.OK,
            extractor_version="test",
            sanitizer_version="test",
        )
        summary_obj = Summary(
            version=Summary.schema_version(),
            item_id=item_id,
            url_key=url_key,
            title=title,
            summary=text,
            output_digest=derive_output_digest(text, title=title),
            model_id="test-model",
            generated_at=generated_at,
            status=SummaryStatus.OK,
        )
        write(items_dir / f"{item_id}.article.json", article_obj.to_json())
        write(items_dir / f"{item_id}.summary.json", summary_obj.to_json())
        planned.append(
            PlannedItem(
                item_id=item_id,
                url_key=url_key,
                canonical_url=url,
                source_id=f"feed-{section}",
                tier=1,
                rank_score=1.8 - idx * 0.1,
                published_at=f"{covers}T10:00:00Z",
                time_source=TimeSource.FEED,
            )
        )
    run = RunPlan(
        date=covers,
        run_id=f"{covers}-2",
        generated_at=generated_at,
        rank_version=RANK_VERSION,
        shards=1,
        items=planned,
    )

    from idhazh.contracts.digest_day import DigestLead
    from idhazh.contracts.top_stories_selection import (
        TOP_STORIES_ALGORITHM,
        TOP_STORIES_CONTRACT_VERSION,
        SelectedTopStory,
        TopStoriesSelectionResult,
        TopStoriesStats,
    )
    from idhazh.stages.assemble import (
        PreparedStoryDay,
        ProjectedStoryFields,
        SettledStoryClusterState,
        StoryDayContext,
    )

    class _LeadPreparer:
        window_hours = 36.0
        recipe_sha256 = "b" * 64

        def prepare_story_day(self, **kwargs: object) -> PreparedStoryDay:
            items = list(kwargs["items"])  # type: ignore[call-overload]
            chosen = items[:3]
            selected = [
                SelectedTopStory(
                    position=pos,
                    item_id=entry.item_id,
                    reason="Selected by deterministic lead preparer.",
                    reason_kind="desk-fallback",
                    section_id=entry.section_id,
                    source_id=entry.source_id,
                    score=round(2.0 - pos * 0.1, 4),
                    rank_score=entry.rank_score,
                    rank_term=entry.rank_score or 1.0,
                    shared_subject_term=0.0,
                    multi_outlet_term=0.0,
                    also_covered_by=entry.also_covered_by,
                    faithful_outlets_today=1,
                    age_hours=2.0,
                    freshness=1.0,
                    from_yesterday=False,
                    from_desk_fallback=True,
                    cluster_anchor_item_id=entry.item_id,
                    primary_subject_id=None,
                    matched_subjects=[],
                )
                for pos, entry in enumerate(chosen, start=1)
            ]
            omitted_block = len(items) - len(selected)
            selection = TopStoriesSelectionResult(
                version=TOP_STORIES_CONTRACT_VERSION,
                algorithm=TOP_STORIES_ALGORITHM,
                algorithm_version=TOP_STORIES_CONTRACT_VERSION,
                date=str(kwargs["date"]),
                leads=selected,
                omitted=[],
                stats=TopStoriesStats(
                    items_in=len(items),
                    eligible_items=len(items),
                    candidate_count=len(items),
                    selected_count=len(selected),
                    real_reason_count=0,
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
                    omitted_block_full=omitted_block,
                    cutoff_score=selected[-1].score if selected else None,
                    best_uncapped_omitted_score=1.5 if omitted_block > 0 else None,
                    capped_above_cutoff_count=0,
                    best_capped_score=None,
                ),
            )
            return PreparedStoryDay(
                same_story_floor_applied=0.85,
                projected_items={
                    entry.item_id: ProjectedStoryFields(
                        item_id=entry.item_id,
                        same_story_as=None,
                        also_covered_by=0,
                        also_ran_earlier=(),
                    )
                    for entry in items
                },
                leads=tuple(
                    DigestLead(item_id=lead.item_id, reason=lead.reason) for lead in selected
                ),
                candidate_cluster_state=None,
                top_stories_observations=selection,
            )

        def record_story_clusters(
            self,
            *,
            state: Path,
            digest_json: str,
            settled: SettledStoryClusterState,
            identity: WriterIdentity,
            reuse_draft: bool,
            deadline: float | None,
        ) -> Path | None:
            del state, digest_json, settled, identity, reuse_draft, deadline
            return None

    preparer = _LeadPreparer()
    base_dir = repo / "backend" / "var" / "lead-base"
    base_dir.mkdir(parents=True, exist_ok=True)
    identity = WriterIdentity(
        run_id=run.run_id,
        attempt=1,
        job=ServerJob.ASSEMBLE,
        shard=0,
        producer="idhazh.stages.assemble",
        git_sha=git(repo, "rev-parse", "HEAD").strip(),
    )
    with completed_writes.collect() as evidence:
        initial = stage_assemble(
            run,
            settings=settings,
            commit_sha=identity.git_sha,
            writer_identity=identity,
            clustering=StoryDayContext(
                preparer=preparer,
                accepted_base=identity.git_sha,
                base_dir=base_dir,
                now=datetime.fromisoformat(f"{covers}T12:00:00+00:00"),
                publish=False,
            ),
        )
    publication_evidence.save(repo, identity, "assemble", evidence)

    scope = digest_assemble.top_stories_scope(covers)
    (draft,) = [path for path in evidence if path.parent == repo / scope]
    draft_rel = draft.relative_to(repo).as_posix()
    run_scope = digest_assemble.selection_run_scope(covers)
    (run_draft,) = [path for path in evidence if path.parent == repo / run_scope]
    run_draft_rel = run_draft.relative_to(repo).as_posix()
    digest_rel = f"frontend/public/digest/{covers.replace('-', '/')}/digest.json"
    bad_hashes = {
        draft_rel: evidence[draft],
        digest_rel: "0" * 64,
    }
    with pytest.raises(IntegrityError, match="does not name this digest candidate"):
        digest_assemble.top_stories_candidate(repo, covers, identity, bad_hashes)
    bad_run_hashes = {
        run_draft_rel: evidence[run_draft],
        digest_rel: "0" * 64,
    }
    with pytest.raises(IntegrityError, match="does not name this digest candidate"):
        digest_assemble.selection_run_candidate(repo, covers, identity, bad_run_hashes)

    # Rival earlier run lands on main before this assemble publishes, forcing a fresh-main rebuild.
    rival = tmp_path / "rival"
    git(tmp_path, "clone", "--quiet", str(origin), str(rival))
    earlier = DigestRunFragment(
        version=DigestRunFragment.schema_version(),
        date=covers,
        run_id=f"{covers}-1",
        completed_at=f"{covers}T02:00:00Z",
        items_planned=1,
        items=[initial.items[0]],
    )
    land_earlier_run(rival, earlier, settings)

    result = digest_publish.land(
        repo=repo, identity=identity, date=covers, plan=run, story_service=preparer
    )
    assert result.status is Status.LANDED and result.prepared, result

    remote = Repository(origin, git_dir=origin)
    committed_digest_entry = remote.entry("main", digest_rel)
    assert committed_digest_entry is not None
    committed_digest_bytes = remote.blob(committed_digest_entry.oid)
    rebuilt_day = DigestDay.model_validate_json(committed_digest_bytes)
    assert remote.entry("main", draft_rel) is None
    assert result.base is not None
    (observation_path,) = git(
        origin, "diff", "--name-only", result.base, "main", "--", scope
    ).splitlines()
    observation_entry = remote.entry("main", observation_path)
    assert observation_entry is not None
    observation_file = tmp_path / "accepted-top-stories.parquet"
    observation_file.write_bytes(remote.blob(observation_entry.oid))
    rows = ledger.load([observation_file], model=SelectedTopStoryRow)
    assert len(rows) == len(rebuilt_day.leads) == 3
    assert [row.position for row in rows] == [1, 2, 3]
    assert [row.item_id for row in rows] == [lead.item_id for lead in rebuilt_day.leads]
    expected_sha = hashlib.sha256(committed_digest_bytes).hexdigest()
    assert all(
        row.digest_sha256 == expected_sha
        and row.digest_revision == rebuilt_day.runs[-1].n == 2
        and row.run_id == identity.run_id
        and row.leads_selected == 3
        and row.rank_term is not None
        and row.age_hours is not None
        for row in rows
    )

    assert remote.entry("main", run_draft_rel) is None
    (run_obs_path,) = git(
        origin, "diff", "--name-only", result.base, "main", "--", run_scope
    ).splitlines()
    run_obs_entry = remote.entry("main", run_obs_path)
    assert run_obs_entry is not None
    run_obs_file = tmp_path / "accepted-selection-run.parquet"
    run_obs_file.write_bytes(remote.blob(run_obs_entry.oid))
    (run_row,) = ledger.load([run_obs_file], model=SelectionRunRow)
    assert run_row.date == covers
    assert run_row.run_id == identity.run_id
    assert run_row.digest_sha256 == expected_sha
    assert run_row.digest_revision == rebuilt_day.runs[-1].n == 2
    assert run_row.selection_mode == "api"
    assert run_row.selected_count == 3
    assert run_row.under_leading_min is False

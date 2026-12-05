"""Does digest publication preserve immutable inputs and stop invalid work?"""

import dataclasses
import hashlib
import json
import shutil
import subprocess
from datetime import date, timedelta
from pathlib import Path
from uuid import UUID

import pytest
from gardener._garden import an_origin, git, quiet_git, write
from retention._trees import health_row
from support.native_performance import capture_openings
from support.paths import CONFIG_DIR, REPO_ROOT

from idhazh import assemble, completed_writes, config, ledger, publication, rank
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import ServerJob, derive_output_digest, derive_url_key
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.file_envelope import Period, WriterIdentity
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.item_health import ItemStage, TimeSource
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.story_grouping_row import StoryGroupingRow
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.contracts.visual import EncodingRole
from idhazh.contracts.visual_data import RENDERER_VERSION, VisualData
from idhazh.contracts.visual_decision import PAYLOAD_SUFFIX, VisualDecision, VisualKind, VisualState
from idhazh.ledger import paths
from idhazh.llm.serving_metrics import serving_measurement
from idhazh.render.write import asset_relpath
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from idhazh.telemetry import machine_api, machine_evidence
from idhazh.telemetry.publish import story_grouping
from utilities import digest_assemble, digest_performance, digest_publish, publication_evidence
from utilities.publication_git import Repository
from utilities.publication_request import IntegrityError, PublicationRequest, Write
from utilities.publish_to_repo import Status, _verify_preparation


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
    assert measured == work.row.model_dump(include=set(measured))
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
    assert serving.row.elapsed_ms is None and serving.row.model_load_ms is None
    assert (serving.row.server_prompt_tokens, serving.row.server_prompt_seconds) == (139, 2.25)


def test_an_opening_only_assemble_can_publish_without_a_digest_plan(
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
    assert not ledger.raw_root(repo / "state", LedgerName.DIGEST_RUN_PLAN).exists()


def save_chart_worker_output(
    plan: RunPlan, items: Path, title: str
) -> tuple[PlannedItem, VisualDecision]:
    url = f"https://example.test/{title.lower().replace(' ', '-')}"
    url_key = derive_url_key(url)
    vertical = "energy"
    item_id = rank.item_id(vertical, url_key)
    identity = {
        "item_id": item_id, "url_key": url_key, "source_url": url, "canonical_url": url,
        "source_id": "example", "tier": 1, "vertical": vertical, "rank_score": 1.0,
    }
    article = Article.model_validate(
        identity | {
            "version": Article.schema_version(), "text": "The plant generated 10 MW.",
            "status": ArticleStatus.OK, "fetched_at": plan.generated_at,
            "extractor_version": "test", "sanitizer_version": "test",
        }
    )
    summary = Summary(
        version=Summary.schema_version(), item_id=item_id, url_key=url_key, title=title,
        summary=article.text, output_digest=derive_output_digest(article.text, title=title),
        model_id="test-model", generated_at=plan.generated_at, status=SummaryStatus.OK,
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
        data_path=asset_relpath(plan.date, item_id), model_id=summary.model_id,
        decided_at=plan.generated_at,
    )
    write(items / f"{item_id}.article.json", article.to_json())
    write(items / f"{item_id}.summary.json", summary.to_json())
    write(items / f"{item_id}{PAYLOAD_SUFFIX}", decision.to_json())
    return PlannedItem.model_validate(identity), decision


def test_fresh_main_rebuild_publishes_only_charts_the_day_names(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, repo = an_origin(tmp_path, {
        "config/push-retry.json": (CONFIG_DIR / "push-retry.json").read_text(encoding="utf-8"),
        "frontend/public/publication.json": PublicationInventory(
            version=PublicationInventory.schema_version(), dates=[]
        ).to_json(),
    })
    settings = config.load(CONFIG_DIR)
    monkeypatch.setattr(config, "REPO_ROOT", repo)
    monkeypatch.setattr(common, "STATE_ROOT", repo / "state")
    monkeypatch.setattr(common, "PUBLIC_ROOT", repo / "frontend" / "public" / "digest")
    monkeypatch.setattr(common, "VAR_ROOT", repo / "backend" / "var" / "run")
    covers = "2026-10-09"
    run = RunPlan(
        version=RunPlan.schema_version(), date=covers, run_id=f"{covers}-2",
        generated_at=f"{covers}T03:00:00Z", shards=1,
    )
    items = common.VAR_ROOT / covers / "items"
    duplicate, unused = save_chart_worker_output(run, items, "Earlier chartless story")
    retained, drawn = save_chart_worker_output(run, items, "Earlier charted story")
    added, incoming = save_chart_worker_output(run, items, "New story")
    run.items = [duplicate, retained, added]
    identity = WriterIdentity(
        run_id=run.run_id, attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="idhazh.stages.assemble", git_sha=git(repo, "rev-parse", "HEAD").strip(),
    )
    with completed_writes.collect() as evidence:
        initial = stage_assemble(run, settings=settings, commit_sha=identity.git_sha, writer_identity=identity)
    publication_evidence.save(repo, identity, "assemble", evidence)
    scope = digest_assemble.grouping_scope(covers)
    (draft,) = [path for path in evidence if path.parent == repo / scope]
    assert unused.data_path is not None and drawn.data_path is not None and incoming.data_path is not None
    assert drawn.spec is not None and incoming.spec is not None
    assert (common.PUBLIC_ROOT.parent / unused.data_path) in evidence

    rival = tmp_path / "rival"
    git(tmp_path, "clone", "--quiet", str(origin), str(rival))
    by_id = {item.item_id: item for item in initial.items}
    earlier = DigestRunFragment(
        version=DigestRunFragment.schema_version(), date=covers, run_id=f"{covers}-1",
        completed_at=f"{covers}T02:00:00Z", items_planned=2, verticals=[],
        items=[by_id[duplicate.item_id].model_copy(update={"visual": None}), by_id[retained.item_id]],
    )
    public = rival / "frontend" / "public"
    prior_day = assemble.assemble_day(
        [earlier], taxonomy=settings.taxonomy, retention_window_months=settings.app.retention.image_months
    )
    digest_path = f"digest/{covers.replace('-', '/')}/digest.json"
    write(public / digest_path, prior_day.to_json())
    story_grouping.record(
        rival / "state", prior_day, prior_day.to_json(),
        grouping=settings.app.assemble, encoder=settings.app.assist, title_vector_status="empty",
        identity=identity.model_copy(update={"run_id": earlier.run_id}),
    )
    write(assemble.fragment_path(rival / "state", date=covers, run_id=earlier.run_id), earlier.to_json())
    saved_chart = VisualData.from_json(drawn.spec).model_copy(update={"title": "Published chart"}).to_json()
    write(public / drawn.data_path, saved_chart)
    publication.record_day(public, prior_day)
    git(rival, "add", "frontend", "state")
    git(rival, "commit", "--quiet", "-m", "publish earlier run")
    git(rival, "push", "--quiet", "origin", "main")

    result = digest_publish.land(repo=repo, identity=identity, date=covers, source_plan=run)
    assert result.status is Status.LANDED and result.prepared, result
    remote = Repository(origin, git_dir=origin)

    def committed(path: str) -> bytes:
        entry = remote.entry("main", f"frontend/public/{path}")
        assert entry is not None, path
        return remote.blob(entry.oid)

    digest = DigestDay.model_validate_json(committed(digest_path))
    assert remote.entry("main", draft.relative_to(repo).as_posix()) is None
    assert result.base is not None
    (observation_path,) = git(
        origin, "diff", "--name-only", result.base, "main", "--", scope
    ).splitlines()
    observation_entry = remote.entry("main", observation_path)
    assert observation_entry is not None
    observation_file = tmp_path / "accepted-observation.parquet"
    observation_file.write_bytes(remote.blob(observation_entry.oid))
    (observation,) = ledger.load([observation_file], model=StoryGroupingRow)
    assert observation.digest_sha256 == hashlib.sha256(committed(digest_path)).hexdigest()
    assert observation.observation_revision == observation.digest_revision == digest.runs[-1].n == 2
    assert observation.items_folded == sum(item.same_story_as is not None for item in digest.items)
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
        },
    )
    settings = config.load(CONFIG_DIR)
    monkeypatch.setattr(config, "REPO_ROOT", repo)
    monkeypatch.setattr(common, "STATE_ROOT", repo / "state")
    monkeypatch.setattr(common, "PUBLIC_ROOT", repo / "frontend" / "public" / "digest")
    monkeypatch.setattr(common, "VAR_ROOT", repo / "backend" / "var" / "run")

    covers = "2026-12-05"
    run = RunPlan(
        version=RunPlan.schema_version(),
        date=covers,
        run_id=f"{covers}-2",
        generated_at=f"{covers}T12:00:00Z",
        shards=1,
    )
    items_dir = common.VAR_ROOT / covers / "items"
    stories = (
        ("ai", "Nvidia opens regional compute cluster"),
        ("world", "Parliament signs energy resilience pact"),
        ("energy", "Grid operator expands battery fleet"),
    )
    planned: list[PlannedItem] = []
    for idx, (vertical, title) in enumerate(stories, start=1):
        url = f"https://example.test/{vertical}-lead-{idx}"
        url_key = derive_url_key(url)
        item_id = rank.item_id(vertical, url_key)
        text = (
            f"{title}. Regulators published the binding schedule and funding totals "
            "for every participating utility across the grid."
        )
        article_obj = Article(
            version=Article.schema_version(),
            item_id=item_id,
            url_key=url_key,
            source_url=url,
            canonical_url=url,
            source_id=f"feed-{vertical}",
            tier=1,
            vertical=vertical,
            title=title,
            rank_score=1.8 - idx * 0.1,
            published_at=f"{covers}T10:00:00Z",
            fetched_at=run.generated_at,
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
            generated_at=run.generated_at,
            status=SummaryStatus.OK,
        )
        write(items_dir / f"{item_id}.article.json", article_obj.to_json())
        write(items_dir / f"{item_id}.summary.json", summary_obj.to_json())
        planned.append(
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
                published_at=f"{covers}T10:00:00Z",
                time_source=TimeSource.FEED,
            )
        )
    run.items = planned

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
            run, settings=settings, commit_sha=identity.git_sha, writer_identity=identity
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
        verticals=[],
        items=[initial.items[0]],
    )
    public = rival / "frontend" / "public"
    prior_day = assemble.assemble_day(
        [earlier],
        taxonomy=settings.taxonomy,
        retention_window_months=settings.app.retention.image_months,
    )
    digest_subpath = f"digest/{covers.replace('-', '/')}/digest.json"
    write(public / digest_subpath, prior_day.to_json())
    write(
        assemble.fragment_path(rival / "state", date=covers, run_id=earlier.run_id),
        earlier.to_json(),
    )
    publication.record_day(public, prior_day)
    git(rival, "add", "frontend", "state")
    git(rival, "commit", "--quiet", "-m", "publish earlier run")
    git(rival, "push", "--quiet", "origin", "main")

    result = digest_publish.land(repo=repo, identity=identity, date=covers, source_plan=run)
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

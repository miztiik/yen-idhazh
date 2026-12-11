"""What does a failing scorer or a dead model server cost - the item, or the run?"""

from __future__ import annotations

import hashlib
import json
import subprocess
from dataclasses import replace
from pathlib import Path

import pytest
from pytest import MonkeyPatch
from support.paths import CONFIG_DIR, REPO_ROOT, read_text
from support.server import RecordedEndpoint

from idhazh import assemble, cli, completed_writes, config, ledger, rank
from idhazh.contracts.article import Article
from idhazh.contracts.base import ServerJob, derive_output_digest
from idhazh.contracts.digest_day import DigestDay, DigestRunRef
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.eval_row import BandReason, ConfidenceBand, EvalRow
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.item_health import FailureCode
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_manifest import RunManifest
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.evals import metrics
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from idhazh.stages.plan import plan_writer
from idhazh.stages.work import read_prepared_selection, stage_work
from utilities import replay_article_calls
from utilities.digest_recovery_inputs import select_plan

from ._builders import (
    SilentCompletionEndpoint,
    a_server_that_refuses_every_completion,
    article,
    captured_article_fetch,
    declining_wind_replies,
    isolate_ledgers,
    plan,
    row,
    summary,
    with_an_analysis_service,
)

_PRODUCE_MEMBER = """
import { recordedPlan } from './services/feed-ingest-plan/test/plan-recordings.ts';
import { source } from './services/feed-ingest-plan/test/harvest-recordings.ts';
import { createPlanTestServer } from './services/feed-ingest-plan/test/plan-test-server.ts';
import { requestPlannerHttp } from './services/feed-ingest-plan/scripts/feed-ingest-plan-http-client.ts';
import { PLANNER_API_PREFIX } from './packages/common-contracts/src/index.ts';
import { join } from 'node:path';
const { member, empty, feed_id } = await Bun.stdin.json();
const f = await recordedPlan([source({ id: feed_id, ...(empty ? {url: "https://news.example/empty.xml"} : {}) })]);
const listener = createPlanTestServer(f.inputs, f.runtime);
try {
  const result = await requestPlannerHttp(listener.origin + PLANNER_API_PREFIX, f.inputs,
    { article_limit: 1, persist_article_text: true }, f.directory);
  if (result.http_status !== 200 || !result.summary.planning_complete) process.exitCode = 1;
  else await Bun.write(member, Bun.file(join(f.directory, result.outputs.selected_articles_artifact)));
} finally { await listener.close(); await f.close(); }
"""


@pytest.mark.parametrize("empty", [False, True])
def test_verified_selection_reaches_native_work_and_retained_assembly(
    tmp_path: Path, monkeypatch: MonkeyPatch, capsys: pytest.CaptureFixture[str], empty: bool,
) -> None:
    isolate_ledgers(tmp_path, monkeypatch)
    member = tmp_path / "selected-articles.json"
    settings = config.load(CONFIG_DIR)
    subprocess.run(
        ["bun", "--no-install", "--no-env-file", "-e", _PRODUCE_MEMBER],
        cwd=REPO_ROOT, check=True, capture_output=True, timeout=60,
        input=json.dumps({
            "member": str(member), "empty": empty, "feed_id": settings.sources.feeds[0].id,
        }).encode(),
    )
    bytes_ = member.read_bytes()
    selected = json.loads(bytes_)
    checksum = hashlib.sha256(bytes_).hexdigest()
    date = selected["date"]
    legacy = RunPlan.model_validate(plan().model_dump() | {
        "version": RunPlan.schema_version(), "date": date, "run_id": f"{date}-699",
        "generated_at": f"{date}T00:00:00Z",
    })
    ledger.persist(
        common.STATE_ROOT, [legacy], ledger=LedgerName.DIGEST_RUN_PLAN, covers=date,
        identity=plan_writer(legacy.run_id, selected["producer_sha"]),
    )
    controls = [
        "--date", date, "--execution", "700", "--commit", selected["producer_sha"],
        "--selected-articles", str(member),
    ]
    with completed_writes.collect() as written:
        assert cli.main(["plan", *controls, "--selected-sha256", checksum]) == 0
    (plan_file,) = written
    assert common._load_plan(date, legacy.run_id) == legacy
    run_plan = common._load_plan(date, selected["run_id"])
    assert [item.url_key for item in run_plan.items] == [
        row["url_key"] for row in selected["articles"]
    ]
    assert run_plan.shards is not None
    verify = ["work", *controls, "--verify-selected-input", "--shards", str(run_plan.shards)]
    assert cli.main(verify) == 0
    assert capsys.readouterr().out.strip() == str(len(run_plan.items))
    with monkeypatch.context() as retry:
        retry.setenv("GITHUB_RUN_ATTEMPT", str(selected["attempt"] + 1))
        with pytest.raises(ValueError):
            cli.main(verify)
    prepared = read_prepared_selection(
        run_plan, settings=settings, commit_sha=selected["producer_sha"], member=member,
        shard=0, shards=run_plan.shards,
    )
    retained: tuple[Article, ...] = ()
    if empty:
        assert not prepared
        stage_work(run_plan, settings=settings, scorer=None, prepared=prepared)
    else:
        with (
            with_an_analysis_service(settings) as local,
            RecordedEndpoint(200, *declining_wind_replies()) as server,
        ):
            stage_work(
                run_plan, settings=local, scorer=None, prepared=prepared,
                shards=run_plan.shards, model_endpoint=server.endpoint,
            )
        (item,) = run_plan.items
        files = common.VAR_ROOT / run_plan.date / "items"
        saved = Article.read(files / f"{item.item_id}.article.json")
        retained = (saved,)
        assert {"section_id", "tags"}.issubset(saved.model_fields_set)
        assert "vertical" not in saved.model_fields_set
        assert saved.source_word_count == len(prepared[item.item_id].source_text.split())
        assert saved.extractor_version == selected["articles"][0]["extractor_version"]
        assert Summary.read(files / f"{item.item_id}.summary.json").status is SummaryStatus.OK
    member.unlink()
    with pytest.raises(ValueError):
        read_prepared_selection(
            run_plan, settings=settings, commit_sha=selected["producer_sha"], member=member,
            shard=0, shards=run_plan.shards,
        )
    day = stage_assemble(run_plan, settings=settings, commit_sha=selected["producer_sha"])
    assert [item.item_id for item in day.items] == [item.item_id for item in run_plan.items]
    assert [(item.section_id, item.tags) for item in day.items] == [
        (item.section_id, item.tags) for item in retained
    ]
    binding = run_plan.selected_input
    assert binding is not None
    manifest = RunManifest.read(assemble.day_dir(common.PUBLIC_ROOT, run_plan.date) / "run.json")
    (record,) = manifest.runs
    assert record.commit_sha == binding.producer_sha
    assert record.rank_version == binding.rank_version != rank.RANK_VERSION
    path = assemble.fragment_path(common.STATE_ROOT, date=run_plan.date, run_id=run_plan.run_id)
    sealed = path.read_bytes()
    scratch = tmp_path / "recovery"
    scratch.mkdir()
    source_plan, _ = select_plan(
        {plan_file.name: plan_file.read_bytes()}, scratch, execution="700",
        attempt=selected["attempt"], commit=selected["producer_sha"],
    )
    recovered = stage_assemble(
        source_plan, settings=settings, commit_sha=selected["producer_sha"], reuse_fragment=True,
    )
    assert recovered.items == day.items
    assert path.read_bytes() == sealed
    if retained:
        replay_root = tmp_path / "retained-replay"
        with RecordedEndpoint(200, *declining_wind_replies()) as server:
            replay_settings = replace(settings, app=type(settings.app).model_validate(
                settings.app.model_dump() | {"model_server": {"base_url": server.base_url}},
            ))
            replay_article_calls.run_calls(
                replay_root, plan=run_plan, articles=retained, settings=replay_settings,
                identity=WriterIdentity(
                    run_id=f"{run_plan.date}-701", attempt=1, job=ServerJob.WORK, shard=0,
                    producer="utilities.replay_article_calls", git_sha="b" * 40,
                ),
            )
        item_id = retained[0].item_id
        reply = replay_root / "outputs" / item_id / "items" / f"{item_id}.summary.json"
        assert Summary.read(reply).item_id == item_id
        assert path.read_bytes() == sealed


def _saved_completed_item(tmp_path: Path, monkeypatch: MonkeyPatch) -> RunPlan:
    run_plan = plan(item_count=1)
    isolate_ledgers(tmp_path, monkeypatch)
    items = common.VAR_ROOT / run_plan.date / "items"
    items.mkdir(parents=True)
    source = "Officials reportedly approved 12 reactors."
    text = "Officials approved 99 reactors."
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
            "summary": text,
            "output_digest": derive_output_digest(text, title=original.title),
        }
    )
    item_id = run_plan.items[0].item_id
    (items / f"{item_id}.article.json").write_text(extracted.to_json(), encoding="utf-8")
    (items / f"{item_id}.summary.json").write_text(written.to_json(), encoding="utf-8")
    return run_plan


def test_an_item_without_an_eval_is_explicitly_unscored(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    run_plan = _saved_completed_item(tmp_path, monkeypatch)
    day = stage_assemble(
        run_plan, settings=config.load(CONFIG_DIR), commit_sha="a" * 40, runner="fixture"
    )
    assert [(item.band, item.band_reason) for item in day.items] == [
        (ConfidenceBand.MEDIUM, BandReason.NOT_SCORED)
    ]
    manifest = RunManifest.read(assemble.day_dir(common.PUBLIC_ROOT, run_plan.date) / "run.json")
    assert manifest.runs[-1].scorer_version is None
    assert manifest.runs[-1].rank_version == rank.RANK_VERSION


def test_fresh_publication_uses_an_old_rows_hhem_not_its_mixed_band(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    run_plan = _saved_completed_item(tmp_path, monkeypatch)
    recorded = row(
        version="2026-09-29",
        band=ConfidenceBand.LOW,
    )
    path = common.VAR_ROOT / run_plan.date / "items" / f"{run_plan.items[0].item_id}.eval.json"
    path.write_text(recorded.to_json(), encoding="utf-8")
    day = stage_assemble(
        run_plan, settings=config.load(CONFIG_DIR), commit_sha="a" * 40, runner="fixture"
    )
    assert [(item.band, item.band_reason) for item in day.items] == [(ConfidenceBand.HIGH, None)]
    assert EvalRow.read(path) == recorded
    manifest = RunManifest.read(assemble.day_dir(common.PUBLIC_ROOT, run_plan.date) / "run.json")
    assert manifest.runs[-1].scorer_version == recorded.scorer_version


@pytest.mark.parametrize(
    ("band", "reason"),
    [
        (ConfidenceBand.LOW, BandReason.UNSUPPORTED_NUMBER),
        (ConfidenceBand.MEDIUM, BandReason.HEDGE_DROPPED),
        (ConfidenceBand.LOW, None),
    ],
)
def test_replaying_a_sealed_fragment_keeps_its_original_confidence_decision(
    tmp_path: Path,
    monkeypatch: MonkeyPatch,
    band: ConfidenceBand,
    reason: BandReason | None,
) -> None:
    run_plan = _saved_completed_item(tmp_path, monkeypatch)
    settings = config.load(CONFIG_DIR)
    stage_assemble(run_plan, settings=settings, commit_sha="a" * 40, runner="fixture")
    path = assemble.fragment_path(common.STATE_ROOT, date=run_plan.date, run_id=run_plan.run_id)
    fragment = DigestRunFragment.read(path)
    sealed = fragment.model_copy(
        update={
            "version": "2026-10-20",
            "items": [
                item.model_copy(update={"band": band, "band_reason": reason})
                for item in fragment.items
            ],
        }
    )
    path.write_text(sealed.to_json(), encoding="utf-8")
    before = path.read_bytes()

    replayed = stage_assemble(
        run_plan, settings=settings, commit_sha="a" * 40, runner="fixture", reuse_fragment=True
    )

    assert [(item.band, item.band_reason) for item in replayed.items] == [(band, reason)]
    assert path.read_bytes() == before


@pytest.mark.parametrize("changed", [{"summary": "Changed saved content."}, {"item_id": "ai-99"}])
def test_replaying_a_fragment_still_refuses_changed_content_or_identity(
    tmp_path: Path, monkeypatch: MonkeyPatch, changed: dict[str, str]
) -> None:
    run_plan = _saved_completed_item(tmp_path, monkeypatch)
    settings = config.load(CONFIG_DIR)
    stage_assemble(run_plan, settings=settings, commit_sha="a" * 40, runner="fixture")
    path = assemble.fragment_path(common.STATE_ROOT, date=run_plan.date, run_id=run_plan.run_id)
    fragment = DigestRunFragment.read(path)
    altered = fragment.model_copy(
        update={"items": [item.model_copy(update=changed) for item in fragment.items]}
    )
    path.write_text(altered.to_json(), encoding="utf-8")

    with pytest.raises(ValueError, match="retained source fragment does not match"):
        stage_assemble(
            run_plan, settings=settings, commit_sha="a" * 40, runner="fixture", reuse_fragment=True
        )


def test_replaying_original_fragments_cannot_overwrite_a_corrected_edition(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    run_plan = _saved_completed_item(tmp_path, monkeypatch)
    settings = config.load(CONFIG_DIR)
    day = stage_assemble(run_plan, settings=settings, commit_sha="a" * 40, runner="fixture")
    correction = DigestRunRef(
        n=day.runs[-1].n + 1,
        at=day.generated_at,
        items_added=0,
        run_id=f"{day.date}-99",
        completed_at=day.generated_at,
    )
    item = day.items[0].model_copy(
        update={
            "summary": "Officials reported approval for twelve reactors after the review.",
            "updated_at": day.generated_at,
            "updated_by_run": correction.n,
        }
    )
    corrected = DigestDay.model_validate(
        day.model_dump() | {"items": [item], "runs": [*day.runs, correction]}
    )
    path = assemble.day_dir(common.PUBLIC_ROOT, day.date) / "digest.json"
    path.write_text(corrected.to_json(), encoding="utf-8")
    before = path.read_bytes()

    with pytest.raises(ValueError, match="cannot rebuild a corrected edition"):
        stage_assemble(
            run_plan, settings=settings, commit_sha="a" * 40, runner="fixture", reuse_fragment=True
        )
    assert path.read_bytes() == before


def test_a_scorer_that_will_not_load_costs_rows_not_the_digest(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    """The first real runner attempt died here: a transformers upgrade broke the
    checkpoint's own modelling code and all four workers exited before
    summarizing anything. Losing the scorer must cost eval rows and nothing else.
    """

    def explode(self: object) -> None:
        raise AttributeError("'HHEMv2ForSequenceClassification' has no 'all_tied_weights_keys'")

    monkeypatch.setattr("idhazh.evals.hhem.HhemScorer.load", explode)
    assert cli._scorer(enabled=True) is None


def test_a_dead_model_server_marks_every_item_without_parsing(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The server that dies is the one the stage already started against.

    A server that never came up cannot reach this loop any more: the stage reads
    its turn markers off the model's own template first and refuses when nothing
    answers, which is the same refusal production's health check makes before
    the job. So the death is staged where it can still happen - the start-up
    proofs are answered, and then the line closes on every completion with
    nothing on it, which is the shape a process that died mid-shard leaves.
    """
    run_plan = plan(item_count=2)
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")

    with (
        with_an_analysis_service(config.load(CONFIG_DIR)) as read,
        SilentCompletionEndpoint(holds=False) as server,
    ):
        stage_work(
            run_plan,
            settings=read,
            scorer=None,
            fetcher=captured_article_fetch,
            model_endpoint=server.endpoint,
        )

    summaries = [
        Summary.from_json(
            read_text(tmp_path / "run" / run_plan.date / "items" / f"{item.item_id}.summary.json")
        )
        for item in run_plan.items
    ]

    assert len(summaries) == len(run_plan.items)
    assert {summary.status for summary in summaries} == {SummaryStatus.FAILED}
    assert {summary.failure_code for summary in summaries} == {FailureCode.MODEL_UNREACHABLE}
    details = [summary.failure_detail or "" for summary in summaries]
    assert all("JSONDecodeError" not in detail for detail in details)
    assert all("shape" not in detail for detail in details)


def test_a_hung_model_request_costs_one_item_not_the_shard(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    run_plan = plan(item_count=2)
    settings = config.load(CONFIG_DIR)
    # `model_copy(update=...)` does not validate, so the update has to name a
    # key the model really has. Aimed one level too high it sets an attribute
    # nothing reads, the entry keeps the committed 22.1-minute bound, and this
    # test sits on the hanging endpoint until the job's own timeout kills it.
    summarizer = settings.models.summarizer
    fast_settings = config.Settings(
        council=settings.council,
        app=settings.app,
        ledgers=settings.ledgers,
        models=settings.models.model_copy(
            update={
                "summarizer": summarizer.model_copy(
                    update={"request_timeout_minutes": 0.001}
                )
            }
        ),
        appearance=settings.appearance,
        sources=settings.sources,
        taxonomy=settings.taxonomy,
        watchlist=settings.watchlist,
        digests=settings.digests,
    )
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")

    with (
        with_an_analysis_service(fast_settings) as read,
        SilentCompletionEndpoint(holds=True) as server,
    ):
        stage_work(
            run_plan,
            settings=read,
            scorer=None,
            fetcher=captured_article_fetch,
            model_endpoint=server.endpoint,
        )

    summaries = [
        Summary.from_json(
            read_text(tmp_path / "run" / run_plan.date / "items" / f"{item.item_id}.summary.json")
        )
        for item in run_plan.items
    ]

    assert server.asked == len(run_plan.items), "one completion post per item"
    assert len(summaries) == len(run_plan.items)
    assert {summary.status for summary in summaries} == {SummaryStatus.FAILED}
    # Until 2026-09-15 this line read MODEL_UNREACHABLE and passed, because a
    # socket timeout is a TimeoutError and TimeoutError subclasses OSError. The
    # server here accepts every request and answers none, which is the one thing
    # an unreachable server cannot do - so the assertion documented the defect
    # instead of catching it.
    assert {summary.failure_code for summary in summaries} == {FailureCode.MODEL_TIMED_OUT}
    assert all(
        "did not answer" in (summary.failure_detail or "") for summary in summaries
    ), "the detail has to send an operator to the output budget, not to the process"


def test_a_shard_out_of_clock_stops_itself_instead_of_being_killed(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """A worker killed on the platform's timeout uploads nothing.

    On 2026-09-15 two of four shards ended that way: every item they had already
    finished died with the ones they had not started, and the day published 66
    stories against a plan of 80. A worker that stops on its own clock writes
    what it has and names what it skipped.

    The whole shard timeout is spent here, so the deadline is already behind the
    first item and the loop stops at the top - which is the branch that matters,
    because it is the one that says the shard chose to stop.
    """
    run_plan = plan(item_count=1)
    settings = config.load(CONFIG_DIR)
    out_of_time = config.Settings(
        council=settings.council,
        app=settings.app.model_copy(
            update={
                "run": settings.app.run.model_copy(
                    update={"shard_timeout_minutes": 1, "shard_wrap_up_minutes": 1}
                )
            }
        ),
        ledgers=settings.ledgers,
        models=settings.models,
        appearance=settings.appearance,
        sources=settings.sources,
        taxonomy=settings.taxonomy,
        watchlist=settings.watchlist,
        digests=settings.digests,
    )
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")

    with (
        with_an_analysis_service(out_of_time) as read,
        a_server_that_refuses_every_completion() as server,
    ):
        stage_work(
            run_plan,
            settings=read,
            scorer=None,
            fetcher=captured_article_fetch,
            model_endpoint=server.endpoint,
        )

    written = sorted((tmp_path / "run" / run_plan.date / "items").glob("*.article.json"))
    assert written, "the shard has to write what it fetched before it stops"
    refused = [
        Summary.read(path)
        for path in sorted((tmp_path / "run" / run_plan.date / "items").glob("*.summary.json"))
    ]
    assert len(refused) == len(written), "every item the shard skipped has to say so"
    assert {summary.failure_code for summary in refused} == {FailureCode.SHARD_OUT_OF_TIME}
    # The census row is built from this payload, so a skipped item with none
    # beside it reads `unknown` with "summary payload missing" - a throughput
    # problem filed as a mystery.
    assert all(summary.call_1 is None and summary.call_2 is None for summary in refused), (
        "no item should have been sent to the model on a shard with no clock left"
    )


def test_stage_assemble_consumes_typescript_prepared_story_day_and_files_cluster_row(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    from datetime import UTC, datetime
    from uuid import UUID

    from idhazh.contracts.digest_day import DigestLead, EarlierStory
    from idhazh.contracts.story_cluster_identity import (
        AcceptedActiveSlice,
        AcceptedKey,
        ActiveCluster,
        CandidateClusterIds,
        GroupIdentity,
        LifecycleChange,
    )
    from idhazh.contracts.story_clusters_row import StoryClustersRow
    from idhazh.stages.assemble import (
        PreparedStoryDay,
        ProjectedStoryFields,
        SettledStoryClusterState,
        StoryDayContext,
    )

    run_plan = _saved_completed_item(tmp_path, monkeypatch)
    base_settings = config.load(CONFIG_DIR)
    disabled_assemble = base_settings.app.assemble.model_copy(
        update={
            "top_stories_api": base_settings.app.assemble.top_stories_api.model_copy(
                update={"enabled": False}
            )
        }
    )
    settings = replace(
        base_settings,
        app=base_settings.app.model_copy(update={"assemble": disabled_assemble}),
    )
    cutoff = datetime.fromisoformat(f"{run_plan.date}T12:00:00Z").astimezone(UTC)
    item_id = run_plan.items[0].item_id
    url_key = run_plan.items[0].url_key
    cluster_uuid = UUID("11111111-2222-5333-8444-555555555555")
    expires = datetime.fromisoformat(f"{run_plan.date}T23:59:59Z").astimezone(UTC)
    active = AcceptedActiveSlice(
        cutoff=cutoff,
        clusters=(
            ActiveCluster(
                cluster_id=cluster_uuid,
                keys=(AcceptedKey(canonical_key=url_key, first_accepted_at=cutoff),),
                last_report_at=cutoff,
                expires_at=expires,
            ),
        ),
    )
    candidate = CandidateClusterIds(
        accepted_base="a" * 40,
        source_delivery=run_plan.run_id,
        cutoff=cutoff,
        admitted_fresh_keys=(url_key,),
        groups=(GroupIdentity(canonical_keys=(url_key,), cluster_id=cluster_uuid),),
        active=active,
        lifecycle=(
            LifecycleChange(
                cluster_id=cluster_uuid,
                state="active",
                changed_at=cutoff,
                last_report_at=cutoff,
                expires_at=expires,
            ),
        ),
    )

    class StubStoryPreparer:
        window_hours = 36.0
        recipe_sha256 = "b" * 64

        def prepare_story_day(self, **kwargs: object) -> PreparedStoryDay:
            assert kwargs["fresh_item_ids"] == (item_id,)
            return PreparedStoryDay(
                same_story_floor_applied=0.85,
                projected_items={
                    item_id: ProjectedStoryFields(
                        item_id=item_id,
                        same_story_as=None,
                        also_covered_by=2,
                        also_ran_earlier=(
                            EarlierStory(
                                date="2026-08-19",
                                item_id="energy-09",
                                source_name="Earlier Desk",
                            ),
                        ),
                    )
                },
                leads=(DigestLead(item_id=item_id, reason="Covered by three outlets."),),
                candidate_cluster_state=SettledStoryClusterState(
                    accepted_base="a" * 40,
                    source_delivery=run_plan.run_id,
                    recipe_sha256=self.recipe_sha256,
                    max_lifecycle_entries=16,
                    observation_revision=1,
                    previous=None,
                    candidate=candidate,
                    grouping_eligible_item_ids=(item_id,),
                ),
                top_stories_observations=None,
            )

    base_dir = tmp_path / "story-base"
    base_dir.mkdir()
    day = stage_assemble(
        run_plan,
        settings=settings,
        commit_sha="a" * 40,
        runner="fixture",
        clustering=StoryDayContext(
            preparer=StubStoryPreparer(),
            accepted_base="a" * 40,
            base_dir=base_dir,
            now=cutoff,
        ),
    )

    assert day.items[0].also_covered_by == 2
    assert day.items[0].same_story_as is None
    assert len(day.items[0].also_ran_earlier) == 1
    manifest = RunManifest.read(assemble.day_dir(common.PUBLIC_ROOT, run_plan.date) / "run.json")
    assert manifest.runs[-1].same_story_floor_applied == 0.85
    (filed,) = ledger.load_days(
        common.STATE_ROOT,
        LedgerName.STORY_CLUSTERS,
        [run_plan.date],
        model=StoryClustersRow,
    )
    assert filed.observation_revision == 1
    assert filed.items_grouping_eligible == 1
    assert filed.active.clusters[0].cluster_id == cluster_uuid
"""Do retained native Articles produce fresh, isolated products through the real call?"""

from __future__ import annotations

import json
import logging
from dataclasses import replace
from pathlib import Path

import pytest
from pipeline._builders import (
    DRAWS_SUMMARIZE_AND_PLAN,
    declining_wind_replies,
    drawable_article_fetch,
    finding_the_wind_countries,
    split_two_turn_replies,
    summary,
)
from support.paths import CONFIG_DIR
from support.selected_articles import article_row, write_selected_articles
from support.server import RecordedEndpoint, render_chat_request
from workflows._recovery_inputs import selection_archive, worker_summary, zipped

from idhazh import config, extract
from idhazh.contracts.article import Article
from idhazh.contracts.base import ServerJob
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.item_health import FailureCode, ItemHealthRow
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.visual_decision import (
    PAYLOAD_SUFFIX,
    NoneReason,
    VisualDecision,
    VisualKind,
)
from idhazh.llm.server import window
from idhazh.read_selected_articles import read_selected_input
from idhazh.stages import common
from idhazh.telemetry.record import HEALTH_SUFFIX
from utilities import replay_article_calls as replay
from utilities.digest_recovery_download import SELECTION_KEY
from utilities.digest_recovery_inputs import SELECTED_MEMBER
from utilities.publication_request import IntegrityError

pytestmark = [pytest.mark.workflow, pytest.mark.visual]

FIRST, SECOND, THIRD, FOURTH = (f"article-{number:016d}" for number in range(1, 5))


def retained(
    root: Path,
) -> tuple[RunPlan, Path, dict[str, bytes], tuple[Article, ...]]:
    """A source run of two selected articles and one worker, as the planner and worker saved it."""
    file = write_selected_articles(
        root / "planner" / SELECTED_MEMBER, article_row(1, worker=0), article_row(2, worker=0)
    )
    saved = read_selected_input(file).plan
    knobs = config.load(CONFIG_DIR)
    articles = tuple(
        extract.to_article(
            item,
            drawable_article_fetch(str(item.canonical_url)),
            config=knobs.app.extract,
            fetched_at=saved.generated_at,
        )
        for item in saved.items
    )
    second_text = f"{articles[1].text} This update carries no additional figures."
    articles = (
        articles[0],
        Article.model_validate(articles[1].model_dump() | {
            "text": second_text,
            "word_count": len(second_text.split()),
            "source_word_count": len(second_text.split()),
        }),
    )
    archives = {
        SELECTION_KEY: selection_archive(file),
        "items-0": zipped({
            **{f"{article.item_id}.article.json": article.to_json().encode()
               for article in articles},
            f"{saved.items[0].item_id}.summary.json": worker_summary(saved.items[0])
            .to_json().encode(),
        }),
    }
    return saved, file, archives, articles


def prepared(
    root: Path, archives: dict[str, bytes], item_ids: tuple[str, ...],
) -> tuple[RunPlan, tuple[Article, ...], str]:
    _, selection_file = replay.prepare_inputs(
        root, archives=archives, failed_shards=frozenset(), item_ids=item_ids,
    )
    saved, articles = replay.load_inputs(root, selection_file=selection_file, item_ids=item_ids)
    return saved, articles, selection_file


def settings_at(server: RecordedEndpoint) -> config.Settings:
    knobs = config.load(CONFIG_DIR)
    app = type(knobs.app).model_validate(knobs.app.model_dump() | {
        "model_server": {"base_url": server.base_url},
    })
    return replace(knobs, app=app)


def replay_identity(saved: RunPlan) -> WriterIdentity:
    return WriterIdentity(
        run_id=f"{saved.date}-2", attempt=1, job=ServerJob.WORK, shard=0,
        producer="utilities.replay_article_calls", git_sha="b" * 40,
    )


@pytest.mark.parametrize("selection", [
    "", f"{FIRST},{FIRST}", f"../{FIRST}", f"{FIRST},", f"{FIRST},{SECOND},{THIRD},{FOURTH}",
])
def test_invalid_or_overlarge_selection_is_not_an_inference_request(selection: str) -> None:
    with pytest.raises(ValueError):
        replay.select_ids(selection, limit=3)
    assert replay.select_ids(f" {SECOND}, {FIRST} ", limit=3) == (SECOND, FIRST)


def test_real_item_major_calls_keep_native_assets_captures_and_provenance_private(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    saved, planner_file, archives, original = retained(tmp_path)
    root = tmp_path / "replay"
    ids = tuple(article.item_id for article in original)
    saved, articles, selection_file = prepared(root, archives, ids)
    monkeypatch.setattr(common, "PUBLIC_ROOT", tmp_path / "forbidden-public" / "digest")
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "forbidden-run")
    caplog.set_level(logging.INFO, logger="idhazh")
    identity = replay_identity(saved)
    draw_turn1, draw_turn2 = split_two_turn_replies(DRAWS_SUMMARIZE_AND_PLAN.read_bytes())
    decline_turn1, decline_turn2 = declining_wind_replies()
    with RecordedEndpoint(
        200, draw_turn1, draw_turn2, decline_turn1, decline_turn2, hold_s=0.01
    ) as server:
        with finding_the_wind_countries(settings_at(server)) as knobs:
            replay.run_calls(
                root, plan=saved, articles=articles, settings=knobs, identity=identity,
            )
        assert server.served == 4
        requests = server.sent

    assert (root / selection_file).read_bytes() == planner_file.read_bytes()
    assert identity.model_dump_json() in caplog.messages
    published = Path("digest", *saved.date.split("-"))
    for index, article in enumerate(articles):
        assert (root / "inputs" / f"{article.item_id}.article.json").read_bytes() == (
            original[index].to_json().encode()
        )
        assert not (root / "inputs" / f"{article.item_id}.summary.json").exists()
        produced = root / "outputs" / article.item_id
        items = produced / "items"
        fresh = Summary.read(items / f"{article.item_id}.summary.json")
        assert fresh.status is SummaryStatus.OK
        assert fresh.title != summary().title
        decision = VisualDecision.read(items / f"{article.item_id}{PAYLOAD_SUFFIX}")
        health = ItemHealthRow.read(items / f"{article.item_id}{HEALTH_SUFFIX}")
        assert health.run_id == identity.run_id
        assert health.model_calls == 2
        assert health.analyze_ms is not None
        assert fresh.duration_ms == fresh.summarize_ms == health.summarize_ms
        assert fresh.summarize_ms > 0
        assert fresh.fetch_ms == fresh.extract_ms == 0
        provenance = PipelineInputs.model_validate_json((items / common.INPUTS_PAYLOAD).read_bytes())
        assert provenance.model_sha256 == config.load(CONFIG_DIR).models.summarizer.sha256
        assert provenance.extractor_version == article.extractor_version
        assert provenance.sanitizer_version == article.sanitizer_version
        captured = json.loads(
            (produced / "captures" / f"{article.item_id}.summary.json").read_bytes()
        )
        assert captured["prompt"] == render_chat_request(requests[index * 2])
        assert captured["reply"] and captured["item_id"] == article.item_id
        analysis_log = (produced / "captures" / f"{article.item_id}.text-analysis.log").read_text(
            encoding="utf-8"
        )
        assert analysis_log.rstrip("\n") in caplog.messages
        if index == 0:
            assert decision.kind is VisualKind.CHART and decision.data_path
            assert (produced / "assets" / decision.data_path).is_file()
        else:
            assert decision.kind is VisualKind.NONE
            assert decision.none_reason is NoneReason.MODEL_DECLINED
            assert decision.data_path is None
            assert not (produced / "assets" / published / f"{article.item_id}.json").exists()
        assert not (tmp_path / "forbidden-public" / published / f"{article.item_id}.json").exists()
        assert not (tmp_path / "forbidden-run" / saved.date / common.CAPTURES_DIRNAME / f"{article.item_id}.summary.json").exists()
    assert "This update carries no additional figures." not in render_chat_request(requests[0])
    assert "This update carries no additional figures." in render_chat_request(requests[2])


@pytest.mark.parametrize("defect", ["missing", "failed", "identity", "selection", "escaping"])
def test_invalid_selected_inputs_fail_before_model_work(tmp_path: Path, defect: str) -> None:
    saved, _, archives, original = retained(tmp_path)
    root = tmp_path / "replay"
    ids = tuple(article.item_id for article in original)
    _, _, selection_file = prepared(root, archives, ids)
    selected = root / "inputs" / f"{ids[1]}.article.json"
    if defect == "missing":
        selected.unlink()
    elif defect == "failed":
        selected.write_text(Article.model_validate(original[1].model_dump() | {
            "status": "extract_failed", "failure_code": "too_short",
            "failure_detail": "The retained extraction failed.", "title_source": None,
        }).to_json(), encoding="utf-8")
    elif defect == "identity":
        selected.write_text(original[0].to_json(), encoding="utf-8")
    elif defect == "selection":
        (root / selection_file).write_text("{ not the planner's file", encoding="utf-8")
    else:
        selection_file = "../foreign.json"
    with RecordedEndpoint(200, DRAWS_SUMMARIZE_AND_PLAN.read_bytes()) as server:
        with pytest.raises(ValueError):
            loaded, articles = replay.load_inputs(
                root, selection_file=selection_file, item_ids=ids,
            )
            replay.run_calls(
                root, plan=loaded, articles=articles, settings=settings_at(server),
                identity=replay_identity(saved),
            )
        assert server.served == 0
    assert not (root / "outputs").exists()


def test_existing_output_cannot_be_fresh_proof(tmp_path: Path) -> None:
    saved, _, archives, original = retained(tmp_path)
    root = tmp_path / "replay"
    ids = tuple(article.item_id for article in original)
    _, articles, _ = prepared(root, archives, ids)
    (root / "outputs").mkdir()
    with RecordedEndpoint(200, DRAWS_SUMMARIZE_AND_PLAN.read_bytes()) as server:
        with pytest.raises(FileExistsError):
            replay.run_calls(
                root, plan=saved, articles=articles, settings=settings_at(server),
                identity=replay_identity(saved),
            )
        assert server.served == 0


def test_linked_private_root_cannot_redirect_replay_files(tmp_path: Path) -> None:
    destination = tmp_path / "outside"
    destination.mkdir()
    alias = tmp_path / "alias"
    try:
        alias.symlink_to(destination, target_is_directory=True)
    except OSError as error:
        if getattr(error, "winerror", None) == 1314:
            pytest.skip("This host does not grant filesystem symlink creation.")
        raise
    with pytest.raises(IntegrityError, match="symlink or junction"):
        replay.private_file(alias / "nested", "article.json")
    assert not (destination / "nested" / "article.json").exists()


@pytest.mark.parametrize("failure", ["bad_shape", "context_exceeded"])
def test_failed_summary_is_retained_and_never_reported_as_legitimate_none(
    tmp_path: Path, failure: str,
) -> None:
    saved, _, archives, original = retained(tmp_path)
    root = tmp_path / "replay"
    ids = (original[0].item_id,)
    _, articles, _ = prepared(root, archives, ids)
    malformed = b'{"choices":[{"message":{"content":"{}"},"finish_reason":"stop"}]}'
    with RecordedEndpoint(200, malformed) as server, finding_the_wind_countries(
        settings_at(server)
    ) as knobs:
        if failure == "context_exceeded":
            articles = (Article.model_validate(articles[0].model_dump() | {
                "token_count": window(knobs.models.summarizer.server),
            }),)
        with pytest.raises(ValueError, match="retained replay failed for selected items"):
            replay.run_calls(
                root, plan=saved, articles=articles, settings=knobs,
                identity=replay_identity(saved),
            )
        assert server.served == (1 if failure == "bad_shape" else 0)
    items = root / "outputs" / ids[0] / "items"
    failed = Summary.read(items / f"{ids[0]}.summary.json")
    assert failed.status is SummaryStatus.FAILED
    assert failed.failure_code is FailureCode(failure)
    assert not (items / f"{ids[0]}{PAYLOAD_SUFFIX}").exists()
    recorded = ItemHealthRow.read(items / f"{ids[0]}{HEALTH_SUFFIX}")
    assert recorded.code is failed.failure_code

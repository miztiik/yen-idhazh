"""Assembling one day more than once, and the vectors that have to survive it.

The oracle for the per-run vector merge: a day assembled twice with disjoint item
sets carries a
vector for every item it published, not only for the last run's. Each run
encodes the items it summarized, so a block that replaced its predecessor left
the committed 2026-08-24 day with 145 vectors for 731 items.

Integration tier: real payloads on disk, the real loopback encoder, and the
assemble stage as the pipeline runs it.
"""

from __future__ import annotations

import base64
import json
import logging
from pathlib import Path

import pytest
from pipeline._builders import (
    FULL_TEXT,
    article,
    article_for,
    isolate_ledgers,
    plan,
    summary,
    summary_for,
)
from pytest import MonkeyPatch
from support.dropped_steps import assert_dropped_once_and_said_why
from support.paths import CONFIG_DIR
from support.search_encoder_service import SearchEncoderServer

from idhazh import assemble, config
from idhazh.ask_search_encoder import SEARCH_ENCODER_BINDING_VARIABLE, SearchEncoderClient
from idhazh.choose_searchable_text import text_for
from idhazh.contracts.digest_day import DigestEmbeddings
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.knobs.evaluation import EvaluationConfig
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.evals.score import new_coherence_step, to_eval_row
from idhazh.pack_vectors import DIMENSIONS, DTYPE, EMBEDDER_ID, quantise, to_base64
from idhazh.run_optional_step import OptionalStep
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from idhazh.stages.common import _load_day

FIRST_ID, SECOND_ID = (item.item_id for item in plan().items[:2])


def bind_wrong_weights(monkeypatch: MonkeyPatch, server: SearchEncoderServer) -> None:
    binding = server.binding()
    binding["encoder"]["weights_sha256"] = "0" * 64
    monkeypatch.setenv(SEARCH_ENCODER_BINDING_VARIABLE, json.dumps(binding))


def plan_for(*indexes: int, execution: int = 1) -> RunPlan:
    """The recorded selection narrowed to the items one run worked, revalidated not copied.

    Each narrowed plan carries its own `execution`, because two runs of a day are
    two executions and the manifest refuses a day whose records share a run id.
    Sharing one here made the second run's items count against the first run's
    plan, which is the arithmetic the collision broke in production.
    """
    full = plan()
    return RunPlan.model_validate(
        full.model_dump(mode="json")
        | {
            "run_id": f"{full.date}-{execution}",
            "items": [full.items[index].model_dump(mode="json") for index in indexes],
        }
    )


def write_payloads(items_dir: Path, item: PlannedItem) -> None:
    """A real article and a real summary for one planned item, where assemble looks for them.

    The title comes from the planned item, so the two runs embed different text
    and a carried vector cannot be confused with a re-encoded one.
    """
    items_dir.mkdir(parents=True, exist_ok=True)
    (items_dir / f"{item.item_id}.article.json").write_text(
        article_for(item).to_json(), encoding="utf-8"
    )
    (items_dir / f"{item.item_id}.summary.json").write_text(
        summary_for(item).to_json(), encoding="utf-8"
    )


def block(vectors: dict[str, str], **overrides: object) -> DigestEmbeddings:
    return DigestEmbeddings.model_validate(
        {
            "model_id": EMBEDDER_ID,
            "dimensions": DIMENSIONS,
            "dtype": DTYPE,
            "vectors": vectors,
        }
        | overrides
    )


def vector(value: float) -> str:
    """A real quantised vector, through the encoder's own wire format."""
    return to_base64([value] * DIMENSIONS)


@pytest.mark.usefixtures("real_search_encoder")
class TestTheStageAssembledTwice:
    def test_the_oracle_a_second_run_keeps_the_first_runs_vectors(
        self, tmp_path: Path, monkeypatch: MonkeyPatch
    ) -> None:
        """Two runs, disjoint items. The vector keys equal the day's item ids."""
        settings = config.load(CONFIG_DIR)
        isolate_ledgers(tmp_path, monkeypatch)
        items_dir = tmp_path / "run" / plan().date / "items"
        write_payloads(items_dir, plan().items[0])

        first = stage_assemble(
            plan_for(0), settings=settings, commit_sha="a" * 40, runner="fixture"
        )
        write_payloads(items_dir, plan().items[1])
        second = stage_assemble(
            plan_for(1, execution=2), settings=settings, commit_sha="a" * 40, runner="fixture"
        )

        assert first.embeddings is not None
        assert second.embeddings is not None
        assert [item.item_id for item in second.items] == [FIRST_ID, SECOND_ID]
        assert set(second.embeddings.vectors) == {item.item_id for item in second.items}
        assert second.embeddings.vectors[FIRST_ID] == first.embeddings.vectors[FIRST_ID], (
            "the first run's vector is carried, not re-encoded"
        )
        encoder = SearchEncoderClient(max_tokens=settings.app.assist.max_tokens)
        expected = encoder.encode([text_for(item) for item in second.items])
        assert {
            item_id: base64.b64decode(vector)
            for item_id, vector in second.embeddings.vectors.items()
        } == {
            item.item_id: quantise(vector)
            for item, vector in zip(second.items, expected, strict=True)
        }

    def test_the_carried_vectors_survive_the_committed_json(
        self, tmp_path: Path, monkeypatch: MonkeyPatch
    ) -> None:
        """The next run reads the day off disk, so the merge is only as good as the file."""
        settings = config.load(CONFIG_DIR)
        isolate_ledgers(tmp_path, monkeypatch)
        items_dir = tmp_path / "run" / plan().date / "items"
        for index in (0, 1):
            write_payloads(items_dir, plan().items[index])
        stage_assemble(plan_for(0), settings=settings, commit_sha="a" * 40, runner="fixture")
        stage_assemble(
            plan_for(1, execution=2), settings=settings, commit_sha="a" * 40, runner="fixture"
        )

        committed = _load_day(
            assemble.day_dir(tmp_path / "public" / "digest", plan().date) / "digest.json"
        )

        assert committed is not None
        assert committed.embeddings is not None
        assert set(committed.embeddings.vectors) == {item.item_id for item in committed.items}

    def test_search_vectors_do_not_substitute_for_unavailable_grouping(
        self, tmp_path: Path, monkeypatch: MonkeyPatch
    ) -> None:
        """A build outside the owned job must not group with browser search vectors."""
        settings = config.load(CONFIG_DIR)
        isolate_ledgers(tmp_path, monkeypatch)
        items_dir = tmp_path / "run" / plan().date / "items"
        for index in (0, 1):
            write_payloads(items_dir, plan().items[index])
        stage_assemble(plan_for(0), settings=settings, commit_sha="a" * 40, runner="fixture")
        day = stage_assemble(
            plan_for(1, execution=2), settings=settings, commit_sha="a" * 40, runner="fixture"
        )

        assert day.embeddings is not None
        assert [item.also_covered_by for item in day.items] == [None, None]
        assert [item.same_story_as for item in day.items] == [None, None]

    @pytest.mark.parametrize("regenerate_only", [True, False], ids=["delivery-retry", "recovery"])
    def test_a_sealed_fragment_is_reused_without_building_an_encoder(
        self, tmp_path: Path, monkeypatch: MonkeyPatch, real_search_encoder: SearchEncoderServer,
        regenerate_only: bool,
    ) -> None:
        settings = config.load(CONFIG_DIR)
        isolate_ledgers(tmp_path, monkeypatch)
        run = plan_for(0)
        write_payloads(common.VAR_ROOT / run.date / "items", run.items[0])
        first = stage_assemble(run, settings=settings, commit_sha="a" * 40)
        fragment = assemble.fragment_path(common.STATE_ROOT, date=run.date, run_id=run.run_id)
        sealed = fragment.read_bytes()
        bind_wrong_weights(monkeypatch, real_search_encoder)

        replayed = stage_assemble(
            run, settings=settings, commit_sha="a" * 40,
            regenerate_only=regenerate_only, reuse_fragment=not regenerate_only,
        )

        assert first.embeddings is not None and replayed.embeddings == first.embeddings
        assert fragment.read_bytes() == sealed

    def test_wrong_weights_refuse_a_new_fragment(
        self, tmp_path: Path, monkeypatch: MonkeyPatch, real_search_encoder: SearchEncoderServer,
    ) -> None:
        settings = config.load(CONFIG_DIR)
        isolate_ledgers(tmp_path, monkeypatch)
        run = plan_for(0)
        write_payloads(common.VAR_ROOT / run.date / "items", run.items[0])
        bind_wrong_weights(monkeypatch, real_search_encoder)

        with pytest.raises(ValueError, match="weights_sha256"):
            stage_assemble(run, settings=settings, commit_sha="a" * 40)

        assert not assemble.fragment_path(
            common.STATE_ROOT, date=run.date, run_id=run.run_id
        ).exists()


class TestTheMerge:
    def test_the_first_run_of_a_day_carries_its_own_block(self) -> None:
        current = block({FIRST_ID: vector(0.25)})
        assert assemble.merge_embeddings(None, current) == current

    def test_a_run_whose_encoder_failed_keeps_the_vectors_the_day_had(self) -> None:
        """The encoder is secondary by construction. Losing it must not lose the day's search."""
        previous = block({FIRST_ID: vector(0.25)})
        assert assemble.merge_embeddings(previous, None) == previous

    def test_the_newer_vector_wins_a_collision(self) -> None:
        """A re-summarized item was encoded again from the newer text."""
        merged = assemble.merge_embeddings(
            block({FIRST_ID: vector(0.25)}), block({FIRST_ID: vector(0.75)})
        )
        assert merged is not None
        assert merged.vectors == {FIRST_ID: vector(0.75)}

    def test_another_width_replaces_rather_than_mixes(self) -> None:
        """One map holding two widths is what the self-describing block exists to prevent."""
        narrow = block(
            {FIRST_ID: base64.b64encode(bytes(256)).decode("ascii")},
            dimensions=256,
        )
        merged = assemble.merge_embeddings(narrow, block({SECOND_ID: vector(0.5)}))
        assert merged is not None
        assert merged.dimensions == DIMENSIONS
        assert merged.vectors == {SECOND_ID: vector(0.5)}

    def test_another_model_replaces_rather_than_mixes(self) -> None:
        """Two encoders' vectors are not comparable, so a merged map would rank nonsense."""
        merged = assemble.merge_embeddings(
            block({FIRST_ID: vector(0.25)}, model_id="some-other-encoder"),
            block({SECOND_ID: vector(0.5)}),
        )
        assert merged is not None
        assert merged.model_id == EMBEDDER_ID
        assert merged.vectors == {SECOND_ID: vector(0.5)}


class TestAnUnboundEncoder:
    def test_a_day_publishes_without_vectors_and_says_why_once(
        self,
        tmp_path: Path,
        monkeypatch: MonkeyPatch,
        caplog: pytest.LogCaptureFixture,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        monkeypatch.delenv(SEARCH_ENCODER_BINDING_VARIABLE, raising=False)
        settings = config.load(CONFIG_DIR)
        isolate_ledgers(tmp_path, monkeypatch)
        items_dir = tmp_path / "run" / plan().date / "items"
        for item in plan().items[:2]:
            write_payloads(items_dir, item)
        with caplog.at_level(logging.WARNING, logger="idhazh"):
            day = stage_assemble(
                plan_for(0, 1),
                settings=settings,
                commit_sha="a" * 40,
                runner="fixture",
            )

        assert [item.item_id for item in day.items] == [FIRST_ID, SECOND_ID]
        assert day.embeddings is None
        assert_dropped_once_and_said_why(
            "search-vectors", caplog, capsys.readouterr().err,
            error="SearchEncoderError", distributions=(),
        )

    def test_a_missing_coherence_binding_costs_that_column_alone(
        self, monkeypatch: MonkeyPatch,
        caplog: pytest.LogCaptureFixture, capsys: pytest.CaptureFixture[str],
    ) -> None:
        def composed(
            encoder: SearchEncoderClient | None = None, step: OptionalStep | None = None,
        ) -> EvalRow:
            return to_eval_row(
                item=plan().items[0],
                article=article(),
                summary=summary(),
                full_text=FULL_TEXT,
                premise=FULL_TEXT,
                hhem=0.91,
                hhem_full=0.89,
                config=EvaluationConfig(),
                date="2026-08-21",
                run_id="2026-08-21-1",
                scorer_version="v",
                scored_at="2026-08-21T06:18:02Z",
                encoder=encoder,
                coherence_step=step,
            )

        monkeypatch.delenv(SEARCH_ENCODER_BINDING_VARIABLE, raising=False)
        settings = config.load(CONFIG_DIR)
        encoder = SearchEncoderClient(
            max_tokens=settings.app.assist.max_tokens, config_dir=settings.config_dir
        )
        step = new_coherence_step()

        with caplog.at_level(logging.WARNING, logger="idhazh"):
            first = composed(encoder, step)
            second = composed(encoder, step)

        assert first.coherence is None
        assert first == second == composed(), "every other column is exactly what it was"
        assert_dropped_once_and_said_why(
            "coherence", caplog, capsys.readouterr().err,
            error="SearchEncoderError", distributions=(),
        )

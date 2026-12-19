"""Does the parity instrument measure the real arms, and can it fail the way it exists to?

These tests run Python's encoder in process and the TypeScript search process through its real
route (`real_search_encoder`) on the committed model; nothing is recorded or replayed. One of
them plants the defect the plan measured - an encoder that pads a batch - to show the instrument
catches it, because an oracle that cannot fail proves nothing.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from support.paths import CONFIG_DIR, REPO_ROOT
from support.search_encoder_service import SearchEncoderServer

from idhazh import classification, config
from idhazh.ask_search_encoder import SEARCH_ENCODER_BINDING_VARIABLE
from idhazh.contracts.knobs.assist import AssistConfig
from utilities.check_arm_reproduces_itself import check_reproduction
from utilities.compare_vector_pairs import compare_arms
from utilities.decide_dev_labels import decide_for_arm, load_tag_context
from utilities.encode_named_texts import bytes_by_key, encode_all
from utilities.encode_with_python_arm import python_encoder, python_token_ids
from utilities.encode_with_service_arm import service_encoder, service_token_ids
from utilities.measure_encoder_parity import main
from utilities.read_parity_inputs import (
    BOUNDARY_TEXTS,
    DevArticle,
    read_published_day,
)

pytestmark = pytest.mark.slow

ASSIST = AssistConfig()
CAP = ASSIST.max_tokens
#: A day whose arithmetic was repaired once, and which is committed whole: ten items.
SMALL_DAY = "2026-08-22"
# The tokenizer's own ids for these, which the search encoder's tests and the reader agree on.
BOUNDARY_IDS = [101, 1037, 100, 1038, 102]
SOLAR = "Solar capacity rose."
SOLAR_IDS = [101, 5943, 3977, 3123, 1012, 102]


def test_the_service_ids_are_its_loaders_and_carry_the_running_identity(
    real_search_encoder: SearchEncoderServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    texts = [*BOUNDARY_TEXTS, SOLAR]

    from_the_service = service_token_ids(REPO_ROOT, texts, CAP, timeout_seconds=120)

    assert from_the_service == [BOUNDARY_IDS, BOUNDARY_IDS, SOLAR_IDS]
    assert python_token_ids(REPO_ROOT, texts, CAP) == from_the_service
    other = real_search_encoder.binding()
    other["encoder"]["graph_optimization_level"] = "basic"
    monkeypatch.setenv(SEARCH_ENCODER_BINDING_VARIABLE, json.dumps(other))
    with pytest.raises(RuntimeError, match="different encoder"):
        service_token_ids(REPO_ROOT, texts, CAP, timeout_seconds=120)


class PaddedBatchEncoder:
    """The defect the plan measured: a batch padded to its longest text, so a text's vector
    depends on what it was encoded beside. Real tokenizer, real model, wrong arithmetic."""

    def __init__(self) -> None:
        from tokenizers import Padding, Tokenizer, Truncation

        from idhazh import embed

        tokenizer = Tokenizer.from_file(str(REPO_ROOT / embed.TOKENIZER_RELPATH))
        tokenizer.truncation = Truncation(max_length=CAP)
        tokenizer.padding = Padding(
            direction="right", pad_id=0, pad_type_id=0, pad_token="[PAD]", length=None
        )
        self._tokenizer = tokenizer.compile()
        self._session = embed.build_encoder_session(REPO_ROOT / embed.ONNX_RELPATH)

    def encode(self, texts: list[str]) -> list[list[float]]:
        encodings = self._tokenizer.encode_batch(texts)
        ids = np.array([e.ids for e in encodings], dtype=np.int64)
        mask = np.array([e.attention_mask for e in encodings], dtype=np.int64)
        hidden = self._session.run(
            None,
            {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)},
        )[0]
        weights = mask[..., None].astype(np.float32)
        pooled = (hidden * weights).sum(axis=1) / np.clip(weights.sum(axis=1), 1e-9, None)
        pooled /= np.clip(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-9, None)
        return [row.tolist() for row in pooled]


#: Texts of growing length, so a batch of them pads differently as its members change.
GROWING = [f"Sentence {n} " + "word " * (3 * n) + "ends." for n in range(24)]


def test_each_arm_reproduces_itself_and_an_encoder_that_pads_a_batch_does_not(
    real_search_encoder: SearchEncoderServer,
) -> None:
    for name, encoder in (
        ("python", python_encoder(REPO_ROOT, ASSIST, CAP)),
        ("service", service_encoder(CAP, CONFIG_DIR)),
    ):
        first = encode_all(encoder, GROWING, name)
        assert check_reproduction(name, encoder, first, GROWING[:12]).reproduces, name

    padded = PaddedBatchEncoder()
    first = encode_all(padded, GROWING, "padded")
    fault = check_reproduction("padded", padded, first, GROWING[:12])

    assert not fault.reproduces
    assert fault.extended_to_every_text
    assert fault.texts_checked == len(GROWING)


def test_the_floor_and_the_code_difference_cover_exactly_the_named_day(
    real_search_encoder: SearchEncoderServer,
) -> None:
    day = read_published_day(
        REPO_ROOT, SMALL_DAY, min_readable_letter_share=ASSIST.min_readable_letter_share
    )
    texts = {day.key(item): item.text for item in day.earning}
    python = encode_all(python_encoder(REPO_ROOT, ASSIST, CAP), list(texts.values()), "python")
    service = encode_all(service_encoder(CAP, CONFIG_DIR), list(texts.values()), "service")

    comparison = compare_arms(
        list(texts),
        day.committed_by_key(),
        bytes_by_key(texts, python),
        bytes_by_key(texts, service),
        python_floats={key: python[text] for key, text in texts.items()},
        service_floats={key: service[text] for key, text in texts.items()},
    )

    assert len(texts) == len(day.earning) > 0
    assert comparison.coverage.complete
    assert comparison.keys == tuple(texts)
    assert comparison.service_against_python.keys == comparison.python_against_committed.keys


@pytest.mark.parametrize("arm_name", ["python", "service"])
def test_each_arm_scores_and_decides_with_production_evidence(
    real_search_encoder: SearchEncoderServer, arm_name: str,
) -> None:
    settings = config.load(CONFIG_DIR)
    encoding = settings.app.classification_encoding
    assert encoding is not None
    context, _ = load_tag_context(settings, encoding, REPO_ROOT)
    bodies = [group.targets[0].text for group in context.groups]
    articles = [DevArticle(f"{n:064x}", f"Reporting. {body}") for n, body in enumerate(bodies)]
    if arm_name == "python":
        encoder = python_encoder(REPO_ROOT, settings.app.assist, encoding.max_tokens)
        comparison = classification.encode_targets(context, encoder)
    else:
        encoder = service_encoder(encoding.max_tokens, CONFIG_DIR)
        comparison = classification.load_context(
            config=encoding, repo_root=REPO_ROOT, config_dir=CONFIG_DIR,
            taxonomy=settings.taxonomy, watchlist=settings.watchlist,
        )
    sections, tags = classification.current_label_groups(comparison)

    arm = decide_for_arm(
        context,
        encoder,
        articles,
        max_items=settings.app.run.safety_ceiling_per_run,
        timeout_seconds=120,
    )

    for article, body in zip(articles, bodies, strict=True):
        evidence, fields = classification.collect_label_evidence(
            "item-01", "Reporting", body, comparison, sections=sections, tags=tags
        )
        scores = arm.scores[article.url_key]
        assert scores[sections.config.id] == evidence["sections"]
        assert scores[tags.config.id] == evidence["tags"]
        decision = arm.decisions[article.url_key]
        events, entities = fields["events"], fields["entities"]
        assert isinstance(events, list | tuple) and isinstance(entities, list | tuple)
        assert decision.events == tuple(events)
        assert decision.entities == tuple(entities)


def tiny_named_inputs(root: Path) -> list[str]:
    """Two labelled queries over two committed August days and three dev articles of our own."""
    days = [
        read_published_day(
            REPO_ROOT, date, min_readable_letter_share=ASSIST.min_readable_letter_share
        )
        for date in ("2026-08-21", SMALL_DAY)
    ]
    (root / "tests" / "fixtures" / "search").mkdir(parents=True)
    queries = [
        {
            "id": f"q{n}",
            "query": f"a question about story {n}",
            "intent": "the story the question is about",
            "relevant": [{"date": day.date, "item_id": day.items[n].item_id} for day in days],
        }
        for n in range(2)
    ]
    (root / "tests/fixtures/search/retrieval-queries.json").write_text(
        json.dumps({"queries": queries}), encoding="utf-8"
    )
    dataset = root / "corpus" / "reference-dataset-1"
    (dataset / "splits").mkdir(parents=True)
    (dataset / "articles").mkdir()
    keys = [f"{n:064x}" for n in (1, 2, 3)]
    (dataset / "splits" / "dev.txt").write_text("\n".join(keys) + "\n", encoding="utf-8")
    rows = [{"url_key": key, "title": f"Planted headline {n}"} for n, key in enumerate(keys)]
    (dataset / "dataset.jsonl").write_text("\n".join(json.dumps(r) for r in rows), encoding="utf-8")
    for n, key in enumerate(keys):
        body = f"Planted body {n} about the economy and a trade deal between two countries."
        (dataset / "articles" / f"{key}.txt").write_text(body, encoding="utf-8")
    return keys


def test_a_run_over_tiny_named_inputs_accounts_for_every_one_and_writes_no_text(
    real_search_encoder: SearchEncoderServer, tmp_path: Path
) -> None:
    inputs_root = tmp_path / "inputs"
    inputs_root.mkdir()
    keys = tiny_named_inputs(inputs_root)
    day = read_published_day(
        REPO_ROOT, SMALL_DAY, min_readable_letter_share=ASSIST.min_readable_letter_share
    )
    out = tmp_path / "reading.json"

    code = main(
        [
            "--root", str(REPO_ROOT), "--inputs-root", str(inputs_root), "--day", SMALL_DAY,
            "--out", str(out),
            "--statistic", "p2", "--statistic", "p3", "--statistic", "p4", "--statistic", "p5",
            "--statistic", "p7",
        ]
    )  # fmt: skip

    written = out.read_text(encoding="utf-8")
    reading: dict[str, Any] = json.loads(written)
    assert code == 0
    named = len(day.earning)
    assert reading["day_vectors"]["coverage"] == {"named": named, "covered": named, "set_aside": {}}
    assert reading["tag_decisions"]["coverage"] == {
        "named": len(keys), "covered": len(keys), "set_aside": {},
    }  # fmt: skip
    assert reading["tag_decisions"]["decisions"] == 4 * len(keys)
    assert reading["recall"]["coverage"]["named"] == reading["recall"]["coverage"]["covered"]
    assert all(r["identical"] == r["texts_checked"] for r in reading["reproduces_itself"])
    assert {"P2", "P3", "P4", "P7", "Oracle"} == {v["statistic"] for v in reading["verdicts"]}
    # Counts, ids and numbers only: no headline, summary or article word reaches the reading.
    for item in day.items:
        assert item.title not in written
        assert item.summary not in written
    assert "Planted" not in written


def test_a_run_refuses_a_service_that_is_not_at_the_level_it_was_told_to_expect(
    real_search_encoder: SearchEncoderServer, tmp_path: Path
) -> None:
    with pytest.raises(SystemExit, match="graph level"):
        main(["--day", SMALL_DAY, "--out", str(tmp_path / "x.json"), "--graph-level", "basic"])

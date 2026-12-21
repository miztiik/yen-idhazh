"""Does the parity instrument measure the real service, and can it fail the way it exists to?

These tests run the TypeScript search process through its real route (`real_search_encoder`) on the
committed model; nothing is recorded or replayed. One of them plants the defect an earlier
measurement found - a vector that depends on what its text was encoded beside - on the real
service, to show the instrument catches it, because an oracle that cannot fail proves nothing.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from support.paths import CONFIG_DIR, REPO_ROOT
from support.search_encoder_service import SearchEncoderServer

from idhazh.ask_search_encoder import SEARCH_ENCODER_BINDING_VARIABLE
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.declare_encoder_protocol import Encoder
from idhazh.evals.retrieval import DIGEST_RELDIR
from utilities.check_arm_reproduces_itself import check_reproduction
from utilities.compare_vector_pairs import compare_with_committed
from utilities.encode_named_texts import bytes_by_key, encode_all
from utilities.encode_with_service_arm import service_encoder, service_token_ids
from utilities.measure_encoder_parity import main
from utilities.named_inputs import day_files
from utilities.read_parity_inputs import BOUNDARY_TEXTS, read_published_day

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
    other = real_search_encoder.binding()
    other["encoder"]["graph_optimization_level"] = "basic"
    monkeypatch.setenv(SEARCH_ENCODER_BINDING_VARIABLE, json.dumps(other))
    with pytest.raises(RuntimeError, match="different encoder"):
        service_token_ids(REPO_ROOT, texts, CAP, timeout_seconds=120)


class NeighbourLeakingEncoder:
    """The defect an earlier measurement found: a text's vector depends on what it travelled with.

    Each text is encoded after the one before it in its batch. The model and the route are the real
    service's; only the composition is wrong.
    """

    def __init__(self, inner: Encoder) -> None:
        self._inner = inner

    def encode(self, texts: list[str]) -> list[list[float]]:
        leaked = [text if index == 0 else f"{texts[index - 1]} {text}" for index, text in enumerate(texts)]
        return self._inner.encode(leaked)


#: Texts of growing length, so the batches of a pass and of a regrouped pass hold other neighbours.
GROWING = [f"Sentence {n} " + "word " * (3 * n) + "ends." for n in range(24)]


def test_the_service_reproduces_itself_and_an_encoder_that_leaks_neighbours_does_not(
    real_search_encoder: SearchEncoderServer,
) -> None:
    service = service_encoder(CAP, CONFIG_DIR)
    first = encode_all(service, GROWING, "service")
    assert check_reproduction("service", service, first, GROWING[:12]).reproduces

    leaking = NeighbourLeakingEncoder(service)
    first = encode_all(leaking, GROWING, "leaking")
    fault = check_reproduction("leaking", leaking, first, GROWING[:12])

    assert not fault.reproduces
    assert fault.extended_to_every_text
    assert fault.texts_checked == len(GROWING)


def test_the_comparison_covers_exactly_the_named_day(
    real_search_encoder: SearchEncoderServer,
) -> None:
    day = read_published_day(
        REPO_ROOT, SMALL_DAY, min_readable_letter_share=ASSIST.min_readable_letter_share
    )
    texts = {day.key(item): item.text for item in day.earning}
    service = encode_all(service_encoder(CAP, CONFIG_DIR), list(texts.values()), "service")

    comparison = compare_with_committed(
        list(texts), day.committed_by_key(), bytes_by_key(texts, service)
    )

    assert len(texts) == len(day.earning) > 0
    assert comparison.coverage.complete
    assert comparison.keys == tuple(texts)
    assert comparison.service_against_committed.keys == comparison.keys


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
    tiny_named_inputs(inputs_root)
    day = read_published_day(
        REPO_ROOT, SMALL_DAY, min_readable_letter_share=ASSIST.min_readable_letter_share
    )
    (path,) = day_files(REPO_ROOT / DIGEST_RELDIR, [SMALL_DAY])
    published = DigestDay.from_json(path.read_text(encoding="utf-8"))
    out = tmp_path / "reading.json"

    code = main(
        [
            "--root", str(REPO_ROOT), "--inputs-root", str(inputs_root), "--day", SMALL_DAY,
            "--out", str(out),
        ]
    )  # fmt: skip

    written = out.read_text(encoding="utf-8")
    reading: dict[str, Any] = json.loads(written)
    assert code == 0
    named = len(day.earning)
    assert reading["day_vectors"]["coverage"] == {"named": named, "covered": named, "set_aside": {}}
    assert reading["recall"]["coverage"]["named"] == reading["recall"]["coverage"]["covered"]
    assert all(
        read["coverage"]["named"] == read["coverage"]["covered"]
        for read in reading["token_ids"].values()
    )
    assert set(reading["dropped_tokens"]) == {"day", "retrieval_days", "dev_articles"}
    assert reading["reproduces_itself"]["identical"] == reading["reproduces_itself"]["texts_checked"]
    assert {"P1", "P2", "P3", "Oracle"} == {v["statistic"] for v in reading["verdicts"]}
    assert reading["graph_level"] == "all"
    # Counts, ids and numbers only: no headline, summary or article word reaches the reading.
    for item in published.items:
        assert item.title not in written
        assert item.summary not in written
    assert "Planted" not in written

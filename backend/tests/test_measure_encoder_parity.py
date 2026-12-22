"""Does the parity instrument count what it was named, and tell a real difference from noise?

Everything here is in memory or in `tmp_path`: literal vectors, literal ids, hand-built days. The
real service is the subject of `test_measure_encoder_parity_arms.py`. Each test names the edit that
would make it fail.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from support.paths import REPO_ROOT, read_text

from idhazh.evals.retrieval import LabelledQuery
from utilities.account_for_coverage import Coverage, cover, describe_shortfall
from utilities.compare_token_ids import InputIds, compare_ids, compare_input
from utilities.compare_vector_pairs import (
    CommittedComparison,
    compare_bytes,
    compare_neighbours,
    compare_with_committed,
)
from utilities.count_dropped_tokens import read_cap
from utilities.judge_parity_readings import (
    Thresholds,
    Verdict,
    judge_day_vectors,
    judge_recall,
    judge_token_ids,
)
from utilities.measure_recall_by_arm import measure_recall
from utilities.read_parity_inputs import (
    BOUNDARY_TEXTS,
    PublishedDay,
    PublishedItem,
    read_dev_articles,
    read_published_day,
)
from utilities.read_reader_token_ids import read_reader_token_ids
from utilities.read_untruncated_lengths import read_untruncated_lengths
from utilities.record_parity_conditions import parse_cpuinfo
from utilities.write_parity_reading import jsonable, render_verdicts


def bytes_of(index: int, shift: int = 0, width: int = 6) -> bytes:
    """A signed-byte vector per index; `shift` moves every byte by exactly that many quanta."""
    return bytes(
        (((index * 31 + column * 17) % 100 - 50) + shift) & 0xFF for column in range(width)
    )


def one_byte_moved(of: int, quanta: int) -> CommittedComparison:
    """The service holds the committed bytes of `of` vectors, bar one byte moved by `quanta`."""
    committed = {f"d/{n}": bytes_of(n) for n in range(of)}
    first = bytearray(committed["d/0"])
    first[0] = (first[0] + quanta) & 0xFF
    service = {**committed, "d/0": bytes(first)}
    return compare_with_committed(list(committed), committed, service)


# -- coverage -------------------------------------------------------------------------------


def test_coverage_notices_an_input_that_vanished_or_appeared() -> None:
    assert not Coverage(named=("a", "b"), covered=("a",)).accounts_for_every_input()
    assert not Coverage(named=("a",), covered=("a", "c")).accounts_for_every_input()
    set_aside = cover(["a", "b"], ["a"], {"no vector": ["b"]})
    assert set_aside.accounts_for_every_input()
    assert not set_aside.complete
    assert set_aside.counts() == {"named": 2, "covered": 1, "set_aside": {"no vector": 1}}
    assert cover(["a", "b"], ["b", "a"]).complete


# -- vector pairs ---------------------------------------------------------------------------


def test_a_byte_difference_is_signed_so_a_wraparound_is_two_quanta_not_254() -> None:
    reading = compare_bytes(["k"], {"k": bytes([255, 0, 0, 0])}, {"k": bytes([1, 0, 0, 0])})

    assert reading.worst_byte_delta == 2
    assert reading.byte_delta_histogram == (3, 0, 1, 0, 0)
    assert reading.byte_identical_vectors == 0


def test_identical_bytes_are_byte_clean_and_a_one_quantum_shift_is_one_quantum() -> None:
    reading = compare_bytes(
        ["a", "b"],
        {"a": bytes_of(1), "b": bytes_of(2)},
        {"a": bytes_of(1), "b": bytes_of(2, shift=1)},
    )

    assert reading.byte_identical_vectors == 1
    assert reading.worst_byte_delta == 1
    assert reading.vectors_past_one_quantum == 0
    assert reading.worst_rows[0].key == "b"


def test_a_vector_with_no_committed_bytes_is_set_aside_and_the_rest_are_read_over_one_list() -> None:
    keys = [f"day/item-{n}" for n in range(13)]
    committed = {key: bytes_of(n) for n, key in enumerate(keys) if n != 4}
    service = {key: bytes_of(n, shift=2) for n, key in enumerate(keys)}

    comparison = compare_with_committed(keys, committed, service)

    assert comparison.service_against_committed.keys == comparison.coverage.covered
    assert "day/item-4" not in comparison.keys
    assert comparison.coverage.set_aside["no committed vector"] == ("day/item-4",)
    assert comparison.coverage.accounts_for_every_input()
    assert comparison.neighbours_service_against_committed is not None


def test_neighbour_lists_name_the_boundary_a_swap_crossed() -> None:
    keys = [f"item-{n}" for n in range(14)]
    left = {key: bytes([100 - 6 * n, 4 * n, 0, 0]) for n, key in enumerate(keys)}
    right = dict(left)
    right["item-3"], right["item-12"] = left["item-12"], left["item-3"]

    same = compare_neighbours(keys, left, dict(left))
    moved = compare_neighbours(keys, left, right)

    assert (same.identical_lists, same.mean_overlap) == (len(keys), 1.0)
    assert moved.identical_lists < len(keys)
    assert moved.differing
    assert all(gap >= 0 for _, gap in moved.differing)


# -- token ids and caps ---------------------------------------------------------------------


def test_a_missing_closing_separator_is_told_apart_from_a_changed_token() -> None:
    cap, separator = 4, 102
    reader_cut = {"long": [101, 7, 8, 9], "moved": [101, 7, 8, 9]}
    kept = {"long": [101, 7, 8, separator], "moved": [101, 5, 8, separator]}

    reading = compare_ids(["long", "moved"], kept, reader_cut, cap=cap, separator_id=separator)

    assert (reading.misses, reading.closing_separator_only, reading.other) == (2, 1, 1)
    assert reading.other_keys == ("moved",)


def test_a_text_one_reader_did_not_read_cannot_pass_through_a_verdict() -> None:
    ids = {"service": {"a": [1]}, "reader_node": {"a": [1]}, "reader_bun": {}}
    read = compare_input(["a"], ids, cap=256, separator_id=102)

    assert not read.coverage.accounts_for_every_input()
    with pytest.raises(ValueError, match="lost or invented"):
        judge_token_ids({"day": read}, Thresholds())


def test_the_ids_hold_when_the_only_difference_is_the_separator_the_reader_drops() -> None:
    cap, separator = 4, 102
    service = {"long": [101, 7, 8, separator], "other": [101, 5, 8, separator]}
    reader = {"long": [101, 7, 8, 9], "other": [101, 5, 8, separator]}
    moved_reader = {**reader, "other": [101, 6, 8, separator]}

    def read(node: dict[str, list[int]]) -> dict[str, InputIds]:
        ids = {"service": service, "reader_node": node, "reader_bun": reader}
        return {"day": compare_input(["long", "other"], ids, cap=cap, separator_id=separator)}

    assert judge_token_ids(read(reader), Thresholds()).holds is True
    assert judge_token_ids(read(moved_reader), Thresholds()).holds is False


def test_a_cap_counts_the_texts_it_cuts_and_the_tokens_it_drops() -> None:
    reading = read_cap([10, 300, 400, 600], 256)

    assert (reading.texts, reading.cut) == (4, 3)
    assert (reading.dropped_p50, reading.dropped_max) == (144, 344)
    assert reading.tokens_read_share == pytest.approx((10 + 3 * 256) / 1310)


# -- recall ---------------------------------------------------------------------------------


def a_day(date: str, vectors: dict[str, bytes]) -> PublishedDay:
    items = tuple(PublishedItem(i, f"text {i}", True) for i in vectors)
    return PublishedDay(date=date, items=items, committed=vectors)


def test_recall_lists_the_answer_a_corpus_lost_and_alternates_the_days() -> None:
    near, far = bytes([127, 0, 0, 0]), bytes([20, 125, 0, 0])
    days = [a_day("2026-08-21", {"a": near, "b": far}), a_day("2026-08-22", {"c": near, "d": far})]
    query = LabelledQuery(
        id="q",
        query="axis",
        intent="the first axis",
        relevant=(("2026-08-21", "a"), ("2026-08-22", "c")),
    )
    service = {
        "2026-08-21/a": near,
        "2026-08-21/b": far,
        "2026-08-22/c": far,
        "2026-08-22/d": far,
    }

    reading = measure_recall(
        days, (query,), [[1.0, 0.0, 0.0, 0.0]], service_bytes=service, limit=10, floor=0.35
    )

    assert (reading.found("committed"), reading.found("service")) == (2, 1)
    # The first day alone from the service changes nothing; the second day from it loses `c`.
    assert reading.found("mixed_service_on_days_1_3_5") == 2
    assert reading.found("mixed_service_on_days_2_4_6") == 1
    (moved,) = reading.moved
    assert (moved.direction, moved.key) == ("lost", "2026-08-22/c")
    assert moved.gap_to_floor is not None and moved.gap_to_floor < 0
    assert reading.coverage.accounts_for_every_input()
    assert judge_recall(reading, Thresholds()).holds is True
    assert judge_recall(reading, Thresholds(answers_lost_allowed=0)).holds is False


# -- verdicts -------------------------------------------------------------------------------


def test_the_service_is_held_to_the_recorded_floor_on_bytes_and_steps() -> None:
    assert judge_day_vectors(one_byte_moved(of=100, quanta=1), Thresholds()).holds is True
    assert judge_day_vectors(one_byte_moved(of=100, quanta=3), Thresholds()).holds is False
    stricter = Thresholds(floor_worst_byte_delta=0)
    assert judge_day_vectors(one_byte_moved(of=100, quanta=1), stricter).holds is False


def test_a_service_that_moves_every_byte_is_wider_than_the_floors_share_of_bytes() -> None:
    committed = {f"d/{n}": bytes_of(n) for n in range(12)}
    service = {key: bytes_of(n, shift=1) for n, key in enumerate(committed)}
    comparison = compare_with_committed(list(committed), committed, service)

    assert judge_day_vectors(comparison, Thresholds()).holds is False
    assert judge_day_vectors(comparison, Thresholds(floor_differing_byte_share=1.0)).holds is True


def test_a_vector_further_than_the_floors_cosine_is_wider_than_the_floor() -> None:
    comparison = one_byte_moved(of=100, quanta=1)

    assert judge_day_vectors(comparison, Thresholds(floor_worst_cosine=0.99)).holds is True
    assert judge_day_vectors(comparison, Thresholds(floor_worst_cosine=1.0)).holds is False


def test_thresholds_refuse_an_impossible_value_and_failed_rows_print_first() -> None:
    with pytest.raises(ValueError, match="share"):
        Thresholds(floor_differing_byte_share=1.5)
    with pytest.raises(ValueError, match="negative"):
        Thresholds(answers_lost_allowed=-1)
    with pytest.raises(ValueError, match="cosine"):
        Thresholds(floor_worst_cosine=2.0)
    held = Verdict("P1", "standing", True, "", "reads the same ids")
    failed = Verdict("P2", "standing", False, "", "differs by three quanta")
    undecided = Verdict("P3", "standing", None, "", "thin")

    lines = render_verdicts([held, undecided, failed]).splitlines()

    assert [line.split()[0] for line in lines] == ["P2", "P3", "P1"]
    assert "FAILED" in lines[0] and "UNDECIDED" in lines[1] and "holds" in lines[2]


def test_a_verdict_over_fewer_inputs_than_named_says_how_many_and_why() -> None:
    short = cover(["a", "b", "c"], ["a", "b"], {"no vector": ["c"]})
    whole = cover(["d"], ["d"])

    assert describe_shortfall([whole]) == ""
    assert describe_shortfall([short, whole]) == "read 3 of 4 named, 1 set aside: no vector"
    line = render_verdicts([Verdict("P2", "standing", False, describe_shortfall([short]), "gap")])
    assert "(incomplete: read 2 of 3 named, 1 set aside: no vector)" in line


# -- named inputs ---------------------------------------------------------------------------


def test_a_named_day_that_is_not_published_raises_instead_of_shrinking_the_denominator(
    tmp_path: Path,
) -> None:
    with pytest.raises(FileNotFoundError):
        read_published_day(tmp_path, "2026-01-01", min_readable_letter_share=0.5)


def test_the_dev_reader_takes_the_named_split_and_never_a_label_or_the_other_split(
    tmp_path: Path,
) -> None:
    dataset = tmp_path / "corpus" / "reference-dataset-1"
    (dataset / "splits").mkdir(parents=True)
    (dataset / "articles").mkdir()
    dev, test = "a" * 64, "b" * 64
    (dataset / "splits" / "dev.txt").write_text(f"{dev}\n", encoding="utf-8")
    rows = [
        {"url_key": dev, "title": "A dev headline", "labels": {"desk": "PLANTED-LABEL"}},
        {"url_key": test, "title": "A test headline", "labels": {"desk": "PLANTED-LABEL"}},
    ]
    (dataset / "dataset.jsonl").write_text("\n".join(json.dumps(r) for r in rows), encoding="utf-8")
    (dataset / "articles" / f"{dev}.txt").write_text("The dev body.", encoding="utf-8")
    (dataset / "articles" / f"{test}.txt").write_text("PLANTED-TEST-BODY", encoding="utf-8")

    articles = read_dev_articles(tmp_path)

    assert [(a.url_key, a.text) for a in articles] == [(dev, "A dev headline. The dev body.")]
    assert "PLANTED" not in repr(articles)
    (dataset / "splits" / "dev.txt").write_text("../escape\n", encoding="utf-8")
    with pytest.raises(ValueError, match="64 hex"):
        read_dev_articles(tmp_path)


def test_the_boundary_strings_are_the_ones_the_search_encoders_own_test_holds() -> None:
    source = read_text(REPO_ROOT / "services" / "text-encoder" / "test" / "search-encoder.test.ts")

    for text in BOUNDARY_TEXTS:
        assert json.dumps(text) in source


# -- what is written ------------------------------------------------------------------------


def test_a_written_reading_names_keys_by_count_and_never_carries_a_text() -> None:
    reading = compare_bytes(
        ["secret-key"], {"secret-key": bytes_of(1)}, {"secret-key": bytes_of(1)}
    )

    written = jsonable({"vectors": reading, "coverage": cover(["k"], ["k"])})

    assert written["vectors"]["keys_read"] == 1
    assert "keys" not in written["vectors"]
    assert written["coverage"] == {"named": 1, "covered": 1, "set_aside": {}}


def test_the_cpu_a_reading_names_is_the_first_processors_model_and_sorted_flags() -> None:
    cpuinfo = (
        "processor\t: 0\nmodel name\t: Example CPU @ 3.00GHz\nflags\t\t: sse4_2 avx512f avx2\n\n"
        "processor\t: 1\nmodel name\t: Another CPU\nflags\t\t: sse2\n"
    )

    assert parse_cpuinfo(cpuinfo) == {
        "model_name": "Example CPU @ 3.00GHz",
        "flags": ["avx2", "avx512f", "sse4_2"],
    }
    assert parse_cpuinfo("") == {"model_name": "", "flags": []}


# -- the reader script's protocol -----------------------------------------------------------


def a_reader_script_answering(tmp_path: Path, ids: str) -> None:
    """A stand-in for the reader's script that answers the cap it is asked for with `ids`."""
    script = tmp_path / "frontend" / "scripts" / "tokenize-like-the-reader.mjs"
    script.parent.mkdir(parents=True)
    script.write_text(
        "console.log(JSON.stringify({ runtime: 'node', library_version: '0', "
        f"max_tokens: Number(process.argv.at(-1)), ids: {ids} }}));",
        encoding="utf-8",
    )


def test_a_reader_script_that_answers_another_cap_or_count_is_refused(tmp_path: Path) -> None:
    script = tmp_path / "frontend" / "scripts" / "tokenize-like-the-reader.mjs"
    script.parent.mkdir(parents=True)
    script.write_text(
        "console.log(JSON.stringify("
        '{ runtime: "node", library_version: "0", max_tokens: 7, ids: [] }));',
        encoding="utf-8",
    )

    with pytest.raises(RuntimeError, match="did not answer the request"):
        read_reader_token_ids(tmp_path, "node", ["one text"], 256, timeout_seconds=30)


def test_an_untruncated_length_is_the_count_the_reader_read_and_is_refused_at_the_cap(
    tmp_path: Path,
) -> None:
    a_reader_script_answering(tmp_path, "[[1, 2, 3, 4], [1, 2]]")

    assert read_untruncated_lengths(tmp_path, ["one", "two"], timeout_seconds=30) == [4, 2]
    assert read_untruncated_lengths(tmp_path, ["one", "two"], timeout_seconds=30, cap=10) == [4, 2]
    with pytest.raises(RuntimeError, match="was cut"):
        read_untruncated_lengths(tmp_path, ["one", "two"], timeout_seconds=30, cap=4)

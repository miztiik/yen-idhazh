"""Does this attempt's draw match its declaration, and did its returns come from that draw?"""

from __future__ import annotations

import csv
from collections import Counter
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from idhazh.contracts.base import StalePayloadError
from idhazh.contracts.story_similarity_draw_sampling import ContentSimilarityDrawSampling
from idhazh.contracts.story_similarity_pair_verdict import PairBucket, StorySimilarityPairVerdict

type SliceKey = tuple[float, float, PairBucket]


class DrawMismatchError(ValueError):
    """The draw or a return cannot be reconciled with its preparation."""


def read_draw_rows(path: Path) -> tuple[StorySimilarityPairVerdict, ...]:
    if not path.is_file():
        raise FileNotFoundError(
            f"{path.name} does not exist, so the pairs the night drew are unknown and the "
            "pool of each lightly sampled end would be filed as empty"
        )
    with path.open("r", encoding="utf-8", newline="") as handle:
        return tuple(StorySimilarityPairVerdict.from_csv_row(row) for row in csv.DictReader(handle))


def index_rows(
    rows: Sequence[StorySimilarityPairVerdict], *, date: str, run_id: str, source: str
) -> dict[str, StorySimilarityPairVerdict]:
    indexed: dict[str, StorySimilarityPairVerdict] = {}
    for row in rows:
        if (row.date, row.run_id) != (date, run_id):
            raise DrawMismatchError(f"{source}_identity")
        if row.pair_key in indexed:
            raise DrawMismatchError(f"{source}_duplicate_key")
        indexed[row.pair_key] = row
    return indexed


def slice_key(row: StorySimilarityPairVerdict) -> SliceKey:
    return row.slice_low, row.slice_high, row.bucket


def _slice_size(row: StorySimilarityPairVerdict) -> tuple[int, int]:
    return row.slice_pairs_available, row.slice_pairs_judged


def draw_slice_counts(
    drawn: Iterable[StorySimilarityPairVerdict],
) -> dict[SliceKey, tuple[int, int]]:
    declared: dict[SliceKey, tuple[int, int]] = {}
    counted: Counter[SliceKey] = Counter()
    for row in drawn:
        key = slice_key(row)
        counts = _slice_size(row)
        if declared.setdefault(key, counts) != counts:
            raise DrawMismatchError("draw_slice_count_conflict")
        counted[key] += 1
    if any(counted[key] != taken for key, (_, taken) in declared.items()):
        raise DrawMismatchError("draw_slice_size")
    return declared


def matched_returns(
    drawn: Mapping[str, StorySimilarityPairVerdict],
    rows: Sequence[StorySimilarityPairVerdict],
    *,
    date: str,
    run_id: str,
) -> Iterator[tuple[StorySimilarityPairVerdict, StorySimilarityPairVerdict]]:
    """Match exact returns to original rows; missing returns are allowed."""
    for key, row in index_rows(rows, date=date, run_id=run_id, source="filed").items():
        original = drawn.get(key)
        if original is None:
            raise DrawMismatchError("filed_key_missing_from_draw")
        if row.similarity_score != original.similarity_score:
            raise DrawMismatchError("filed_score_mismatch")
        if row.work_part_index != original.work_part_index:
            raise DrawMismatchError("filed_shard_mismatch")
        if slice_key(row) != slice_key(original) or _slice_size(row) != _slice_size(original):
            raise DrawMismatchError("filed_slice_mismatch")
        yield row, original


def _references(row: StorySimilarityPairVerdict) -> tuple[float, float]:
    return row.lower_threshold_in_force, row.upper_threshold_in_force


def _score_terms(row: StorySimilarityPairVerdict) -> tuple[float, bool, str, float]:
    return row.cosine, row.headline, row.scorer_model, row.cosine_weight


@dataclass(frozen=True, slots=True)
class PreparedDraw:
    sampling: ContentSimilarityDrawSampling
    rows: tuple[StorySimilarityPairVerdict, ...]

    def verify_returns(self, rows: Sequence[StorySimilarityPairVerdict]) -> None:
        for row, original in matched_returns(
            {one.pair_key: one for one in self.rows},
            rows, date=self.sampling.date, run_id=self.sampling.run_id,
        ):
            if _references(row) != _references(original):
                raise DrawMismatchError("filed_sampling_reference_mismatch")
            if _score_terms(row) != _score_terms(original):
                raise DrawMismatchError("filed_scoring_terms_mismatch")


def read_prepared_draw(
    draw_path: Path, sampling_path: Path, *, date: str, run_id: str, attempt: int, shards: int,
) -> PreparedDraw:
    """Read both files after the Council has verified the ready receipt and its bytes."""
    try:
        sampling = ContentSimilarityDrawSampling.read(sampling_path)
    except (OSError, ValueError, StalePayloadError) as error:
        raise ValueError("the declared draw_sampling document is missing or invalid") from error
    if sampling.key() != (date, run_id, attempt):
        raise ValueError("the declared draw_sampling document names another date, run or attempt")

    rows = read_draw_rows(draw_path)
    if not 0 < len(rows) <= sampling.pair_budget:
        raise DrawMismatchError("ready_draw_size_outside_budget")
    drawn = index_rows(rows, date=date, run_id=run_id, source="draw")
    declared = {(one.low, one.high, one.bucket) for one in sampling.slices}
    for row in drawn.values():
        if _references(row) != (sampling.lower_threshold, sampling.merge_floor):
            raise DrawMismatchError("draw_sampling_reference_mismatch")
        if row.work_part_index >= shards:
            raise DrawMismatchError("draw_shard_outside_prepared_width")
        if slice_key(row) not in declared:
            raise DrawMismatchError("draw_slice_not_in_prepared_grid")
        score = row.similarity_score
        if not (row.slice_low <= score < row.slice_high or score == row.slice_high == 1):
            raise DrawMismatchError("draw_score_outside_prepared_slice")
    draw_slice_counts(drawn.values())
    return PreparedDraw(sampling, rows)

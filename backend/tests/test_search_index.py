"""Do Python search readers preserve the stored index schema and vector offsets?"""

from __future__ import annotations

from typing import Any

import pytest

from idhazh.contracts.base import canonical_json
from idhazh.contracts.search_index import SearchIndex, SearchIndexEntry
from idhazh.pack_vectors import DIMENSIONS, DTYPE, EMBEDDER_ID, VECTOR_SCALE


def index(entries: list[dict[str, Any]], **overrides: Any) -> SearchIndex:
    return SearchIndex.model_validate(
        {
            "month": "2026-08",
            "model_id": EMBEDDER_ID,
            "dimensions": DIMENSIONS,
            "dtype": DTYPE,
            "scale": VECTOR_SCALE,
            "entries": entries,
        }
        | overrides
    )


def entry(**overrides: Any) -> dict[str, Any]:
    return {
        "date": "2026-08-21",
        "item_id": "ai-01",
        "title": "A headline",
        "vertical": "ai",
        "vector": None,
    } | overrides


class TestTheShape:
    def test_a_read_and_rewritten_index_is_byte_identical(self) -> None:
        text = index([entry(vector=0), entry(item_id="ai-02", vector=DIMENSIONS)]).to_json()
        assert SearchIndex.from_json(text).to_json() == text

    def test_the_json_is_compact_and_ends_in_one_newline(self) -> None:
        built = index([entry(vector=0)])
        text = built.to_json()
        assert text.endswith("}\n")
        assert "\n" not in text[:-1]
        assert len(text) < len(canonical_json(built.model_dump(mode="json")))

    def test_an_item_with_no_vector_is_present_and_explicitly_null(self) -> None:
        built = index([entry(), entry(item_id="ai-02", vector=0)])
        assert built.entries[0].vector is None
        assert '"vector":null' in built.to_json()

    def test_both_cases_of_the_offset_field_are_in_the_schema(self) -> None:
        field = SearchIndex.json_schema()["$defs"]["SearchIndexEntry"]["properties"]["vector"]
        cases = field["anyOf"]
        assert {"type": "null"} in cases
        assert any(
            case.get("type") == "integer" and case.get("minimum") == 0 for case in cases
        )

    def test_an_offset_that_skips_a_vector_is_rejected(self) -> None:
        with pytest.raises(ValueError, match="the vectors before it end at"):
            index([entry(vector=0), entry(item_id="ai-02", vector=DIMENSIONS * 2)])

    def test_an_offset_that_is_not_a_whole_vector_in_is_rejected(self) -> None:
        with pytest.raises(ValueError, match="the vectors before it end at"):
            index([entry(vector=1)])

    def test_a_null_between_two_vectors_does_not_move_the_next_offset(self) -> None:
        built = index(
            [
                entry(vector=0),
                entry(item_id="ai-02"),
                entry(item_id="ai-03", vector=DIMENSIONS),
            ]
        )
        assert [item.vector for item in built.entries] == [0, None, DIMENSIONS]
        assert built.vector_bytes == DIMENSIONS * 2

    def test_a_date_from_another_month_is_rejected(self) -> None:
        with pytest.raises(ValueError, match="is not in month"):
            index([entry(date="2026-09-01")])

    def test_dates_never_go_backwards(self) -> None:
        with pytest.raises(ValueError, match="published order"):
            index([entry(date="2026-08-22"), entry(item_id="ai-02", date="2026-08-21")])

    def test_the_same_item_twice_on_one_date_is_rejected(self) -> None:
        with pytest.raises(ValueError, match="at most once on a date"):
            index([entry(), entry()])

    def test_the_same_item_id_on_two_dates_is_allowed(self) -> None:
        built = index([entry(), entry(date="2026-08-22")])
        assert [item.date for item in built.entries] == ["2026-08-21", "2026-08-22"]

    def test_an_item_id_that_is_not_addressed_by_its_vertical_is_rejected(self) -> None:
        with pytest.raises(ValueError, match="addressed"):
            index([entry(vertical="energy")])

    def test_a_scale_of_zero_is_rejected(self) -> None:
        with pytest.raises(ValueError):
            index([entry()], scale=0.0)

    def test_the_version_is_the_newest_changelog_entry(self) -> None:
        assert SearchIndex.schema_version() == SearchIndex.__changelog__[0].version
        assert index([entry()]).version == SearchIndex.schema_version()

    def test_an_entry_carries_no_summary(self) -> None:
        assert "summary" not in SearchIndexEntry.model_fields
        assert set(SearchIndexEntry.model_fields) == {
            "date",
            "item_id",
            "title",
            "vertical",
            "vector",
        }

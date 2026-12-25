"""Do item-health rows written before a column existed read it as unmeasured?"""

from __future__ import annotations

import pytest

from idhazh.contracts.base import derive_url_key
from idhazh.contracts.item_health import ItemHealthRow, ItemOutcome, ItemStage

pytestmark = pytest.mark.contract

URL = "https://blog.example-lab.org/2026/08/model-release"


@pytest.mark.parametrize(
    ("version", "added_later"),
    [
        ("2026-08-23", ("fetch_ms", "extract_ms", "summarize_ms", "analyze_ms")),
        ("2026-08-27", ("source_words_before_cap",)),
        ("2026-08-28", ("machine_shard",)),
    ],
)
def test_a_column_the_old_row_never_had_reads_as_unmeasured(
    version: str, added_later: tuple[str, ...]
) -> None:
    old = ItemHealthRow(
        version=version,
        date="2026-08-21",
        run_id="2026-08-21-1",
        item_id="article-0000000000000001",
        url_key=derive_url_key(URL),
        canonical_url=URL,
        vertical="ai",
        source_id="lab-blog",
        stage=ItemStage.PUBLISH,
        outcome=ItemOutcome.OK,
        source_words=1923,
    ).csv_row()
    for column in added_later:
        old.pop(column)

    row = ItemHealthRow.from_csv_row(old)

    assert [getattr(row, column) for column in added_later] == [None] * len(added_later)

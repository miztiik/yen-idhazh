"""Which class does the extractor give an article that a person can classify by eye?

The classification query is pinned at both ends: an article stating three
quantities that share a unit is `chartable`, and an article stating none is
`narrative`. The middle is its own class and is not either of them.

Every article here is built from one paragraph through the real extractor, so
the cost is what this file writes and never the archive behind it
(`CLAUDE.md` Guardrail #12). Nothing reads a committed day.
"""

from __future__ import annotations

import html
from typing import Final

import pytest
from support.paths import CONFIG_DIR

from idhazh import config, elements, extract
from idhazh.contracts.article import Article
from idhazh.contracts.base import derive_url_key
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.item_health import ElementClass
from idhazh.contracts.run_plan import PlannedItem
from idhazh.evals import metrics
from idhazh.fetch import FetchResult

APP: Final = config.load(CONFIG_DIR).app
ELEMENTS: Final = APP.elements
MIN_CHART_POINTS: Final = APP.visuals.min_chart_points

DATE: Final = "2026-08-20"

#: Four articles whose class a person can read off the sentence. The first two
#: state three megawatt figures each, which is chartable; the third states no
#: quantity at all; the fourth states one, which is neither.
BODIES: Final[tuple[tuple[str, ElementClass], ...]] = (
    (
        "The plant produced 1,200 MW in the first year, 1,450 MW in the second "
        "and 1,610 MW in the third.",
        ElementClass.CHARTABLE,
    ),
    (
        "Demand reached 820 MW on Monday, 910 MW on Tuesday and 975 MW on Wednesday.",
        ElementClass.CHARTABLE,
    ),
    (
        "The minister said the review would report before the summer recess.",
        ElementClass.NARRATIVE,
    ),
    (
        "The plant produced 1,200 MW last year, the operator said.",
        ElementClass.UNCLASSIFIED,
    ),
)


def _planned(item_id: str, url: str) -> PlannedItem:
    return PlannedItem(
        item_id=item_id,
        url_key=derive_url_key(url),
        canonical_url=url,
        source_id="probe",
        tier=1,
        rank_score=0.0,
        title="A grid story",
    )


def _article(body: str, *, item_id: str) -> Article:
    """One paragraph through the real extractor and the real sanitizer (Guardrail #7)."""
    page = (
        "<!DOCTYPE html><html><head><title>probe</title></head>"
        f"<body><article><p>{html.escape(body)}</p></article></body></html>"
    )
    url = f"https://probe.example/{item_id}"
    return extract.to_article(
        _planned(item_id, url),
        FetchResult(outcome=FetchOutcome.OK, status=200, body=page.encode("utf-8")),
        config=APP.extract,
        fetched_at=f"{DATE}T06:00:00Z",
    )


def _item_id(index: int) -> str:
    return f"article-{index:016d}"


# --- the classification query, pinned at both ends -------------------------


@pytest.mark.parametrize(
    ("body", "expected"), BODIES, ids=[expected.value for _, expected in BODIES],
)
def test_the_class_is_the_one_a_person_reads_off_the_sentence(
    body: str, expected: ElementClass
) -> None:
    table = elements.element_table(_article(body, item_id=_item_id(1)), config=ELEMENTS)
    assert elements.classify(table, min_chart_points=MIN_CHART_POINTS) is expected


def test_the_chartable_end_really_does_state_three_quantities_of_one_unit() -> None:
    """The counter-oracle. A class read off an empty table proves the table, not the query."""
    table = elements.element_table(_article(BODIES[0][0], item_id=_item_id(1)), config=ELEMENTS)
    units = [element.unit for element in table.elements if element.unit is not None]
    assert units == ["mw", "mw", "mw"]


def test_the_narrative_end_really_does_state_no_quantity() -> None:
    table = elements.element_table(_article(BODIES[2][0], item_id=_item_id(3)), config=ELEMENTS)
    assert table.elements == []


def test_a_rate_over_nothing_is_not_zero() -> None:
    assert metrics.extractable_but_unused_rate(chartable_published=0, chartable_charted=0) is None
    assert metrics.span_integrity_rate(items=0, passed=0) is None

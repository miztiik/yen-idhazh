"""Does a corpus made by the service find the answers a corpus made by Python finds?

The six labelled days are searched five ways with the production ranking twin
(`idhazh.evals.retrieval`): over the committed bytes (C), over vectors Python re-encoded (P), over
vectors the service encoded (T), and over two mixes in which the days alternate between the two, so
a reader's index that holds both arithmetics is read too. Query vectors are Python's and held
fixed, as a tab embeds its own query whichever writer made the corpus. The number is a lower bound
for the reason `retrieval.py` states: the labels were pooled from an index that saw part of the
corpus.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from idhazh.evals import retrieval
from idhazh.pack_vectors import dequantise
from utilities.account_for_coverage import Coverage, cover
from utilities.read_parity_inputs import PublishedDay

#: Printed per list, so a wide disagreement cannot flood the reading.
LISTED_ANSWERS = 30


@dataclass(frozen=True, slots=True)
class CorpusRecall:
    name: str
    answers_found: int
    gold_answers: int
    recall: float
    recall_reachable: float
    queries: int
    corpus_items: int
    corpus_searchable: int


@dataclass(frozen=True, slots=True)
class MovedAnswer:
    """A labelled answer that one corpus returns and the other does not, for one query."""

    query_id: str
    key: str
    direction: str
    score_service: float | None
    score_python: float | None
    #: In the corpus that lacks the answer: its score less the floor, and less the last slot's.
    gap_to_floor: float | None
    gap_to_last_slot: float | None


@dataclass(frozen=True, slots=True)
class RecallReading:
    coverage: Coverage
    gold_answers: int
    corpora: tuple[CorpusRecall, ...]
    moved: tuple[MovedAnswer, ...]
    moved_total: int

    def found(self, name: str) -> int:
        return next(corpus.answers_found for corpus in self.corpora if corpus.name == name)


def _corpus(days: Sequence[PublishedDay], stored: Mapping[str, bytes | None]) -> retrieval.Corpus:
    """Every published item of the named days, with a vector only where bytes are given."""
    items = []
    for day in days:
        for item in day.items:
            raw = stored.get(day.key(item))
            items.append(
                retrieval.CorpusItem(
                    date=day.date,
                    item_id=item.item_id,
                    entities=(),
                    vector=None if raw is None else tuple(dequantise(raw)),
                )
            )
    return retrieval.Corpus(items=tuple(items))


def _score(query: Sequence[float], vector: Sequence[float] | None) -> float | None:
    return None if vector is None else sum(a * b for a, b in zip(query, vector, strict=True))


def _answers_found(
    corpus: retrieval.Corpus,
    query: retrieval.LabelledQuery,
    vector: list[float],
    limit: int,
    floor: float,
) -> tuple[set[tuple[str, str]], list[retrieval.Hit]]:
    hits = retrieval.rank(corpus, vector, limit, floor)
    gold = set(query.relevant)
    return {hit.address for hit in hits if hit.address in gold}, hits


def _moved_answers(
    queries: tuple[retrieval.LabelledQuery, ...],
    query_vectors: list[list[float]],
    python: retrieval.Corpus,
    service: retrieval.Corpus,
    limit: int,
    floor: float,
) -> list[MovedAnswer]:
    python_vectors = {item.address: item.vector for item in python.items}
    service_vectors = {item.address: item.vector for item in service.items}
    moved: list[MovedAnswer] = []
    for query, vector in zip(queries, query_vectors, strict=True):
        found_python, hits_python = _answers_found(python, query, vector, limit, floor)
        found_service, hits_service = _answers_found(service, query, vector, limit, floor)
        for direction, addresses, absent_hits, absent_vectors in (
            ("lost", sorted(found_python - found_service), hits_service, service_vectors),
            ("gained", sorted(found_service - found_python), hits_python, python_vectors),
        ):
            last_slot = absent_hits[limit - 1].score if len(absent_hits) >= limit else None
            for address in addresses:
                absent = _score(vector, absent_vectors[address])
                moved.append(
                    MovedAnswer(
                        query_id=query.id,
                        key=f"{address[0]}/{address[1]}",
                        direction=direction,
                        score_service=_score(vector, service_vectors[address]),
                        score_python=_score(vector, python_vectors[address]),
                        gap_to_floor=None if absent is None else absent - floor,
                        gap_to_last_slot=(
                            None if absent is None or last_slot is None else absent - last_slot
                        ),
                    )
                )
    return moved


def measure_recall(
    days: Sequence[PublishedDay],
    queries: tuple[retrieval.LabelledQuery, ...],
    query_vectors: list[list[float]],
    *,
    python_bytes: Mapping[str, bytes],
    service_bytes: Mapping[str, bytes],
    limit: int,
    floor: float,
) -> RecallReading:
    """Recall at `limit` over the five corpora of the named days, and every answer that moved."""
    named = [day.key(item) for day in days for item in day.earning]
    coverage = cover(
        named,
        [key for key in named if key in python_bytes and key in service_bytes],
        {
            "no Python vector": [key for key in named if key not in python_bytes],
            "no service vector": [
                key for key in named if key in python_bytes and key not in service_bytes
            ],
        },
    )
    usable = set(coverage.covered)
    committed = {
        day.key(item): day.committed[item.item_id]
        for day in days
        for item in day.items
        if item.item_id in day.committed
    }
    python = {key: python_bytes[key] for key in usable}
    service = {key: service_bytes[key] for key in usable}

    def alternate(service_days: set[int]) -> dict[str, bytes | None]:
        mixed: dict[str, bytes | None] = {}
        for index, day in enumerate(days):
            source = service if index in service_days else python
            mixed.update({day.key(item): source.get(day.key(item)) for item in day.items})
        return mixed

    indexes = range(len(days))
    stored: dict[str, Mapping[str, bytes | None]] = {
        "committed": committed,
        "python": python,
        "service": service,
        "mixed_service_on_days_1_3_5": alternate({i for i in indexes if i % 2 == 0}),
        "mixed_service_on_days_2_4_6": alternate({i for i in indexes if i % 2 == 1}),
    }
    built = {name: _corpus(days, vectors) for name, vectors in stored.items()}
    reports = {
        name: retrieval.evaluate(corpus, queries, query_vectors, limit=limit, floor=floor)
        for name, corpus in built.items()
    }
    gold = sum(len(set(query.relevant)) for query in queries)
    moved = _moved_answers(queries, query_vectors, built["python"], built["service"], limit, floor)
    return RecallReading(
        coverage=coverage,
        gold_answers=gold,
        corpora=tuple(
            CorpusRecall(
                name=name,
                answers_found=sum(outcome.found for outcome in report.outcomes),
                gold_answers=gold,
                recall=report.recall,
                recall_reachable=report.recall_reachable,
                queries=report.n,
                corpus_items=report.corpus_items,
                corpus_searchable=report.corpus_searchable,
            )
            for name, report in reports.items()
        ),
        moved=tuple(moved[:LISTED_ANSWERS]),
        moved_total=len(moved),
    )

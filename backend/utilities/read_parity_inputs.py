"""Which texts, committed bytes and labels does one parity measurement read, and how many of each?

Every input is named by its caller or by a committed file that is itself fixed: one UTC day, the
labelled-query file and the six days it names, the dev split's list, and two boundary strings held
here. Nothing is found by listing a directory, so the cost of a read is the size of the names
(CLAUDE.md Guardrail #12). An input that was named and is absent raises; a day silently skipped
would shrink a statistic's denominator without a word.

Article text is read into memory and handed to the encoders and nothing else. No reader of this
module's results ever sees it: statistics are reported by key, never by text.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from idhazh import ledger
from idhazh.choose_searchable_text import is_readable, text_for
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.evals.retrieval import DIGEST_RELDIR, LabelledQuery, load_queries
from idhazh.pack_vectors import DIMENSIONS, DTYPE, EMBEDDER_ID, vector_bytes
from utilities.named_inputs import day_files

#: Two strings whose token ids the browser fixed at a punctuation boundary (an Arabic and a Kannada
#: mark between two letters). `test_measure_encoder_parity.py` holds them in step with the search
#: encoder's own test, which owns the expected ids.
BOUNDARY_TEXTS: Final = ("a\u061db", "a\u0c84b")

REFERENCE_DATASET_RELDIR: Final = "corpus/reference-dataset-1"
DEV_SPLIT_RELPATH: Final = f"{REFERENCE_DATASET_RELDIR}/splits/dev.txt"
STATE_RELDIR: Final = "state"

_URL_KEY: Final = re.compile(r"[0-9a-f]{64}")


@dataclass(frozen=True, slots=True)
class PublishedItem:
    item_id: str
    title: str
    summary: str
    #: What a reader searches and what a published vector is made from.
    text: str
    earns_a_vector: bool


@dataclass(frozen=True, slots=True)
class PublishedDay:
    date: str
    items: tuple[PublishedItem, ...]
    #: The int8 bytes the day committed, by item id. Empty when the block names another encoder.
    committed: Mapping[str, bytes]

    @property
    def earning(self) -> tuple[PublishedItem, ...]:
        return tuple(item for item in self.items if item.earns_a_vector)

    def key(self, item: PublishedItem) -> str:
        return f"{self.date}/{item.item_id}"

    def committed_by_key(self) -> dict[str, bytes]:
        """The committed bytes of the items that earn a vector, under the keys statistics use."""
        return {
            self.key(item): self.committed[item.item_id]
            for item in self.earning
            if item.item_id in self.committed
        }


@dataclass(frozen=True, slots=True)
class DevArticle:
    url_key: str
    #: The text production compares with the targets: the headline, then the body.
    text: str


def read_published_day(root: Path, date: str, *, min_readable_letter_share: float) -> PublishedDay:
    """One named day exactly as it was published, with the bytes it committed."""
    (path,) = day_files(root / DIGEST_RELDIR, [date])
    day = DigestDay.from_json(path.read_text(encoding="utf-8"))
    items: list[PublishedItem] = []
    for item in day.items:
        text = text_for(item)
        items.append(
            PublishedItem(
                item_id=item.item_id,
                title=item.title,
                summary=item.summary,
                text=text,
                earns_a_vector=is_readable(text, min_readable_letter_share),
            )
        )
    committed: dict[str, bytes] = {}
    block = day.embeddings
    if block is not None and (block.model_id, block.dimensions, block.dtype) == (
        EMBEDDER_ID,
        DIMENSIONS,
        DTYPE,
    ):
        for item_id, encoded in block.vectors.items():
            stored = vector_bytes(encoded, DIMENSIONS)
            if stored is not None:
                committed[item_id] = stored
    return PublishedDay(date=date, items=tuple(items), committed=committed)


def read_day_eval_rows(root: Path, date: str) -> list[EvalRow]:
    """The day's committed score rows, read back through the ledger door."""
    return ledger.load_days(
        root / STATE_RELDIR, LedgerName.SUMMARY_QUALITY_EVALS, [date], model=EvalRow
    )


def read_labelled_queries(root: Path) -> tuple[tuple[LabelledQuery, ...], tuple[str, ...]]:
    """The committed labelled queries and the days they name, sorted."""
    queries = load_queries(root)
    days = sorted({date for query in queries for date, _ in query.relevant})
    return queries, tuple(days)


def read_dev_articles(root: Path) -> tuple[DevArticle, ...]:
    """The dev split's articles as production reads them; nothing of the test split or a label.

    The split list names the keys; the dataset's rows supply each key's headline and the article
    file its body. Only those two fields of a row are read: the labels stay where they are.
    """
    keys = [
        line.strip()
        for line in (root / DEV_SPLIT_RELPATH).read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    if len(keys) != len(set(keys)) or not all(_URL_KEY.fullmatch(key) for key in keys):
        raise ValueError(f"{DEV_SPLIT_RELPATH} must list each url key once, as 64 hex characters")
    wanted = set(keys)
    titles: dict[str, str] = {}
    dataset = root / REFERENCE_DATASET_RELDIR / "dataset.jsonl"
    for line in dataset.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        if row["url_key"] in wanted:
            titles[row["url_key"]] = row["title"]
    missing = wanted - titles.keys()
    if missing:
        raise ValueError(
            f"{len(missing)} of the {len(keys)} named dev articles have no dataset row"
        )
    articles_dir = root / REFERENCE_DATASET_RELDIR / "articles"
    return tuple(
        DevArticle(
            url_key=key,
            text=f"{titles[key]}. {(articles_dir / f'{key}.txt').read_text(encoding='utf-8')}",
        )
        for key in keys
    )


@dataclass(frozen=True, slots=True)
class ParityInputs:
    day: PublishedDay
    eval_rows: tuple[EvalRow, ...]
    queries: tuple[LabelledQuery, ...]
    retrieval_days: tuple[PublishedDay, ...]
    dev_articles: tuple[DevArticle, ...]


def read_parity_inputs(
    root: Path, inputs_root: Path, date: str, *, min_readable_letter_share: float
) -> ParityInputs:
    """Every named input of one measurement. Published days and score rows come from `root`; the
    labelled queries and the reference dataset from `inputs_root`, which is the same tree in a real
    run and a small one in a test."""
    queries, retrieval_dates = read_labelled_queries(inputs_root)
    return ParityInputs(
        day=read_published_day(root, date, min_readable_letter_share=min_readable_letter_share),
        eval_rows=tuple(read_day_eval_rows(root, date)),
        queries=queries,
        retrieval_days=tuple(
            read_published_day(root, named, min_readable_letter_share=min_readable_letter_share)
            for named in retrieval_dates
        ),
        dev_articles=read_dev_articles(inputs_root),
    )

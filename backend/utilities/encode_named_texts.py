"""Which texts does a measurement encode, under which keys, and what does an arm make of each?

A key names an input and never carries a text: `<date>/<item id>` for a published item, a url key
for a dev article, `<group id>/<target id>` for a comparison target. Texts are looked up by key and
encoded once per arm however many statistics read them.
"""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from idhazh.declare_encoder_protocol import Encoder
from idhazh.pack_vectors import quantise
from utilities.read_parity_inputs import BOUNDARY_TEXTS, ParityInputs

LOG: Final = logging.getLogger("idhazh.parity")
#: Texts to a request in the first pass, as the digest's assemble stage groups them.
FIRST_PASS_GROUP: Final = 16

DAY: Final = "day"
RETRIEVAL_DAYS: Final = "retrieval_days"
QUERIES: Final = "queries"
DEV_ARTICLES: Final = "dev_articles"
TARGETS: Final = "targets"
SUMMARY_SENTENCES: Final = "summary_sentences"
BOUNDARY: Final = "boundary"
_SENTENCE_SPLIT = re.compile(r"(?<=[.!?])[\s\n]+")


def sentences(summary: str) -> list[str]:
    """Split benchmark text at sentence punctuation and discard blank fragments."""
    return [line for line in (part.strip() for part in _SENTENCE_SPLIT.split(summary)) if line]


@dataclass(frozen=True, slots=True)
class NamedTexts:
    """Every text a measurement reads, by input and then by key."""

    groups: Mapping[str, Mapping[str, str]]

    def unique(self) -> list[str]:
        return list(
            dict.fromkeys(text for group in self.groups.values() for text in group.values())
        )

    def search_texts(self) -> list[str]:
        """The texts a published search vector is made from, and the boundary strings."""
        return list(
            dict.fromkeys(
                text
                for name in (DAY, RETRIEVAL_DAYS, BOUNDARY)
                for text in self.groups[name].values()
            )
        )


def name_texts(inputs: ParityInputs, target_texts: Mapping[str, str]) -> NamedTexts:
    """Name every text the statistics encode or tokenize, from the inputs they were given."""
    return NamedTexts(
        {
            DAY: {inputs.day.key(item): item.text for item in inputs.day.earning},
            RETRIEVAL_DAYS: {
                day.key(item): item.text for day in inputs.retrieval_days for item in day.earning
            },
            QUERIES: {f"query/{query.id}": query.query for query in inputs.queries},
            DEV_ARTICLES: {article.url_key: article.text for article in inputs.dev_articles},
            TARGETS: dict(target_texts),
            SUMMARY_SENTENCES: {
                f"{inputs.day.key(item)}/{position}": sentence
                for item in inputs.day.items
                for position, sentence in enumerate(sentences(item.summary))
            },
            BOUNDARY: {
                f"boundary/{position}": text for position, text in enumerate(BOUNDARY_TEXTS)
            },
        }
    )


def encode_all(encoder: Encoder, texts: Sequence[str], label: str) -> dict[str, list[float]]:
    """One vector per distinct text, in groups of `FIRST_PASS_GROUP`, with progress on stderr."""
    distinct = list(dict.fromkeys(texts))
    vectors: dict[str, list[float]] = {}
    started = time.perf_counter()
    for start in range(0, len(distinct), FIRST_PASS_GROUP):
        group = distinct[start : start + FIRST_PASS_GROUP]
        vectors.update(zip(group, encoder.encode(group), strict=True))
        done = start + len(group)
        if done == len(distinct) or (start // FIRST_PASS_GROUP) % 25 == 0:
            LOG.info(
                "%s: encoded %d of %d texts in %.1f s",
                label,
                done,
                len(distinct),
                time.perf_counter() - started,
            )
    return vectors


def bytes_by_key(
    texts_by_key: Mapping[str, str], vectors_by_text: Mapping[str, list[float]]
) -> dict[str, bytes]:
    """The int8 bytes a day would commit for each key, made with the one `quantise`."""
    return {key: quantise(vectors_by_text[text]) for key, text in texts_by_key.items()}

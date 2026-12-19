"""Do the service, Python and the reader's tokenizer read the same token ids for the same texts?

Three readers of one committed `tokenizer.json`: the service's loader (T), Python's `tokenizers`
(P) and the browser's library run under Node and under Bun (R). Each text's ids are compared per
named input, and a difference is sorted into the one the arms are known to have - the reader's
library cuts a long text at the cap without the closing separator, which the service restores and
Python keeps - and every other difference. A count over a text that has no ids from some reader is
not a count: the coverage says which texts were read by all of them.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from utilities.account_for_coverage import Coverage, cover

#: Printed per comparison, so a wide disagreement cannot flood the reading.
LISTED_KEYS = 20


def read_separator_id(tokenizer_json: Path) -> int:
    """The id of `[SEP]`, from the tokenizer file every reader loads."""
    document = json.loads(tokenizer_json.read_text(encoding="utf-8"))
    ids = [token["id"] for token in document["added_tokens"] if token["content"] == "[SEP]"]
    if len(ids) != 1:
        raise ValueError("the tokenizer file must name [SEP] exactly once")
    return int(ids[0])


@dataclass(frozen=True, slots=True)
class IdComparison:
    texts: int
    identical: int
    #: Texts whose ids differ in any way: the two kinds below added.
    misses: int
    #: Same ids, except one reader's last is the closing separator and the other's is not.
    closing_separator_only: int
    other: int
    #: Keys of the texts that differ in any other way, first `LISTED_KEYS`.
    other_keys: tuple[str, ...]


def compare_ids(
    keys: Sequence[str],
    left: Mapping[str, Sequence[int]],
    right: Mapping[str, Sequence[int]],
    *,
    cap: int,
    separator_id: int,
) -> IdComparison:
    identical = closing_only = 0
    other: list[str] = []
    for key in keys:
        a, b = list(left[key]), list(right[key])
        if a == b:
            identical += 1
        elif len(a) == len(b) == cap and a[:-1] == b[:-1] and separator_id in (a[-1], b[-1]):
            closing_only += 1
        else:
            other.append(key)
    return IdComparison(
        texts=len(keys),
        identical=identical,
        misses=len(keys) - identical,
        closing_separator_only=closing_only,
        other=len(other),
        other_keys=tuple(other[:LISTED_KEYS]),
    )


@dataclass(frozen=True, slots=True)
class InputIds:
    """Every pair of readers over one named input, over exactly the texts all of them read."""

    coverage: Coverage
    service_against_python: IdComparison
    service_against_reader: Mapping[str, IdComparison]
    python_against_reader: Mapping[str, IdComparison]
    reader_runtimes_against_each_other: IdComparison


def compare_input(
    keys: Sequence[str],
    ids: Mapping[str, Mapping[str, Sequence[int]]],
    *,
    cap: int,
    separator_id: int,
) -> InputIds:
    """`ids` holds `service`, `python`, `reader_node` and `reader_bun`, each by key."""
    read = [key for key in keys if all(key in by_key for by_key in ids.values())]
    coverage = cover(keys, read)
    shared = coverage.covered

    def pair(left: str, right: str) -> IdComparison:
        return compare_ids(shared, ids[left], ids[right], cap=cap, separator_id=separator_id)

    return InputIds(
        coverage=coverage,
        service_against_python=pair("service", "python"),
        service_against_reader={
            name: pair("service", name) for name in ("reader_node", "reader_bun")
        },
        python_against_reader={
            name: pair("python", name) for name in ("reader_node", "reader_bun")
        },
        reader_runtimes_against_each_other=pair("reader_node", "reader_bun"),
    )

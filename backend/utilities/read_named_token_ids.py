"""What token ids does each reader make of the named texts?

Four readers over one list of distinct texts: the service's loader, Python's tokenizer, and the
reader's library under Node and under Bun. Each is asked once, with the texts on stdin, so the cost
is four reads of the list and never a read per statistic.
"""

from __future__ import annotations

from pathlib import Path

from utilities.encode_with_python_arm import python_token_ids
from utilities.encode_with_service_arm import service_token_ids
from utilities.read_reader_token_ids import read_reader_token_ids

SOURCES = ("service", "python", "reader_node", "reader_bun")


def read_named_token_ids(
    root: Path, texts: list[str], cap: int, *, timeout_seconds: float
) -> tuple[dict[str, dict[str, list[int]]], dict[str, str]]:
    """Ids by reader and then by text, and each reader runtime's own version string."""
    service = service_token_ids(root, texts, cap, timeout_seconds=timeout_seconds)
    python = python_token_ids(root, texts, cap)
    node_runtime, node = read_reader_token_ids(
        root, "node", texts, cap, timeout_seconds=timeout_seconds
    )
    bun_runtime, bun = read_reader_token_ids(
        root, "bun", texts, cap, timeout_seconds=timeout_seconds
    )
    by_reader = {"service": service, "python": python, "reader_node": node, "reader_bun": bun}
    return (
        {name: dict(zip(texts, ids, strict=True)) for name, ids in by_reader.items()},
        {"reader_node": node_runtime, "reader_bun": bun_runtime},
    )

"""Does a shard size files it never downloaded with one request per parent tree?

The origin answers tree metadata requests using real Git objects, without network.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Final

import pytest

from utilities import gardener_publish

from ._garden import GARDENER_FIXTURES, OriginTrees, a_partial_clone, an_origin, git, quiet_git

#: The folder GitHub was asked about, and what it said.
LISTED: Final = GARDENER_FIXTURES / "trees-api" / "listed"
REPLY: Final = GARDENER_FIXTURES / "trees-api" / "reply.json"

#: Where the origin holds the same bytes.
FOLDER: Final = "state/listed"


def test_missing_blobs_are_sized_once_per_named_parent_without_downloading(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet_git(tmp_path, monkeypatch)
    files = {
        f"{FOLDER}/{name}": LISTED.joinpath(*name.split("/")).read_text(encoding="ascii")
        for name in ("2026-09-01.txt", "nested/2026-09-02.txt")
    }
    sibling = f"{FOLDER}/another.txt"
    files[sibling] = "another blob\n"
    origin, seed = an_origin(tmp_path, files)
    shard = a_partial_clone(tmp_path, origin, "config")
    checkout = gardener_publish.Checkout(shard)
    trees = OriginTrees(origin)

    listing = gardener_publish.read_the_listing(
        checkout, shard, [FOLDER], [FOLDER], trees
    )

    assert trees.asked == sorted(
        git(seed, "rev-parse", f"HEAD:{parent}").strip()
        for parent in (FOLDER, f"{FOLDER}/nested")
    )
    expected = {
        f"{FOLDER}/{entry['path']}": entry["size"]
        for entry in json.loads(REPLY.read_text(encoding="utf-8"))["tree"]
        if entry["type"] == "blob"
    }
    assert dict(listing.sizes) == {**expected, sibling: len(files[sibling].encode("ascii"))}
    assert all(entry.size is None for entry in checkout.list_files([FOLDER]))


def test_a_full_clone_is_sized_by_git_and_never_asks_github(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every file is in the clone, so git prints every size and nothing is asked."""
    quiet_git(tmp_path, monkeypatch)
    origin, checkout = an_origin(tmp_path, {f"{FOLDER}/a.txt": "abc\n"})
    trees = OriginTrees(origin)

    listing = gardener_publish.read_the_listing(
        gardener_publish.Checkout(checkout), checkout, [FOLDER], [FOLDER], trees
    )

    assert dict(listing.sizes) == {f"{FOLDER}/a.txt": 4}
    assert trees.asked == []


def test_named_members_survive_pathspec_batches_larger_than_the_process_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Real Git results survive batches needed to stay under the host's argv limit."""
    quiet_git(tmp_path, monkeypatch)
    first = "state/old-days/2026/09/01/first.csv"
    second = "state/old-days/2026/09/01/second.csv"
    files = {first: "first\n", second: "second\n"}
    _, checkout = an_origin(tmp_path, files)

    def long_path(item: int) -> str:
        folders = "/".join("x" * 240 for _ in range(12))
        return f"state/old-days/2026/09/01/run-{item:08d}/{folders}"

    if sys.platform == "win32":
        argument_limit = 32_767
    else:
        argument_limit = os.sysconf("SC_ARG_MAX")
    paths = [first]
    used = sum(len(path) + 1 for path in paths)
    for item in range(argument_limit // (len(long_path(0)) + 1) + 1):
        path = long_path(item)
        paths.append(path)
        used += len(path) + 1
        if used > argument_limit:
            break
    paths.append(second)
    used += len(second) + 1
    assert used > argument_limit, "the path list did not cross the host argument limit"

    listed = gardener_publish.Checkout(checkout).list_files(paths)

    assert [(entry.path, entry.size) for entry in listed] == [
        (first, len(files[first].encode("utf-8"))),
        (second, len(files[second].encode("utf-8"))),
    ]

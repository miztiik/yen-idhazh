"""Does the Python copy of the planner's selected-articles file still match the planner's?"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any, cast

import pytest
from support.paths import REPO_ROOT

from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.selected_articles_file import (
    SELECTED_ARTICLES_VERSION,
    SelectedArticle,
    SelectedArticlesFile,
    SelectedRatings,
    TimingBasis,
)
from idhazh.read_selected_articles import TIME_SOURCE

pytestmark = pytest.mark.contract


@pytest.fixture(scope="module")
def planner() -> dict[str, Any]:
    """The planner's own JSON schema of the file, from the schema the planner validates against."""
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the native contract binding gate"
    completed = subprocess.run(
        [bun, "run", "test/schema-binding.ts"],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        text=True,
        capture_output=True,
        check=True,
    )
    return cast(dict[str, Any], json.loads(completed.stdout)["DigestSelectedArticlesArtifact"])


def resolved(node: dict[str, Any], root: dict[str, Any]) -> dict[str, Any]:
    while "$ref" in node:
        target: Any = root
        for key in node["$ref"][2:].split("/"):
            target = target[key]
        node = target
    return node


def kinds(node: dict[str, Any], root: dict[str, Any]) -> frozenset[str]:
    """What a field may hold, as type names and closed vocabularies."""
    node = resolved(node, root)
    if "const" in node:
        return frozenset({f"value:{json.dumps(node['const'])}"})
    if "enum" in node:
        return frozenset({f"value:{json.dumps(value)}" for value in node["enum"]})
    branches = node.get("anyOf", node.get("oneOf"))
    if branches is not None:
        return frozenset().union(*(kinds(branch, root) for branch in branches))
    kind = node["type"]
    return frozenset(kind if isinstance(kind, list) else [kind])


def assert_the_copy_names_only_planner_fields(
    copy: dict[str, Any], copy_root: dict[str, Any], planner: dict[str, Any],
    planner_root: dict[str, Any], where: str,
) -> None:
    copy, planner = resolved(copy, copy_root), resolved(planner, planner_root)
    for field, child in copy["properties"].items():
        assert field in planner["properties"], f"{where}.{field} is not a planner field"
        assert (field in copy.get("required", [])) == (field in planner.get("required", [])), (
            f"{where}.{field} differs in requiredness"
        )
        theirs = resolved(planner["properties"][field], planner_root)
        mine = resolved(child, copy_root)
        assert kinds(mine, copy_root) == kinds(theirs, planner_root), (
            f"{where}.{field} differs in type or vocabulary"
        )
        if mine.get("type") == "array":
            assert_the_copy_names_only_planner_fields(
                mine["items"], copy_root, theirs["items"], planner_root, f"{where}.{field}[]"
            )
        elif "properties" in mine:
            assert_the_copy_names_only_planner_fields(
                mine, copy_root, theirs, planner_root, f"{where}.{field}"
            )


def test_the_copy_names_only_fields_the_planner_declares_with_the_same_requiredness(
    planner: dict[str, Any],
) -> None:
    copy = SelectedArticlesFile.model_json_schema()

    assert_the_copy_names_only_planner_fields(copy, copy, planner, planner, "file")

    # A field added to the copy without a reader is a field the planner may never write.
    assert set(SelectedArticle.model_fields) <= set(
        resolved(planner["properties"]["articles"]["items"], planner)["properties"]
    )
    assert set(SelectedRatings.model_fields) == {"base_article_score"}


def test_the_copy_speaks_the_planners_vocabularies(planner: dict[str, Any]) -> None:
    article = resolved(planner["properties"]["articles"]["items"], planner)

    assert {basis.value for basis in TimingBasis} == set(article["properties"]["timing_basis"]["enum"])
    assert set(TIME_SOURCE) == set(TimingBasis)
    assert set(TIME_SOURCE.values()) == set(TimeSource)
    assert planner["properties"]["schema_version"]["const"] == SELECTED_ARTICLES_VERSION
    assert SelectedArticlesFile.model_fields["schema_version"].annotation.__args__ == (  # type: ignore[union-attr]
        SELECTED_ARTICLES_VERSION,
    )

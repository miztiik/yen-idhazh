"""Does the TypeScript label writer keep the Python contract's columns and closed words?"""

from __future__ import annotations

import json
import shutil
import subprocess

import pytest
from support.paths import REPO_ROOT

from idhazh.contracts.label_row import LabelRow, LabelTag, LabelVerdict

pytestmark = pytest.mark.contract


def test_the_label_columns_and_words_match() -> None:
    bun = shutil.which("bun")
    if bun is None:
        pytest.skip("Bun is required for the native label binding")
    code = """
import { LABEL_COLUMNS, LABEL_ROW_VERSION, LabelTagSchema, LabelVerdictSchema } from "./src/declare-label-row.ts";
console.log(JSON.stringify({
  version: LABEL_ROW_VERSION, columns: LABEL_COLUMNS, tags: LabelTagSchema.options, verdicts: LabelVerdictSchema.options
}));
"""
    result = subprocess.run(
        [bun, "-e", code],
        cwd=REPO_ROOT / "services" / "label-items",
        capture_output=True,
        text=True,
        check=True,
    )
    assert json.loads(result.stdout) == {
        "version": LabelRow.schema_version(),
        "columns": list(LabelRow.csv_columns()),
        "tags": [tag.value for tag in LabelTag],
        "verdicts": [verdict.value for verdict in LabelVerdict],
    }

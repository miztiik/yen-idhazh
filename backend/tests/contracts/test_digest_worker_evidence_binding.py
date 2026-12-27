"""Do the TypeScript private evidence contract and the Python model keep the same fields and digest rule?"""

import hashlib
import json
import shutil
import subprocess

import pytest
from support.paths import REPO_ROOT

from idhazh.contracts.evidence import EvidenceItem

pytestmark = pytest.mark.contract


def test_native_evidence_matches_python_reader() -> None:
    bun = shutil.which("bun")
    if bun is None:
        pytest.skip("Bun is required for the native evidence binding")
    premise = "Wind rose to 40 MW."
    item = {
        "version": EvidenceItem.schema_version(),
        "url_key": "a" * 64,
        "output_digest": "b" * 64,
        "scorer_version": "scorer",
        "date": "2026-12-18",
        "run_id": "2026-12-18-1",
        "item_id": "wind-0123456789",
        "source_url": "https://example.test/wind",
        "title": "Wind",
        "source_digest": hashlib.sha256(premise.encode()).hexdigest(),
        "premise": premise,
        "summary": "Wind rose.",
    }
    valid = EvidenceItem.model_validate(item).model_dump(mode="json")
    invalid = {**valid, "premise": "Changed."}
    code = """
import { EvidenceItemSchema } from "@idhazh/common-contracts/schemas/evidence-item";
const items = await Bun.stdin.json();
console.log(JSON.stringify({
  fields: Object.keys(EvidenceItemSchema.shape).sort(),
  accepted: items.map(value => EvidenceItemSchema.safeParse(value).success)
}));
"""
    result = subprocess.run(
        [bun, "-e", code],
        cwd=REPO_ROOT / "services" / "digest-worker",
        input=json.dumps([valid, invalid]),
        capture_output=True,
        text=True,
        check=True,
    )
    binding = json.loads(result.stdout)
    assert binding["fields"] == sorted(EvidenceItem.model_fields)
    assert binding["accepted"] == [True, False]

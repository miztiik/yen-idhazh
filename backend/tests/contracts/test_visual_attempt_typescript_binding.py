"""Does the native visual-attempt writer preserve the Python-owned row and projection?"""

from __future__ import annotations

import json
import shutil
import subprocess
from uuid import uuid4

import pytest
from support.paths import CONTRACT_FIXTURES_DIR, REPO_ROOT

from idhazh import ledger
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.item_health import ElementClass
from idhazh.contracts.visual_decision import VisualDecision
from idhazh.contracts.visual_telemetry import FAMILY_OF, VisualAttemptRow
from idhazh.elements import ExtractionHealth
from idhazh.telemetry.visual_attempts import project

pytestmark = pytest.mark.contract


def test_native_attempt_schema_and_projection_match_python() -> None:
    bun = shutil.which("bun")
    if bun is None:
        pytest.skip("Bun is required for the native contract binding")
    fixture_dir = CONTRACT_FIXTURES_DIR / "visual-decision"
    declined = json.loads((fixture_dir / "none-the-gate-refused.json").read_text(encoding="utf-8"))
    declined["none_reason"] = "model_declined"
    failed = json.loads((fixture_dir / "chart-render-failed.json").read_text(encoding="utf-8"))
    decisions = [VisualDecision.model_validate(declined), VisualDecision.model_validate(failed)]
    decisions.extend(
        VisualDecision.model_validate(failed | {
            "planned_type": visual_type.value,
            "downgrade_depth": 0,
            "deepest_downgrade_depth": 0,
        })
        for visual_type in FAMILY_OF
    )
    date, run_id = "2026-08-21", "2026-08-21-1"
    extraction = ExtractionHealth(True, 12, ElementClass.CHARTABLE)
    expected = [
        project(decision, date=date, run_id=run_id, extraction=extraction)
        .model_dump(mode="json")
        for decision in decisions
    ]
    script = r"""
import { z } from "zod";
import { VisualAttemptRowSchema, VISUAL_ATTEMPT_ROW_VERSION } from "@idhazh/common-contracts/schemas/visual-attempt-row";
import { projectDigestVisualAttempt, recordDigestVisualAttempt } from "./src/record-digest-visual-attempt";
import { createHash } from "node:crypto";
const { values, root } = await Bun.stdin.json();
const writer = {run_id:"2026-08-21-1", attempt:1, job:"work", pipeline_name:"digest",
  task_name:"work", shard:0, producer:"stages.work", git_sha:"a".repeat(40)};
const inputs = values.map(visual => {
  const visual_id = createHash("sha256").update(["visual-id-v1",visual.item_id,visual.url_key,visual.decided_at].join("\0")).digest("hex");
  return {date:"2026-08-21", writer, visual, health:{
    date:"2026-08-21", run_id:writer.run_id, item_id:visual.item_id, url_key:visual.url_key,
    canonical_url:"https://example.test/article", source_id:"feed-a", vertical:null,
    stage:"publish", outcome:"ok", machine_shard:0, machine_job:"work",
    visual_id, elements_found:12, element_class:"chartable", span_integrity:true,
  }};
});
const rows = inputs.map(projectDigestVisualAttempt);
const config = await Bun.file("../../config/ledgers.json").json();
const family = config.families.find(f => f.name === "visual-design-attempts");
const entry = family.ledgers.find(e => e.name === "visual-design-attempts");
const app = await Bun.file("../../config/idhazh.json").json();
const registration = {name:entry.name, family:family.name, grain:entry.grain,
  lifecycle_status:family.lifecycle_status, prefix:entry.prefix};
const receipts = [];
for (const input of inputs.slice(0, 2)) {
  const result = await recordDigestVisualAttempt({...input, stateRoot:root, registration, ledgerSettings:app.ledger});
  if (result.status !== "written") throw new Error("visual attempt was not written");
  receipts.push(result.files[0]);
}
console.log(JSON.stringify({version:VISUAL_ATTEMPT_ROW_VERSION,
  fields:Object.keys(z.toJSONSchema(VisualAttemptRowSchema).properties), rows, receipts}));
"""
    root = REPO_ROOT / f".visual-attempt-binding-{uuid4().hex}"
    try:
        result = subprocess.run(
            [bun, "-e", script],
            cwd=REPO_ROOT / "services" / "digest-worker",
            input=json.dumps({
                "values": [decision.model_dump(mode="json") for decision in decisions],
                "root": str(root),
            }),
            capture_output=True,
            text=True,
            check=True,
        )
        native = json.loads(result.stdout)
        assert native["version"] == VisualAttemptRow.schema_version()
        assert native["fields"] == list(VisualAttemptRow.model_fields)
        assert native["rows"] == expected
        for receipt, row in zip(native["receipts"], expected[:2], strict=True):
            path = root / receipt["path"]
            identity = WriterIdentity(
                run_id=run_id,
                attempt=1,
                job="work",
                shard=0,
                producer=f"idhazh.telemetry.visual_attempts:{row['visual_id']}",
                git_sha="a" * 40,
            )
            assert ledger.read_envelope(path).identity.model_dump() == identity.model_dump()
            stored = ledger.load([path], model=VisualAttemptRow)
            assert [value.model_dump(mode="json") for value in stored] == [row]
    finally:
        shutil.rmtree(root, ignore_errors=True)

"""Does the council reader still accept the newest version of every file its input ledgers carry?"""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Final

import pytest
from support.paths import REPO_ROOT

from idhazh.contracts.base import Contract
from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)

pytestmark = pytest.mark.contract

#: The council's input ledgers, each with the row model whose version the
#: compactor stamps on the compact files it builds from that ledger.
STAMPED_BY: Final[dict[str, type[Contract]]] = {
    "canary-runs": CanaryRunRow,
    "canary-verdicts": CanaryVerdictRow,
    "pair-verdicts": StorySimilarityPairVerdict,
    "threshold-history": StorySimilarityThresholdHistoryRow,
}

#: The reader's own table of the newest version it opens, read where it lives
#: rather than copied here.
READER_CEILINGS: Final = """
import { resolveCouncilLedger } from './src/council-ledger-registration.ts';
const names = await Bun.stdin.json();
process.stdout.write(JSON.stringify(Object.fromEntries(
  names.map(name => [name, resolveCouncilLedger(name).version]),
)));
"""


@pytest.fixture(scope="module")
def reader_ceilings() -> dict[str, str]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to read the council reader's version ceilings"
    completed = subprocess.run(
        [bun, "-e", READER_CEILINGS],
        cwd=REPO_ROOT / "packages" / "ledger-file-writer",
        input=json.dumps(list(STAMPED_BY)),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
        timeout=60,
    )
    ceilings: dict[str, str] = json.loads(completed.stdout)
    return ceilings


@pytest.mark.parametrize("ledger", sorted(STAMPED_BY))
def test_the_reader_opens_the_version_the_compactor_stamps(
    ledger: str, reader_ceilings: dict[str, str]
) -> None:
    stamped = STAMPED_BY[ledger].schema_version()
    # Versions are YYYY-MM-DD, so their string order is their date order.
    assert reader_ceilings[ledger] >= stamped, (
        f"{ledger}: the council reader opens versions up to {reader_ceilings[ledger]}, "
        f"but the compactor stamps {stamped}; raise the ceiling in "
        "packages/ledger-file-writer/src/council-ledger-registration.ts"
    )

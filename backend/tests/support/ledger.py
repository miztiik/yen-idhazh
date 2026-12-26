"""Seed retained Python tests through the real TypeScript ledger writer."""

from __future__ import annotations

import itertools
import json
import shutil
import subprocess
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Final

from idhazh.contracts import AppConfig
from idhazh.contracts.base import Contract, ServerJob
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgersConfig
from support.paths import CONFIG_DIR, REPO_ROOT

SEED_COMMIT: Final = "0" * 40
_SEED_CALLS: Final = itertools.count(1)
_WRITER: Final = REPO_ROOT / "packages/ledger-file-writer/src/index.ts"
_CONTRACTS: Final = REPO_ROOT / "packages/common-contracts/src/schemas"
_SCRIPT: Final = f"""
import {{ persistLedger }} from {json.dumps(_WRITER.as_uri())};
import {{ ItemHealthRowContract }} from {json.dumps((_CONTRACTS / "item-health-row.schema.ts").as_uri())};
import {{ EvalRowContract }} from {json.dumps((_CONTRACTS / "eval-row.schema.ts").as_uri())};

const contracts = {{
  "item-health": ItemHealthRowContract,
  "summary-quality-evals": EvalRowContract,
}};
const request = JSON.parse(await Bun.stdin.text());
const rowContract = contracts[request.ledger];
if (!rowContract) throw new Error(`no test contract declared for ${{request.ledger}}`);
const result = await persistLedger({{ ...request, rowContract }});
if (result.status === "skipped") throw new Error(result.warning.event);
process.stdout.write(JSON.stringify(result));
"""


def _writer_identity(
    run_id: str,
    *,
    attempt: int,
    job: ServerJob,
    shard: int,
    producer: str,
) -> WriterIdentity:
    return WriterIdentity(
        run_id=run_id,
        attempt=attempt,
        job=job,
        shard=shard,
        producer=producer,
        git_sha=SEED_COMMIT,
    )


def _registry_entry(which: LedgerName) -> dict[str, object]:
    registry = LedgersConfig.from_json((CONFIG_DIR / "ledgers.json").read_text(encoding="utf-8"))
    for family in registry.families:
        for held in family.ledgers:
            if held.name is which:
                return {
                    "name": held.name.value,
                    "family": family.name,
                    "grain": held.grain.value,
                    "lifecycle_status": family.lifecycle_status.value,
                    "prefix": list(held.prefix),
                }
    raise ValueError(f"{which.value} is absent from config/ledgers.json")


def _persist_rows(
    state_dir: Path,
    which: LedgerName,
    rows: Sequence[Contract],
    *,
    covers: str,
    identity: WriterIdentity,
) -> int:
    if not rows:
        return 0
    bun = shutil.which("bun")
    if bun is None:
        raise RuntimeError("Bun is required to write native ledger test data")
    settings = AppConfig.from_json((CONFIG_DIR / "idhazh.json").read_text(encoding="utf-8")).ledger
    request = {
        "ledger": which.value,
        "rows": [row.model_dump(mode="json") for row in rows],
        "outputRoot": str(state_dir),
        "writerContext": identity.model_dump(mode="json"),
        "registryEntry": _registry_entry(which),
        "ledgerSettings": settings.model_dump(
            mode="json", include={"format", "compression_raw", "compression_compact"}
        ),
        "period": {"tier": "raw", "covers": covers},
    }
    completed = subprocess.run(
        [bun, "-e", _SCRIPT],
        cwd=REPO_ROOT,
        input=json.dumps(request),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
        check=False,
    )
    if completed.returncode:
        raise ValueError(f"native ledger fixture write refused: {completed.stderr.strip()}")
    result = json.loads(completed.stdout)
    if result != {"status": "written", "files": result.get("files")} or not result["files"]:
        raise ValueError("native ledger fixture write returned no file")
    return len(rows)


def seed_item_health(state_dir: Path, date: str, rows: Iterable[ItemHealthRow]) -> int:
    """Write item-health rows through the native contract and writer."""
    return _persist_rows(
        state_dir,
        LedgerName.ITEM_HEALTH,
        list(rows),
        covers=date,
        identity=_writer_identity(
            f"{date}-1",
            attempt=1,
            job=ServerJob.ASSEMBLE,
            shard=0,
            producer=f"tests.conftest:seed-{next(_SEED_CALLS)}",
        ),
    )


def seed_scores(
    state_dir: Path,
    rows: Iterable[EvalRow],
    *,
    run_id: str,
    attempt: int = 1,
    job: ServerJob = ServerJob.ASSEMBLE,
    shard: int = 0,
) -> int:
    """Write evaluation rows through the native contract and writer."""
    filed = list(rows)
    return _persist_rows(
        state_dir,
        LedgerName.SUMMARY_QUALITY_EVALS,
        filed,
        covers=run_id[:10],
        identity=_writer_identity(
            run_id, attempt=attempt, job=job, shard=shard, producer="tests.conftest"
        ),
    )

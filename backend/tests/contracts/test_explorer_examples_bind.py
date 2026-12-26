"""Does every Data explorer example question bind against the row contracts of the ledgers it names?

The page offers an example only when every ledger it names is published, and the browser
suite runs only the examples whose ledgers the canary build publishes. So an example over
any other ledger could name a column its ledger never had, or compute something its title
does not say, and nothing would notice until a reader pressed it. Here each ledger an
example names becomes an empty DuckDB table with its payload and writer identity columns, and
the statement runs against those tables: a column, a function or a type the contract does
not carry fails the bind before any reader sees it.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from functools import cache
from typing import Any

import duckdb
import pytest
from support.paths import REPO_ROOT

from idhazh import config
from idhazh.contracts.knobs.console import ConsoleConfig
from idhazh.contracts.ledger_name import LedgerName

pytestmark = pytest.mark.contract

_SCALARS = {
    "int64": "BIGINT",
    "float64": "DOUBLE",
    "bool": "BOOLEAN",
    "string": "VARCHAR",
    "list<string>": "VARCHAR[]",
}


def _column_type(node: dict[str, Any]) -> str:
    """The DuckDB type one native published-column shape describes."""
    kind = node["kind"]
    if kind == "scalar":
        return _SCALARS[node["scalar"]]
    if kind == "list":
        return f"{_column_type(node['itemType'])}[]"
    fields = ", ".join(
        f'"{field["name"]}" {_column_type(field["type"])}'
        for field in node["fields"]
    )
    return f"STRUCT({fields})"


@cache
def _published_columns() -> dict[str, tuple[tuple[str, str], ...]]:
    names = sorted({
        name
        for _, example in _examples()
        for name in example["ledgers"]
    })
    bun = shutil.which("bun")
    assert bun, "Install Bun to read the published ledger contracts"
    source = REPO_ROOT / "tools/check-publication/src/published-ledger-contracts.ts"
    script = (
        f"import {{ publishedContractForLedger }} from {json.dumps(source.as_uri())};\n"
        "const names = JSON.parse(await Bun.stdin.text());\n"
        "const report = Object.fromEntries(names.map(name => {\n"
        "  const contract = publishedContractForLedger(name);\n"
        '  if (!contract) throw new Error(`no published contract for ${name}`);\n'
        "  return [name, contract.fields];\n"
        "}));\n"
        "process.stdout.write(JSON.stringify(report));"
    )
    completed = subprocess.run(
        [bun, "-e", script],
        cwd=REPO_ROOT / "tools/check-publication",
        input=json.dumps(names),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    contracts: dict[str, list[dict[str, Any]]] = json.loads(completed.stdout)
    return {
        ledger: tuple(
            (field["name"], _column_type(field["type"]))
            for field in fields
        )
        for ledger, fields in contracts.items()
    }


def _empty_ledger(con: duckdb.DuckDBPyConnection, ledger: LedgerName) -> None:
    fields = ", ".join(
        f'"{name}" {type_}'
        for name, type_ in _published_columns()[ledger.value]
    )
    con.execute(f'CREATE TABLE "{ledger.value}" ({fields})')


def _examples() -> list[tuple[str, dict[str, Any]]]:
    committed = config.load(REPO_ROOT / "config").appearance.console.explorer_examples
    defaults = ConsoleConfig().explorer_examples
    return [(f"committed {one['id']}", one) for one in committed] + [
        (f"default {one['id']}", one) for one in defaults
    ]


@pytest.mark.parametrize(("where", "example"), _examples(), ids=[where for where, _ in _examples()])
def test_every_example_binds_against_its_ledgers_row_contracts(
    where: str, example: dict[str, Any]
) -> None:
    ledgers = [LedgerName(name) for name in example["ledgers"]]
    assert ledgers, f"{where} names no ledger"
    con = duckdb.connect()
    for ledger in ledgers:
        _empty_ledger(con, ledger)
    try:
        con.execute(str(example["sql"])).fetchall()
    except duckdb.Error as error:
        pytest.fail(f"{where} does not bind against {example['ledgers']}: {error}")

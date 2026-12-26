"""Does the retained Python adapter preserve native process boundaries?"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from idhazh import native_ledger
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_shards import RunShards

pytestmark = pytest.mark.contract


def _request() -> native_ledger._ReadDaysRequest:
    return native_ledger._ReadDaysRequest(
        version="2026-12-25",
        operation="read-days",
        state_root="state",
        config_root="config",
        ledger="item-health",
        days=["2026-08-21"],
        packed_only=False,
    )


def _response(request: native_ledger._ReadDaysRequest) -> str:
    return json.dumps({
        "version": request.version,
        "operation": request.operation,
        "ledger": request.ledger,
        "complete": True,
        "rows": [],
        "warnings": [],
    })


def test_successful_stderr_does_not_replace_a_valid_native_response() -> None:
    request = _request()
    completed = subprocess.CompletedProcess(
        ["bun"], 0, _response(request), "useful native diagnostic\n"
    )
    assert native_ledger._decode_response(request, completed).complete is True


def test_native_refusal_preserves_relative_paths_without_an_absolute_path() -> None:
    request = _request()
    completed = subprocess.CompletedProcess(
        ["bun"],
        1,
        "",
        (
            f"{native_ledger._CLI}: state/compact/item-health/2026/08/21.parquet "
            "refused C:\\private\\ledger.ts " + "x" * 2_000
            + "\n  1 | leaked source dump\nBun v1.3.13\n"
        ),
    )

    with pytest.raises(ValueError, match="native ledger reader refused request:") as refused:
        native_ledger._decode_response(request, completed)

    reason = str(refused.value)
    assert len(reason) <= 512
    assert reason.count(native_ledger._CLI) == 1
    assert "state/compact/item-health/2026/08/21.parquet" in reason
    assert "C:\\private" not in reason
    assert "<absolute-path>" in reason
    assert "leaked source dump" not in reason
    assert "Bun v1.3.13" not in reason
    assert "\n" not in reason


def test_real_native_refusal_is_one_checkout_relative_error_line() -> None:
    request = _request().model_copy(update={"ledger": "not-a-ledger"})

    with pytest.raises(ValueError, match="native ledger reader refused request:") as refused:
        native_ledger._command(request, timeout_seconds=20)

    reason = str(refused.value)
    assert len(reason) <= 512
    assert reason.count(native_ledger._CLI) == 1
    assert "invalid request or response contract at ledger" in reason
    assert "ZodError" not in reason
    assert "Bun v" not in reason
    assert "\\" not in reason
    assert "\n" not in reason


def test_real_native_refusal_names_the_missing_file_relative_to_the_checkout() -> None:
    request = _request().model_copy(update={"config_root": "docs"})

    with pytest.raises(ValueError, match=r"lstat 'docs/ledgers\.json'"):
        native_ledger._command(request, timeout_seconds=20)


def test_native_process_has_a_real_subprocess_timeout() -> None:
    with pytest.raises(RuntimeError, match="timed out after"):
        native_ledger._command(_request(), timeout_seconds=0.000001)


def test_native_read_refuses_a_contract_owned_by_another_ledger() -> None:
    with pytest.raises(ValueError, match="item-health rows require ItemHealthRow"):
        native_ledger.load_days(
            Path(), LedgerName.ITEM_HEALTH, [], model=RunShards
        )

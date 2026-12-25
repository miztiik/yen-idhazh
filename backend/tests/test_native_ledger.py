"""Does the retained Python adapter preserve native process boundaries?"""

from __future__ import annotations

import json
import subprocess

import pytest

from idhazh import native_ledger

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


def test_native_refusal_keeps_a_bounded_reason_without_an_absolute_path() -> None:
    request = _request()
    completed = subprocess.CompletedProcess(
        ["bun"],
        1,
        "",
        "error: reader refused C:\\private\\ledger.ts " + "x" * 2_000 + "\n",
    )

    with pytest.raises(ValueError, match="native ledger reader refused request:") as refused:
        native_ledger._decode_response(request, completed)

    prefix = "native ledger reader refused request: "
    reason = str(refused.value)
    assert len(reason) > len(prefix)
    assert len(reason) <= len(prefix) + 512
    assert "C:\\private" not in reason
    assert "<path>" in reason


def test_native_process_has_a_real_subprocess_timeout() -> None:
    with pytest.raises(RuntimeError, match="timed out after"):
        native_ledger._command(_request(), timeout_seconds=0.000001)

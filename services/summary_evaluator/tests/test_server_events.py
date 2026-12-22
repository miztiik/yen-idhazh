"""Prove current CloudEvents records and optional file-mirror failures with real files."""

import io
from datetime import UTC, datetime
from pathlib import Path
from typing import get_args

import pytest
from pydantic import ValidationError
from summary_evaluator_cases.contract_examples import API_SETTINGS_FILE

from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
from summary_evaluator.serve_http.contracts.api_settings import ApiComponent
from summary_evaluator.serve_http.contracts.server_event import (
    SERVER_EVENT_SCHEMA_VERSION,
    ApiDiagnosticData,
    ServerEvent,
)
from summary_evaluator.serve_http.emit_events import EventWriter
from summary_evaluator.shared.contracts.diagnostic_data import LifecycleFields


def test_saved_untraced_diagnostic_retains_occurrence_and_rejects_unwrapped_data() -> None:
    data = ApiDiagnosticData(component="unieval", action="completed", level="INFO")
    event = ServerEvent.diagnostic(data)
    assert event.source == "/fastapi-server" and event.specversion == "1.0"
    saved = event.model_dump_json()
    observed = ServerEvent.model_validate_json(saved)
    assert observed == event
    assert observed.model_dump_json() == saved
    assert "traceparent" not in observed.model_dump()
    assert "tracestate" not in observed.model_dump()
    assert ServerEvent.model_json_schema()["version"] == SERVER_EVENT_SCHEMA_VERSION
    with pytest.raises(ValidationError):
        ServerEvent.model_validate_json(data.model_dump_json())
    with pytest.raises(ValidationError):
        ServerEvent.model_validate({**event.model_dump(), "type": "fastapi-server.api.ready"})


def test_historical_coverage_diagnostics_are_independent_of_live_scorer_selection() -> None:
    assert get_args(ApiComponent) == ("unieval",)
    event = ServerEvent.diagnostic(
        ApiDiagnosticData(component="coverage", action="stopped", level="INFO")
    )
    assert ServerEvent.model_validate_json(event.model_dump_json()) == event
    assert event.type == "fastapi-server.coverage.stopped"


def test_diagnostic_logs_share_lifecycle_fields_and_reject_unknown_components() -> None:
    fields = {
        "action": "failed",
        "level": "ERROR",
        "code": "STARTUP_FAILED",
        "duration_ms": 1.0,
    }
    common = LifecycleFields.model_validate(fields)
    api = ApiDiagnosticData.model_validate({**fields, "component": "unieval"})
    assert api.model_dump(exclude={"component"}) == common.model_dump()
    assert set(LifecycleFields.model_fields) == set(ApiDiagnosticData.model_fields) - {"component"}
    with pytest.raises(ValidationError):
        ApiDiagnosticData.model_validate({**fields, "component": "llama"})


def test_live_records_and_named_file_match_and_restarts_append(tmp_path: Path) -> None:
    stream = io.StringIO()
    settings = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").logging
    for _ in range(2):
        writer = EventWriter(
            settings,
            stream,
            directory=tmp_path,
            run_id="123456",
            attempt=2,
            started_at=datetime(2026, 11, 3, 23, 58, tzinfo=UTC),
        )
        writer.diagnostic(ApiDiagnosticData(component="api", action="started", level="INFO"))
        assert writer.log_available
        writer.close()
    expected = tmp_path / "fastapi-server_2026_11_03_123456_2.log"
    assert expected.read_text(encoding="utf-8") == stream.getvalue()
    assert len(stream.getvalue().splitlines()) == 2
    for line in stream.getvalue().splitlines():
        ServerEvent.model_validate_json(line)


def test_scorer_log_uses_its_role_filename(tmp_path: Path) -> None:
    settings = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").logging
    writer = EventWriter(
        settings,
        io.StringIO(),
        directory=tmp_path,
        run_id="123456",
        attempt=1,
        started_at=datetime(2026, 11, 7, tzinfo=UTC),
        scorer="unieval",
    )
    writer.diagnostic(ApiDiagnosticData(component="api", action="started", level="INFO"))
    assert writer.log_file == "fastapi-server_unieval_2026_11_07_123456_1.log"
    writer.close()
    assert (tmp_path / writer.log_file).is_file()


def test_an_unopenable_diagnostic_mirror_warns_without_failing_events(
    tmp_path: Path,
) -> None:
    occupied = tmp_path / "occupied"
    occupied.write_text("A real file cannot also be a log directory.", encoding="ascii")
    stream = io.StringIO()
    logging_settings = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").logging
    writer = EventWriter(logging_settings, stream, directory=occupied)
    writer.diagnostic(ApiDiagnosticData(component="unieval", action="started", level="INFO"))
    assert not writer.log_available
    records = [ServerEvent.model_validate_json(line) for line in stream.getvalue().splitlines()]
    assert records[0].data.code == "LOG_FILE_UNAVAILABLE"
    assert len(records) == 2
    assert str(tmp_path) not in stream.getvalue()
    writer.close()


def test_a_real_file_write_failure_does_not_drop_the_stderr_record(tmp_path: Path) -> None:
    stream = io.StringIO()
    logging_settings = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").logging
    writer = EventWriter(logging_settings, stream, directory=tmp_path)
    assert writer.file_handler is not None
    read_only_path = tmp_path / "read-only.txt"
    read_only_path.write_text("Recorded file-write failure input.", encoding="ascii")
    with read_only_path.open("r", encoding="ascii") as read_only:
        previous = writer.file_handler.setStream(read_only)
        assert previous is not None
        previous.close()
        writer.diagnostic(ApiDiagnosticData(component="api", action="ready", level="INFO"))
        assert not writer.log_available
        writer.close()
    records = [ServerEvent.model_validate_json(line) for line in stream.getvalue().splitlines()]
    assert [record.type for record in records] == [
        "fastapi-server.api.ready",
        "fastapi-server.log.unavailable",
    ]


def test_closed_file_cleanup_is_an_unavailable_mirror_not_an_operation_failure(
    tmp_path: Path,
) -> None:
    stream = io.StringIO()
    logging_settings = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").logging
    writer = EventWriter(logging_settings, stream, directory=tmp_path)
    assert writer.file_handler is not None and writer.file_handler.stream is not None
    writer.file_handler.stream.close()
    writer.close()
    assert not writer.log_available
    event = ServerEvent.model_validate_json(stream.getvalue())
    assert event.type == "fastapi-server.log.unavailable"

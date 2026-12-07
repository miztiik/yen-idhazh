"""Does the real owned encoder preserve positions and refuse unsafe or oversized input?"""

import asyncio
import json
import socket
import tempfile
from contextlib import nullcontext
from pathlib import Path

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from text_encoder.create_app import create_app
from text_encoder.declare_contracts import (
    ENCODE_PATH,
    HEALTH_PATH,
    LEASE_HEADER,
    SCHEMA_PATH,
    EncoderEvent,
    EncodeTextsRequest,
    EncodeTextsResult,
    Settings,
    Skip,
    Vector,
)
from text_encoder.encode_texts import encode_texts
from text_encoder.load_model import NativeEncoder
from text_encoder.load_preset import identify_encoder, load_preset, load_settings, verify_assets
from text_encoder.own_encoder import EncoderClient, EncoderOwnershipError, own_encoder

ROOT = Path(__file__).resolve().parents[3]
SETTINGS = ROOT / "config/text-encoder/settings.json"
PRESET = ROOT / "config/text-encoder/presets/minilm-replay.json"
ASSETS = ROOT / "frontend/static/assist/models/all-minilm-l6-v2-quantized/2026-08-22"
LEASE = "a" * 64


@pytest.fixture(scope="module")
def encoder() -> NativeEncoder:
    return NativeEncoder(load_preset(PRESET), ASSETS)


def test_real_vectors_preserve_order_and_token_boundary(encoder: NativeEncoder) -> None:
    settings = load_settings(SETTINGS)
    at_limit = "news " * (encoder.preset.max_tokens - 2)
    over_limit = at_limit + "news"
    request = EncodeTextsRequest(texts=("Markets rallied.", over_limit, at_limit, ""))
    result = encode_texts(encoder, request, settings)
    first, skipped, boundary, empty = result.results
    assert isinstance(first, Vector)
    assert isinstance(skipped, Skip) and skipped.code == "TOKEN_LIMIT"
    assert skipped.tokens_in == encoder.preset.max_tokens + 1
    assert isinstance(boundary, Vector) and boundary.tokens_in == encoder.preset.max_tokens
    assert isinstance(empty, Skip) and empty.code == "EMPTY_TEXT"
    repeat = encode_texts(encoder, EncodeTextsRequest(texts=(request.texts[0],)), settings)
    assert first.vector == repeat.results[0].vector
    assert np.isfinite(first.vector).all()
    assert result.work.tokens_in == first.tokens_in + boundary.tokens_in
    assert result.work.forwards == result.work.successful_texts == 2
    assert result.work.skips == 2


def test_prefix_special_tokens_and_work_are_admitted_before_forward() -> None:
    preset = load_preset(PRESET).model_copy(update={"prefix": "news "})
    native = NativeEncoder(preset, ASSETS)
    tokens = native.tokenize("news")
    assert len(tokens["input_ids"]) == 4  # Prefix, text and both native special tokens.
    settings = load_settings(SETTINGS).model_copy(update={"max_work_tokens": 4})
    result = encode_texts(native, EncodeTextsRequest(texts=("news", "news")), settings)
    assert isinstance(result.results[0], Vector)
    assert isinstance(result.results[1], Skip) and result.results[1].code == "WORK_LIMIT"
    assert result.work.tokens_in == 4 and result.work.forwards == 1


def test_verified_assets_and_runtime_fail_closed(tmp_path: Path) -> None:
    preset = load_preset(PRESET)
    (tmp_path / "tokenizer.json").write_bytes(b"invalid")
    with pytest.raises(ValueError, match="size"):
        verify_assets(preset, tmp_path)
    bad_hash = preset.assets[0].model_copy(update={"sha256": "0" * 64})
    with pytest.raises(ValueError, match="hash"):
        verify_assets(preset.model_copy(update={"assets": (bad_hash,)}), ASSETS)
    with pytest.raises(ValueError, match="runtime"):
        verify_assets(
            preset.model_copy(update={"runtime_versions": {"onnxruntime": "0.0"}}), ASSETS
        )


def test_http_boundary_schema_and_body_free_events(caplog: pytest.LogCaptureFixture) -> None:
    settings = load_settings(SETTINGS)
    caplog.set_level("INFO", logger="text_encoder.events")
    app = create_app(settings, load_preset(PRESET), ASSETS, LEASE)
    base = f"http://127.0.0.1:{settings.host.listener.port}"
    with TestClient(app, base_url=base, headers={LEASE_HEADER: LEASE}) as client:
        response = client.post(ENCODE_PATH, json={"texts": ["private article text"]})
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert "traceparent" in response.headers
        EncodeTextsResult.model_validate_json(response.content)
        assert client.get(HEALTH_PATH).json()["status"] == "ready"
        schema = client.get(SCHEMA_PATH).json()
        assert set(schema["paths"]) == {ENCODE_PATH, HEALTH_PATH}
        assert (
            schema["components"]["schemas"]["EncodeTextsRequest"]["additionalProperties"] is False
        )
        for payload in (
            {"texts": ["news"], "purpose": "query"},
            {"texts": [3]},
            {"texts": []},
            {"texts": ["news"] * (settings.max_texts + 1)},
        ):
            assert client.post(ENCODE_PATH, json=payload).status_code == 422
        assert (
            client.post(
                ENCODE_PATH,
                content=b'{"texts":["\\ud800"]}',
                headers={"content-type": "application/json"},
            ).status_code
            == 422
        )
        assert (
            client.post(ENCODE_PATH, json={"texts": ["news"]}, headers={"origin": base}).status_code
            == 403
        )
        assert client.get(HEALTH_PATH, headers={LEASE_HEADER: "foreign"}).status_code == 403
        assert client.get(HEALTH_PATH, headers={"host": "example.invalid"}).status_code == 403
        assert client.get(HEALTH_PATH + "/").status_code == 404
        wrong_method = client.get(ENCODE_PATH)
        assert wrong_method.status_code == 405
        assert wrong_method.headers["allow"] == "POST"
        too_large = b"x" * (settings.host.listener.max_body_bytes + 1)
        assert (
            client.post(
                ENCODE_PATH, content=too_large, headers={"content-type": "application/json"}
            ).status_code
            == 413
        )
    events = [
        EncoderEvent.model_validate_json(record.message)
        for record in caplog.records
        if record.name == "text_encoder.events"
    ]
    assert any(event.data.phase == "completed" for event in events)
    assert events[-1].data.phase == "stopped"
    for event in events:
        serialized = event.model_dump_json()
        assert "private article text" not in serialized and LEASE not in serialized
        assert "vector" not in serialized


def settings_at_free_port(tmp_path: Path) -> Path:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    settings = load_settings(SETTINGS)
    host = settings.host.model_copy(
        update={"listener": settings.host.listener.model_copy(update={"port": port})}
    )
    settings_file = tmp_path / "settings.json"
    settings_file.write_text(settings.model_copy(update={"host": host}).model_dump_json())
    return settings_file


@pytest.mark.parametrize("failure", [None, RuntimeError, asyncio.CancelledError])
def test_real_uvicorn_owned_readiness_exchange_and_shutdown(
    tmp_path: Path,
    failure: type[BaseException] | None,
) -> None:
    settings_file = settings_at_free_port(tmp_path)
    with tempfile.TemporaryFile() as events:
        expected = pytest.raises(failure) if failure is not None else nullcontext()
        with expected, own_encoder(settings_file, PRESET, ASSETS, stderr=events) as client:
            health = json.loads(client.read(HEALTH_PATH))
            pid = health["pid"]
            result = client.encode(EncodeTextsRequest(texts=("A real replay.",)))
            assert isinstance(result.results[0], Vector)
            if failure is not None:
                raise failure()
        events.seek(0)
        rows = [EncoderEvent.model_validate_json(line) for line in events.read().splitlines()]
    assert rows[-1].data.phase == "stopped"
    assert any(row.data.phase == "ready" for row in rows)
    with httpx.Client(trust_env=False) as transport:
        port = load_settings(settings_file).host.listener.port
        with pytest.raises(httpx.ConnectError):
            transport.get(f"http://127.0.0.1:{port}{HEALTH_PATH}")
    assert pid > 0


def test_foreign_listener_is_not_adopted_or_stopped(tmp_path: Path) -> None:
    settings_file = settings_at_free_port(tmp_path)
    with own_encoder(settings_file, PRESET, ASSETS) as first:
        with (
            pytest.raises((EncoderOwnershipError, BaseExceptionGroup)),
            own_encoder(settings_file, PRESET, ASSETS),
        ):
            pytest.fail("A foreign listener became ready")
        assert isinstance(
            first.encode(EncodeTextsRequest(texts=("Still owned.",))).results[0], Vector
        )


def test_real_startup_rejects_wrong_assets_without_ready_or_raw_errors(tmp_path: Path) -> None:
    settings_file = settings_at_free_port(tmp_path)
    preset = load_preset(PRESET)
    wrong = preset.assets[0].model_copy(update={"sha256": "0" * 64})
    preset_file = tmp_path / "wrong-preset.json"
    preset_file.write_text(
        preset.model_copy(
            update={"assets": (wrong, *preset.assets[1:])},
        ).model_dump_json()
    )
    with tempfile.TemporaryFile() as events:
        with (
            pytest.raises((EncoderOwnershipError, BaseExceptionGroup)),
            own_encoder(settings_file, preset_file, ASSETS, stderr=events),
        ):
            pytest.fail("Wrong assets became ready")
        events.seek(0)
        rows = [EncoderEvent.model_validate_json(line) for line in events.read().splitlines()]
    assert not any(row.data.phase == "ready" for row in rows)
    assert rows[-1].data.phase == "failed"


def test_strict_settings_and_nonfinite_reply_are_refused() -> None:
    settings = json.loads(SETTINGS.read_bytes())
    settings["host"]["listener"]["host"] = "0.0.0.0"
    with pytest.raises(ValidationError):
        Settings.model_validate_json(json.dumps(settings))
    with pytest.raises(ValidationError):
        Vector(tokens_in=1, vector=(float("nan"),))


def test_client_does_not_send_private_lease_to_a_supplied_url() -> None:
    client = EncoderClient(
        LEASE,
        load_settings(SETTINGS),
        identify_encoder(load_preset(PRESET)),
    )
    with pytest.raises(EncoderOwnershipError, match="native operation paths"):
        client.read("https://example.invalid")


def test_forced_shutdown_reports_failure_and_stops_the_actual_listener(tmp_path: Path) -> None:
    settings_file = settings_at_free_port(tmp_path)
    settings = load_settings(settings_file)
    settings = settings.model_copy(
        update={"host": settings.host.model_copy(update={"shutdown_timeout_ms": 1})},
    )
    settings_file.write_text(settings.model_dump_json())
    with (
        pytest.raises(EncoderOwnershipError, match="forced shutdown"),
        own_encoder(settings_file, PRESET, ASSETS),
    ):
        pass
    with httpx.Client(trust_env=False) as transport, pytest.raises(httpx.ConnectError):
        transport.get(f"http://127.0.0.1:{settings.host.listener.port}{HEALTH_PATH}")

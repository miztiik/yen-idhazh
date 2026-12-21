"""Verify UniEval route admission, literal input privacy and component readiness."""

import asyncio
import hashlib
import io
from collections.abc import AsyncIterator

import pytest
from starlette.types import ASGIApp, Message, Scope
from summary_evaluator_cases.contract_examples import API_SETTINGS_FILE, REPOSITORY
from summary_evaluator_cases.unieval_cases import (
    read_unieval_recordings,
    recorded_unieval_request,
    running_unieval,
)

from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
from summary_evaluator.serve_http.contracts.error_detail import ApiErrorResult
from summary_evaluator.serve_http.emit_events import EventWriter
from summary_evaluator.serve_http.serve_api import create_app
from summary_evaluator.shared.contracts.api_paths import (
    API_HEALTH_PATH,
    API_SCHEMA_PATH,
)
from summary_evaluator.shared.contracts.error_policy import ERROR_POLICIES, ErrorCode
from summary_evaluator.unieval.contracts.unieval_result import UnievalResult
from summary_evaluator.unieval.unieval_router import UNIEVAL_HEALTH_PATH, UNIEVAL_PATH


def test_real_component_health_and_reference_identity_are_bound_to_actual_work() -> None:
    async def check() -> None:
        inputs, _, identity = read_unieval_recordings()
        async with running_unieval() as (client, worker, _):
            health = await client.get(UNIEVAL_HEALTH_PATH)
            shared = await client.get(API_HEALTH_PATH)
            assert health.status_code == shared.status_code == 200
            assert worker.worker is not None
            assert shared.json()["unieval"]["worker"]["pid"] == worker.worker.pid
            assert "hhem" not in shared.json()
            for retired_path in (
                "/api/2026-11-05/evaluate-summary-hhem",
                "/api/2026-11-05/get-hhem-health",
                "/api/2026-11-05/evaluate-summary-coverage",
                "/v1/chat/completions",
            ):
                assert (await client.get(retired_path)).status_code == 404
            response = await client.post(
                UNIEVAL_PATH, json=recorded_unieval_request(inputs.cases[1].request).model_dump()
            )
            result = UnievalResult.model_validate_json(response.content)
            assert result.model == identity
            assert (
                result.reference_summary_sha256
                == hashlib.sha256(
                    inputs.cases[1].request.reference_summary_text.encode("utf-8")
                ).hexdigest()
            )

    asyncio.run(check())


@pytest.mark.parametrize(
    "path", [API_HEALTH_PATH, API_SCHEMA_PATH, UNIEVAL_HEALTH_PATH, "/unknown"]
)
@pytest.mark.parametrize(
    ("headers", "code"),
    [
        (((b"origin", b"https://PrivateOriginCanary.invalid"),), "ORIGIN_FORBIDDEN"),
        (((b"host", b"PrivateHostCanary.invalid"),), "HOST_FORBIDDEN"),
    ],
)
def test_operational_and_unknown_routes_refuse_unsafe_authority_without_reading_or_echoing(
    path: str, headers: tuple[tuple[bytes, bytes], ...], code: ErrorCode
) -> None:
    async def check() -> None:
        api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").model_copy(
            update={"enabled_routes": ()}
        )
        stream = io.StringIO()
        app: ASGIApp = create_app(api, REPOSITORY, writer=EventWriter(api.logging, stream))
        body_reads = 0
        messages: list[Message] = []
        scope: Scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "headers": [
                (b"host", b"127.0.0.1:3011"),
                (b"content-type", b"application/json"),
                *headers,
            ],
            "client": ("127.0.0.1", 12345),
            "server": ("127.0.0.1", 3011),
        }

        async def receive() -> Message:
            nonlocal body_reads
            body_reads += 1
            return {"type": "http.request", "body": b"PrivateUnreadBodyCanary", "more_body": False}

        async def send(message: Message) -> None:
            messages.append(message)

        async with app.router.lifespan_context(app):  # type: ignore[attr-defined]
            await app(scope, receive, send)
            assert body_reads == 0 and messages[0]["status"] == 403
            response = ApiErrorResult.model_validate_json(messages[1]["body"])
            assert response.error.code == code
            assert response.error.message == ERROR_POLICIES[code].message
            assert response.error.type == "api_error"
            assert "Private" not in messages[1]["body"].decode() + stream.getvalue()

    asyncio.run(check())


def test_idle_exit_refuses_admission_before_reading_input_and_joins_the_child() -> None:
    async def check() -> None:
        async with running_unieval() as (client, worker, _):
            assert worker.process is not None and worker.lifetime is not None
            process = worker.process
            pid = process.pid
            worker.lifetime.close()
            await asyncio.to_thread(process.join, worker.settings.worker.stop_grace_ms / 1000)
            assert not process.is_alive() and process.exitcode == 0
            consumed = False

            async def body() -> AsyncIterator[bytes]:
                nonlocal consumed
                consumed = True
                yield b"{}"

            response = await client.post(
                UNIEVAL_PATH,
                content=body(),
                headers={"Content-Type": "application/json"},
            )
            result = UnievalResult.model_validate_json(response.content)
            assert response.status_code == 500 and result.status == "failed"
            assert result.errors[0].code == "WORKER_EXITED"
            assert not consumed
            assert worker.exit_confirmed and worker.last_exit == (pid, 0)
            assert (await client.get(API_HEALTH_PATH)).status_code == 503

    asyncio.run(check())


@pytest.mark.parametrize(
    ("body", "headers", "status"),
    [
        (
            b'{"source_text":"Source","summary_text":"Answer","reference_summary_text":null}',
            {},
            400,
        ),
        (b'{"PrivateUnknownCanary": "PrivateValueCanary"}', {}, 400),
        (b"not-json", {}, 400),
        (b"{}", {"Origin": "https://example.test"}, 403),
        (b"{}", {"Content-Type": "text/plain"}, 415),
    ],
)
def test_invalid_inputs_never_echo_text_or_invent_scores(
    body: bytes,
    headers: dict[str, str],
    status: int,
) -> None:
    async def check() -> None:
        async with running_unieval() as (client, _, log):
            response = await client.post(
                UNIEVAL_PATH,
                content=body,
                headers={"Content-Type": "application/json", **headers},
            )
            result = UnievalResult.model_validate_json(response.content)
            assert response.status_code == status and result.status == "failed"
            assert result.reference_summary_sha256 is None
            assert all(value is None for value in result.scores.model_dump().values())
            assert "PrivateUnknownCanary" not in response.text + log.getvalue()
            assert "PrivateValueCanary" not in response.text + log.getvalue()

    asyncio.run(check())

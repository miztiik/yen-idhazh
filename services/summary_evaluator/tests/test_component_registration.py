"""Verify that standalone UniEval registration integrates startup, health, refusal and cleanup."""

import asyncio
import io
from functools import partial
from http import HTTPStatus
from pathlib import Path
from typing import get_args

import httpx
import pytest
from fastapi import APIRouter
from local_api_host.compose_api import compose_api as compose_host_api
from local_api_host.create_api_component import (
    ApiComponentRuntime as HostApiComponentRuntime,
)
from local_api_host.create_api_component import (
    HealthRenderer,
    HostEventContext,
    HostEventDataFactory,
    HostEventSink,
    HostFailure,
    HostRefusalCode,
    HostRequestContext,
    RenderedHealth,
)
from pydantic import BaseModel
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp, Message, Scope
from summary_evaluator_cases.contract_examples import API_SETTINGS_FILE, REPOSITORY
from summary_evaluator_cases.unieval_cases import RecordedUnievalSupervisor, unieval_settings

from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
from summary_evaluator.serve_http.compose_api import (
    ComponentRegistration,
    compose_app,
    create_host_settings,
)
from summary_evaluator.serve_http.contracts.api_settings import ApiComponent
from summary_evaluator.serve_http.contracts.server_event import (
    ApiDiagnosticData,
    DiagnosticComponent,
    ServerEvent,
)
from summary_evaluator.serve_http.emit_events import EventWriter
from summary_evaluator.serve_http.serve_api import create_app
from summary_evaluator.shared.contracts.api_paths import API_HEALTH_PATH
from summary_evaluator.shared.contracts.diagnostic_data import LifecycleFields
from summary_evaluator.shared.contracts.service_settings import StartupContext
from summary_evaluator.shared.fail_runtime import RuntimeFailure
from summary_evaluator.unieval.contracts.unieval_result import UnievalResult
from summary_evaluator.unieval.create_api_component import (
    create_api_component as create_unieval_component,
)
from summary_evaluator.unieval.unieval_router import UNIEVAL_HEALTH_PATH, UNIEVAL_PATH


class NeutralHostHealth(BaseModel):
    ready: bool


class DirectAsgiProbe:
    def __init__(
        self,
        body: bytes,
        *,
        path: str = UNIEVAL_PATH,
        headers: tuple[tuple[bytes, bytes], ...] = (),
    ) -> None:
        self.body = body
        self.path = path
        self.headers = headers
        self.body_reads = 0
        self.messages: list[Message] = []

    async def run(self, app: ASGIApp) -> None:
        scope: Scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": self.path,
            "raw_path": self.path.encode(),
            "query_string": b"",
            "headers": [
                (b"host", b"127.0.0.1:3011"),
                (b"content-type", b"application/json"),
                *self.headers,
            ],
            "client": ("127.0.0.1", 12345),
            "server": ("127.0.0.1", 3011),
        }

        async def receive() -> Message:
            self.body_reads += 1
            return {"type": "http.request", "body": self.body, "more_body": False}

        async def send(message: Message) -> None:
            self.messages.append(message)

        await app(scope, receive, send)


def test_registration_requires_the_complete_distinct_declared_vocabulary(tmp_path: Path) -> None:
    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").model_copy(
        update={"enabled_routes": ()}
    )
    registration = ComponentRegistration(
        "unieval",
        "unieval",
        lambda host, events: create_unieval_component(
            host, writer=partial(events.component_diagnostic, "unieval")
        ),
    )
    for registrations in ((), (registration, registration)):
        with pytest.raises(ValueError, match="must match the declared component vocabulary"):
            compose_app(
                api,
                tmp_path,
                registrations=registrations,
                writer=EventWriter(api.logging, io.StringIO()),
            )


@pytest.mark.parametrize("component", ["unieval", "coverage"])
def test_historical_component_diagnostics_retain_the_native_envelope(
    component: DiagnosticComponent,
) -> None:
    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
    log = io.StringIO()
    writer = EventWriter(api.logging, log)
    data = LifecycleFields(action="failed", level="ERROR", code="WORKER_EXITED")
    writer.component_diagnostic(component, data)
    envelope = ServerEvent.model_validate_json(log.getvalue().splitlines()[0])
    assert isinstance(envelope.data, ApiDiagnosticData)
    assert envelope.data.component == component
    assert envelope.data.model_dump(exclude={"component"}) == data.model_dump()
    assert envelope.type == f"fastapi-server.{component}.failed"


@pytest.mark.parametrize("mismatch", ["listener", "shutdown"])
def test_unieval_adapter_validates_shared_bounds_and_closes_construction_logs(
    mismatch: str,
    tmp_path: Path,
) -> None:
    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
    _, unieval = unieval_settings()
    unieval = unieval.model_copy(update={"listener": api.listener, "logging": api.logging})
    if mismatch == "listener":
        api = api.model_copy(
            update={
                "listener": api.listener.model_copy(
                    update={"max_body_bytes": api.listener.max_body_bytes + 1}
                )
            }
        )
    else:
        api = api.model_copy(update={"shutdown_timeout_ms": unieval.worker.shutdown_timeout_ms - 1})
    events = EventWriter(api.logging, io.StringIO(), directory=tmp_path / "logs")
    with pytest.raises(ValueError, match="shared|shutdown"):
        create_app(
            api,
            tmp_path,
            writer=events,
            unieval_settings=unieval,
        )
    assert events.file_handler is not None and events.file_handler.stream is None


def test_registered_unieval_starts_before_requests_and_keeps_native_health_and_refusals(
    tmp_path: Path,
) -> None:
    async def check() -> None:
        api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
        _, unieval = unieval_settings()
        unieval = unieval.model_copy(update={"listener": api.listener, "logging": api.logging})
        unieval_worker = RecordedUnievalSupervisor(unieval)
        log = io.StringIO()
        startup = StartupContext(run_id="component-registration")
        app = create_app(
            api,
            tmp_path,
            startup,
            writer=EventWriter(api.logging, log),
            unieval_settings=unieval,
            unieval_supervisor=unieval_worker,
        )
        assert set(app.state.components) == set(get_args(ApiComponent)) == {"unieval"}
        assert app.state.unieval.worker.process is None
        async with app.router.lifespan_context(app):
            assert app.state.unieval.loading_task is not None
            await app.state.unieval.loading_task
            assert app.state.unieval.status == "ready"
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app),
                base_url=f"http://{api.listener.host}:{api.listener.port}",
                trust_env=False,
            ) as client:
                shared = await client.get(API_HEALTH_PATH)
                assert shared.status_code == 200
                assert shared.json()["enabled_routes"] == ["unieval"]
                assert "hhem" not in shared.json()
                native = await client.get(UNIEVAL_HEALTH_PATH)
                assert native.status_code == 200
                assert shared.json()["unieval"] == native.json()
                assert native.json()["service_instance_id"] == app.state.service_instance_id
                envelopes = [
                    ServerEvent.model_validate_json(line) for line in log.getvalue().splitlines()
                ]
                assert (
                    len(
                        [
                            event
                            for event in envelopes
                            if event.data.component == "api" and event.data.action == "ready"
                        ]
                    )
                    == 1
                )
                for headers, code in (
                    (((b"origin", b"https://example.invalid"),), "ORIGIN_FORBIDDEN"),
                    (((b"host", b"example.invalid"),), "HOST_FORBIDDEN"),
                ):
                    request = DirectAsgiProbe(
                        b"PrivateUnreadInputCanary", path=UNIEVAL_PATH, headers=headers
                    )
                    await request.run(app)
                    assert request.body_reads == 0 and request.messages[0]["status"] == 403
                    body = request.messages[1]["body"]
                    assert UnievalResult.model_validate_json(body).errors[0].code == code
                    assert b"PrivateUnreadInputCanary" not in body
                assert app.state.unieval.queue.depth == 0
        assert app.state.unieval.worker.exit_confirmed

    asyncio.run(check())


def test_neutral_host_reports_startup_failure_without_stopped() -> None:
    async def check() -> None:
        api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").model_copy(
            update={"enabled_routes": ()}
        )
        startup_failure = RuntimeError("Component startup failed.")
        lifecycle: list[str] = []
        shutdown_completed = False
        sink_closed = False

        async def start_component() -> None:
            raise startup_failure

        async def shutdown_component() -> None:
            nonlocal shutdown_completed
            shutdown_completed = True

        async def observe_health() -> NeutralHostHealth:
            return NeutralHostHealth(ready=False)

        async def refuse_request(
            _request: Request,
            _code: HostRefusalCode,
        ) -> Response:
            return Response(status_code=HTTPStatus.FORBIDDEN)

        def render_health(
            _request: HostRequestContext,
            health: NeutralHostHealth,
        ) -> RenderedHealth:
            return RenderedHealth(
                response=JSONResponse(health.model_dump(mode="json")),
                ready=health.ready,
            )

        async def record_event(
            _context: HostEventContext,
            event: str,
        ) -> None:
            lifecycle.append(event)

        async def close_events() -> None:
            nonlocal sink_closed
            sink_closed = True

        component = HostApiComponentRuntime[NeutralHostHealth](
            router=APIRouter(),
            state=object(),
            start=start_component,
            shutdown=shutdown_component,
            observe_health=observe_health,
            refuse_requests={},
            default_refusal=refuse_request,
        )
        app = compose_host_api(
            create_host_settings(api),
            component,
            HealthRenderer[NeutralHostHealth](
                response_model=NeutralHostHealth,
                render=render_health,
            ),
            HostEventSink[NeutralHostHealth, str](
                data=HostEventDataFactory[NeutralHostHealth, str](
                    started=lambda: "started",
                    ready=lambda _health, _duration_ms: "ready",
                    stopped=lambda: "stopped",
                    failed=lambda failure: f"failed:{failure.phase}",
                ),
                started=record_event,
                ready=record_event,
                stopped=record_event,
                failed=record_event,
                aclose=close_events,
            ),
        )

        with pytest.raises(RuntimeError) as observed:
            async with app.router.lifespan_context(app):
                raise AssertionError("A failed component start cannot enter the lifespan.")

        assert observed.value is startup_failure
        assert shutdown_completed and sink_closed
        assert lifecycle == ["started", "failed:startup"]

    asyncio.run(check())


def test_evaluator_preserves_legacy_host_failure_diagnostics() -> None:
    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval").model_copy(
        update={"enabled_routes": ()}
    )
    writer = EventWriter(api.logging, io.StringIO())
    app = create_app(api, REPOSITORY, writer=writer)
    try:
        data = app.state.host_events.data
        assert data.failed(HostFailure(phase="startup")) == ApiDiagnosticData(
            component="api",
            action="stopped",
            level="INFO",
        )
        assert data.failed(HostFailure(phase="shutdown")) == ApiDiagnosticData(
            component="api",
            action="failed",
            level="ERROR",
            code="SHUTDOWN_FAILED",
        )
    finally:
        writer.close()


def test_startup_failure_cleans_unieval_component_and_retains_native_errors() -> None:
    async def check() -> None:
        api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
        _, unieval = unieval_settings()
        unieval = unieval.model_copy(update={"listener": api.listener, "logging": api.logging})
        stream = io.StringIO()
        app = create_app(
            api,
            REPOSITORY,
            writer=EventWriter(api.logging, stream),
            unieval_settings=unieval,
        )
        stream.close()
        with pytest.raises(BaseExceptionGroup) as observed:
            async with app.router.lifespan_context(app):
                raise AssertionError("A failed startup cannot enter the request-serving lifespan")
        startup, component_cleanup, host_cleanup = observed.value.exceptions
        assert isinstance(startup, RuntimeFailure) and startup.code == "LOGGING_FAILED"
        assert isinstance(component_cleanup, RuntimeFailure)
        assert component_cleanup.code == "LOGGING_FAILED"
        assert isinstance(host_cleanup, RuntimeFailure) and host_cleanup.code == "LOGGING_FAILED"
        assert app.state.unieval.stopping and app.state.unieval.loading_task is None
        assert app.state.unieval.worker.process is None and app.state.unieval.worker.exit_confirmed

    asyncio.run(check())

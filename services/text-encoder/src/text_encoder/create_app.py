"""How do the three encoder routes reuse the guarded local host?"""

import asyncio
import hmac
import os
import time
from pathlib import Path

from fastapi import APIRouter, FastAPI
from local_api_host.compose_api import compose_api
from local_api_host.create_api_component import (
    ApiComponentRuntime,
    HealthRenderer,
    HostEventContext,
    HostEventDataFactory,
    HostEventSink,
    HostFailure,
    HostRefusalCode,
    HostRequestContext,
    RenderedHealth,
)
from local_api_host.propagate_trace_context import (
    create_root_operation,
    observe_request_operation,
    observe_request_started_at,
)
from local_api_host.read_request_body import (
    ClientDisconnectedError,
    RequestBodyError,
    read_request_body,
)
from pydantic import ValidationError
from starlette.exceptions import HTTPException
from starlette.middleware.base import RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response

from text_encoder.declare_contracts import (
    ENCODE_PATH,
    LEASE_HEADER,
    EncodeTextsRequest,
    EncodeTextsResult,
    ErrorCode,
    EventData,
    Health,
    Preset,
    Refusal,
    Settings,
)
from text_encoder.emit_events import emit_event
from text_encoder.encode_texts import EncodingFailure, encode_texts
from text_encoder.load_model import NativeEncoder
from text_encoder.load_preset import identify_encoder


def create_app(settings: Settings, preset: Preset, assets: Path, lease: str) -> FastAPI:
    if len(lease) != settings.lease_bytes * 2 or not lease.isascii():
        raise ValueError("A private job lease is required")
    encoder: NativeEncoder | None = None
    busy = False
    failed = False
    operation = create_root_operation()
    router = APIRouter()

    async def refuse(request: Request, code: ErrorCode, status: int) -> Response:
        metadata = observe_request_operation(request)
        emit_event(metadata or operation, EventData(phase="refused", code=code))
        return Response(
            Refusal(code=code).model_dump_json(),
            status_code=status,
            media_type="application/json",
            headers={"cache-control": "no-store"},
        )

    async def refuse_host(request: Request, code: HostRefusalCode) -> Response:
        return await refuse(request, code, 403)

    async def start() -> None:
        nonlocal encoder
        encoder = await asyncio.to_thread(NativeEncoder, preset, assets)

    async def shutdown() -> None:
        nonlocal encoder
        if busy:
            raise RuntimeError("Encoder shutdown has unfinished work")
        encoder = None

    async def health() -> Health:
        return Health(
            status="failed" if encoder is None or failed else "ready",
            pid=os.getpid(),
            encoder=identify_encoder(preset),
        )

    def render_health(context: HostRequestContext, observed: Health) -> RenderedHealth:
        return RenderedHealth(
            response=Response(
                observed.model_dump_json(),
                media_type="application/json",
                headers={"cache-control": "no-store"},
            ),
            ready=observed.status == "ready",
        )

    async def lifecycle(context: HostEventContext, data: EventData) -> None:
        emit_event(context.operation or operation, data, lifecycle=True)

    async def close_events() -> None:
        return None

    def lifecycle_failure(failure: HostFailure) -> EventData:
        return EventData(
            phase="failed",
            code="STARTUP_FAILED" if failure.phase == "startup" else "SHUTDOWN_FAILED",
        )

    @router.post(
        ENCODE_PATH,
        response_model=EncodeTextsResult,
        responses={status: {"model": Refusal} for status in (403, 413, 422, 500, 503)},
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": {"$ref": "#/components/schemas/EncodeTextsRequest"}
                    }
                },
            }
        },
    )
    async def encode(request: Request) -> Response:
        nonlocal busy, failed
        if failed:
            return await refuse(request, "ENCODING_FAILED", 503)
        if busy or encoder is None:
            return await refuse(request, "BUSY", 503)
        # Reserve before reading: slow clients cannot create an unbounded queue.
        busy = True
        try:
            try:
                body = await read_request_body(request, settings.host.listener)
                parsed = EncodeTextsRequest.model_validate_json(body)
                del body
            except ClientDisconnectedError:
                emit_event(
                    observe_request_operation(request) or operation,
                    EventData(phase="failed", code="INVALID_REQUEST"),
                )
                raise asyncio.CancelledError from None
            except RequestBodyError as error:
                return await refuse(
                    request, error.code, 413 if error.code == "BODY_TOO_LARGE" else 422
                )
            except ValidationError:
                return await refuse(request, "INVALID_REQUEST", 422)
            if len(parsed.texts) > settings.max_texts:
                return await refuse(request, "INVALID_REQUEST", 422)
            try:
                work = asyncio.create_task(
                    asyncio.to_thread(encode_texts, encoder, parsed, settings)
                )
                try:
                    result = await asyncio.shield(work)
                except asyncio.CancelledError:
                    await work
                    raise
            except EncodingFailure as error:
                failed = True
                emit_event(
                    observe_request_operation(request) or operation,
                    EventData(phase="failed", code="ENCODING_FAILED", work=error.work),
                )
                return await refuse(request, "ENCODING_FAILED", 500)
            result = result.model_copy(
                update={
                    "work": result.work.model_copy(
                        update={
                            "elapsed_ms": (time.monotonic() - observe_request_started_at(request))
                            * 1000
                        }
                    )
                }
            )
            encoded = result.model_dump_json()
            if len(encoded.encode()) > settings.max_response_bytes:
                emit_event(
                    observe_request_operation(request) or operation,
                    EventData(phase="failed", code="RESPONSE_TOO_LARGE", work=result.work),
                )
                return await refuse(request, "RESPONSE_TOO_LARGE", 500)
            emit_event(
                observe_request_operation(request) or operation,
                EventData(phase="completed", work=result.work),
            )
            return Response(encoded, media_type="application/json")
        finally:
            busy = False

    component = ApiComponentRuntime(
        router=router,
        state=operation,
        start=start,
        shutdown=shutdown,
        observe_health=health,
        refuse_requests={},
        default_refusal=refuse_host,
    )
    events: HostEventSink[Health, EventData] = HostEventSink(
        data=HostEventDataFactory(
            started=lambda: EventData(phase="started"),
            ready=lambda observed, elapsed: EventData(phase="ready"),
            stopped=lambda: EventData(phase="stopped"),
            failed=lifecycle_failure,
        ),
        started=lifecycle,
        ready=lifecycle,
        stopped=lifecycle,
        failed=lifecycle,
        aclose=close_events,
    )
    app = compose_api(
        settings.host,
        component,
        HealthRenderer(Health, render_health),
        events,
        service_operation=operation,
    )

    @app.middleware("http")
    async def require_lease(request: Request, call_next: RequestResponseEndpoint) -> Response:
        supplied = request.headers.getlist(LEASE_HEADER)
        if (
            len(supplied) != 1
            or not supplied[0].isascii()
            or not hmac.compare_digest(supplied[0], lease)
        ):
            return await refuse(request, "LEASE_FORBIDDEN", 403)
        response = await call_next(request)
        response.headers["cache-control"] = "no-store"
        return response

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, error: HTTPException) -> Response:
        response = await refuse(
            request,
            "METHOD_NOT_ALLOWED" if error.status_code == 405 else "NOT_FOUND",
            error.status_code,
        )
        if error.headers is not None:
            response.headers.update(error.headers)
        return response

    native_openapi = app.openapi

    def schema() -> dict[str, object]:
        result = native_openapi()
        request_schema = EncodeTextsRequest.model_json_schema()
        request_schema["properties"]["texts"]["maxItems"] = settings.max_texts
        result["components"]["schemas"]["EncodeTextsRequest"] = request_schema
        result["components"]["securitySchemes"] = {
            "encoderLease": {"type": "apiKey", "in": "header", "name": LEASE_HEADER},
        }
        result["security"] = [{"encoderLease": []}]
        result["info"]["x-schema-changelog"] = [
            {"version": "2026-12-06", "change": "Declare the bounded text-only encoder API."}
        ]
        return result

    app.openapi = schema  # type: ignore[method-assign]
    return app

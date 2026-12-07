"""How do the dated cluster routes reuse the guarded common Python host?"""

import asyncio
import hmac
import os
import time

import httpx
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
from text_encoder.declare_contracts import HEALTH_PATH as ENCODER_HEALTH_PATH
from text_encoder.declare_contracts import Health as EncoderHealth
from text_encoder.own_encoder import EncoderClient, EncoderOwnershipError

from cluster_stories.declare_contracts import (
    CLUSTER_PATH,
    DRAW_PATH,
    LEASE_HEADER,
    ClusterStoriesRequest,
    ClusterStoriesResult,
    DrawStoryPairsRequest,
    DrawStoryPairsResult,
    ErrorCode,
    EventData,
    Health,
    Recipe,
    RecipeIdentity,
    Refusal,
    Settings,
)
from cluster_stories.declare_representation_contracts import (
    RepresentationAccounting,
    RepresentationCounts,
    RepresentationFailure,
    SentenceFailureCode,
)
from cluster_stories.emit_events import emit_event
from cluster_stories.execute_operation import execute_operation


def create_app(
    settings: Settings,
    recipe: Recipe,
    identity: RecipeIdentity,
    encoder: EncoderClient,
    encoder_pid: int,
    lease: str,
) -> FastAPI:
    if len(lease) != settings.lease_bytes * 2 or not lease.isascii():
        raise ValueError("A private job lease is required")
    if encoder.expected != identity.encoder:
        raise ValueError("The encoder must match the pinned cluster recipe")
    busy = False
    failed = False
    operation = create_root_operation()
    router = APIRouter()

    async def refuse(
        request: Request,
        code: ErrorCode,
        status: int,
        sentence_failure: SentenceFailureCode | None = None,
    ) -> Response:
        emit_event(
            observe_request_operation(request) or operation,
            EventData(phase="refused", code=code, sentence_failure=sentence_failure),
        )
        return Response(
            Refusal(code=code).model_dump_json(),
            status_code=status,
            media_type="application/json",
            headers={"cache-control": "no-store"},
        )

    async def refuse_host(request: Request, code: HostRefusalCode) -> Response:
        return await refuse(request, code, 403)

    async def start() -> None:
        observed = EncoderHealth.model_validate_json(
            await asyncio.to_thread(encoder.read, ENCODER_HEALTH_PATH)
        )
        if (
            observed.status != "ready"
            or observed.pid != encoder_pid
            or observed.encoder != identity.encoder
        ):
            raise EncoderOwnershipError("Cluster startup requires its owned pinned encoder")

    async def shutdown() -> None:
        if busy:
            raise RuntimeError("Cluster shutdown has unfinished work")

    async def health() -> Health:
        return Health(status="failed" if failed else "ready", pid=os.getpid(), recipe=identity)

    def render_health(context: HostRequestContext, observed: Health) -> RenderedHealth:
        return RenderedHealth(
            response=Response(observed.model_dump_json(), media_type="application/json"),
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

    async def execute(request: Request, *, draw: bool) -> Response:
        nonlocal busy, failed
        if failed:
            return await refuse(request, "ENCODER_FAILED", 503)
        if busy:
            return await refuse(request, "BUSY", 503)
        busy = True
        try:
            try:
                body = await read_request_body(request, settings.host.listener)
                parsed = (
                    DrawStoryPairsRequest.model_validate_json(body)
                    if draw
                    else ClusterStoriesRequest.model_validate_json(body)
                )
                del body
            except ClientDisconnectedError:
                emit_event(operation, EventData(phase="failed", code="INVALID_REQUEST"))
                raise asyncio.CancelledError from None
            except RequestBodyError as error:
                return await refuse(
                    request, error.code, 413 if error.code == "BODY_TOO_LARGE" else 422
                )
            except ValidationError:
                return await refuse(request, "INVALID_REQUEST", 422)
            if (
                len(parsed.articles) > settings.max_articles
                or len(parsed.articles) * (len(parsed.articles) - 1) // 2 > settings.max_pairs
            ):
                return await refuse(request, "WORK_LIMIT", 422)
            try:
                representation: list[RepresentationAccounting] = []
                child_client = EncoderClient(
                    encoder.lease,
                    encoder.settings,
                    encoder.expected,
                    operation=observe_request_operation(request) or operation,
                )
                work = asyncio.create_task(
                    asyncio.to_thread(
                        execute_operation,
                        parsed,
                        recipe,
                        identity,
                        settings,
                        child_client,
                        observe_representation=representation.append,
                    )
                )
                try:
                    result = await asyncio.shield(work)
                except asyncio.CancelledError:
                    await work
                    raise
            except (EncoderOwnershipError, httpx.HTTPError, TimeoutError):
                failed = True
                return await refuse(request, "ENCODER_FAILED", 503)
            except RepresentationFailure as error:
                failed = error.code == "ANALYSIS_FAILED"
                return await refuse(
                    request,
                    "ENCODER_FAILED" if failed else "INVALID_REQUEST",
                    503 if failed else 422,
                    sentence_failure=error.code,
                )
            except ValueError:
                return await refuse(request, "INVALID_REQUEST", 422)
            encoded = result.model_dump_json()
            if len(encoded.encode()) > settings.max_response_bytes:
                return await refuse(request, "RESPONSE_TOO_LARGE", 500)
            emit_event(
                observe_request_operation(request) or operation,
                EventData(
                    phase="completed",
                    articles=len(parsed.articles),
                    skips=len(result.skips),
                    elapsed_ms=(time.monotonic() - observe_request_started_at(request)) * 1000,
                    representation=RepresentationCounts.model_validate(
                        representation[0].model_dump(exclude={"work"})
                    ),
                ),
            )
            return Response(encoded, media_type="application/json")
        finally:
            busy = False

    @router.post(
        CLUSTER_PATH,
        response_model=ClusterStoriesResult,
        responses={status: {"model": Refusal} for status in (403, 413, 422, 500, 503)},
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": {"$ref": "#/components/schemas/ClusterStoriesRequest"}
                    }
                },
            }
        },
    )
    async def cluster(request: Request) -> Response:
        return await execute(request, draw=False)

    @router.post(
        DRAW_PATH,
        response_model=DrawStoryPairsResult,
        responses={status: {"model": Refusal} for status in (403, 413, 422, 500, 503)},
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": {"$ref": "#/components/schemas/DrawStoryPairsRequest"}
                    }
                },
            }
        },
    )
    async def draw_pairs(request: Request) -> Response:
        return await execute(request, draw=True)

    app = compose_api(
        settings.host,
        ApiComponentRuntime(
            router=router,
            state=operation,
            start=start,
            shutdown=shutdown,
            observe_health=health,
            refuse_requests={},
            default_refusal=refuse_host,
        ),
        HealthRenderer(Health, render_health),
        HostEventSink(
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
        ),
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
        for model in (ClusterStoriesRequest, DrawStoryPairsRequest):
            declared = model.model_json_schema(ref_template="#/components/schemas/{model}")
            result["components"]["schemas"].update(declared.pop("$defs", {}))
            declared["properties"]["articles"]["maxItems"] = settings.max_articles
            result["components"]["schemas"][model.__name__] = declared
        result["components"]["securitySchemes"] = {
            "clusterLease": {"type": "apiKey", "in": "header", "name": LEASE_HEADER}
        }
        result["security"] = [{"clusterLease": []}]
        result["info"]["x-schema-changelog"] = [
            {"version": "2026-12-06", "change": "Expose guarded membership and the bounded draw."}
        ]
        return result

    app.openapi = schema  # type: ignore[method-assign]
    return app

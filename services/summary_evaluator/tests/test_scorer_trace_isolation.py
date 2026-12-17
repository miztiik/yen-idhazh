"""Does standalone UniEval retain receiving, nested and worker contexts for concurrent callers?"""

import asyncio
import io
import logging
import multiprocessing
from dataclasses import dataclass, field

import httpx
from local_api_host.propagate_trace_context import (
    OperationMetadata,
    create_child_operation,
    create_root_operation,
    write_trace_context,
)
from starlette.types import ASGIApp, Receive, Scope, Send
from summary_evaluator_cases.contract_examples import (
    CORRELATION_ID,
    REPOSITORY,
    REQUEST_ID,
)
from summary_evaluator_cases.unieval_cases import (
    RecordedUnievalSupervisor,
    UnievalScenario,
    read_unieval_recordings,
    recorded_unieval_request,
    run_recorded_unieval_worker,
    unieval_settings,
)

from summary_evaluator.serve_http.contracts.server_event import ApiDiagnosticData, ServerEvent
from summary_evaluator.serve_http.emit_events import EventWriter
from summary_evaluator.serve_http.serve_api import create_app
from summary_evaluator.shared.create_execution_id import create_execution_id
from summary_evaluator.unieval.contracts.unieval_contract import DIMENSIONS
from summary_evaluator.unieval.contracts.unieval_worker_contract import UNIEVAL_WORKER_VERSION
from summary_evaluator.unieval.contracts.unieval_worker_message import (
    RequestPacket,
    UnievalBootstrap,
    UnievalCommand,
    UnievalFinished,
    UnievalReady,
    UnievalReply,
    validate_request_reply,
)
from summary_evaluator.unieval.exchange_packets import command_byte_limit
from summary_evaluator.unieval.unieval_router import UNIEVAL_PATH


class ObservedEvents(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.records: list[tuple[ServerEvent, OperationMetadata]] = []

    def emit(self, record: logging.LogRecord) -> None:
        operation = getattr(record, "operation_metadata", None)
        assert isinstance(record.msg, ServerEvent)
        assert isinstance(operation, OperationMetadata)
        self.records.append((record.msg, operation))


@dataclass
class ObservedRequests:
    app: ASGIApp
    operations: dict[str, OperationMetadata] = field(default_factory=dict)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        await self.app(scope, receive, send)
        operation = scope["state"]["operation_metadata"]
        assert isinstance(operation, OperationMetadata)
        self.operations[operation.trace_id] = operation


def test_owned_unieval_progress_returns_the_issued_evaluation_operation() -> None:
    _, settings = unieval_settings()
    inputs, _, _ = read_unieval_recordings()
    bootstrap = UnievalBootstrap(
        version=UNIEVAL_WORKER_VERSION,
        operation_metadata=create_child_operation(create_root_operation()),
        settings=settings,
    )
    command = UnievalCommand(
        version=UNIEVAL_WORKER_VERSION,
        operation_metadata=create_child_operation(create_root_operation(trace_state="test=worker")),
        execution_id=create_execution_id(),
        generation=1,
        request=recorded_unieval_request(inputs.cases[0].request),
    )
    context = multiprocessing.get_context("spawn")
    parent, child = context.Pipe(duplex=True)
    owner_read, owner_write = context.Pipe(duplex=False)
    process = context.Process(
        target=run_recorded_unieval_worker,
        args=(
            child,
            owner_read,
            REPOSITORY,
            1,
            command_byte_limit(settings, 1),
            UnievalScenario(),
        ),
        daemon=False,
    )
    try:
        process.start()
        child.close()
        owner_read.close()
        parent.send_bytes(bootstrap.model_dump_json().encode())
        assert parent.poll(settings.worker.startup_timeout_ms / 1000)
        ready = UnievalReply.model_validate_json(
            parent.recv_bytes(settings.worker.max_reply_bytes)
        ).root
        assert isinstance(ready, UnievalReady), ready
        assert ready.worker.pid == process.pid
        assert ready.operation_metadata == bootstrap.operation_metadata
        parent.send_bytes(command.model_dump_json().encode())
        while True:
            assert parent.poll(settings.evaluation.timeout_ms / 1000)
            reply = UnievalReply.model_validate_json(
                parent.recv_bytes(settings.worker.max_reply_bytes)
            ).root
            assert isinstance(reply, RequestPacket)
            validate_request_reply(command, reply)
            assert reply.operation_metadata == command.operation_metadata
            if isinstance(reply, UnievalFinished):
                break
    finally:
        owner_write.close()
        if process.pid is not None:
            process.join(settings.worker.shutdown_timeout_ms / 1000)
            if process.is_alive():
                process.kill()
                process.join(settings.worker.forced_stop_ms / 1000)
            assert not process.is_alive()
        process.close()
        parent.close()
        child.close()
        owner_read.close()


def test_two_concurrent_carriers_reach_unieval_api_and_its_owned_worker() -> None:
    async def check() -> None:
        unieval_api, selected_unieval = unieval_settings()
        unieval_worker = RecordedUnievalSupervisor(selected_unieval)
        writer = EventWriter(
            unieval_api.logging, io.StringIO(), propagate_trace_context=True
        )
        observed = ObservedEvents()
        writer.logger.addHandler(observed)
        app = create_app(
            unieval_api,
            REPOSITORY,
            writer=writer,
            unieval_settings=selected_unieval,
            unieval_supervisor=unieval_worker,
        )
        requests = ObservedRequests(app)
        callers = (
            create_root_operation(trace_state="first=one,second=left"),
            create_root_operation(trace_state="first=two,second=right"),
        )
        unieval_inputs, unieval_predictions, _ = read_unieval_recordings()
        async with app.router.lifespan_context(app):
            await app.state.unieval.loading_task
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(requests),
                base_url=f"http://{unieval_api.listener.host}:{unieval_api.listener.port}",
                trust_env=False,
            ) as unieval:
                responses = await asyncio.gather(
                    *[
                        unieval.post(
                            UNIEVAL_PATH,
                            headers=write_trace_context(caller),
                            json={
                                **recorded_unieval_request(case.request).model_dump(),
                                "request_id": REQUEST_ID.upper(),
                                "correlation_id": CORRELATION_ID.upper(),
                            },
                        )
                        for caller, case in zip(
                            callers, unieval_inputs.cases[:2], strict=True
                        )
                    ]
                )
            assert all(response.status_code == 200 for response in responses)
            assert unieval_worker.worker is not None
            for caller_index, response in enumerate(responses):
                caller = callers[caller_index]
                receiving = requests.operations[caller.trace_id]
                body = response.json()
                assert receiving.parent_span_id == caller.span_id
                assert receiving.trace_state == caller.trace_state
                assert (
                    response.headers["traceparent"]
                    == write_trace_context(receiving)["traceparent"]
                )
                assert response.headers["tracestate"] == caller.trace_state
                assert body["request_id"] == REQUEST_ID.upper()
                assert body["correlation_id"] == CORRELATION_ID.upper()
                terminal = [
                    (event, operation)
                    for event, operation in observed.records
                    if event.data.execution_id == body["execution_id"]
                    and isinstance(event.data, ApiDiagnosticData)
                    and event.data.action == "completed"
                ]
                assert len(terminal) == 1
                assert terminal[0][1] == receiving
                assert terminal[0][0].traceparent == response.headers["traceparent"]
                recorded = unieval_predictions.cases[caller_index]
                for dimension in DIMENSIONS:
                    values = [
                        comparison.score
                        for comparison in recorded.comparisons
                        if comparison.dimension == dimension
                    ]
                    if dimension == "consistency":
                        width = len(recorded.work.source_spans)
                        values = [
                            max(values[start : start + width])
                            for start in range(0, len(values), width)
                        ]
                    assert body["scores"][dimension] == sum(values) / len(values)
            unieval_commands = [
                UnievalCommand.model_validate_json(encoded)
                for encoded in unieval_worker.commands
            ]
            assert len(unieval_commands) == 2
            for unieval_command in unieval_commands:
                receiving = requests.operations[unieval_command.operation_metadata.trace_id]
                assert unieval_command.operation_metadata.parent_span_id == receiving.span_id
            for encoded in unieval_worker.replies:
                unieval_reply = UnievalReply.model_validate_json(encoded).root
                assert isinstance(unieval_reply, RequestPacket)
                assert any(
                    unieval_reply.operation_metadata == item.operation_metadata
                    for item in unieval_commands
                )
        assert unieval_worker.exit_confirmed

    asyncio.run(check())

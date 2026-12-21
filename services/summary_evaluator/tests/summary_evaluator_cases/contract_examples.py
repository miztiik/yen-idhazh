"""Build bounded native contract examples, not model prediction recordings."""

import json
from pathlib import Path

from local_api_host.propagate_trace_context import OperationMetadata

from summary_evaluator.shared.contracts.base import NativeContract
from summary_evaluator.shared.contracts.worker_identity import WorkerIdentity
from summary_evaluator.unieval.contracts.previous_unieval_result import PreviousUnievalResult
from summary_evaluator.unieval.contracts.unieval_result import UnievalResult

REPOSITORY = Path(__file__).resolve().parents[4]
API_SETTINGS_FILE = REPOSITORY / "config" / "summary-evals" / "api.json"
EXECUTION_ID = "11111111-2222-4333-8444-555555555555"
REQUEST_ID = "12345678-1234-4234-8234-123456789abc"
CORRELATION_ID = "87654321-4321-4321-8321-cba987654321"
OPERATION_ID = "99999999-8888-4777-8666-555555555555"
EXAMPLE_OPERATION = OperationMetadata(
    trace_id="f" * 32,
    span_id="e" * 16,
    parent_span_id="d" * 16,
    links=(),
    trace_state="first=value",
)


def read_contract[Contract: NativeContract](contract: type[Contract], payload: object) -> Contract:
    """Validate a JSON-shaped value through the real native JSON reader."""
    return contract.model_validate_json(json.dumps(payload))


def example_worker() -> WorkerIdentity:
    return WorkerIdentity(generation=1, pid=1234, start_ticks="5678", pin_unavailable_reason=None)


def example_previous_unieval_result(reference_hash: str) -> PreviousUnievalResult:
    """Supply zero-valued contract examples, not model prediction evidence."""
    from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
    from summary_evaluator.serve_http.load_scorer_settings import load_unieval_settings
    from summary_evaluator.unieval.contracts.previous_unieval_result import (
        PreviousEffectiveUnievalControls,
    )
    from summary_evaluator.unieval.contracts.unieval_contract import UNIEVAL_VERSION
    from summary_evaluator.unieval.contracts.unieval_result import (
        DimensionWork,
        SourceSpan,
        UnievalModelIdentity,
        UnievalScores,
        UnievalTimings,
        UnievalWork,
    )

    api = load_scorer_api_settings(API_SETTINGS_FILE, "unieval")
    settings = load_unieval_settings(REPOSITORY, api)
    model = UnievalModelIdentity.model_validate_json(
        (
            REPOSITORY / "tests" / "fixtures" / "unieval-evaluator" / "model-identity.json"
        ).read_bytes()
    )
    work = DimensionWork(planned=1, completed=1)
    return PreviousUnievalResult(
        version=UNIEVAL_VERSION,
        status="complete",
        execution_id=OPERATION_ID,
        request_id=REQUEST_ID,
        correlation_id=CORRELATION_ID,
        reference_summary_sha256=reference_hash,
        model=model,
        worker=example_worker().model_copy(update={"pid": 1235}),
        effective_settings=PreviousEffectiveUnievalControls(
            **settings.scoring.model_dump(exclude={"evaluate_relevance"}),
            source_budget_tokens=settings.scoring.source_window_tokens,
        ),
        scores=UnievalScores(fluency=0.0, coherence=0.0, consistency=0.0, relevance=0.0),
        work=UnievalWork(
            fluency=work,
            coherence=work,
            consistency=work,
            relevance=work,
            summary_sentences=1,
            source_characters=1,
            source_spans=(SourceSpan(start=0, end=1),),
        ),
        timings_ms=UnievalTimings(queue_wait=0, scoring=0, total=0),
        errors=(),
    )


def example_unieval_result(reference_hash: str) -> UnievalResult:
    """Supply a current contract example, not a model prediction."""
    from summary_evaluator.unieval.contracts.unieval_contract import UNIEVAL_RESULT_VERSION

    payload = example_previous_unieval_result(reference_hash).model_dump(mode="json")
    payload["version"] = UNIEVAL_RESULT_VERSION
    payload["relevance_skip_reason"] = None
    payload["effective_settings"]["evaluate_relevance"] = True
    return UnievalResult.model_validate_json(json.dumps(payload))

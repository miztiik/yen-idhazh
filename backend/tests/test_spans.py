"""The retained Python trace primitives still enforce bounded, body-free attributes."""

import pytest

from idhazh import telemetry


def test_there_is_no_free_text_key_to_put_a_prompt_in() -> None:
    names = {key.value for key in telemetry.AttrKey}
    assert not names & {"input", "output", "prompt", "completion", "text", "title", "url", "detail"}


def test_an_attribute_that_looks_like_prose_is_refused() -> None:
    for refused in (
        "Kumquat lanternfish barometer, nine four two seven.",
        "a" * (telemetry.MAX_ATTRIBUTE_CHARS + 1),
        "https://example.test/a",
    ):
        with pytest.raises(ValueError):
            telemetry.attribute(telemetry.AttrKey.OUTPUT_DIGEST, refused)

    assert telemetry.attribute(telemetry.AttrKey.OUTPUT_DIGEST, "0" * 64) == "0" * 64
    assert telemetry.attribute(telemetry.AttrKey.MODEL_ID, "recorded-model") == "recorded-model"
    assert telemetry.attribute(telemetry.AttrKey.INPUT_TOKENS, 1796) == 1796
    assert telemetry.attribute(telemetry.AttrKey.HIT_THE_BUDGET, True) is True


def test_a_span_records_nothing_for_a_value_nobody_measured() -> None:
    span = telemetry.OpenSpan("fetch-001")
    span.set(telemetry.AttrKey.HTTP_STATUS, None)
    span.set(telemetry.AttrKey.HTTP_STATUS, 200)
    span.set(telemetry.AttrKey.BODY_BYTES, 0)
    assert dict(span.attributes()) == {"http_status": 200, "body_bytes": 0}


class Collect:
    """Keep recorded spans in memory."""

    def __init__(self) -> None:
        self.written: list[telemetry.Span] = []

    def emit(self, span: telemetry.Span) -> None:
        self.written.append(span)

    def flush(self) -> None:
        return None


def test_reopening_a_trace_keeps_span_ids_unique() -> None:
    sink = Collect()
    tracer = telemetry.Tracer(sink=sink, now=lambda: "2026-08-30T06:00:00Z")
    trace_id = "2026-08-30-1-article-0000000000000001"
    for _ in range(2):
        with tracer.trace(trace_id), tracer.span(telemetry.SpanName.ITEM):
            pass

    assert len({span.span_id for span in sink.written}) == 2
    assert {span.trace_id for span in sink.written} == {trace_id}

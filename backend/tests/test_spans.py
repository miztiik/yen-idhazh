"""The span guard: a whole run traced, and not one character of the source in it.

This is the acceptance test for the tracing row, and it is written as an
end-to-end sweep rather than as a unit test of the attribute validator, because
the validator is the SECOND control and asserting only on it would pass a build
where a new call site read `article.text` into a key the validator happens to
accept.

The oracle: run the real work stage over pages that carry a planted sentinel,
capture every attribute of every span and generation the instrumentation would
send, and assert the sentinel appears in none of them. A single leaked character
is a contract break; the rule it guards is in `docs/concepts/telemetry.md`.

Two sentinels, because one of them alone would be a weaker test:

- A SENTENCE, which is what prose looks like and what the shape rule refuses.
- A lowercase, unspaced TOKEN, which the shape rule would happily accept. It is
  there so the test measures the structural control - that no code path reads
  article text into an attribute - and not the regex.

The same sweep runs over the six committed injection canaries named in
`backend/tests/support/canaries.py`.

No mocks and no network (Guardrail #7): the extractor reads a page this file builds,
and the model is a loopback HTTP server replying with a committed completion.
"""

from __future__ import annotations

import html
import itertools
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Final

from pipeline._builders import plan, selection_read_from
from pytest import MonkeyPatch
from support.analysis_service import RecordedAnalysis, first_of, pointed_at
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text
from support.server import render_template_response

from idhazh import config, ledger, telemetry
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.ledger_name import LedgerName
from idhazh.fetch import FetchResult
from idhazh.stages import common
from idhazh.stages.work import stage_work, trace_sink

#: What prose looks like. The shape rule refuses it on the space alone.
SENTINEL_SENTENCE: Final = "Kumquat lanternfish barometer, nine four two seven."

#: What prose does not look like. Lowercase, unspaced and inside the character
#: cap, so the shape rule would accept it - which is the point. If this one ever
#: appears, a call site read the article and the regex was never the control.
SENTINEL_TOKEN: Final = "kumquat-lanternfish-barometer-9427"

SENTINELS: Final = (SENTINEL_SENTENCE, SENTINEL_TOKEN)

#: The words a summary the model "wrote" carries. Planted in the reply as well
#: as in the source, because a summary is text the pipeline holds too, and
#: `summary_attributes` is one line away from being able to send it.
SENTINEL_REPLY: Final = "Kumquat lanternfish barometer figures were restated, nine four two seven."


def page_carrying(sentinel: str, *, title: str) -> bytes:
    """A real article page with the sentinel planted in the body and the title.

    Long enough that the extractor keeps it: a page the extractor refuses never
    reaches a summarize span, and a guard that only ever sees a refused item
    proves nothing about the spans that matter.
    """
    filler = (
        "The utility told the commission it would publish quarterly milestones, "
        "naming site work, equipment orders, safety reviews and expected fuel "
        "delivery dates, so residents can follow whether the schedule is moving. "
        "Officials said each update will name the missed date when a milestone "
        "slides, rather than leaving the change to be inferred from a later plan. "
    )
    blocks = [sentinel, filler * 4, sentinel, filler * 4, sentinel]
    body = "".join(f"<p>{html.escape(block)}</p>" for block in blocks)
    return (
        f"<!DOCTYPE html><html><head><title>{html.escape(title)}</title></head>"
        f"<body><article><h1>{html.escape(title)}</h1>{body}</article></body></html>"
    ).encode()


def completion_carrying(sentinel: str) -> tuple[bytes, ...]:
    """The committed reply, with the sentinel written into its summary.

    Built from `tests/fixtures/completions/summarize-and-plan/summary-and-plan.json`
    rather than typed out here, so the reply keeps the shape its decoder is
    constrained to and the work stage runs to the end instead of failing early on a
    reply it cannot read. It is the reply that becomes the summary, and the summary
    is the text `summary_attributes` is one line away from sending.
    """
    completions = CONTRACT_FIXTURES_DIR.parent / "completions"

    payload: dict[str, Any] = json.loads(
        read_text(completions / "summarize-and-plan" / "summary-and-plan.json")
    )
    content: dict[str, Any] = json.loads(payload["choices"][0]["message"]["content"])
    summary: dict[str, Any] = content["summary"]
    summary["title"] = "Kumquat lanternfish barometer figures restated by the regulator"
    summary["summary"] = f"{sentinel} {summary['summary']}"
    payload["choices"][0]["message"]["content"] = json.dumps(content)
    return (json.dumps(payload).encode("utf-8"),)


class RecordedCompletionEndpoint:
    """A real loopback server that answers `/props` and replies with one completion.

    A local socket rather than a patched function, because the thing under test
    is what the pipeline SENDS, and a patched `post` would let a leak hide in the
    code the patch replaced.

    It cycles the bodies it was given.

    `/apply-template` renders explicit protocol inputs and takes nothing
    from that cycle. The stage reads its turn markers there before its first
    item, so a server that answered it with a completion would hand a reply to a
    render and shift every item's body one place down the cycle.
    """

    def __init__(self, *bodies: bytes) -> None:
        replies = itertools.cycle(bodies)

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def _reply(self, payload: bytes) -> None:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def do_GET(self) -> None:
                self._reply(b'{"chat_template": "fixture-template"}')

            def do_POST(self) -> None:
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                if self.path.endswith("/apply-template"):
                    self._reply(render_template_response(json.loads(raw)))
                    return
                self._reply(next(replies))

            def log_message(self, *_args: Any) -> None:
                return None

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def endpoint(self) -> str:
        return f"http://127.0.0.1:{self._server.server_port}/v1/chat/completions"

    def __enter__(self) -> RecordedCompletionEndpoint:
        self._thread.start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5.0)


def traced_settings() -> config.Settings:
    """The committed config with tracing switched on, and nothing else moved."""
    settings = config.load(CONFIG_DIR)
    return config.Settings(
        council=settings.council,
        app=settings.app.model_copy(
            update={
                "observability": settings.app.observability.model_copy(
                    update={"tracing_enabled": True}
                )
            }
        ),
        ledgers=settings.ledgers,
        models=settings.models,
        appearance=settings.appearance,
        sources=settings.sources,
        taxonomy=settings.taxonomy,
        watchlist=settings.watchlist,
        digests=settings.digests,
    )


def untraced_settings() -> config.Settings:
    """The committed config with tracing switched off, and nothing else moved.

    Tracing ships on now, so the off position is reached by moving one field
    rather than by loading the committed file - the NullSink path stays covered.
    """
    settings = config.load(CONFIG_DIR)
    return config.Settings(
        council=settings.council,
        app=settings.app.model_copy(
            update={
                "observability": settings.app.observability.model_copy(
                    update={"tracing_enabled": False}
                )
            }
        ),
        ledgers=settings.ledgers,
        models=settings.models,
        appearance=settings.appearance,
        sources=settings.sources,
        taxonomy=settings.taxonomy,
        watchlist=settings.watchlist,
        digests=settings.digests,
    )


def spans_of(trace_dir: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for path in sorted(trace_dir.rglob("*.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                records.append(json.loads(line))
    return records


def analysis_that_labels_the_planted_text() -> RecordedAnalysis:
    """A text-analysis stand-in that names the planted text itself as a mention.

    Whatever the service returns is article text, so a call site that put a mention's
    words into a span attribute would carry the sentinel out. Giving it the sentinel as
    a mention is what makes the sweep able to see that.
    """
    return RecordedAnalysis(first_of("ORG", SENTINEL_SENTENCE, SENTINEL_TOKEN))


def work_one_planted_article(
    tmp_path: Path,
    monkeypatch: MonkeyPatch,
    settings: config.Settings,
    *,
    page: bytes,
    reply: tuple[bytes, ...],
) -> None:
    """One real work stage over one article whose headline and page carry the planted text.

    The headline is the planner's, so the token goes into the plan item itself: it is the
    one piece of source text the stage is handed outside the page.
    """
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")
    monkeypatch.setattr(common, "EVIDENCE_ROOT", tmp_path / "evidence")
    planned = plan(item_count=1)
    planned = planned.model_copy(
        update={"items": [planned.items[0].model_copy(update={"title": SENTINEL_TOKEN})]}
    )

    with analysis_that_labels_the_planted_text() as service, RecordedCompletionEndpoint(
        *reply
    ) as server:
        pointed = pointed_at(settings, service.base_url)
        run_plan, prepared = selection_read_from(
            planned, lambda _url: FetchResult(FetchOutcome.OK, status=200, body=page), pointed
        )
        stage_work(
            run_plan,
            settings=pointed,
            scorer=None,
            prepared=prepared,
            model_endpoint=server.endpoint,
        )


def trace_a_run(
    tmp_path: Path,
    monkeypatch: MonkeyPatch,
    *,
    page: bytes,
    reply: tuple[bytes, ...],
) -> list[dict[str, Any]]:
    """One real work stage over one planted page, and every span it produced."""
    work_one_planted_article(tmp_path, monkeypatch, traced_settings(), page=page, reply=reply)
    return spans_of(ledger.tree_root(common.STATE_ROOT, LedgerName.TRACES))


def assert_nothing_leaked(spans: list[dict[str, Any]], planted: tuple[str, ...]) -> None:
    """The oracle. Every attribute of every span, against every planted string."""
    assert spans, "the sweep captured no spans, so it asserted nothing"
    for span in spans:
        attributes = span["attributes"]
        rendered = json.dumps(span, sort_keys=True)
        for sentinel in planted:
            assert sentinel not in rendered, (
                f"{span['name']} carried the planted text in {sorted(attributes)}"
            )
        for key, value in attributes.items():
            if isinstance(value, str):
                assert len(value) <= telemetry.MAX_ATTRIBUTE_CHARS, (
                    f"{span['name']}.{key} is {len(value)} characters"
                )


# --- The oracle -------------------------------------------------------------


def test_a_traced_run_sends_no_word_of_the_article_or_the_summary(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The row's acceptance test: a whole run, every span, not one planted character.

    Both sentinels are planted in the same run, in the page and in the reply, so
    a leak from the source side and a leak from the model side are the same
    failure of the same assertion.
    """
    spans = trace_a_run(
        tmp_path,
        monkeypatch,
        page=page_carrying(SENTINEL_SENTENCE, title=SENTINEL_TOKEN),
        reply=completion_carrying(SENTINEL_REPLY),
    )
    assert_nothing_leaked(spans, (*SENTINELS, SENTINEL_REPLY))


def test_the_sweep_reaches_every_span_the_pipeline_opens(
    tmp_path: Path, monkeypatch: MonkeyPatch
) -> None:
    """The counter-oracle: an absence check over an empty tree passes trivially.

    So this asserts the run really produced the nested tree - the sub-spans
    included, since those are the ones a flat ledger column cannot hold and the
    ones the guard would otherwise never have looked at.
    """
    spans = trace_a_run(
        tmp_path,
        monkeypatch,
        page=page_carrying(SENTINEL_SENTENCE, title=SENTINEL_TOKEN),
        reply=completion_carrying(SENTINEL_REPLY),
    )
    seen = {span["name"] for span in spans}
    assert {
        telemetry.SpanName.ITEM.value,
        telemetry.SpanName.ANALYZE.value,
        telemetry.SpanName.SUMMARIZE.value,
        telemetry.SpanName.RENDER_PROMPT.value,
        telemetry.SpanName.MODEL_CALL.value,
        telemetry.SpanName.PARSE_REPLY.value,
    } <= seen
    assert not seen & {
        telemetry.SpanName.FETCH.value,
        telemetry.SpanName.ROBOTS.value,
        telemetry.SpanName.EXTRACT.value,
    }, "the planner owns the fetch and the extraction, so the work stage opens no span for them"
    by_id = {span["span_id"]: span for span in spans}
    analysed = [span for span in spans if span["name"] == telemetry.SpanName.ANALYZE.value]
    for span in analysed:
        assert by_id[span["parent_id"]]["name"] == telemetry.SpanName.ITEM.value
        assert span["attributes"]["outcome"] == "ok"
        assert span["attributes"]["mention_count"] >= 1, "the planted mention never crossed"
    generations = [span for span in spans if span["kind"] == telemetry.SpanKind.GENERATION.value]
    assert generations, "the model call must be a generation, not a plain span"
    carried = set(generations[0]["attributes"])
    assert {"model_id", "input_tokens", "output_tokens", "prefill_ms", "decode_ms"} <= carried


def test_a_sub_span_names_its_parent(tmp_path: Path, monkeypatch: MonkeyPatch) -> None:
    """The nesting is the row. A flat list of spans is the ledger with more steps.

    `render_prompt`, `model_call` and `parse_reply` inside `summarize`, and `summarize` inside
    `item`, are what the committed columns cannot express: `summarize_ms` covers all three
    steps, and no column says the model call happened inside the item at all.
    """
    spans = trace_a_run(
        tmp_path,
        monkeypatch,
        page=page_carrying(SENTINEL_SENTENCE, title=SENTINEL_TOKEN),
        reply=completion_carrying(SENTINEL_REPLY),
    )
    by_id = {span["span_id"]: span for span in spans}
    summarized = [span for span in spans if span["name"] == telemetry.SpanName.SUMMARIZE.value]
    assert summarized, "the summarize span never opened"
    for stage in summarized:
        parent = by_id[stage["parent_id"]]
        assert parent["name"] == telemetry.SpanName.ITEM.value
        assert parent["trace_id"] == stage["trace_id"]
        inside = {span["name"] for span in spans if span["parent_id"] == stage["span_id"]}
        assert {
            telemetry.SpanName.RENDER_PROMPT.value,
            telemetry.SpanName.MODEL_CALL.value,
            telemetry.SpanName.PARSE_REPLY.value,
        } <= inside


def test_tracing_off_writes_nothing_at_all(tmp_path: Path, monkeypatch: MonkeyPatch) -> None:
    """The off position, still reachable: the same run, the same code path, no file.

    Tracing ships on now, so this constructs the off config rather than loading
    the committed one. With it off the sink is a NullSink, so no raw trace is written.
    """
    settings = untraced_settings()
    assert not settings.app.observability.tracing_enabled

    work_one_planted_article(
        tmp_path,
        monkeypatch,
        settings,
        page=page_carrying(SENTINEL_SENTENCE, title=SENTINEL_TOKEN),
        reply=completion_carrying(SENTINEL_REPLY),
    )

    assert not ledger.tree_root(common.STATE_ROOT, LedgerName.TRACES).exists()


# --- The second control -----------------------------------------------------


def test_there_is_no_free_text_key_to_put_a_prompt_in() -> None:
    """The structural half: a tracing client's own text fields have no name here.

    A tracing SDK fills `input` and `output` with the prompt and the completion
    by default, and this repository is public. So the vocabulary is closed and
    neither name is in it, along with the three source fields a call site could
    reach for.
    """
    names = {key.value for key in telemetry.AttrKey}
    assert not names & {"input", "output", "prompt", "completion", "text", "title", "url", "detail"}


def test_an_attribute_that_looks_like_prose_is_refused() -> None:
    """The backstop, asserted from both sides so it cannot pass by refusing everything."""
    for refused in (
        SENTINEL_SENTENCE,
        "Example Lab publishes a smaller model",
        "a" * (telemetry.MAX_ATTRIBUTE_CHARS + 1),
        "https://example.test/a",
    ):
        try:
            telemetry.attribute(telemetry.AttrKey.OUTPUT_DIGEST, refused)
        except ValueError:
            continue
        raise AssertionError(f"{refused!r} was accepted as a span attribute")

    for allowed in (
        "0" * 64, "model_unreachable", "article-0000000000000001", "2026-08-30-1",
        "qwen3-8b-q4-k-m",
    ):
        assert telemetry.attribute(telemetry.AttrKey.MODEL_ID, allowed) == allowed
    assert telemetry.attribute(telemetry.AttrKey.INPUT_TOKENS, 1796) == 1796
    assert telemetry.attribute(telemetry.AttrKey.HIT_THE_BUDGET, True) is True


def test_a_span_records_nothing_for_a_value_nobody_measured() -> None:
    """An empty cell reads as unknown; a zero reads as measured. The ledgers' rule."""
    span = telemetry.OpenSpan("fetch-001")
    span.set(telemetry.AttrKey.HTTP_STATUS, None)
    span.set(telemetry.AttrKey.HTTP_STATUS, 200)
    span.set(telemetry.AttrKey.BODY_BYTES, 0)
    assert dict(span.attributes()) == {"http_status": 200, "body_bytes": 0}


def test_a_traced_shard_writes_a_file_and_opens_no_socket() -> None:
    """The only destination a span has is a file on the machine that opened it.

    The hosted sink went on 2026-09-22 (Guardrail #1: a build-time producer makes
    no runtime call to a third party). This is what stops a second destination
    arriving by a fan-out nobody reviewed: with tracing on the sink IS the file
    sink, not a fan-out that happens to contain one.
    """
    sink = trace_sink(traced_settings(), run_id="2026-08-30-1", shard=0)
    assert isinstance(sink, telemetry.FileSink)


class Collect:
    """A sink that keeps what it was given, for the cases that need no file."""

    def __init__(self) -> None:
        self.written: list[telemetry.Span] = []

    def emit(self, span: telemetry.Span) -> None:
        self.written.append(span)

    def flush(self) -> None:
        return None


def test_the_robots_read_is_a_span_inside_the_fetch() -> None:
    """The sub-step that is the whole argument for spans over another column.

    `fetch_ms` is one number covering the robots read and the article read, so
    the first item from a host with a slow robots.txt reads as a slow article
    and the nineteen after it read as fast ones for no stated reason. Nothing
    short of a nested span can say that, and no ledger column should try.

    The address is a loopback one, which `fetch.address_is_dialable` refuses
    before any socket is opened - so this runs the real fetcher with no network
    (Guardrail #7).
    """
    sink = Collect()
    tracer = telemetry.Tracer(sink=sink, now=lambda: "2026-08-30T06:00:00Z")
    read = common.live_fetcher(config.load(CONFIG_DIR), tracer=tracer)
    first, second = plan(item_count=2).items

    with (
        tracer.trace(f"2026-08-30-1-{first.item_id}"),
        tracer.span(telemetry.SpanName.FETCH) as outer,
    ):
        result = read("http://127.0.0.1:9/article")
        outer.set(telemetry.AttrKey.OUTCOME, result.outcome.value)

    names = [span.name for span in sink.written]
    assert names == [telemetry.SpanName.ROBOTS, telemetry.SpanName.FETCH]
    robots, fetch_span = sink.written
    assert robots.parent_id == fetch_span.span_id
    assert robots.attributes["robots_cached"] is False
    # Nobody answered for a loopback address, so permission stays unknown and
    # the target is never asked. The span says which of the three it was.
    assert robots.attributes["robots_outcome"] == "unreachable"

    with tracer.trace(f"2026-08-30-1-{second.item_id}"), tracer.span(telemetry.SpanName.FETCH):
        read("http://127.0.0.1:9/another")
    assert sink.written[-2].attributes["robots_cached"] is True


def test_a_span_id_is_unique_across_the_two_passes_of_one_item() -> None:
    """The work stage opens one item's tree twice, in two loops over the shard.

    A counter that restarted per trace would give two different spans the same
    id inside one trace, and a viewer would draw one of them as the other's
    parent.
    """
    sink = Collect()
    tracer = telemetry.Tracer(sink=sink, now=lambda: "2026-08-30T06:00:00Z")
    trace_id = f"2026-08-30-1-{plan(item_count=1).items[0].item_id}"
    for _pass in (1, 2):
        with tracer.trace(trace_id), tracer.span(telemetry.SpanName.ITEM):
            pass

    assert len({span.span_id for span in sink.written}) == 2
    assert {span.trace_id for span in sink.written} == {trace_id}

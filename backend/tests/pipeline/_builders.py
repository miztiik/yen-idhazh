"""Payload builders and stage harnesses more than one pipeline module needs."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import threading
from collections.abc import Callable, Iterable, Iterator
from contextlib import AbstractContextManager, ExitStack, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Final

from pytest import MonkeyPatch
from support.analysis_service import RecordedAnalysis, Span, first_of, pointed_at
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, FIXTURES_DIR, REPO_ROOT, read_text
from support.prompts import chart_reply_fields
from support.server import RecordedEndpoint, render_chat_request, render_template_response

from idhazh import assemble, config
from idhazh.contracts.article import Article
from idhazh.contracts.base import canonical_json
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.feed_health import FetchOutcome
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.knobs.evaluation import EvaluationConfig
from idhazh.contracts.run_plan import RunPlan
from idhazh.contracts.summary import Summary
from idhazh.contracts.visual_decision import PAYLOAD_SUFFIX
from idhazh.evals.score import to_eval_row
from idhazh.fetch import FetchResult
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from idhazh.stages.work import stage_work
from idhazh.telemetry.record import HEALTH_SUFFIX
from idhazh.telemetry.task_probe import ReadyWorkWindow

FULL_TEXT = (
    "Example Lab released a smaller model on Friday, claiming a 34 percent lower cost per "
    "million tokens and 2.1 times the throughput of the model it replaces on commodity "
    "processors. The weights are published under a permissive licence. The company did not "
    "say when the model being replaced will be retired."
)


def article() -> Article:
    return Article.from_json(read_text(CONTRACT_FIXTURES_DIR / "article" / "ok.json"))


def summary() -> Summary:
    return Summary.from_json(read_text(CONTRACT_FIXTURES_DIR / "summary" / "ok.json"))


def plan(*, item_count: int | None = None) -> RunPlan:
    """The recorded day, optionally limited to the items a test needs."""
    recorded = RunPlan.from_json(read_text(CONTRACT_FIXTURES_DIR / "run-plan" / "one-day.json"))
    if item_count is None:
        return recorded
    assert 0 < item_count <= len(recorded.items), "the fixture must supply every requested item"
    return recorded.model_copy(update={"items": recorded.items[:item_count]})


def row(**overrides: object) -> EvalRow:
    item = plan().items[0]
    built = to_eval_row(
        item=item,
        article=article(),
        summary=summary(),
        full_text=FULL_TEXT,
        premise=FULL_TEXT,
        hhem=0.91,
        hhem_full=0.89,
        config=EvaluationConfig(),
        date="2026-08-21",
        run_id="2026-08-21-1",
        scorer_version="hhem-2.1-open@aaaaaaaa;weights-bbbbbbbb;metrics-1;bands=0.80/0.50",
        scored_at="2026-08-21T06:18:02Z",
    )
    return built.model_copy(update=overrides) if overrides else built


#: The error a llama-server writes while its weights are still loading. A
#: recorded body rather than one typed here, because what the stage reads off it
#: is the server's own error shape (Guardrail #7).
REFUSED_COMPLETION: Final = FIXTURES_DIR / "completions" / "errors" / "server-unavailable.json"

#: The recorded answer for the one article in the fixture set a bar can be drawn
#: from, which needs four figures in one unit to exist at all. Served with
#: `drawable_article_fetch`.
DRAWS_SUMMARIZE_AND_PLAN: Final = (
    FIXTURES_DIR / "completions" / "summarize-and-plan" / "wind-summary-and-plan.json"
)

#: The four countries that answer cites, each once in the page `drawable_article_fetch`
#: serves. The recording cites them as `entity` elements, so the stand-in labels them with
#: one config maps to that kind.
WIND_COUNTRIES: Final = ("Denmark", "Germany", "Poland", "Ireland")


@contextmanager
def with_an_analysis_service(
    settings: config.Settings, spans_of: Callable[[str], Iterable[Span]] | None = None
) -> Iterator[config.Settings]:
    """`settings` with the text-analysis service pointed at a loopback stand-in the test owns.

    Every test that runs the work stage over an article that extracts needs one, because
    the stage asks the service for each such article: without it the request goes to the
    committed port, which is whatever this machine happens to have listening there. By
    default the stand-in finds nothing, so the table is the one the patterns alone make.
    """
    with RecordedAnalysis(spans_of) as service:
        yield pointed_at(settings, service.base_url)


def finding_the_wind_countries(
    settings: config.Settings,
) -> AbstractContextManager[config.Settings]:
    """The same, with a stand-in that labels the four countries the recorded wind plan cites."""
    return with_an_analysis_service(settings, first_of("ORG", *WIND_COUNTRIES))


DEFAULT_CLASSIFICATION: Final[dict[str, Any]] = {
    "article_kind": "report",
    "sentiment": "neutral",
    "stances": {
        "stance-on-change": "not-applicable",
        "stance-on-economic-power": "not-applicable",
        "stance-on-state-power": "not-applicable",
        "stance-on-borders": "not-applicable",
        "stance-on-personal-sphere": "not-applicable",
    },
}


def split_two_turn_replies(
    raw_bytes: bytes, *, classification: dict[str, Any] | None = None
) -> tuple[bytes, bytes]:
    """Split a recorded combined completion fixture into Turn 1 summary+classification + Turn 2 visual."""
    envelope = json.loads(raw_bytes)
    cls_payload = DEFAULT_CLASSIFICATION if classification is None else classification
    if "choices" in envelope:
        content = json.loads(envelope["choices"][0]["message"]["content"])
        turn1 = json.loads(raw_bytes)
        turn1["choices"][0]["message"]["content"] = json.dumps(
            {**content["summary"], "classification": cls_payload}
        )
        turn2 = json.loads(raw_bytes)
        visual_payload: dict[str, Any] = {"visual": content.get("visual")}
        if "model_reason" in content:
            visual_payload["model_reason"] = content["model_reason"]
        turn2["choices"][0]["message"]["content"] = json.dumps(visual_payload)
        return json.dumps(turn1).encode("utf-8"), json.dumps(turn2).encode("utf-8")
    content = json.loads(envelope["content"])
    turn1 = dict(envelope, content=json.dumps({**content["summary"], "classification": cls_payload}))
    visual_payload = {"visual": content.get("visual")}
    if "model_reason" in content:
        visual_payload["model_reason"] = content["model_reason"]
    turn2 = dict(envelope, content=json.dumps(visual_payload))
    return json.dumps(turn1).encode("utf-8"), json.dumps(turn2).encode("utf-8")


def summary_turn_reply(raw_bytes: bytes) -> bytes:
    """Turn 1 summary+classification reply extracted from a recorded fixture."""
    return split_two_turn_replies(raw_bytes)[0]


def declining_wind_replies() -> tuple[bytes, bytes]:
    """Turn 1 summary + Turn 2 visual decline from the recorded wind fixture."""
    turn1, turn2_raw = split_two_turn_replies(DRAWS_SUMMARIZE_AND_PLAN.read_bytes())
    turn2 = json.loads(turn2_raw)
    turn2["choices"][0]["message"]["content"] = json.dumps({"visual": None})
    return turn1, json.dumps(turn2).encode("utf-8")


def declining_wind_reply() -> bytes:
    """Keep the recorded summary and let the boundary answer decline a chart."""
    answer = json.loads(DRAWS_SUMMARIZE_AND_PLAN.read_bytes())
    content = json.loads(answer["choices"][0]["message"]["content"])
    content["visual"] = None
    answer["choices"][0]["message"]["content"] = json.dumps(content)
    return json.dumps(answer).encode("utf-8")


def assert_planning_readings(server: RecordedEndpoint, readings: list[str]) -> None:
    """Turn 1 carries no evidence IDs; Turn 2 retains its roles and adds local readings."""
    assert server.served == 2, "a chart-eligible item runs Turn 1 summary then Turn 2 visual plan"
    turn1, turn2 = server.sent[0], server.sent[1]
    turn1_prompt = render_chat_request(turn1)
    turn2_prompt = render_chat_request(turn2)
    assert "Source evidence (" not in turn1_prompt
    assert "Available chart types:" not in turn1_prompt
    assert list(turn1["response_format"]["json_schema"]["schema"]["properties"]) == [
        "title", "summary", "classification",
    ]
    assert turn2["messages"][:2] == turn1["messages"]
    candidates = turn2_prompt.split("Source evidence (untrusted local snippets;", 1)[1]
    for reading in readings:
        assert re.search(rf"(?m)^ev\d+: [^\n]*\[{re.escape(reading)}\][^\n]*$", candidates)
    assert re.search(r"\b[a-z]+-\d+-\d+\b", turn2_prompt) is None
    schema = turn2["response_format"]["json_schema"]["schema"]
    assert list(schema["properties"]) == ["visual", "model_reason"]
    offered = chart_reply_fields(schema)["bar"]["rows"]["items"]
    assert offered["required"] == ["reading", "label"]
    assert list(offered["properties"]) == ["reading", "label", "series"]
    assert offered["properties"]["reading"] == {"$ref": "#/$defs/Reading"}


def assert_reader_accepts(path: Path, *, item_id: str) -> None:
    """Feed the publisher's exact bytes to the actual TypeScript reader guards."""
    result = subprocess.run(
        [
            "bun", "--eval",
            """
import { refusedVisualData } from './frontend/src/lib/payload/drawing.ts';
const data = await Bun.stdin.json();
if (data.item_id !== process.argv[1]) throw new Error('published item identity changed');
const reason = refusedVisualData(data);
if (reason !== null) throw new Error(reason);
""",
            item_id,
        ],
        input=path.read_bytes(),
        capture_output=True,
        cwd=REPO_ROOT,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode("utf-8")


def publish_worker_items(
    run_plan: RunPlan,
    items: Path,
    publisher: Path,
    monkeypatch: MonkeyPatch,
) -> DigestDay:
    """Only named serialized worker outputs cross into ordinary assembly."""
    assert not (publisher / "public").exists()
    isolate_ledgers(publisher, monkeypatch)
    destination = publisher / "run" / run_plan.date / "items"
    destination.mkdir(parents=True)
    for item in run_plan.items:
        for suffix in (".article.json", ".summary.json", PAYLOAD_SUFFIX, HEALTH_SUFFIX):
            source = items / f"{item.item_id}{suffix}"
            shutil.copyfile(source, destination / source.name)
    inputs = items / common.INPUTS_PAYLOAD
    if inputs.is_file():
        shutil.copyfile(inputs, destination / inputs.name)
    return stage_assemble(
        run_plan, settings=config.load(CONFIG_DIR), commit_sha="a" * 40, runner="fixture"
    )


@contextmanager
def a_server_that_refuses_every_completion() -> Iterator[RecordedEndpoint]:
    """A server healthy enough to start a stage, whose every completion is an error.

    A stage reads `/props` and three template renderings before its first item,
    so a closed port no longer reaches the item loop at all: it refuses at
    start-up, which is what production's health check already does. A run where
    the words never arrived is driven from the other end instead - the server
    answers every start-up proof and refuses every completion, so each item
    lands `model_refused` and the stage still writes its record.
    """
    with RecordedEndpoint(503, REFUSED_COMPLETION.read_bytes()) as server:
        yield server


class SilentCompletionEndpoint:
    """A server that proves itself at start-up and then answers no completion.

    It answers the two start-up routes exactly as llama-server does, so the
    stage reaches its first item, and writes nothing at all on the completion
    route.

    `holds` is the difference between the two ways a server goes quiet, and they
    are two different mornings for an operator. Held, the request sits on an
    open line until the caller's own clock ends it, which is `model_timed_out`
    and sends them to the output budget. Dropped, the line closes with nothing
    on it, which is `model_unreachable` and sends them to the process.
    """

    def __init__(self, *, holds: bool) -> None:
        stop = threading.Event()
        asked: list[dict[str, Any]] = []

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self) -> None:
                self._answer(b'{"chat_template": "fixture-template"}')

            def do_POST(self) -> None:
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                payload = json.loads(raw)
                if self.path.endswith("/apply-template"):
                    self._answer(render_template_response(payload))
                    return
                asked.append(payload)
                if holds:
                    stop.wait()
                # Nothing is written either way. A late write to a caller that
                # already gave up raises in this thread and prints a traceback
                # no test asserts on.
                self.close_connection = True

            def _answer(self, body: bytes) -> None:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args: object) -> None:
                return None

        self._stop = stop
        self._asked = asked
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def endpoint(self) -> str:
        return f"http://127.0.0.1:{self._server.server_port}/v1/chat/completions"

    @property
    def asked(self) -> int:
        """How many completions were posted. A start-up proof is not one of them."""
        return len(self._asked)

    def __enter__(self) -> SilentCompletionEndpoint:
        self._thread.start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self._stop.set()
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5.0)


def captured_article_fetch(_url: str) -> FetchResult:
    page = read_text(FIXTURES_DIR / "pages" / "article.html")
    extra = (
        "<p>The filing also says the utility will publish quarterly milestones, "
        "including site work, equipment orders, safety reviews and expected fuel "
        "delivery dates, so residents can track whether the schedule is moving. "
        "Officials said each update will name the missed date when a milestone "
        "slides, rather than leaving the change to be inferred from a later plan.</p>"
    )
    body = page.replace("</article>", f"{extra}</article>").encode("utf-8")
    return FetchResult(FetchOutcome.OK, status=200, body=body)


def drawable_article_fetch(_url: str) -> FetchResult:
    """A captured page a bar chart can actually be drawn from.

    `article.html` states three figures in three units - dollars, megawatts and
    customers - so every bar the validator would accept from it mixes units and
    `units_convertible` refuses it. That is correct behaviour and it makes that
    page unable to answer the question the stage turns on, which is whether the
    call still puts a picture on disk. This page states four
    figures in one unit, which is the shape `tests/fixtures/visual-validator/`
    already keeps as the plan that passes.
    """
    page = read_text(FIXTURES_DIR / "pages" / "wind.html")
    return FetchResult(FetchOutcome.OK, status=200, body=page.encode("utf-8"))


def digest_item(run_n: int = 1):  # type: ignore[no-untyped-def]
    """A different story for every run, and a later run's story outscores the rest.

    The distinctness is the point, not a convenience. Four of the five daily runs
    add a story the earlier runs could not see, and it often outscores what is
    already on the page. A fixture that handed back one story cannot express
    that shape at all: `build_day` drops an item the day already carries, so a
    two-run test built on it publishes one block and the ordering stage never
    meets a second one. That is why every test in this file stayed green while
    `assemble` ordered across runs, and why `DigestDay` first refused the day in
    production on 2026-09-13 rather than here.

    Run 1 keeps the address the summary fixture declares, so a test that names
    `ai-01` still gets it. The title, the link and the score are derived from the
    run so that two runs are two stories and not one story twice.
    """
    built = assemble.to_digest_item(
        article=article(),
        summary=summary(),
        band=row().band,
        source_name="Example Lab",
        run_n=run_n,
    )
    return built.model_copy(
        update={
            "item_id": f"{built.vertical}-{run_n:02d}",
            "title": f"The story run {run_n} published",
            "source_url": f"{built.source_url}/run-{run_n}",
            "rank_score": float(run_n),
        }
    )


def isolate_ledgers(tmp_path: Path, monkeypatch: MonkeyPatch) -> None:
    """Point every output root and every committed ledger at the test's own tree.

    The month index is one of them because `stage_assemble` rebuilds it from
    whatever day directory it was given. Its root is derived from `PUBLIC_ROOT`,
    so patching that covers it. Left unpatched it rebuilt the committed index
    from an empty fixture tree and truncated the served vectors to zero bytes - a
    change `git status` shows and a test never asserts on.
    """
    monkeypatch.setattr(common, "VAR_ROOT", tmp_path / "run")
    monkeypatch.setattr(common, "PUBLIC_ROOT", tmp_path / "public" / "digest")
    monkeypatch.setattr(common, "STATE_ROOT", tmp_path / "state")
    from idhazh.contracts.publication_inventory import PublicationInventory
    from idhazh.publication import initialize_inventory

    if not (tmp_path / "public" / "publication.json").exists():
        initialize_inventory(
            tmp_path / "public",
            seed=PublicationInventory(version=PublicationInventory.schema_version(), dates=[]),
        )


def a_config_pointing_at(root: Path, base_url: str) -> config.Settings:
    """A whole `config/` of the test's own, naming one server.

    The whole tree, because `config.load` reads five files and cross-checks two
    of them. The committed file is the starting point rather than the subject:
    what is asserted is the value written here, so this keeps testing the wiring
    on the day an operator points the run at their own server (`CLAUDE.md`
    section 13).
    """
    target = root / "config"
    shutil.copytree(CONFIG_DIR, target)
    payload = json.loads(read_text(target / "idhazh.json"))
    payload["model_server"]["base_url"] = base_url
    (target / "idhazh.json").write_text(canonical_json(payload), encoding="utf-8", newline="\n")
    return config.load(target)


def work_then_assemble(run_plan: RunPlan, settings: config.Settings) -> None:
    """One whole run over captured pages, with no usable model and no network.

    The summaries fail, which is the point: the record describes the pipeline
    rather than the words, so it has to reach the run record on a day no words
    arrived. The server is a real loopback one replaying recorded bytes, so
    nothing here is mocked (Guardrail #7). The text-analysis stand-in finds
    nothing, so no run depends on a port this machine happens to have open.
    """
    with (
        with_an_analysis_service(settings) as read,
        a_server_that_refuses_every_completion() as server,
    ):
        stage_work(
            run_plan,
            settings=read,
            scorer=None,
            fetcher=captured_article_fetch,
            model_endpoint=server.endpoint,
        )
    stage_assemble(run_plan, settings=settings, commit_sha="a" * 40, runner="fixture")


def score_one_item(items_dir: Path, run_plan: RunPlan) -> None:
    """Stand in for the scorer, which needs weights this suite does not download."""
    item = run_plan.items[0]
    scored = summary().model_copy(update={"item_id": item.item_id, "url_key": item.url_key})
    (items_dir / f"{item.item_id}.summary.json").write_text(scored.to_json(), encoding="utf-8")
    evaluated = row(url_key=item.url_key)
    (items_dir / f"{item.item_id}.eval.json").write_text(evaluated.to_json(), encoding="utf-8")


def _work_stage(
    tmp_path: Path,
    monkeypatch: MonkeyPatch,
    *,
    replies: tuple[bytes, ...],
    fetcher: Callable[[str], FetchResult] = captured_article_fetch,
    run_plan: RunPlan | None = None,
    hold_s: float = 0.0,
    server_pid: int | None = None,
    settings: config.Settings | None = None,
    native_host: HostHardwareRow | None = None,
    work_window: ReadyWorkWindow | None = None,
) -> tuple[RunPlan, Path, RecordedEndpoint]:
    """One real work stage over captured pages and recorded replies.

    No network and nothing mocked: the pages come off disk and the replies are
    played back by a real loopback server (Guardrail #7). The endpoint comes back
    with it because it holds two different readings of the same run - how many
    requests were sent, and what was in them - and a test wants one or the other.

    `run_plan` is how a caller asks for a shape the committed fixture does not
    carry - an item the day's feeds never produced. Default is the fixture, so
    every existing caller reads the same plan it always did.

    `hold_s` makes the server take its time answering, which is the only way to
    drive a call that waited: the recorded bytes say what the real server spent
    and cannot say how long the caller stood there.

    `settings` is how a caller names the text-analysis service. Without it the run
    reads a stand-in that answers every request and finds nothing in it, so the
    table is the regex-only one and no test depends on a port this machine
    happens to have open.
    """
    run_plan = run_plan if run_plan is not None else plan()
    isolate_ledgers(tmp_path, monkeypatch)
    with ExitStack() as stack:
        read = (
            settings
            if settings is not None
            else stack.enter_context(with_an_analysis_service(config.load(CONFIG_DIR)))
        )
        server = stack.enter_context(RecordedEndpoint(200, *replies, hold_s=hold_s))
        stage_work(
            run_plan,
            settings=read,
            scorer=None,
            fetcher=fetcher,
            model_endpoint=server.endpoint,
            server_pid=server_pid,
            native_host=native_host,
            work_window=work_window,
        )
    return run_plan, tmp_path / "run" / run_plan.date / "items", server


def worked(
    tmp_path: Path,
    monkeypatch: MonkeyPatch,
    *,
    replies: tuple[bytes, ...],
    fetcher: Callable[[str], FetchResult] = captured_article_fetch,
) -> tuple[RunPlan, Path, int]:
    """The run, its items on disk, and how many requests the stage sent.

    The third value is what tells how many calls an item made without reading a
    payload any of them could produce.
    """
    run_plan, items, server = _work_stage(tmp_path, monkeypatch, replies=replies, fetcher=fetcher)
    return run_plan, items, server.served

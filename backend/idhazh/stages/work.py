"""Prepare one shard, then summarize and score its articles as time permits.

One stage, one module. `idhazh.cli` chooses which stage runs and holds no stage
body of its own (CLAUDE.md section 1a, "A router is the sharpest case").
"""

from __future__ import annotations

import json
import subprocess
import time
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor
from contextlib import AbstractContextManager, nullcontext
from pathlib import Path
from typing import IO, Any, NamedTuple

from idhazh import (
    ask_text_analysis,
    assemble,
    atomic_write,
    classification,
    config,
    extract,
    ledger,
    run_context,
    summarize,
    telemetry,
)
from idhazh.anchor_mentions import Mention
from idhazh.classify import calls
from idhazh.contracts.article import (
    CURRENT_ARTICLE_LABEL_FIELDS,
    LEGACY_ARTICLE_LABEL_FIELDS,
    Article,
    ArticleStatus,
)
from idhazh.contracts.base import ServerJob, canonical_json
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.host_fingerprint import HostHardwareRow
from idhazh.contracts.item_health import FailureCode, ItemHealthRow, ItemOutcome, ItemStage
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.visual_decision import PAYLOAD_SUFFIX
from idhazh.embed import encoder_if_committed
from idhazh.evals import evidence, metrics, score
from idhazh.evals.hhem import (
    HHEM_REVISION,
    HHEM_SCORER_ID,
    HhemScorer,
    dual_score,
    weights_digest,
)
from idhazh.fingerprint import (
    UNRECORDED_TEMPLATE,
    build_inputs,
    runner_class,
    runtime_build,
)
from idhazh.llm.server import (
    derive_turn_markers,
    props,
    request_timeout_seconds,
    resolve_endpoint,
    response_limit,
    setting,
    window,
)
from idhazh.sanitize import SANITIZER_VERSION
from idhazh.stages import common
from idhazh.stages import plan as plan_stage
from idhazh.stages.common import (
    INPUTS_PAYLOAD,
    LOG,
    Fetcher,
    _fetch_one,
    _run_dir,
    shard_of,
)
from idhazh.stages.summarize_one_item import summarize_one_item
from idhazh.telemetry import census, host, visual_attempts
from idhazh.telemetry.item_heartbeat import ItemHeartbeat
from idhazh.telemetry.item_window import ItemWindow, item_listener, item_server_pin
from idhazh.telemetry.machine_api import ProfileIdentity, TaskClose
from idhazh.telemetry.record import Flags, ItemRecorder, persist, shard_done
from idhazh.telemetry.task_probe import ReadyWorkWindow
from idhazh.visual_outcomes import count_visual_outcomes, project_visual_outcome
from idhazh.visual_population import load_visual_population


def _evidence_dir(date: str) -> Path:
    return common.EVIDENCE_ROOT / date


def _trace_id(run_id: str, item: PlannedItem) -> str:
    """One item on one run. The work stage opens it twice and the planner opens it again."""
    return f"{run_id}-{item.item_id}"


def trace_sink(settings: config.Settings, *, run_id: str, shard: int) -> telemetry.SpanSink:
    """Where this shard's spans go: nowhere, or a committed file.

    A file, and nothing else. Nothing this pipeline traces leaves the machine
    that traced it, so a run needs no secret and reaches no third party
    (Guardrail #1, CLAUDE.md section 1b).

    The file is the committed trace under `state/traces/`, not a gitignored one,
    so a recent run stays openable from the repository; the gardener's `traces`
    task bounds the rolling window (CLAUDE.md section 1b, docs/concepts/telemetry.md).

    The file carries this writer's identity, so two shards and two attempts at
    one shard never open one path.

    Into a paused or retired family the shard traces nowhere. The check is asked
    once, here, before any span exists, so its warning counts no rows.
    """
    if not settings.app.observability.tracing_enabled:
        return telemetry.NullSink()
    if not ledger.accepts_new_rows(LedgerName.TRACES, 0):
        return telemetry.NullSink()
    return telemetry.FileSink(
        telemetry.committed_trace_path(
            common.STATE_ROOT,
            run_id=run_id,
            attempt=run_context.run_attempt(),
            job=ServerJob.WORK,
            shard=shard,
        )
    )


class _FetchedWorkItem(NamedTuple):
    item: PlannedItem
    article: Article
    source_text: str
    fetch_ms: int | None
    extract_ms: int | None
    started: float
    original_index: int
    #: The item's own record, opened when it was fetched and still open. The
    #: model loop runs in a different order from the fetch loop, so an item's
    #: cells have to travel with the item rather than sitting in a list the
    #: second loop indexes by position.
    recorder: ItemRecorder
    #: The names and places the text-analysis service labelled in this article,
    #: asked for in the fetch loop and held for the model loop. Empty when the
    #: service could not answer, and the item goes on without them.
    mentions: tuple[Mention, ...] = ()
    sentences: tuple[ask_text_analysis.Sentence, ...] = ()
    #: How long that request took, or zero where it was never made. It is carried
    #: apart from the recorder's cell because the model loop subtracts it from the
    #: item's wait, and a wait is read in whole milliseconds like the other two.
    analyze_ms: int = 0


class PreparedArticle(NamedTuple):
    """Verified, sanitized Article fields before labels, plus the body before the cap."""

    fields: Mapping[str, object]
    source_text: str


def read_prepared_selection(
    plan: RunPlan, *, settings: config.Settings, commit_sha: str,
    member: Path, shard: int, shards: int,
) -> dict[str, PreparedArticle]:
    """Refuse a foreign or incomplete shard before the model or a fetcher can be used."""
    binding = plan.selected_input
    if (
        binding is None or binding.attempt != run_context.run_attempt()
        or binding.producer_sha != commit_sha or plan.shards != shards
        or not 0 <= shard < shards
    ):
        raise ValueError("work execution does not match the selected plan attempt and shard")
    reply = plan_stage.export_digest_input(
        {
            "operation": "work",
            "member": str(member.absolute()),
            "artifact_sha256": binding.artifact_sha256,
            "run_id": plan.run_id,
            "date": plan.date,
            "attempt": binding.attempt,
            "producer_sha": commit_sha,
            "max_items": settings.app.run.safety_ceiling_per_run,
            "max_body_bytes": settings.app.extract.max_body_bytes,
            "shard": shard,
            "shards": shards,
        },
        timeout=settings.app.extract.request_timeout_seconds,
    )
    if plan_stage.selected_plan_from(reply.get("plan"), settings=settings, shards=shards) != plan:
        raise ValueError("verified selection differs from the saved native plan")
    mine = shard_of(plan, shard=shard, shards=shards)
    members = reply.get("articles")
    if not isinstance(members, list) or len(members) != len(mine):
        raise ValueError("verified shard does not cover the assigned items")
    prepared: dict[str, PreparedArticle] = {}
    for item, member_row in zip(mine, members, strict=True):
        if not isinstance(member_row, dict) or (
            member_row.get("item_id") != item.item_id
            or member_row.get("url_key") != item.url_key
        ):
            raise ValueError("verified article differs from its assigned item")
        full = member_row.get("article_text")
        if not isinstance(full, str) or not full.strip():
            raise ValueError("verified article lacks usable text")
        text, truncated, cut_at = extract.truncate_to_tokens(
            full, settings.app.extract.truncation_cap_tokens
        )
        words = len(text.split())
        source_words = len(full.split())
        prepared[item.item_id] = PreparedArticle(
            {
                "item_id": item.item_id,
                "url_key": item.url_key,
                "canonical_url": item.canonical_url,
                "source_id": item.source_id,
                "tier": item.tier,
                "rank_score": item.rank_score,
                "title": item.title,
                "published_at": item.published_at,
                "fetched_at": member_row.get("fetched_at"),
                "status": ArticleStatus.OK,
                "text": text,
                "word_count": words,
                "source_word_count": source_words,
                "token_count": extract.approx_tokens(words),
                "brief": source_words < settings.app.extract.min_source_words,
                "truncated": truncated,
                "truncated_at_tokens": cut_at,
                "extractor_version": member_row.get("extractor_version"),
                "sanitizer_version": member_row.get("sanitizer_version"),
            },
            full,
        )
    return prepared


_LABEL_COMMAND = "services/feed-ingest-plan/scripts/decide-digest-labels.ts"
LabelObservation = Callable[[int, float], AbstractContextManager[None]]
_REPLY_FIELDS = CURRENT_ARTICLE_LABEL_FIELDS | {"item_id"}


def _label_json(value: object) -> bytes:
    return json.dumps(value, separators=(",", ":"), allow_nan=False).encode("ascii")


def _label_time_left(deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("digest label command has no worker time left")
    return remaining


def _write_label_request(stream: IO[bytes], request: bytes) -> None:
    with stream:
        stream.write(request)


def _run_label_command(
    request: bytes, *, deadline: float, reply_limit: int, observe: LabelObservation | None = None,
) -> bytes:
    _label_time_left(deadline)
    try:
        with (
            ThreadPoolExecutor(max_workers=2) as pipes,
            subprocess.Popen(
                ["bun", "run", "--no-install", "--no-env-file", _LABEL_COMMAND],
                cwd=config.REPO_ROOT,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            ) as child,
        ):
            assert child.stdin is not None and child.stdout is not None
            try:
                with observe(child.pid, deadline) if observe is not None else nullcontext():
                    # Keep the child unreaped until its independent closing observation.
                    sent = pipes.submit(_write_label_request, child.stdin, request)
                    received = pipes.submit(child.stdout.read, reply_limit + 1)
                    reply = received.result(timeout=_label_time_left(deadline))
                    if len(reply) > reply_limit:
                        raise ValueError("digest label command exceeded its reply size bound")
                code = child.wait(timeout=_label_time_left(deadline))
                if code != 0:
                    raise RuntimeError(f"digest label command exited with status {code}")
                sent.result(timeout=_label_time_left(deadline))
                return reply
            finally:
                if child.poll() is None:
                    child.kill()
    except (TimeoutError, subprocess.TimeoutExpired) as error:
        raise TimeoutError("digest label command exceeded the remaining worker time") from error
    except OSError:
        raise RuntimeError("digest label command could not exchange data with Bun") from None


def _distinct_reply_fields(pairs: list[tuple[str, object]]) -> dict[str, object]:
    row = dict(pairs)
    if len(row) != len(pairs):
        raise ValueError("digest label reply repeats an object field")
    return row


def _bind_label_reply(
    reply: bytes, *, item_ids: set[str], sections: list[str], tags: list[str]
) -> dict[str, dict[str, object]]:
    """Refuse an incomplete, foreign or malformed reply before any Article is written."""
    try:
        rows = json.loads(reply.decode("utf-8"), object_pairs_hook=_distinct_reply_fields)
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError):
        raise ValueError("digest label command returned invalid JSON") from None
    if not isinstance(rows, list) or len(rows) != len(item_ids):
        raise ValueError("digest label reply does not cover the prepared items")
    decisions: dict[str, dict[str, object]] = {}
    for row in rows:
        if not isinstance(row, dict) or row.keys() != _REPLY_FIELDS:
            raise ValueError("digest label reply has invalid fields")
        item_id, section, assigned_tags = row["item_id"], row["section_id"], row["tags"]
        if not isinstance(item_id, str) or item_id not in item_ids or item_id in decisions:
            raise ValueError("digest label reply does not cover each prepared item exactly once")
        if section is not None and (not isinstance(section, str) or section not in sections):
            raise ValueError("digest label reply contains an invalid section")
        if (
            not isinstance(assigned_tags, list)
            or any(not isinstance(tag, str) or tag not in tags for tag in assigned_tags)
            or assigned_tags != sorted(set(assigned_tags))
        ):
            raise ValueError("digest label reply contains invalid tags")
        decisions[item_id] = {"section_id": section, "tags": assigned_tags}
    return decisions


def prepare_current_articles(
    selected: Mapping[str, str],
    *,
    prepared: Mapping[str, PreparedArticle],
    context: classification.ClassificationContext,
    max_items: int,
    deadline: float,
    observe_label: LabelObservation | None = None,
) -> dict[str, Article]:
    """Bind one shard's prepared Articles to its verified selection and label reply."""
    if selected.keys() != prepared.keys() or len(selected) > max_items:
        raise ValueError("prepared articles must match the bounded shard selection")
    if not selected:
        return {}
    section_group, tag_group = classification.current_label_groups(context)
    sections = [target.id for target in section_group.targets]
    tags = [target.id for target in tag_group.targets]
    evidence: list[dict[str, object]] = []
    fields_by_id: dict[str, dict[str, object]] = {}
    for item_id, url_key in selected.items():
        _label_time_left(deadline)
        fields = prepared[item_id].fields
        if fields.get("item_id") != item_id or fields.get("url_key") != url_key:
            raise ValueError("prepared Article does not match the selected item ID and URL key")
        if fields.keys() & (CURRENT_ARTICLE_LABEL_FIELDS | LEGACY_ARTICLE_LABEL_FIELDS):
            raise ValueError("prepared Article must not carry an earlier label decision")
        title, body = fields.get("title"), fields.get("text")
        if (
            fields.get("status") != ArticleStatus.OK
            or not isinstance(body, str)
            or not body.strip()
            or (title is not None and not isinstance(title, str))
        ):
            raise ValueError("prepared Article must carry sanitized usable text")
        row, annotations = classification.collect_label_evidence(
            item_id, title, body, context, sections=section_group, tags=tag_group
        )
        evidence.append(row)
        fields_by_id[item_id] = {**fields, **annotations}
    request = _label_json({
        "max_items": max_items,
        "sections": {
            "ids": sections,
            "floor": section_group.config.minimum_similarity,
            "margin": section_group.config.ambiguity_margin,
        },
        "tags": {"ids": tags, "floor": tag_group.config.minimum_similarity},
        "items": evidence,
    })
    largest_section = max([None, *sections], key=lambda value: len(_label_json(value)))
    reply_limit = len(_label_json([
        {"item_id": item_id, "section_id": largest_section, "tags": tags} for item_id in selected
    ]))
    decisions = _bind_label_reply(
        _run_label_command(
            request, deadline=deadline, reply_limit=reply_limit, observe=observe_label,
        ),
        item_ids=set(selected), sections=sections, tags=tags,
    )
    return {
        item_id: Article.model_validate(
            fields_by_id[item_id] | decisions[item_id] | {"version": Article.schema_version()}
        )
        for item_id in selected
    }


def _work_order(work: _FetchedWorkItem) -> tuple[int, int]:
    """Shortest source first, so when the shard's own clock runs out the items left
    unworked are the longest ones. Fetch order settles a tie."""
    return work.article.source_length_words, work.original_index


def _shard_cells(
    settings: config.Settings,
    *,
    shard: int,
    shard_item_count: int,
    facts: host.HostFacts,
) -> dict[str, Any]:
    """What was true of this shard before it read a single article.

    Read once and noted on every item, because the question these answer is
    asked of ONE row: a reader looking at a 475,890 ms item wants the context
    size and the output budget that item ran under, and a shard-grain ledger
    somewhere else makes them join two files to get it.

    **Every one of them is config except the three `facts` carries**, so none of
    them is a measurement. They are the settings the run was given, which is
    exactly what a person comparing two runs needs - the readings are the machine
    cells beside them. The processor and the runner label come from the one
    `host_facts` call this shard's counters row reads as well, so the two rows
    cannot name two different machines. `machine_job` rides with them for the same
    reason: with `machine_shard` it is the key that reaches this job's host record,
    and a key filled from two places is a key that can disagree with itself.
    """
    model = settings.models.summarizer
    load_mode = setting(model.server, "load_mode")
    return {
        "machine_shard": shard,
        "shard_item_count": shard_item_count,
        **facts.shard_cells(),
        "model_id": model.id,
        "model_quantisation": model.quantisation,
        "n_ctx_configured": window(model.server),
        "n_parallel": setting(model.server, "n_parallel"),
        "n_threads": setting(model.server, "n_threads"),
        "n_batch": setting(model.server, "n_batch"),
        "weights_pinned": None if load_mode is None else load_mode in ("mlock", "mmap+mlock"),
        "summary_budget_tokens": response_limit(model.sampling),
        "temperature": model.sampling.get("temperature"),
    }


def _planned_cells(item: PlannedItem, *, index: int) -> dict[str, Any]:
    """Which item this is, and every term that put it in the run.

    The ranker computes these and throws all but the total away, so an item that
    published for one reason and an item that published for another are
    indistinguishable afterwards. Carried onto the record they are the answer to
    "why was this one here at all" - which is the first question asked of an
    item that cost eight minutes.
    """
    return {
        "item_id": item.item_id,
        "url_key": item.url_key,
        "canonical_url": item.canonical_url,
        "vertical": item.vertical,
        "source_id": item.source_id,
        "item_index": index,
        "selection_score": item.rank_score,
        "authority_score": item.authority_score,
        "tier_score": item.tier_score,
        "feed_weight": item.feed_weight,
        "feed_reliability": item.feed_reliability,
        "lens_bonus": item.lens_bonus,
        "recency_bonus": item.recency_bonus,
        "carriage_step": item.carriage_step,
        "watchlist_bonus": item.watchlist_bonus,
        "carried_by": item.carried_by,
        "watchlist_hit": item.watchlist_hit,
        "on_front_page": item.on_front_page,
        "tier": item.tier,
        "published_at": item.published_at,
        "time_source": item.time_source,
    }


def _article_cells(article: Article) -> dict[str, Any]:
    """What the fetch and the extract settled about the text.

    `truncation_cap_tokens` is the article's own `truncated_at_tokens` and never
    the configured cap, because the two disagree the moment the cap moves and
    the row has to say which one did the cutting. It is null on an uncut item,
    which is what the column declares.
    """
    text = article.text or ""
    return {
        "source_form": article.source_form,
        "source_chars": len(text),
        "source_words": article.word_count,
        "source_words_before_cap": article.source_word_count,
        "truncation_cap_tokens": article.truncated_at_tokens,
    }


def _ms(cell: object) -> int:
    """One duration cell as a number, and zero where the stage never filled it."""
    return cell if isinstance(cell, int) else 0


def _heartbeat(recorder: ItemRecorder) -> Callable[[float], None]:
    """The tick this item's watch calls while a model call is in flight.

    A function that closes over one recorder rather than a lambda in the loop,
    because a lambda in a loop closes over the LOOP VARIABLE - every item's
    watch would tick the last item's record, and a heartbeat naming the wrong
    item is worse than no heartbeat.
    """

    def tick(seconds: float) -> None:
        recorder.waiting(seconds)

    return tick


def _failure_code(summary: Summary) -> FailureCode:
    """The code a refused summary is filed under, and never nothing.

    `unknown` where the stage left its own refusal untyped. A failed row with no
    code at all is a row the census cannot be built from, and it is also the
    least useful thing a failure can say to the person reading it.
    """
    return summary.failure_code or FailureCode.UNKNOWN


def _failure_detail(recorder: ItemRecorder, summary: Summary) -> str | None:
    """What a refused item says about itself, narrowest answer first.

    The shape failure already named the field and the rule it broke, so its
    detail beats the generic message sitting behind it. An untyped refusal has
    to say something either way - `unknown` with an empty detail is a row the
    census refuses - so the last answer names the fault as an untyped one.
    """
    recorded = recorder.get("detail")
    if isinstance(recorded, str) and recorded:
        return recorded
    if summary.failure_detail:
        return telemetry.detail_cell(summary.failure_detail)
    if _failure_code(summary) is FailureCode.UNKNOWN:
        return telemetry.detail_cell("summary failure was not typed")
    return None


def _slowest(finished: list[ItemHealthRow]) -> dict[str, Any] | None:
    """The item that cost the shard most, and enough to find it again.

    Four cells and not the row: a shard record carrying 123 columns of one item
    buries the totals beside it, and the item's own completion record is already
    in the log for anyone who wants the rest.

    **The address is the URL and the source, never the title.** A title is
    fetched text and a log line is read by a person, which is the one place
    untrusted text most wants to be believed (Guardrail #11).
    """
    if not finished:
        return None
    worst = max(finished, key=lambda row: row.item_total_ms or 0)
    return {
        "item_id": worst.item_id,
        "canonical_url": worst.canonical_url,
        "source_id": worst.source_id,
        "item_total_ms": worst.item_total_ms,
    }


def stage_work(
    plan: RunPlan,
    *,
    settings: config.Settings,
    scorer: object | None,
    shard: int = 0,
    shards: int = 1,
    fetcher: Fetcher | None = None,
    prepared: Mapping[str, PreparedArticle] | None = None,
    model_endpoint: str | None = None,
    server_pid: int | None = None,
    commit_sha: str = "0" * 40,
    native_host: HostHardwareRow | None = None,
    work_window: ReadyWorkWindow | None = None,
) -> None:
    """Work a legacy fetch shard or prepare one verified shard before summary."""
    if shards < 1 or not 0 <= shard < shards:
        raise ValueError("work shard must be inside the selected fanout")
    if plan.selected_input is not None and (prepared is None or plan.shards != shards):
        raise ValueError("selected plan requires its verified prepared shard")
    mine = shard_of(plan, shard=shard, shards=shards)
    if prepared is not None and (
        fetcher is not None or prepared.keys() != {item.item_id for item in mine}
        or len(prepared) != len(mine)
    ):
        raise ValueError("prepared work requires exactly the assigned items and no fetcher")
    if not mine:
        if work_window is not None:
            work_window.start().completed_count = 0
            work_window.close()
        LOG.info("working shard=%s/%s items=0", shard, shards)
        return
    if work_window is not None:
        work_window.expect_model()
    if settings.app.observability.memory_profiling_enabled and server_pid is None:
        LOG.warning(
            "model-server PID not supplied; process memory and page faults are unrecorded"
        )
    item_probe = item_listener()
    item_probe_identity = ProfileIdentity(
        run_id=plan.run_id, pipeline_name="digest", task_name="work-item",
    )
    server_pin = (
        item_server_pin(server_pid)
        if item_probe is not None and settings.app.observability.memory_profiling_enabled
        and server_pid is not None else None
    )
    published_marks = load_visual_population(
        common.STATE_ROOT, on=plan.date, visuals=settings.app.visuals
    )
    model_endpoint = model_endpoint or resolve_endpoint(settings.app.model_server.base_url)
    shard_started = time.monotonic()
    # Keep the same wrap-up reserve for the label command and the summary loop.
    run = settings.app.run
    deadline = shard_started + max(run.shard_timeout_minutes - run.shard_wrap_up_minutes, 0) * 60
    if prepared is not None:
        _label_time_left(deadline)
    tracer = telemetry.Tracer(
        sink=trace_sink(settings, run_id=plan.run_id, shard=shard),
        now=assemble.utc_now,
    )
    context = classification.load_context(
        config=settings.app.classification_encoding,
        repo_root=config.REPO_ROOT,
        config_dir=settings.config_dir,
        taxonomy=settings.taxonomy,
        watchlist=settings.watchlist,
    )
    current = None
    extractor_version, sanitizer_version = extract.EXTRACTOR_VERSION, SANITIZER_VERSION
    if prepared is not None:
        current = prepare_current_articles(
            {item.item_id: item.url_key for item in mine},
            prepared=prepared,
            context=context,
            max_items=(run.safety_ceiling_per_run + shards - 1) // shards,
            deadline=deadline,
            observe_label=None if work_window is None else work_window.label_command,
        )
        fingerprints = {
            (article.extractor_version, article.sanitizer_version) for article in current.values()
        }
        if len(fingerprints) != 1:
            raise ValueError("prepared shard must have one extractor and sanitizer fingerprint")
        ((extractor_version, sanitizer_version),) = fingerprints
    read_url = (
        (fetcher or common.live_fetcher(settings, tracer=tracer)) if prepared is None else None
    )
    model = settings.models.summarizer
    observed = props(model_endpoint, timeout=request_timeout_seconds(model))
    markers = derive_turn_markers(
        model_endpoint, entry=model, timeout=request_timeout_seconds(model)
    )
    inputs = build_inputs(
        model=model,
        model_sha256=model.sha256,
        server=model.server,
        sampling=model.sampling,
        truncation_cap_tokens=settings.app.extract.truncation_cap_tokens,
        runtime_build=runtime_build(base_url=settings.app.model_server.base_url),
        chat_template=str(observed.get("chat_template") or UNRECORDED_TEMPLATE),
        # The template renders the summary. Its derived markers also render the
        # chart continuation and the prompt stamp, with the same files and turns.
        prompt=calls.prompt_inputs(
            settings.app.summarize,
            markers=markers,
            visuals=settings.app.visuals,
            prompt_files=settings.app.prompt_files,
            config_dir=settings.config_dir,
            taxonomy=settings.taxonomy,
        ),
        output_schema=calls.output_schema_text(
            settings.app.visuals, taxonomy=settings.taxonomy
        ),
        runner_class=runner_class(),
        extractor_version=extractor_version,
        sanitizer_version=sanitizer_version,
        markers=markers,
    )
    scorer_version = metrics.scorer_version(
        scorer_id=HHEM_SCORER_ID,
        scorer_revision=HHEM_REVISION,
        weights_sha256=weights_digest(scorer) if isinstance(scorer, HhemScorer) else "0" * 64,
        evaluation=settings.app.evaluation,
    )
    # The sentence encoder `coherence` reads, built here and loaded by the first
    # item that reaches the scorer below. This is the job that COMPOSES an eval
    # row; the jobs that hold this encoder for the search index only ever read
    # one back, so composing the column anywhere else would leave the durable
    # per-item payload carrying a null forever (`docs/concepts/evaluation.md`).
    encoder = encoder_if_committed(config.REPO_ROOT, settings.app.assist)
    items_dir = _run_dir(plan.date) / "items"
    # The decision crosses to assembly; the worker's chart file must not enter its receipt.
    chart_scratch = items_dir.parent / "chart-scratch"
    LOG.info(
        "working shard=%s/%s items=%s model=%s",
        shard,
        shards,
        len(mine),
        model.id,
    )
    flags = Flags.of(settings.app.logging)
    shard_facts = host.HostFacts(
        cpu_model=None if native_host is None else native_host.cpu_model,
        runner_name=None if native_host is None else native_host.runner_name,
        job=ServerJob.WORK, pipeline_name="digest", task_name=ServerJob.WORK,
    )
    shard_cells = _shard_cells(settings, shard=shard, shard_item_count=len(mine), facts=shard_facts)
    failures: dict[str, int] = {}
    finished: list[ItemHealthRow] = []
    ready: list[_FetchedWorkItem] = []
    observation = work_window.start() if work_window is not None else TaskClose()
    observation.completed_count = 0
    _write_inputs(items_dir, inputs=inputs)
    for original_index, item in enumerate(mine):
        started = time.monotonic()
        recorder = ItemRecorder(run_id=plan.run_id, flags=flags, now=assemble.utc_now, log=LOG)
        recorder.note(
            date=plan.date,
            run_id=plan.run_id,
            item_started_at=assemble.utc_now(),
            **shard_cells,
            **_planned_cells(item, index=original_index),
        )
        recorder.start()
        fetch_ms: int | None
        extract_ms: int | None
        with (
            tracer.trace(_trace_id(plan.run_id, item)),
            tracer.span(telemetry.SpanName.ITEM) as span,
        ):
            telemetry.item_attributes(span, item, run_id=plan.run_id, shard=shard)
            if current is None:
                assert read_url is not None
                fetched = _fetch_one(item, settings, read_url, context, tracer)
                article, source_text = fetched.article, fetched.source_text
                fetch_ms, extract_ms = fetched.fetch_ms, fetched.extract_ms
                recorder.note(**fetched.timings.cells())
            else:
                assert prepared is not None
                article, source_text = current[item.item_id], prepared[item.item_id].source_text
                fetch_ms = extract_ms = None
            # Asked for here, after the article is known to be readable and before
            # the model is, so a hung service costs this loop and never overlaps a
            # decode. One call, no retry: a failure of any kind leaves the item
            # with the names the patterns alone can find, and it publishes.
            analysis: ask_text_analysis.Answer | None = None
            if article.status is ArticleStatus.OK:
                with tracer.span(telemetry.SpanName.ANALYZE) as analyze_span:
                    analysis = ask_text_analysis.ask_for_mentions(
                        article,
                        settings.app.text_analysis,
                        capture_root=items_dir.parent / common.CAPTURES_DIRNAME,
                    )
                    analyze_span.set(telemetry.AttrKey.OUTCOME, analysis.outcome.value)
                    analyze_span.set(telemetry.AttrKey.HTTP_STATUS, analysis.http_status)
                    analyze_span.set(telemetry.AttrKey.MENTION_COUNT, len(analysis.mentions))
        # One reading of the pair, split across the two cells the stage records
        # separately, so the stage lines and the census row cannot disagree about
        # which milliseconds belonged to which half. The fetch's own split -
        # handshake, first byte, robots, retries - rides in beside them, so a
        # slow item says which of those it was rather than only that it was slow.
        recorder.note(
            fetch_ms=fetch_ms,
            extract_ms=extract_ms,
            **_article_cells(article),
        )
        if analysis is not None:
            recorder.note(analyze_ms=analysis.elapsed_ms)
        if fetch_ms is not None and extract_ms is not None:
            recorder.stage_done(ItemStage.FETCH, fetch_ms)
            recorder.stage_done(ItemStage.EXTRACT, extract_ms)
        atomic_write.write_atomic(items_dir / f"{item.item_id}.article.json", article.to_json())
        if article.status is not ArticleStatus.OK:
            LOG.info("item degraded id=%s reason=%s", item.item_id, article.failure_detail)
            # The census's own reading of this article rather than a second one
            # here. This branch named `extract` whatever had really failed, so a
            # fetch code landed on an extract row - a pairing the census row
            # refuses - and an article with no typed code left the record saying
            # an item failed for no reason at all.
            code, stopped_at, http_status, untyped = census.classify_article(article)
            recorder.note(
                stage=stopped_at.value,
                outcome=ItemOutcome.FAILED.value,
                code=code.value,
                http_status=http_status,
                detail=telemetry.detail_cell(article.failure_detail)
                if article.failure_detail
                else untyped,
            )
            recorded = recorder.done()
            persist(items_dir, recorded)
            finished.append(recorded)
            observation.completed_count = len(finished)
            failures[code.value] = failures.get(code.value, 0) + 1
            continue
        ready.append(
            _FetchedWorkItem(
                item=item,
                article=article,
                source_text=source_text,
                fetch_ms=fetch_ms,
                extract_ms=extract_ms,
                started=started,
                original_index=original_index,
                recorder=recorder,
                mentions=() if analysis is None else analysis.mentions,
                sentences=() if analysis is None else analysis.sentences,
                analyze_ms=0 if analysis is None else analysis.elapsed_ms,
            )
        )

    # The worker's own clock. `run.shard_timeout_minutes` is the platform's, and
    # a job killed on that one uploads nothing - so every item this shard had
    # already finished dies with the ones it never started. Stopping here
    # instead means the shard writes what it has and says what it skipped.
    #
    # The gate is the slowest item this shard has already finished, which needs
    # no estimate and calibrates itself to whichever processor the shard drew.
    # Before the first item finishes it is zero, so the first item always runs.
    slowest_item_s = 0.0

    for work in sorted(ready, key=_work_order):
        left_s = deadline - time.monotonic()
        if left_s < slowest_item_s:
            observation.outcome = "cancelled"
            LOG.warning(
                "the shard stopped starting items shard=%s left_s=%.0f slowest_item_s=%.0f "
                "not_started=%s",
                shard,
                left_s,
                slowest_item_s,
                sum(1 for rest in ready if rest.recorder.get("item_ended_at") is None),
            )
            break
        item_started = time.monotonic()
        item = work.item
        article = work.article
        recorder = work.recorder
        # The gap between the fetch loop finishing this item and the model loop
        # reaching it. The two loops run in different orders, so this is real
        # time an item spent on a list and it is the only place it is visible.
        # Its own fetch, extract and analysis are subtracted because all three
        # are work rather than waiting, and `parked` takes the same number back
        # out of the item clock so a shard's items do not each count the queue
        # ahead of them. The analysis stays in the item's time as `analyze_ms`.
        queue_wait_ms = (
            int((time.monotonic() - work.started) * 1000)
            - (work.fetch_ms or 0)
            - (work.extract_ms or 0)
            - work.analyze_ms
        )
        recorder.note(queue_wait_ms=queue_wait_ms)
        recorder.parked(queue_wait_ms)
        watch_context: ItemHeartbeat | ItemWindow
        if item_probe is not None:
            watch_context = ItemWindow(
                item_probe, item_probe_identity, interval_s=flags.waiting_heartbeat_seconds,
                on_tick=_heartbeat(recorder), server=server_pin,
                memory_profiling_enabled=settings.app.observability.memory_profiling_enabled,
            )
        else:
            watch_context = ItemHeartbeat(
                interval_s=flags.waiting_heartbeat_seconds, on_tick=_heartbeat(recorder)
            )
        with (
            tracer.trace(_trace_id(plan.run_id, item)),
            tracer.span(telemetry.SpanName.ITEM) as item_span,
            watch_context as watch,
        ):
            telemetry.item_attributes(item_span, item, run_id=plan.run_id, shard=shard)
            model_started = time.monotonic()
            summary, decision, _ = summarize_one_item(
                article,
                settings,
                date=plan.date,
                mentions=work.mentions,
                sentences=work.sentences,
                endpoint=model_endpoint,
                run_id=plan.run_id,
                tracer=tracer,
                recorder=recorder,
                render_root=chart_scratch,
                published_marks=published_marks,
                observe_call=observation.observe_call,
            )
            summarize_ms = int((time.monotonic() - model_started) * 1000)
            if decision is not None:
                visual_attempts.record(
                    common.STATE_ROOT,
                    decision,
                    date=plan.date,
                    identity=WriterIdentity(
                        run_id=plan.run_id,
                        attempt=run_context.run_attempt(),
                        job=ServerJob.WORK,
                        shard=shard,
                        producer=visual_attempts.__name__,
                        git_sha=commit_sha,
                    ),
                    extraction=common._extraction_health(article, settings),
                )
            # What the stage spent NOT being served: the window check, the
            # prompt render, the parse, the element table and the draw, plus the
            # transport around the request. The server's own two clocks are what
            # it claims for itself, so anything left is not the decoder, and a
            # regression in one looks nothing like a regression in the other.
            #
            # The two slot cells and not `summary_ms`: that one became our
            # stopwatch around the request on 2026-09-16, and subtracting it
            # would leave this cell holding local work alone under a name that
            # says model wait.
            served = sum(
                _ms(recorder.get(cell))
                for cell in (
                    "label_prefill_ms",
                    "label_decode_ms",
                    "summary_prefill_ms",
                    "summary_decode_ms",
                )
            )
            recorder.note(summarize_ms=summarize_ms, model_wait_ms=max(summarize_ms - served, 0))
            recorder.stage_done(ItemStage.SUMMARIZE, summarize_ms)
            summary = _write_work_summary(items_dir, work, summary, summarize_ms=summarize_ms)
            published = summary.status is SummaryStatus.OK
            # A call that never returned is absent on both sides rather than
            # zero: the census row holds the flat five to the sum over the slots
            # it records, so a total beside no recorded call is a row that
            # cannot be built at all.
            spent = [call for call in (summary.call_1, summary.call_2) if call is not None]
            recorder.note(
                summary_words=len((summary.summary or "").split()),
                model_calls=len(spent) or None,
                stage=ItemStage.SUMMARIZE.value,
                outcome=(ItemOutcome.OK if published else ItemOutcome.FAILED).value,
                code=None if published else _failure_code(summary).value,
                # The shape failure already wrote a detail naming the field and
                # the rule; the summary's own is the generic one behind it. The
                # narrower answer wins, and an item that published carries
                # neither - a detail on an `ok` row reads as a failure nobody
                # had, which is why the census row refuses one.
                detail=None if published else _failure_detail(recorder, summary),
                prefill_ms=summary.prefill_ms if spent else None,
                decode_ms=summary.decode_ms if spent else None,
                input_tokens=summary.input_tokens if spent else None,
                output_tokens=summary.output_tokens if spent else None,
                cached_tokens=summary.cached_tokens if spent else None,
            )
            if decision is not None:
                recorder.note(**project_visual_outcome(decision))
                atomic_write.write_atomic(
                    items_dir / f"{item.item_id}{PAYLOAD_SUFFIX}", decision.to_json()
                )
                LOG.info(
                    "item decided id=%s kind=%s state=%s reason=%s decision_ms=%s",
                    item.item_id,
                    decision.kind.value,
                    decision.visual_state.value,
                    decision.none_reason.value if decision.none_reason else "-",
                    decision.decision_ms,
                )
            if summary.status is not SummaryStatus.OK or scorer is None:
                recorder.note(**watch.close().cells())
                recorded = recorder.done()
                persist(items_dir, recorded)
                finished.append(recorded)
                observation.completed_count = len(finished)
                tally = str(recorder.get("code") or FailureCode.UNKNOWN.value)
                failures[tally] = failures.get(tally, 0) + 1
                continue

            seen = article.text or ""
            # The article before the cap, so hhem_full answers a different question
            # from hhem. Falls back to the cut text when nothing was cut away.
            whole = work.source_text or seen
            with tracer.span(telemetry.SpanName.SCORE) as score_span:
                score_started = time.monotonic()
                hhem, hhem_full = dual_score(
                    scorer,  # type: ignore[arg-type]
                    seen_text=seen,
                    full_text=whole,
                    summary=summary.summary or "",
                    evaluation=settings.app.evaluation,
                )
                score_ms = int((time.monotonic() - score_started) * 1000)
                row = score.to_eval_row(
                    item=item,
                    article=article,
                    summary=summary,
                    full_text=whole,
                    premise=seen,
                    hhem=hhem,
                    hhem_full=hhem_full,
                    config=settings.app.evaluation,
                    encoder=encoder,
                    date=plan.date,
                    run_id=plan.run_id,
                    scorer_version=scorer_version,
                    scored_at=assemble.utc_now(),
                )
                row = row.model_copy(update={"score_ms": score_ms})
                score_span.set(telemetry.AttrKey.BAND, row.band.value)
            recorder.note(faithfulness_ms=score_ms, stage=ItemStage.PUBLISH.value)
            recorder.stage_done(ItemStage.PUBLISH, score_ms)
            atomic_write.write_atomic(items_dir / f"{item.item_id}.eval.json", row.to_json())
            _write_evidence(row, premise=seen, summary=summary.summary or "")
            LOG.info(
                "item scored id=%s band=%s fetch=%sms extract=%sms model=%sms score=%sms",
                item.item_id,
                row.band.value,
                work.fetch_ms,
                work.extract_ms,
                summarize_ms,
                score_ms,
            )
            recorder.note(**watch.close().cells())
            recorded = recorder.done()
            persist(items_dir, recorded)
            finished.append(recorded)
            observation.completed_count = len(finished)
        slowest_item_s = max(slowest_item_s, time.monotonic() - item_started)
    # Every item that was fetched and never reached by the loop above, because
    # the worker's clock ran out before it could start work it could finish.
    #
    # The refusal is written as a summary payload as well as a record, because
    # the census row is built from the payloads (`telemetry.classify_item`) and
    # not from these records. An article with no summary beside it is filed
    # `unknown` carrying "summary payload missing" - a throughput problem
    # reported as a mystery, which is the reading `shard_out_of_time` exists to
    # replace. Nothing is asked of the model here; the cost cells stay null
    # because no call returned.
    for work in ready:
        if work.recorder.get("item_ended_at") is None:
            abandoned = summarize.to_summary(
                work.article,
                None,
                model_id=model.id,
                generated_at=assemble.utc_now(),
                no_reply=FailureCode.SHARD_OUT_OF_TIME,
            )
            _write_work_summary(items_dir, work, abandoned)
            work.recorder.note(
                stage=ItemStage.SUMMARIZE.value,
                outcome=ItemOutcome.FAILED.value,
                code=FailureCode.SHARD_OUT_OF_TIME.value,
                detail=telemetry.detail_cell(abandoned.failure_detail)
                if abandoned.failure_detail
                else None,
            )
            persist(
                items_dir,
                work.recorder.abandoned("the shard ran out of its own clock before this item ran"),
            )
            failures["abandoned"] = failures.get("abandoned", 0) + 1
    if work_window is not None:
        work_window.close()
    shard_done(
        run_id=plan.run_id,
        shard=shard,
        flags=flags,
        now=assemble.utc_now,
        log=LOG,
        items=len(mine),
        failures=failures,
        slowest=_slowest(finished),
        visual_outcomes=count_visual_outcomes(finished)._asdict(),
    )
    tracer.flush()


def _write_work_summary(
    items_dir: Path, work: _FetchedWorkItem, summary: Summary, *, summarize_ms: int | None = None
) -> Summary:
    """Write the native summary without supplying unavailable preparation times."""
    preparation = {"fetch_ms": work.fetch_ms, "extract_ms": work.extract_ms}
    updates = {key: value for key, value in preparation.items() if value is not None}
    updates["duration_ms"] = int((time.monotonic() - work.started) * 1000)
    if summarize_ms is not None:
        updates["summarize_ms"] = summarize_ms
    recorded = summary.model_copy(update=updates)
    absent_timings = preparation.keys() - updates.keys()
    atomic_write.write_atomic(
        items_dir / f"{work.item.item_id}.summary.json",
        canonical_json(recorded.model_dump(mode="json", exclude=absent_timings)),
    )
    return recorded


def _write_evidence(row: EvalRow, *, premise: str, summary: str) -> Path:
    """Leave the two texts this row was judged on where a person can read them.

    Outside `items/` on purpose. That directory is downloaded whole by the visual
    planner and by assemble and kept for a day; this one is read by nobody in the
    run, is never committed, and needs to outlive the day so a labeller has time
    to work (`docs/how-to/label-the-faithfulness-queue.md`).
    """
    item = evidence.of(row, premise=premise, summary=summary)
    path = evidence.path_for(_evidence_dir(row.date), item)
    atomic_write.write_atomic(path, item.to_json())
    return path


def _write_inputs(items_dir: Path, *, inputs: PipelineInputs) -> None:
    """Leave this run's recorded input manifest beside the items it produced.

    The work stage is the only one that can observe these inputs - the weights
    the runtime opened, the build that decoded them, the template the server
    will apply - and its checkout is thrown away when the shard ends. The
    artifact it uploads is this directory, so the manifest travels as a payload
    and `stage_assemble`, which owns the run record, is what hangs it on the run
    (section 1a).

    One name, not one per shard. Every shard of a run observes the same
    configuration and writes the same bytes, so the atomic rename settles it and
    there is nothing to reconcile.
    """
    atomic_write.write_atomic(
        items_dir / INPUTS_PAYLOAD, canonical_json(inputs.model_dump(mode="json"))
    )

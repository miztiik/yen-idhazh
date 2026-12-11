"""How does one article become a summary and an optional picture?

One chat request writes the summary. A separate request plans the chart when
source readings are available.
"""


from __future__ import annotations

import json
import time
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any, NamedTuple

from pydantic import ValidationError
from pydantic_core import PydanticCustomError

from idhazh import (
    assemble,
    atomic_write,
    capture,
    config,
    elements,
    summarize,
    telemetry,
    visual_planner,
)
from idhazh.anchor_mentions import Mention
from idhazh.ask_text_analysis import Sentence
from idhazh.classify import calls, dag, editorial
from idhazh.classify.chart_candidates import (
    ChartCandidate,
    chart_candidates,
    evidence_forms,
)
from idhazh.classify.plan_visual_request import chart_forms
from idhazh.classify.prepare_chart_plan import prepare_chart_plan
from idhazh.contracts.article import Article
from idhazh.contracts.call_cost import COST_FIELDS, CallCost, CallKind
from idhazh.contracts.element import ElementTable
from idhazh.contracts.item_health import FailureCode
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.visual import VisualPlan, VisualType
from idhazh.contracts.visual_decision import VisualDecision
from idhazh.contracts.visual_telemetry import ValidatorCheck
from idhazh.fingerprint import (
    text_digest,
)
from idhazh.llm.server import (
    Completion,
    derive_turn_markers,
    request_timeout_seconds,
    resolve_endpoint,
    response_limit,
    window,
)
from idhazh.render import (
    asset_relpath,
    can_compile,
    render_planned_visual,
)
from idhazh.stages import common
from idhazh.stages.common import (
    LOG,
    _ask_the_model,
    _run_dir,
    silent_tracer,
)
from idhazh.telemetry.record import Flags, ItemRecorder
from idhazh.visual_validator import Rejection, validate_plan

#: The column prefixes the two turns write under. `ItemHealthRow` names its two
#: call slots `label_*` (slot 1 / `call_1`) and `summary_*` (slot 2 / `call_2`).
#: Turn 1 (summary) stays in `summary_*` (`call_2`) so every summary series stays
#: continuous across the two-turn split, and Turn 2 (visual planning) records its
#: measured cost in `label_*` (`call_1`) plus `visual_plan_*` with `is_estimate=False`.
CALL_SLOT = "summary"
VISUAL_CALL_SLOT = "label"



def _call_cells(slot: str, kind: CallKind, reply: Completion, *, wall_ms: int) -> dict[str, Any]:
    """One model call's numbers, under the slot's own column names.

    Six the server reported, one wall clock, two rates and a cache share, under
    the kind of call that spent them. **The kind is passed rather than read off
    the slot**: a slot says which call ran first and only the kind says what it
    was. It also fills or the census row cannot be built - `ItemHealthRow` holds
    a slot to filling whole or not at all, and a slot with five numbers and no
    kind is half a call.

    **`{slot}_ms` is our own stopwatch around the request, and the wait is in
    it.** It used to be `prefill_ms + decode_ms`, which is a column that agrees
    with its two neighbours by construction and therefore measures nothing they
    do not: subtracting them from it gave zero on every row, so a server that
    made an item queue read exactly like a server that answered at once. What
    the subtraction gives now is the wait - transport, JSON, and any time the
    server spent that its own `timings` block does not name.

    The rates are derived here rather than left to whoever reads the row,
    because a reader deriving them is a reader who has to know which
    milliseconds go with which token count - and the regression this exists to
    catch is exactly a decode rate moving while a wall clock stayed put. They
    are taken over the server's own two clocks and not over `wall_ms`: a rate
    that charges the queue to the decoder reads as a slow model.

    **The prefill rate counts only the tokens the server really evaluated.**
    Dividing the whole prompt by the prefill clock counts a cache hit as work
    done: the summarize call reported 787 tokens a second on 2026-09-14 while
    evaluating 52 real tokens in 6.2 seconds, which is 8.4. The cache share is
    the column that says how much was skipped, so a rate that also claims it is
    the same number twice (Guardrail #10).
    """
    prefill_s = reply.prefill_ms / 1000
    decode_s = reply.decode_ms / 1000
    cached = min(reply.cached_tokens, reply.prompt_tokens)
    evaluated = reply.prompt_tokens - cached
    return {
        f"{slot}_kind": kind.value,
        f"{slot}_prefill_ms": reply.prefill_ms,
        f"{slot}_decode_ms": reply.decode_ms,
        f"{slot}_input_tokens": reply.prompt_tokens,
        f"{slot}_output_tokens": reply.completion_tokens,
        f"{slot}_cached_tokens": cached,
        f"{slot}_finish_reason": reply.finish_reason,
        f"{slot}_ms": wall_ms,
        f"{slot}_cache_pct": (
            round(100 * cached / reply.prompt_tokens, 2) if reply.prompt_tokens else None
        ),
        f"{slot}_prefill_tokens_per_s": (
            round(evaluated / prefill_s, 2) if prefill_s > 0 else None
        ),
        f"{slot}_decode_tokens_per_s": (
            round(reply.completion_tokens / decode_s, 2) if decode_s > 0 else None
        ),
    }


def _item_cells(reply: Completion) -> dict[str, Any]:
    """The three cells that belong to the ITEM rather than to its call.

    Which prefix-cache slot served the item, what that slot held once the item's
    prompt had been prefilled, and whether the call read anything out of it. The
    row holds one set of them, and the item's one call is the only call whose slot
    was last touched by the item BEFORE this one, so its reuse says how the system
    turn the items share fared across the boundary between two items. They are
    read straight off the reply - `server.parse_completion` derives them, this
    carries them.
    """
    return {
        "slot_id": reply.slot_id,
        "kv_tokens_at_start": reply.slot_tokens_held,
        "prefix_shared_with_previous": reply.prefix_reused,
    }


class _ItemResult(NamedTuple):
    """What one item's call settled: the summary, and the picture or none.

    `decision` is None when the summary is not publishable. The pipeline has
    never written a decision for an item that carries no summary - `plannable_items`
    skips one - and a decision about a story no reader will see is a payload
    `assemble` would have to throw away.

    **The reply comes back with it, for the caller that is measuring this path
    rather than publishing from it.** `_recorded_calls` folds the call's
    five numbers into the summary, which is the right shape for a ledger row and
    the wrong one for a gate: a sum cannot say whether a decode was cut, and the
    reasoning channel leaves no trace in it at all. It is None when the call never
    happened, so a caller reads what ran and never a zero for a call that did.
    """

    summary: Summary
    decision: VisualDecision | None
    reply: Completion | None = None


def _cost(kind: CallKind, reply: Completion) -> CallCost:
    """One reply's five numbers, under the kind of call that spent them.

    The kind is passed rather than read off the slot the reply arrived in: a
    slot says which call ran first and only the kind says what it was.
    """
    return CallCost(
        kind=kind,
        prefill_ms=reply.prefill_ms,
        decode_ms=reply.decode_ms,
        input_tokens=reply.prompt_tokens,
        output_tokens=reply.completion_tokens,
        cached_tokens=min(reply.cached_tokens, reply.prompt_tokens),
    )


def _with_classification(
    summary: Summary, classified: editorial.EditorialClassification | None
) -> Summary:
    if classified is None or summary.status is not SummaryStatus.OK:
        return summary
    return Summary.model_validate(
        summary.model_dump(mode="json")
        | {
            "article_kind": classified.article_kind,
            "sentiment": classified.sentiment,
            "stances": classified.stances,
            "raw_stances": classified.raw_stances if classified.article_kind is not None else None,
            "stance_gate_open": classified.stance_gate_open,
        }
    )


def _recorded_calls(
    summary: Summary,
    summary_reply: Completion,
    visual_reply: Completion | None = None,
) -> Summary:
    """Stamp Turn 1 (summary) in call_2 and optional Turn 2 (visual) in call_1.

    `Summary` requires the flat five cost fields to equal the sum over the
    recorded calls, so updating both slots and flat totals goes through model
    validation rather than bypassing it with `model_copy`.
    """
    summary_cost = _cost(CallKind.SUMMARIZE, summary_reply)
    visual_cost = None if visual_reply is None else _cost(CallKind.VISUAL_PLAN, visual_reply)
    recorded = [call for call in (visual_cost, summary_cost) if call is not None]
    totals = {
        field: sum(getattr(call, field) for call in recorded)
        for field in COST_FIELDS
    }
    return Summary.model_validate(
        summary.model_dump(mode="json")
        | {
            "call_1": None if visual_cost is None else visual_cost.model_dump(mode="json"),
            "call_2": summary_cost.model_dump(mode="json"),
            **totals,
        }
    )


def _drawn(
    summary: Summary,
    plan: VisualPlan,
    table: ElementTable,
    *,
    settings: config.Settings,
    date: str,
    stamp: Mapping[str, str],
    run_id: str | None,
    render_root: Path | None = None,
    published_marks: Mapping[VisualType, Sequence[int]] | None = None,
) -> VisualDecision:
    """Validate and deliver one typed request, preserving its original choice on refusal."""
    visuals = settings.app.visuals
    may_restyle = visuals.downgrade_enabled and plan.presentation is None
    if may_restyle and published_marks is None:
        raise ValueError("enabled visual downgrade requires the shard's published mark population")
    if plan.type is None:
        raise ValueError("a typed visual request requires its original type")
    outcome: dict[str, object] = {
        "planned_type": plan.type,
        "downgrade_depth": 0,
        "deepest_downgrade_depth": 0,
    }
    if visuals.type_selection_enabled and plan.type not in visuals.select_types():
        refused = visual_planner.not_drawable_here(
            summary, why=f"{plan.type.value} is not selected in visuals.enabled_types", **stamp
        )
        return VisualDecision.model_validate(refused.model_dump(mode="json") | outcome)
    rejections = validate_plan(plan, table, visuals=visuals)
    if rejections:
        outcome["rejection_reason"] = rejections[0].check
    drawable = plan
    reason = plan.why
    if rejections or not can_compile(plan.type):
        replacement_rejections: list[Rejection] = []
        cause = (
            "the plan was refused on "
            + ", ".join(rejection.check.value for rejection in rejections)
            if rejections else f"{plan.type.value} has no compiler"
        )
        downgrade_evidence = visual_planner.DowngradeEvidence()
        step = (
            visual_planner.downgrade(
                plan,
                table,
                visuals=visuals,
                published_marks=published_marks,
                rejected=replacement_rejections,
                evidence=downgrade_evidence,
            )
            if may_restyle and published_marks is not None else None
        )
        outcome["deepest_downgrade_depth"] = downgrade_evidence.deepest_depth
        if downgrade_evidence.gate_floor_applied is not None:
            outcome["gate_floor_applied"] = downgrade_evidence.gate_floor_applied
        if step is None:
            if any(
                rejection.check is ValidatorCheck.STACKED_BAR_EXHAUSTIVE
                for rejection in replacement_rejections
            ):
                cause += (
                    "; stacked_bar fallback was refused on "
                    f"{ValidatorCheck.STACKED_BAR_EXHAUSTIVE.value}"
                )
            if may_restyle:
                cause += "; no safe supported replacement cleared validation and its floor"
            elif plan.presentation is None:
                cause += "; replacement is switched off"
            refused = visual_planner.not_drawable_here(summary, why=cause, **stamp)
            return VisualDecision.model_validate(refused.model_dump(mode="json") | outcome)
        drawable = step.plan
        outcome["downgrade_depth"] = step.depth
        reason = (
            f"{cause}; replaced with {drawable.type} at depth {step.depth}; "
            f"mark-count floor {step.floor}"
        )
    return render_planned_visual(
        VisualDecision.model_validate(
            visual_planner.not_drawable_here(summary, why=reason, **stamp).model_dump(mode="json")
            | outcome
        ),
        drawable,
        table,
        public_root=render_root if render_root is not None else common.PUBLIC_ROOT.parent,
        relpath=asset_relpath(date, summary.item_id),
        visuals=visuals,
        run_id=run_id,
    )


def _silent_recorder() -> ItemRecorder:
    """A recorder that collects cells and emits nothing.

    `summarize_one_item` is called directly by tests and by the replay utility,
    which have no shard around them to open a real one. Every flag off rather
    than a null object, so the same code path runs and there is no second
    implementation to keep in step (Guardrail #7).
    """
    return ItemRecorder(
        run_id="",
        flags=Flags(
            item_lines=False,
            stage_lines=False,
            waiting_heartbeat_seconds=0,
            capture_prompts=False,
            capture_replies=False,
        ),
        now=assemble.utc_now,
        log=LOG,
    )


def _shape_cells(error: Exception) -> dict[str, Any]:
    """The first native field/rule refusal, without rejected values or unknown keys."""
    if isinstance(error, PydanticCustomError):
        visual_field = f"visual.{error.context['field']}" if error.context else "visual"
        detail = f"{visual_field}: {error.type}; {error.message()}"
        return {
            "detail": telemetry.detail_cell(detail),
            "failed_field": visual_field,
            "failed_rule": error.type,
        }
    detail = type(error).__name__
    if not isinstance(error, ValidationError):
        return {"detail": detail, "failed_field": None, "failed_rule": None}
    first = next(iter(error.errors(include_input=False, include_url=False)), None)
    if first is None:
        return {"detail": detail, "failed_field": None, "failed_rule": None}
    rule = first["type"]
    location = first["loc"]
    if (
        len(location) > 1 and location[0] == "visual"
        and location[1] in VisualType._value2member_map_
    ):
        location = (location[0], *location[2:])
    field = first.get("ctx", {}).get("field")
    if isinstance(field, str):
        location = (*location, field)
    elif rule == "extra_forbidden":
        location = location[:-1]
    failed_field = ".".join(str(part) for part in location) or None
    detail = f"{failed_field or 'reply'}: {rule}"
    if isinstance(field, str):
        detail += f"; {first['msg']}"
    return {
        "detail": telemetry.detail_cell(detail),
        "failed_field": failed_field,
        "failed_rule": rule,
    }


def _split_cells(split: calls.DecodeSplit | None) -> dict[str, Any]:
    """The picture's share of the summarize-and-plan call, apportioned.

    The two halves are decoded one after the other and never at once, so the
    boundary in the bytes is a boundary in time - `calls.split_the_decode` owns
    the arithmetic and this is where its answer lands on the row.

    `visual_plan_ms_is_estimate` is always True and is written anyway. A column
    that is filled only when a number is doubtful reads as clean data on every
    row where somebody forgot it (Guardrail #10).
    """
    if split is None:
        return {}
    return {
        "visual_plan_ms": split.plan_ms,
        "visual_plan_ms_is_estimate": split.is_estimate,
        "visual_plan_tokens_written": split.plan_tokens,
    }


def _kept_call(
    recorder: ItemRecorder,
    date: str,
    article: Article,
    *,
    call: str,
    kind: CallKind,
    prompt: str,
    reply: Completion | None,
    split: calls.DecodeSplit | None = None,
    capture_root: Path | None = None,
) -> None:
    """Measure one call's text, keep whichever halves the flags allow, and say so.

    Called on the path where the reply never came back as well as the one where
    it did, because a call that timed out is exactly the call whose prompt is
    worth reading - and `reply=None` is what tells the two apart in the record.

    The default root is derived from the run directory rather than from the
    repository, so a test that redirects `VAR_ROOT` redirects this with it - the
    same root every other output of this stage is written under. A caller that
    reads one article several times hands in its own, because the file is named
    for the item and the call and a second reading would otherwise overwrite the
    first.
    """
    kept = capture.of(
        root=capture_root if capture_root is not None else _run_dir(date) / common.CAPTURES_DIRNAME,
        item_id=article.item_id,
        call=call,
        prompt=prompt,
        reply="" if reply is None else reply.content,
        keep_prompt=recorder.flags.capture_prompts,
        keep_reply=recorder.flags.capture_replies and reply is not None,
        write=atomic_write.write_atomic,
        cost=None if reply is None else _cost(kind, reply),
        decode_split=None if split is None else split._asdict(),
        finish_reason="" if reply is None else reply.finish_reason or "",
        about=capture.About(
            canonical_url=str(article.canonical_url),
            source_id=article.source_id,
            title=article.title or "",
        ),
    )
    recorder.call_done(call, kept.cells())


def summarize_one_item(
    article: Article,
    settings: config.Settings,
    *,
    date: str,
    mentions: Sequence[Mention] = (),
    sentences: Sequence[Sentence] = (),
    endpoint: str | None = None,
    run_id: str | None = None,
    tracer: telemetry.Tracer | None = None,
    recorder: ItemRecorder | None = None,
    capture_root: Path | None = None,
    render_root: Path | None = None,
    published_marks: Mapping[VisualType, Sequence[int]] | None = None,
    observe_call: Callable[[CallCost], None] | None = None,
) -> _ItemResult:
    """Summarize one article, then ask for a chart if the evidence supports one.

    **The table the call is built over comes from the patterns and from the
    service.** `mentions` are the labelled spans the text-analysis service found
    in `Article.text`, asked for before this runs; `elements.element_table` turns
    them into the item's names and places and drops the figures they show were
    never figures. A caller with none - the service was down, or this is a replay
    with no service - gets the table the patterns alone make, and the item still
    publishes.

    **An article the call cannot hold is refused before it is sent.**
    `dag.summary_reply_budget` reserves the answer against `n_ctx` before
    assigning any room for reasoning. An article over the window still lands as
    `FailureCode.CONTEXT_EXCEEDED`.
    Admitting it would cost the picture rather than the item: `--no-context-shift`
    means the decode stops at the wall on an ordinary HTTP 200,
    `recovered_completion` salvages the summary, and the item publishes with
    `window_exhausted` recorded where the picture would have been. Refusing it up
    front is still the better answer, because the whole decode is paid for before
    that reason can be written. An item that only fits without the chart
    instructions is asked for the summary alone.

    **The reply is read in order.** A closed summary survives a cut in the plan.
    A closed visual can also survive a cut in the optional explanation. A reply
    this build cannot read costs the item as `bad_shape`, and one the budget cut
    inside the summary as `output_truncated`.

    **No call is made for the names.** The first of the two calls this stage used
    to make read the article only to find them, and the service finds them in
    seconds and with exact offsets, so the model reads the article once.
    """
    if settings.app.visuals.downgrade_enabled and published_marks is None:
        raise ValueError("enabled visual downgrade requires the shard's published mark population")
    endpoint = endpoint or resolve_endpoint(settings.app.model_server.base_url)
    trace = tracer if tracer is not None else silent_tracer()
    kept = recorder if recorder is not None else _silent_recorder()
    model = settings.models.summarizer
    model_id = model.id
    timeout = request_timeout_seconds(model)
    markers = derive_turn_markers(endpoint, entry=model, timeout=timeout)
    generated_at = assemble.utc_now()
    stamp = {
        "model_id": model_id,
        "decided_at": generated_at,
        "version": VisualDecision.schema_version(),
    }

    def failed(no_reply: FailureCode) -> _ItemResult:
        """The item, lost before a reply came back, and so carrying no cost."""
        return _ItemResult(
            summarize.to_summary(
                article,
                None,
                model_id=model_id,
                generated_at=generated_at,
                no_reply=no_reply,
            ),
            None,
        )

    with trace.span(telemetry.SpanName.SUMMARIZE) as stage_span:
        stage_span.set(telemetry.AttrKey.MODEL_ID, model_id)
        with trace.span(telemetry.SpanName.RENDER_PROMPT) as span:
            # A table that cannot re-slice its own output raises here rather
            # than degrading, which is `elements.element_table`'s own ruling:
            # at this point the text is in hand and it is the string the
            # excerpts came from, so a mismatch is this process's arithmetic
            # being wrong on every article that took the same path, not this
            # item being odd.
            table = elements.element_table(
                article, config=settings.app.elements, mentions=mentions
            )
            visuals = settings.app.visuals
            budget = dag.summary_reply_budget(
                article.token_count,
                server=model.server,
                sampling=model.sampling,
                thinking_close=markers.thinking_close,
            )
            if budget is None:
                LOG.warning(
                    "the call would not fit the window id=%s tokens=%s",
                    article.item_id,
                    article.token_count,
                )
                return failed(FailureCode.CONTEXT_EXCEEDED)
            request, rendered = calls.build_digest_summary_request(
                article.title or "(untitled)",
                article.text or "",
                settings=settings,
                markers=markers,
                budget=budget,
            )
            digest = text_digest(rendered)
            span.set(telemetry.AttrKey.PROMPT_DIGEST, digest)
            span.set(telemetry.AttrKey.PROMPT_CHARS, len(rendered))
        kept.calling(CALL_SLOT)
        # Turn 1 writes the summary and editorial classification with no evidence IDs in context.
        asked_at = time.monotonic()
        reply, no_reply = _ask_the_model(
            request,
            article,
            model_id=model_id,
            endpoint=endpoint,
            # Thinking and answering used to get one configured timeout each.
            timeout=timeout * 2 if markers.thinks else timeout,
            prompt_digest=digest,
            run_id=run_id,
            trace=trace,
            markers=markers,
        )
        summary_ms = int((time.monotonic() - asked_at) * 1000)
        if reply is None:
            _kept_call(
                kept,
                date,
                article,
                call=CALL_SLOT,
                kind=CallKind.SUMMARIZE,
                prompt=rendered,
                reply=None,
                capture_root=capture_root,
            )
            return failed(no_reply)
        if observe_call is not None:
            observe_call(_cost(CallKind.SUMMARIZE, reply))
        kept.note(
            **_call_cells(CALL_SLOT, CallKind.SUMMARIZE, reply, wall_ms=summary_ms),
            **_item_cells(reply),
        )
        _kept_call(
            kept,
            date,
            article,
            call=CALL_SLOT,
            kind=CallKind.SUMMARIZE,
            prompt=rendered,
            reply=reply,
            capture_root=capture_root,
        )

        with trace.span(telemetry.SpanName.PARSE_REPLY) as span:
            kept.note(recovered=False)
            classified: editorial.EditorialClassification | None = None
            summary_reply = reply
            classification_error: Exception | None = None
            if not reply.hit_the_budget and (model.thinks or not reply.reasoned):
                try:
                    turn = calls.split_turn1_classification(
                        reply,
                        taxonomy=settings.taxonomy,
                    )
                    summary_reply, classified, removed_metadata = turn
                    if classified is None:
                        if editorial.has_classification_vocabulary(settings.taxonomy):
                            LOG.warning("summary classification missing id=%s", article.item_id)
                    elif classified.article_kind is None:
                        LOG.warning("summary article kind unavailable id=%s", article.item_id)
                    if removed_metadata:
                        LOG.info(
                            "removed duplicated classification from summary id=%s", article.item_id
                        )
                except ValueError as error:
                    classification_error = error
            if classification_error is not None:
                err_name = type(classification_error).__name__
                base_summary = summarize._failed(
                    article,
                    model_id=model_id,
                    detail=(
                        str(classification_error)
                        if isinstance(classification_error, editorial.ClassificationProseError)
                        else f"the reply did not hold its shape: {err_name}"
                    ),
                    generated_at=generated_at,
                    completion=reply,
                    failure_code=FailureCode.BAD_SHAPE,
                )
            else:
                base_summary = _with_classification(
                    summarize.to_summary(
                        article,
                        summary_reply,
                        model_id=model_id,
                        generated_at=generated_at,
                        no_reply=no_reply,
                        thinking=model.thinks,
                        min_summary_chars=settings.app.summarize.min_summary_chars,
                    ),
                    classified,
                )
            summary = _recorded_calls(base_summary, reply)
            if classified is not None and summary.status is SummaryStatus.OK:
                kept.note(
                    **editorial.item_health_cells(
                        article_kind=summary.article_kind,
                        sentiment=summary.sentiment,
                        stance_gate_open=summary.stance_gate_open,
                        stances=summary.stances,
                        raw_stances=summary.raw_stances,
                    )
                )
            telemetry.summary_attributes(span, summary)
        telemetry.summary_attributes(stage_span, summary)

    if summary.status is not SummaryStatus.OK:
        kept.note(run_visual_decision=False)
        return _ItemResult(summary, None, reply)

    with trace.span(telemetry.SpanName.VISUAL_PLANNER) as span:
        started = time.monotonic()
        candidates = chart_candidates(table, article.text or "", sentences, visuals=visuals)
        forms = evidence_forms(chart_forms(table, visuals=visuals), candidates)
        visual_turn_text = (
            calls.visual_user_turn(
                forms,
                candidates,
                prompt_files=settings.app.prompt_files,
                config_dir=settings.config_dir,
            )
            if forms else ""
        )
        visual_bytes = len(reply.content.encode("utf-8")) + len(visual_turn_text.encode("utf-8"))
        actual_fits = (
            reply.prompt_tokens <= 0
            or reply.prompt_tokens
            + reply.completion_tokens
            + len(visual_turn_text.encode("utf-8"))
            + response_limit(model.sampling)
            <= window(model.server)
        )
        if forms and (
            not dag.fits_the_window(
                article, model.server, addendum_bytes=visual_bytes, sampling=model.sampling
            )
            or not actual_fits
        ):
            LOG.warning(
                "the chart instructions would not fit the window with their readings "
                "id=%s tokens=%s chart_bytes=%s",
                article.item_id,
                article.token_count,
                visual_bytes,
            )
            forms = ()
        kept.note(run_visual_decision=bool(forms))
        if not forms:
            decision = visual_planner.suppressed_by_the_gate(summary, **stamp)
        else:
            visual_request = calls.build_visual_plan_request(
                request["messages"],
                reply.content,
                forms,
                model_id=model_id,
                server=model.server,
                sampling=model.sampling,
                markers=markers,
                candidates=candidates,
                prompt_files=settings.app.prompt_files,
                config_dir=settings.config_dir,
            )
            visual_messages = visual_request["messages"]
            visual_rendered = (
                markers.conversation(
                    system=visual_messages[0]["content"],
                    user=visual_messages[1]["content"],
                )
                + markers.turn("assistant", visual_messages[-2]["content"])
                + markers.turn("user", visual_messages[-1]["content"])
                + markers.opening()
            )
            visual_digest = text_digest(visual_rendered)
            kept.calling(VISUAL_CALL_SLOT)
            visual_asked_at = time.monotonic()
            visual_reply, visual_no_reply = _ask_the_model(
                visual_request,
                article,
                model_id=model_id,
                endpoint=endpoint,
                timeout=timeout,
                prompt_digest=visual_digest,
                run_id=run_id,
                trace=trace,
                markers=markers,
            )
            visual_ms = int((time.monotonic() - visual_asked_at) * 1000)
            if visual_reply is not None and observe_call is not None:
                observe_call(_cost(CallKind.VISUAL_PLAN, visual_reply))
            _kept_call(
                kept,
                date,
                article,
                call=VISUAL_CALL_SLOT,
                kind=CallKind.VISUAL_PLAN,
                prompt=visual_rendered,
                reply=visual_reply,
                capture_root=capture_root,
            )
            if visual_reply is None:
                decision = visual_planner.not_drawable_here(
                    summary,
                    why=f"visual planning call failed: {visual_no_reply.value}",
                    **stamp,
                )
            else:
                kept.note(
                    **_call_cells(
                        VISUAL_CALL_SLOT, CallKind.VISUAL_PLAN, visual_reply, wall_ms=visual_ms
                    ),
                    visual_plan_ms=visual_ms,
                    visual_plan_ms_is_estimate=False,
                    visual_plan_tokens_written=visual_reply.completion_tokens,
                )
                summary = _recorded_calls(summary, reply, visual_reply)
                decision = _decide_the_visual(
                    summary,
                    visual_reply,
                    table,
                    forms=forms,
                    candidates=candidates,
                    text=article.text or "",
                    settings=settings,
                    date=date,
                    stamp=stamp,
                    run_id=run_id,
                    recorder=kept,
                    render_root=render_root,
                    published_marks=published_marks,
                )
        decision = decision.model_copy(
            update={"decision_ms": int((time.monotonic() - started) * 1000)}
        )
        span.set(telemetry.AttrKey.MODEL_ASKED, decision.asked_the_model)
        span.set(telemetry.AttrKey.DRAFTED_CHART, decision.drafted_chart)
        span.set(telemetry.AttrKey.VISUAL_KIND, decision.kind.value)
        span.set(telemetry.AttrKey.VISUAL_STATE, decision.visual_state.value)
    return _ItemResult(summary, decision, reply)


def _cut_visual(
    summary: Summary, completion: Completion, settings: config.Settings, stamp: Mapping[str, str],
) -> VisualDecision:
    """Distinguish a context-window stop from the model's response budget."""
    n_ctx = window(settings.models.summarizer.server)
    asked_for = response_limit(settings.models.summarizer.sampling)
    if completion.prompt_tokens + asked_for > n_ctx:
        LOG.warning(
            "the window stopped the plan id=%s prompt=%s budget=%s n_ctx=%s",
            summary.item_id,
            completion.prompt_tokens,
            asked_for,
            n_ctx,
        )
        return visual_planner.plan_lost_to_the_window(summary, **stamp)
    return visual_planner.plan_lost_to_the_budget(summary, **stamp)


def _decide_the_visual(
    summary: Summary,
    completion: Completion,
    table: ElementTable,
    *,
    forms: tuple[VisualType, ...],
    candidates: Sequence[ChartCandidate],
    text: str,
    settings: config.Settings,
    date: str,
    stamp: Mapping[str, str],
    run_id: str | None,
    recorder: ItemRecorder | None = None,
    render_root: Path | None = None,
    published_marks: Mapping[VisualType, Sequence[int]] | None = None,
) -> VisualDecision:
    """Settle a chart proposal or decline without treating the reason as evidence."""
    if not forms:
        return visual_planner.suppressed_by_the_gate(summary, **stamp)
    model_reason = None
    try:
        draft: calls.VisualPlanDraft | calls.SummarizeAndPlanDraft | None
        if completion.hit_the_budget:
            draft = (
                calls.recover_visual_plan_before_reason_cut(completion.content)
                or calls.recover_visual_before_reason_cut(completion.content)
            )
        elif calls.summary_object(completion.content) is not None:
            draft = calls.parse_summarize_and_plan(completion.content)
        else:
            draft = calls.parse_visual_plan(completion.content)
        if draft is None:
            return _cut_visual(summary, completion, settings, stamp)
        model_reason = draft.model_reason
        if draft.visual is None:
            return visual_planner.declined_by_the_model(summary, **stamp).model_copy(
                update={"model_reason": model_reason}
            )
        plan = prepare_chart_plan(draft.visual, forms, text, table, candidates)
    except (ValidationError, ValueError, json.JSONDecodeError) as error:
        if completion.hit_the_budget:
            return _cut_visual(summary, completion, settings, stamp)
        shape = _shape_cells(error)
        LOG.warning(
            "the plan half did not hold its shape id=%s reason=%s detail=%s",
            summary.item_id,
            type(error).__name__,
            shape["detail"],
        )
        if recorder is not None:
            recorder.note(
                failed_field=shape["failed_field"], failed_rule=shape["failed_rule"]
            )
        return visual_planner.not_drawable_here(
            summary,
            why=f"the plan half did not hold its shape: {shape['detail']}",
            **stamp,
        ).model_copy(update={"model_reason": model_reason})
    return _drawn(
        summary, plan, table, settings=settings, date=date, stamp=stamp,
        run_id=run_id, render_root=render_root, published_marks=published_marks,
    ).model_copy(update={"model_reason": model_reason})

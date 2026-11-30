"""What did the model say about this pair, read twice, and how sure was it?

One pair, two readings. The second is the first with the two summaries swapped, and
a pair whose answer changes when the arguments change has said nothing about the
two stories - it has said something about where they sat on the page. So `usable`
means the two readings agree, and a disagreement is never retried: a third
reading with no rule for breaking the tie is a coin toss wearing a number.

**There is no prose path here, on purpose.** The grammar is the control, and a
reply that did not come out of it never becomes a verdict. A parser that could
read `I think these are the same story` back into a YES would restore the whole
class of failure the grammar was put there to remove, and it would restore it on
exactly the days something had already gone wrong with the decoder.

**A reply the grammar cannot have written is written down rather than thrown.**
The reading keeps its clock, its tokens and its window, and carries a null
verdict with the grammar flag false. A shard that died on the first such reply
left every pair after it absent, and absence on this ledger already means "never
drawn" - so the one thing an operator most needs to tell apart, a decoder that
came loose from a day nothing judged, was the one thing the record could not say.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from math import exp
from typing import Any, Final
from urllib.error import URLError

from idhazh import config
from idhazh.contracts.base import DateStamp, fit_field
from idhazh.contracts.knobs.models import ModelEntry
from idhazh.contracts.story_similarity_pair_verdict import (
    BOUNDED_JUDGE_POLICY_VERSION,
    JUDGE_POLICY_VERSION,
    ReadingRefusalReason,
    SameStoryVerdict,
    StorySimilarityPairVerdict,
)
from idhazh.llm.server import (
    Completion,
    TokenChoice,
    TurnMarkers,
    answer_span,
    grammar_completion_payload,
    one_reply,
    render_prompt,
    thinking_span,
)
from idhazh.similarity import bounded_thinking, prompt

LOG: Final = logging.getLogger("idhazh")

#: The one seam between a verdict and a socket. A judge hands over a request body
#: and is handed back a reply; it holds no address, so no part of a model's
#: output can become one (Guardrail #11).
Client = Callable[[dict[str, Any]], Completion]


class GrammarNotAppliedError(RuntimeError):
    """The reply did not come out of the grammar, so it is not a verdict.

    Raised by the two checks that read a reply and caught by `read_once`, which
    records the refusal on the reading. Loud on the row rather than loud in the
    process: a constrained decode that quietly stopped being constrained writes
    rows that look exactly like good ones, and every count downstream is then a
    mixture of two measurements with nothing on the row to separate them.
    """

    def __init__(
        self, message: str, reason: ReadingRefusalReason = ReadingRefusalReason.INVALID_LITERAL
    ) -> None:
        super().__init__(message)
        self.reason = reason


@dataclass(frozen=True, slots=True)
class Reading:
    """One call, one order, one verdict - or the record of why there is none."""

    #: Null where the reply did not come out of the grammar. A reading that read
    #: nothing still cost a call and still has a window worth keeping, so the
    #: failure is a value here rather than a missing row.
    verdict: SameStoryVerdict | None
    first_token_margin: float | None
    decode_seconds: float
    prompt_tokens: int
    #: What the model wrote back, as the server counted it, including reasoning.
    #: `one_reply` sums the two requests of a historical split reading.
    completion_tokens: int
    #: Whether THIS call opened inside the grammar. Both checks have to pass: the
    #: word that arrived has to be one the grammar admits, and actual emitted
    #: prefixes must identify that word.
    grammar_applied: bool = True
    #: The decoder's own alternatives at the answer's opening, already fitted to
    #: the column that holds them. Empty where the server reported none.
    first_token_window: str = ""
    #: How many reasoning spans ran in front of the answer - 0 cold, 1 under a
    #: thinking envelope, whether the span has a request of its own or not.
    thinking_spans: int = 0
    #: Split-mode thought, held for the duration of this call. Bounded thought
    #: is never carried out of the decoder as a reading (Guardrail #11).
    thinking: str = ""
    refusal_reason: ReadingRefusalReason | None = None
    usage_reported: bool = False
    policy_version: DateStamp = JUDGE_POLICY_VERSION


@dataclass(frozen=True, slots=True)
class Judged:
    """Both readings of one pair, whether they agree, and what they cost.

    The cost figures are the pair's own. Nothing here is a budget, a bound or a
    knob: a venue that sets a timeout sets it as policy, and a judge reporting
    what it spent is not the same statement as a judge being told what it may.
    """

    verdict: SameStoryVerdict | None
    verdict_swapped: SameStoryVerdict | None
    usable: bool
    first_token_margin: float | None
    #: The swapped call's own margin, beside the file-order one above. A pair keeps both
    #: readings' confidence, and a reading outside the grammar keeps whatever window it had.
    first_token_margin_swapped: float | None
    #: Wall clock for every call this pair made.
    decode_seconds: float
    #: The longest single request, not the longest reading.
    decode_seconds_max: float
    #: Sent prompt tokens from every request.
    prompt_tokens: int
    #: The file-order call's prompt alone. For one pair it is the same on every runner and every
    #: night until the prompt, the chat template or the tokenizer moves, which the sum cannot
    #: show once the swapped call's prompt changes with it.
    prompt_tokens_file_order: int
    completion_tokens: int
    #: How many calls this pair actually made, counted at the seam. Never twice
    #: the pairs: that arithmetic reports a thinking judge at half what it spent.
    calls: int
    #: Whether BOTH readings opened inside the grammar. One that did not makes
    #: this false, because the grain of the row it lands on is a pair.
    grammar_applied: bool
    #: The file-order reading's window, because a pair has two readings and the
    #: column that holds this one has to say which.
    first_token_window: str
    #: The file-order reading's reasoning-span count, for the same reason.
    thinking_spans: int
    usage_reported: bool


def verdict_of(text: str) -> SameStoryVerdict:
    """The three words, exact match, and one leading space spent on the way.

    The space is spent because the grammar admits it: `root ::= " "? (...)`. It
    is the only thing spent. A `.strip()` here would accept a reply with a
    newline and two spaces around it, which is a reply no grammar of three
    literals can produce - so accepting it would be accepting evidence that the
    grammar was not applied.
    """
    word = text[1:] if text.startswith(" ") else text
    try:
        return SameStoryVerdict(word)
    except ValueError:
        raise GrammarNotAppliedError(
            f"the judge answered {text!r}, and the grammar admits only "
            f"{', '.join(verdict.value for verdict in SameStoryVerdict)}. The decode was "
            "not constrained, so nothing this shard wrote can be read as a verdict"
        ) from None


def margin_of(choices: Sequence[TokenChoice]) -> float | None:
    """The gap between the two likeliest VERDICTS, over the mass the grammar admits.

    Three steps, and each one answers a way the raw top-two gap was wrong.

    **Bucketed by prefix.** A window holds tokens, and a token is the opening of
    a legal reply rather than a legal reply. `NO` and ` NO` are one verdict said
    twice, and a rule that subtracts them reports a near-zero gap on a reply the
    model was certain about. Each token is summed into the verdict its stripped
    text opens.

    **Unattributable tokens are dropped.** A lone space and a lone empty token
    are prefixes of every legal reply, so neither says which verdict the model
    was reaching for. Counting one into all three adds the same mass three times
    and moves no gap it should move.

    **Renormalised over what is left.** The window is the model's own
    distribution and not the grammar's - measured, 18 of 25 returned tokens were
    illegal here and they carry mass of their own
    (`docs/reference/benchmarks/what-the-margin-rule-changes.md`). Dividing by
    the legal mass is what turns the number into a gap between the answers the
    caller allowed rather than a gap inside the whole vocabulary.

    None where fewer than two verdicts got any mass at all - a window that named
    one verdict, a window of nothing but illegal tokens, and a server that was
    never asked for alternatives all land here. A 1.0 would read as the model
    agreeing completely with the grammar, which is the opposite of what a window
    that could not say means, and a 0.0 would read as the one thing this column
    exists to catch.
    """
    mass = dict.fromkeys(SameStoryVerdict, 0.0)
    for choice in choices:
        opened = prompt.verdicts_opened_by(choice.token)
        if len(opened) != 1:
            continue
        mass[next(iter(opened))] += exp(choice.logprob)
    legal = sum(mass.values())
    ranked = sorted((share for share in mass.values() if share > 0.0), reverse=True)
    if len(ranked) < 2:
        return None
    return max(0.0, min(1.0, (ranked[0] - ranked[1]) / legal))


def first_token_window(choices: Sequence[TokenChoice]) -> str:
    """The decoder's own alternatives at the answer's opening, as one cell.

    Each entry is the token's text and its log probability, in the order the
    server returned them, so `margin_of` can be re-run over a row written months
    ago: that rule buckets a token by the text it opens and weighs it by the
    exponential of its log probability, and a window carrying either half alone
    could not be replayed through it.

    **The log probability is stored as the server reported it.** Exponentiating
    here would throw away the precision the margin is computed at: a token at
    -9.5 is 0.000075, which rounds to nothing at any width this column can hold,
    while the log probability rounds to itself.

    Empty where the server reported no alternatives, which is the same silence
    `first_token_margin` answers null for.

    The token text is model-written, so it is fitted to the column's own
    character class and length and lands as a quoted CSV value - never a key,
    never a name, never a path (Guardrail #11). A window long enough to be cut by
    that fit stops being readable as JSON and stays readable as evidence, which
    is the better of the two losses.
    """
    if not choices:
        return ""
    window = [[choice.token, round(choice.logprob, 6)] for choice in choices]
    return fit_field(
        json.dumps(window, ensure_ascii=True, separators=(",", ":")),
        model=StorySimilarityPairVerdict,
        field="first_token_probabilities",
        absent="[]",
    )


def entry_of(settings: config.Settings) -> ModelEntry:
    """Use the served entry from the judge's explicitly loaded preset."""
    if settings.explicit_models_file is None:
        raise ValueError("content-similarity-judge requires an explicit model preset")
    return settings.models.summarizer


@dataclass(frozen=True, slots=True)
class Decode:
    """A single source for the request, its lineage and its replay."""

    entry: ModelEntry
    sampling: Mapping[str, Any]
    bounded: bounded_thinking.Envelope | None

    @property
    def grammar(self) -> str:
        return prompt.grammar() if self.bounded is None else self.bounded.grammar

    @property
    def policy_version(self) -> DateStamp:
        return JUDGE_POLICY_VERSION if self.bounded is None else BOUNDED_JUDGE_POLICY_VERSION

    def request(self, *, system: str, user: str, markers: TurnMarkers) -> dict[str, Any]:
        if self.bounded is not None:
            self.bounded.require_thinking_opening(markers)
            return self.bounded.request(
                rendered=render_prompt(system=system, user=user, markers=markers),
                entry=self.entry,
                sampling=self.sampling,
            )
        return grammar_completion_payload(
            model_id=self.entry.id,
            system=system,
            user=user,
            grammar=self.grammar,
            server=self.entry.server,
            sampling=self.sampling,
            markers=markers,
            max_answer_tokens=prompt.REPLY_TOKENS,
            first_token_alternatives=len(prompt.first_token_prefixes()),
        )


def decode_of(settings: config.Settings) -> Decode:
    """Take the judge temperature and grammar from the same declared policy as the request."""
    from idhazh.content_similarity_judge import settings as judge_settings

    tuning = judge_settings.load(settings.config_dir)
    entry = entry_of(settings)
    bounded = None
    if tuning.bounded_thinking is not None and judge_settings.uses_configured_model(settings):
        bounded = bounded_thinking.Envelope.from_entry(tuning.bounded_thinking, entry)
    return Decode(entry, entry.sampling | {"temperature": tuning.judge_temperature}, bounded)


def decode_settings(settings: config.Settings) -> Mapping[str, Any]:
    """The sampler one judging call decodes under, decided in one place.

    **The temperature is the judging knob's, not the entry's.** The entry pins
    what suits writing a summary; this decode is the one whose answer is compared
    against itself with the two summaries swapped, and that comparison only reads
    position bias while the sampler is adding nothing of its own. `top_p` and
    `seed` still come off the entry, because neither decides anything at
    temperature 0.

    The request body and the stamp both read it here. A stamp that read config
    instead would agree with config and disagree with what went out, which is the
    one case worth seeing.
    """
    return decode_of(settings).sampling


def decode_body(
    settings: config.Settings, *, system: str, user: str, markers: TurnMarkers
) -> dict[str, Any]:
    """The request body one judging call posts, built once and read two ways.

    The decode runs it and a test asserts on it. What the stamp reads is
    `decode_settings`, one level up, so neither can drift from what goes out.

    The alternatives window is sized to what the grammar admits at the answer's
    opening - every non-empty prefix of a legal reply - rather than to the three
    verdict words. Sized to the words it holds one verdict spelled two ways and
    nothing else, and `margin_of` then has one verdict to rank and answers null.
    Measured on 2026-09-21: at the old width every reply returned exactly that.
    """
    return decode_of(settings).request(system=system, user=user, markers=markers)


@dataclass(frozen=True, slots=True)
class Decision:
    verdict: SameStoryVerdict | None
    reason: ReadingRefusalReason | None
    choices: tuple[TokenChoice, ...]


def decision_of(reply: Completion, *, decode: Decode) -> Decision:
    """Interpret live and replayed selected emission with the same closed rules."""
    choices = reply.first_token_choices if decode.bounded is None else ()
    try:
        if decode.bounded is not None:
            word, window = decode.bounded.verdict_reply(reply.raw_response)
            return Decision(verdict_of(word), None, window)
        verdict = verdict_of(reply.content)
        _the_emission_opened_the_word_that_came_back(reply, verdict)
        return Decision(verdict, None, choices)
    except (GrammarNotAppliedError, bounded_thinking.EvidenceRefusedError) as refused:
        return Decision(None, refused.reason, choices)


def read_once(
    left_summary: str,
    right_summary: str,
    *,
    client: Client,
    settings: config.Settings,
    markers: TurnMarkers,
) -> Reading:
    """One order's constrained verdict, or a refusal with its actual costs.

    **It takes the two summaries and nothing else.** A summary is all the judge ever
    reads of a story, so a pair that has no published item behind it - one of the
    known-answer pairs, whose text lives in config - goes through this same function
    and builds the same request, rather than through a second path that could drift.

    The model is the served entry of this judge's explicitly selected preset.

    A bounded reading uses one request, with no route back to the historical
    split policy. A cold reading has no reasoning span.

    **A reply the grammar cannot have written comes back as a null verdict**,
    with `grammar_applied` false and everything else the call really cost. The
    reason is logged here because this is the only place that still holds it: the
    row records THAT the decode came loose, and an operator asking WHICH of the
    two checks caught it reads the run's own log.
    """
    decode = decode_of(settings)
    entry = decode.entry
    answer = decode.request(
        system=prompt.system_turn(
            prompt_files=settings.app.prompt_files, config_dir=settings.config_dir
        ),
        user=prompt.render_user_turn(left_summary, right_summary),
        markers=markers,
    )
    started = time.perf_counter()
    if decode.bounded is not None:
        reply = client(answer)
        thinking, spans = "", 1
    elif entry.thinks:
        thought = client(
            thinking_span(
                answer,
                markers=markers,
                temperature=entry.sampling.get("temperature"),
            )
        )
        reply = one_reply(
            thought=thought,
            answer=client(
                answer_span(answer, thought=thought.content, markers=markers)
            ),
        )
        thinking, spans = thought.content, 1
    else:
        reply = client(answer)
        thinking, spans = "", 0
    elapsed = time.perf_counter() - started
    decision = decision_of(reply, decode=decode)
    if decision.reason is not None:
        LOG.warning("judge reading refused reason=%s", decision.reason.value)
    return Reading(
        verdict=decision.verdict,
        first_token_margin=margin_of(decision.choices),
        decode_seconds=elapsed,
        prompt_tokens=reply.prompt_tokens,
        completion_tokens=reply.completion_tokens,
        grammar_applied=decision.verdict is not None,
        first_token_window=first_token_window(decision.choices),
        thinking_spans=spans,
        thinking=thinking,
        refusal_reason=decision.reason,
        usage_reported=reply.usage_reported,
        policy_version=decode.policy_version,
    )


@dataclass(slots=True)
class _Meter:
    """What one pair's calls cost, counted and timed where the calls are made."""

    calls: int = 0
    longest: float = 0.0
    seconds: float = 0.0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    usage_reported: bool = True

    def record_seconds(self, seconds: float) -> None:
        self.seconds += seconds
        self.longest = max(self.longest, seconds)


class PairTimeoutError(TimeoutError):
    """A pair without both readings, carrying the cost already incurred."""

    def __init__(self, meter: _Meter) -> None:
        super().__init__("a pair's inference request timed out")
        self.calls = meter.calls
        self.prompt_tokens = meter.prompt_tokens
        self.completion_tokens = meter.completion_tokens
        self.decode_seconds = meter.seconds
        self.decode_seconds_max = meter.longest


def _metered(client: Client, meter: _Meter) -> Client:
    """The same client, with every call through it counted and timed.

    Counted here rather than derived from the pair count, because historical
    split readings use an extra call. A call that raises is still counted.

    Timed here rather than around the reading for the same reason. The longest
    single call is what a venue sizing its own timeout needs; the longest reading
    would hide a reasoning span and an answer behind one number.
    """

    def call(body: dict[str, Any]) -> Completion:
        meter.calls += 1
        started = time.perf_counter()
        try:
            reply = client(body)
        except (TimeoutError, URLError) as error:
            if isinstance(error, URLError) and not isinstance(error.reason, TimeoutError):
                raise
            meter.record_seconds(time.perf_counter() - started)
            raise PairTimeoutError(meter) from error
        meter.record_seconds(time.perf_counter() - started)
        meter.prompt_tokens += reply.prompt_tokens
        meter.completion_tokens += reply.completion_tokens
        meter.usage_reported &= reply.usage_reported
        return reply

    return call


def judge_pair(
    left_summary: str,
    right_summary: str,
    *,
    client: Client,
    settings: config.Settings,
    markers: TurnMarkers,
) -> Judged:
    """Both orders, one comparison, no tie-break.

    File order first, so the margin, the window and the reasoning-span count on
    the row are always taken from the same call. A margin read off whichever call
    happened to answer second would be two different measurements sharing one
    column.

    **A grammar refusal does not stop the second reading.** The first still counts
    as a reading, and skipping the second would leave `decode_seconds` - written
    on the row as both calls - silently holding one.

    **A null verdict agrees with nothing, including another null.** Two readings
    that both came back outside the grammar say the decoder came loose twice, and
    reading that as agreement would mark the pair usable and count a verdict
    nobody gave.
    """
    meter = _Meter()
    metered = _metered(client, meter)
    forward = read_once(
        left_summary, right_summary, client=metered, settings=settings, markers=markers
    )
    swapped = read_once(
        right_summary, left_summary, client=metered, settings=settings, markers=markers
    )
    if not meter.usage_reported:
        LOG.warning("Judge model did not report complete token usage for a completed pair")
    return Judged(
        verdict=forward.verdict,
        verdict_swapped=swapped.verdict,
        usable=forward.verdict is not None and forward.verdict == swapped.verdict,
        first_token_margin=forward.first_token_margin,
        first_token_margin_swapped=swapped.first_token_margin,
        decode_seconds=forward.decode_seconds + swapped.decode_seconds,
        decode_seconds_max=meter.longest,
        prompt_tokens=meter.prompt_tokens,
        prompt_tokens_file_order=forward.prompt_tokens,
        completion_tokens=meter.completion_tokens,
        calls=meter.calls,
        grammar_applied=forward.grammar_applied and swapped.grammar_applied,
        first_token_window=forward.first_token_window,
        thinking_spans=forward.thinking_spans,
        usage_reported=meter.usage_reported,
    )


def _the_emission_opened_the_word_that_came_back(
    reply: Completion, verdict: SameStoryVerdict
) -> None:
    """Consume selected prefixes until they identify the literal answer."""
    emitted = reply.emitted_tokens
    if emitted is None:
        reason = ReadingRefusalReason.MISSING_EMISSION
        if reply.raw_response is not None:
            try:
                payload = json.loads(reply.raw_response)
            except json.JSONDecodeError:
                payload = None
            if not isinstance(payload, dict) or payload.get("completion_probabilities") is not None:
                reason = ReadingRefusalReason.INVALID_EMISSION
        raise GrammarNotAppliedError("selected emission evidence is unavailable", reason)
    if not emitted:
        raise GrammarNotAppliedError(
            "selected emission evidence is empty", ReadingRefusalReason.INVALID_EMISSION
        )
    prefix = ""
    for token in emitted:
        try:
            matches_bytes = bool(token.text) and token.bytes == tuple(token.text.encode("utf-8"))
        except UnicodeEncodeError:
            matches_bytes = False
        if not matches_bytes:
            raise GrammarNotAppliedError(
                "selected token text and bytes are invalid",
                ReadingRefusalReason.INVALID_EMISSION,
            )
        prefix += token.text
        opened = prompt.verdicts_opened_by(prefix)
        if not opened or verdict not in opened:
            raise GrammarNotAppliedError(
                "selected emission contradicts the literal answer",
                ReadingRefusalReason.MISMATCHED_EMISSION,
            )
        if len(opened) == 1:
            return
    raise GrammarNotAppliedError(
        "selected emission does not identify a verdict",
        ReadingRefusalReason.AMBIGUOUS_EMISSION,
    )

"""Do two normally completed chat readings give the same strict literal verdict?

Each order uses one chat request. The server closes reasoning before applying
the verdict grammar. A normal finish, no refusal and an exact legal literal
validate a reading; native token evidence is neither requested nor inferred.
Refusals retain their actual costs and never skip the other order.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final
from urllib.error import URLError

from idhazh import config
from idhazh.contracts.base import DateStamp
from idhazh.contracts.knobs.models import ModelEntry
from idhazh.contracts.story_similarity_pair_verdict import (
    CHAT_JUDGE_POLICY_VERSION,
    ReadingRefusalReason,
    SameStoryVerdict,
)
from idhazh.llm.server import (
    Completion,
    TurnMarkers,
)
from idhazh.similarity import bounded_thinking, prompt

LOG: Final = logging.getLogger("idhazh")

#: The one seam between a verdict and a socket. A judge hands over a request body
#: and is handed back a reply; it holds no address, so no part of a model's
#: output can become one (Guardrail #11).
Client = Callable[[dict[str, Any]], Completion]


class GrammarNotAppliedError(RuntimeError):
    """The response is not a literal admitted by the requested grammar."""

    def __init__(
        self, message: str, reason: ReadingRefusalReason = ReadingRefusalReason.INVALID_LITERAL
    ) -> None:
        super().__init__(message)
        self.reason = reason


@dataclass(frozen=True, slots=True)
class Reading:
    """One call, one order, one verdict - or the record of why there is none."""

    #: A refused reading still reports the cost of the completed call.
    verdict: SameStoryVerdict | None
    first_token_margin: float | None
    decode_seconds: float
    prompt_tokens: int
    #: What the model wrote back, as the server counted it, including reasoning.
    completion_tokens: int
    #: Historical column name: under chat policy this means validated literal
    #: plus normal finish and no refusal, not selected-token proof.
    grammar_applied: bool = True
    #: Historical native diagnostics; chat readings leave them absent.
    first_token_window: str = ""
    #: How many reasoning spans ran in front of the answer - 0 cold, 1 under a
    #: thinking envelope, whether the span has a request of its own or not.
    thinking_spans: int = 0
    #: Historical split thought; chat reasoning is never propagated here.
    thinking: str = ""
    refusal_reason: ReadingRefusalReason | None = None
    usage_reported: bool = False
    policy_version: DateStamp = CHAT_JUDGE_POLICY_VERSION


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
        return prompt.grammar()

    @property
    def policy_version(self) -> DateStamp:
        return CHAT_JUDGE_POLICY_VERSION

    def request(self, *, system: str, user: str, markers: TurnMarkers) -> dict[str, Any]:
        if self.bounded is not None:
            return self.bounded.request(
                system=system, user=user, entry=self.entry, sampling=self.sampling,
            )
        return bounded_thinking.chat_request(
            system=system, user=user, entry=self.entry, sampling=self.sampling,
        )


def decode_of(settings: config.Settings) -> Decode:
    """Read the chat judge's temperature and reasoning budget from its configuration."""
    from idhazh.content_similarity_judge import settings as judge_settings

    tuning = judge_settings.load(settings.config_dir)
    entry = entry_of(settings)
    bounded = None
    if tuning.bounded_thinking is not None:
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
    """Build the exact chat request used by production and replay."""
    return decode_of(settings).request(system=system, user=user, markers=markers)


@dataclass(frozen=True, slots=True)
class Decision:
    verdict: SameStoryVerdict | None
    reason: ReadingRefusalReason | None


def decision_of(reply: Completion, *, decode: Decode) -> Decision:
    """Validate live and replayed chat literals without native-token diagnostics."""
    try:
        if reply.finish_reason != "stop":
            return Decision(None, ReadingRefusalReason.INVALID_FINISH)
        if reply.raw_response is not None:
            payload = json.loads(reply.raw_response)
            choices = payload.get("choices")
            if (
                not isinstance(choices, list) or len(choices) != 1
                or not isinstance(choices[0], dict)
                or not isinstance(choices[0].get("message"), dict)
                or choices[0]["message"].get("role") != "assistant"
            ):
                return Decision(None, ReadingRefusalReason.INVALID_LITERAL)
            if choices[0]["message"].get("refusal") is not None:
                return Decision(None, ReadingRefusalReason.REFUSAL)
        return Decision(verdict_of(reply.content), None)
    except GrammarNotAppliedError as refused:
        return Decision(None, refused.reason)
    except (ValueError, AttributeError, TypeError):
        return Decision(None, ReadingRefusalReason.INVALID_LITERAL)


def read_once(
    left_summary: str,
    right_summary: str,
    *,
    client: Client,
    settings: config.Settings,
    markers: TurnMarkers,
) -> Reading:
    """Read summaries in one order, retaining costs even when validation refuses."""
    decode = decode_of(settings)
    answer = decode.request(
        system=prompt.system_turn(
            prompt_files=settings.app.prompt_files, config_dir=settings.config_dir
        ),
        user=prompt.render_user_turn(left_summary, right_summary),
        markers=markers,
    )
    started = time.perf_counter()
    reply = client(answer)
    thinking, spans = "", int(decode.entry.thinks)
    elapsed = time.perf_counter() - started
    decision = decision_of(reply, decode=decode)
    if decision.reason is not None:
        LOG.warning("judge reading refused reason=%s", decision.reason.value)
    return Reading(
        verdict=decision.verdict,
        first_token_margin=None,
        decode_seconds=elapsed,
        prompt_tokens=reply.prompt_tokens,
        completion_tokens=reply.completion_tokens,
        grammar_applied=decision.verdict is not None,
        first_token_window="",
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

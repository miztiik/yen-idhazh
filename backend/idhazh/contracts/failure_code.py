"""Which stable code names why an item stopped? The collect config takes this vocabulary."""

from __future__ import annotations

from enum import StrEnum


class FailureCode(StrEnum):
    """Stable failure vocabulary for item-health rows.

    **Membership is one member per knob an operator turns, not one per gate.**
    Four HTTP members answer to one fetch, because the fix for a 404 is not the
    fix for a rate limit. `output_truncated` and `labels_truncated` are the two
    output budgets, derived from two different grammars, for the same reason.
    """

    NOT_ATTEMPTED = "not_attempted"
    ROBOTS_DENIED = "robots_denied"
    ROBOTS_UNREACHABLE = "robots_unreachable"
    BLOCKED_ADDRESS = "blocked_address"
    HTTP_CLIENT_ERROR = "http_client_error"
    HTTP_RATE_LIMITED = "http_rate_limited"
    HTTP_SERVER_ERROR = "http_server_error"
    NETWORK_ERROR = "network_error"
    NO_TEXT = "no_text"
    #: Historical extraction refusal for an absent source headline. Kept so old
    #: failures remain readable; new extractions let the summarizer name the body.
    NO_TITLE = "no_title"
    TOO_SHORT = "too_short"
    NOT_PROSE = "not_prose"
    BOILERPLATE = "boilerplate"
    #: The extractor returned several of the publisher's articles rather than the
    #: one we asked for - its front page, usually. The text is real prose and it
    #: is the wrong prose, and there is several times too much of it. Separate
    #: from `not_prose`, which a contaminated page also often trips: that one
    #: sends an operator to the extractor's shape rules, and this one sends them
    #: to the page's own markup, which is where the answer is. It is the only
    #: extract signal that makes an item MORE expensive downstream, so it is read
    #: first and recorded in preference to the others.
    CONTAMINATED = "contaminated"
    PAYWALLED = "paywalled"
    UNSUPPORTED_FORM = "unsupported_form"
    #: Nothing answered at the model's address - the process is gone, the port is
    #: closed, the connection was refused.
    MODEL_UNREACHABLE = "model_unreachable"
    #: The server answered, and the answer was an error it could not explain as
    #: a context overflow. A different morning from `model_unreachable`: that
    #: one sends an operator to the process and the port, this one to the
    #: request - the flags the entry declares, the grammar, the body. Gemma
    #: named the wrong speculation kind on 2026-09-15 and every item read as a
    #: network fault while the server was up and answering.
    MODEL_REFUSED = "model_refused"
    #: The server took the request and did not answer inside
    #: `request_timeout_minutes`. **Not the same finding as `model_unreachable`,
    #: and the difference is where an operator should look.** Unreachable sends
    #: them to the process; this sends them to the output budget, because a call
    #: that times out is almost always one decoding more tokens than the clock
    #: admits. The two were one code until 2026-09-15, because a socket timeout
    #: is an `OSError` and the handler caught the parent: 30 items across three
    #: days were filed as a dead server that was serving their neighbours fine.
    MODEL_TIMED_OUT = "model_timed_out"
    CONTEXT_EXCEEDED = "context_exceeded"
    OUTPUT_TRUNCATED = "output_truncated"
    #: Historical outcome only: the first call of the two-call design ran out of its
    #: own output budget, so the call that writes the summary was never sent and the
    #: item was lost whole. `output_truncated` is the summary-writing call meeting its
    #: budget, which is a different derivation over a different grammar and a
    #: different number to move.
    LABELS_TRUNCATED = "labels_truncated"
    BAD_SHAPE = "bad_shape"
    SUMMARY_TOO_SHORT = "summary_too_short"
    #: Historical outcome only; the former source-length bands are no longer used.
    LENGTH_OUT_OF_RANGE = "length_out_of_range"
    #: Historical outcome only; current summarization does not reject copied text.
    COPIED_SOURCE = "copied_source"
    LEAKED_ADDRESS = "leaked_address"
    #: The worker ran out of its own clock before this item's model work began.
    #: Distinct from `not_attempted`, which is the run's plan never reaching the
    #: item at all: this one was planned, fetched and extracted, and the shard
    #: chose not to start work it could not finish. Naming it apart is what lets
    #: an operator tell a supply problem from a throughput problem.
    SHARD_OUT_OF_TIME = "shard_out_of_time"
    UNKNOWN = "unknown"

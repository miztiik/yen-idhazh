"""What happened to one planned item on one run.

One row per planned item per run, filed in the item-health ledger
(`state/raw/item-health/`). The row is a census: successes and failures share
one ledger, because a rate needs its denominator beside its numerator.
"""

from __future__ import annotations

from collections.abc import Mapping
from enum import StrEnum
from types import MappingProxyType
from typing import Annotated, Any, ClassVar, Final, Self, get_args

from pydantic import Field, StringConstraints, model_validator

from idhazh.contracts.base import (
    LOWER_TOKEN_PATTERN,
    PRINTABLE_LINE_PATTERN,
    ChangelogEntry,
    Contract,
    DateStamp,
    ItemId,
    PipelineName,
    RunId,
    ServerJob,
    Sha256,
    Slug,
    TaskName,
    Timestamp,
    Url,
    UrlKey,
    fits_its_column,
    renamed_keys,
    without_retired_keys,
)
from idhazh.contracts.call_cost import COST_FIELDS, CallKind
from idhazh.contracts.source_form import SourceForm
from idhazh.contracts.taxonomy import SourceTier
from idhazh.contracts.visual_outcome import validate_visual_outcome
from idhazh.contracts.visual_type import VisualType

#: The two call slots, named for the calls that filled them while an item took two.
#: The second slot holds the one call an item takes now, and the first stays empty.
#: Every per-call cell is this prefix plus the quantity, so a reader that pools
#: them needs one list and not two.
CALL_SLOTS: Final = ("label", "summary")

#: What a failure detail that folded away to nothing records, and what any other
#: recorded cell that did the same records. Neither is an empty string: a cell
#: that reached the fold had something to say, and a column with `min_length=1`
#: would refuse the emptiness and take the row reporting the fault with it.
UNSPECIFIED: Final = "unspecified failure"
UNPRINTABLE: Final = "unprintable"

#: One line of printable ASCII. A newline would split the row in two on the day
#: file, and a control character would break the CSV, so the shape is the
#: control rather than a promise in a docstring. The column folds its own cell,
#: so there is no door a producer can miss: a value this class cannot hold is
#: made to fit inside validation, whoever built the row.
_ONE_LINE: Final = StringConstraints(
    min_length=1, max_length=200, pattern=PRINTABLE_LINE_PATTERN
)
OneLine = Annotated[str, _ONE_LINE, fits_its_column(_ONE_LINE, absent=UNPRINTABLE)]

#: A whole exception message, which is what a person debugging a failure
#: actually needs. Longer than a label and still one line for the same reason,
#: and folding for the same reason too - the message quotes the value that was
#: refused, so a stranger's headline arrives inside it.
_DETAIL: Final = StringConstraints(
    min_length=1, max_length=2000, pattern=PRINTABLE_LINE_PATTERN
)
ItemHealthDetail = Annotated[str, _DETAIL, fits_its_column(_DETAIL, absent=UNSPECIFIED)]

#: A lowercase token the pipeline, the runtime or the config minted - a model id,
#: a finish reason, a clock name. Never fetched prose (Guardrail #11): the
#: pattern is what makes that true rather than the comment. It is not a promise
#: that the value arrives in the class either - `llama-server` mints its own
#: finish reasons and the config spells a quantisation `Q4_K_M` - so the column
#: folds rather than hoping.
_TOKEN: Final = StringConstraints(min_length=1, max_length=64, pattern=LOWER_TOKEN_PATTERN)
Token = Annotated[str, _TOKEN, fits_its_column(_TOKEN, absent=UNPRINTABLE)]

#: The two cells that name whose machine took an item's readings, under the names
#: they carried before the ledger door. `job` and `shard` are the door's own
#: columns for the writer that filed a row, and assemble files the day's census
#: without knowing any item's machine, so one word meant two things in one file.
#: Read on both sides of the row: a CSV heading through `RETIRED_CELLS`,
#: and a payload a work shard sealed before the rename through the
#: before-validator below.
MACHINE_CELLS_RENAMED: Final[Mapping[str, str]] = MappingProxyType(
    {"job": "machine_job", "shard": "machine_shard"}
)

#: Headings an earlier row carried, and the column each one is read into now.
#: The cost cells are derived from CALL_SLOTS so a seventh
#: cost quantity cannot be added to one side and forgotten on the other.
RETIRED_CELLS: Final[Mapping[str, str]] = MappingProxyType(
    {
        **{
            f"call_{turn}_{field}": f"{slot}_{field}"
            for turn, slot in enumerate(CALL_SLOTS, start=1)
            for field in ("kind", *COST_FIELDS)
        },
        **MACHINE_CELLS_RENAMED,
    }
)

#: Headings an earlier row carried that this row no longer
#: names and that nothing replaced. A retired cell moves to another column; a
#: dropped one is gone. `runner_name` is answered elsewhere - the host record
#: carries it at job grain, which an item row reaches through `machine_job` and
#: `machine_shard` (`docs/reference/host-metrics.md`). `cgroup_peak_bytes` is
#: answered nowhere: the kernel file it was read from is absent on every runner
#: this project has probed, so no run has ever put a value under that heading.
#:
#: **This is a contract, not a courtesy.** The row refuses a key it does not
#: name rather than dropping the cell silently - so a column deleted above
#: without an entry here makes every ledger file that still holds it refused on
#: read.
#:
#: **Both sides of the row read this one set.** A file the ledger door reads
#: back and the per-item payload a work shard seals both reach it through
#: `_without_the_columns_this_row_stopped_naming` below. A removal declared once
#: is therefore honoured everywhere the row is read, which is what stops a
#: column leaving the contract while a run is in flight and taking that run's
#: day with it.
#:
#: `max_output_tokens` recorded the configured ceiling on one decode. The two
#: settings behind it left `inference` on 2026-09-21 and nothing replaced them:
#: what actually bounded a decode was `label_budget_tokens` and
#: `summary_budget_tokens`, which are still here: the first call's was derived
#: from its reply shape and the digest call's is the model file's response limit.
DROPPED_CELLS: Final[frozenset[str]] = frozenset(
    {"runner_name", "cgroup_peak_bytes", "max_output_tokens"}
)

#: The surface that reads each column, by the path that reads it. Every column of
#: this row appears exactly once here or once in `UNREAD_CELLS` below, so minting
#: a column without saying who will read it fails
#: `backend/tests/contracts/test_column_readers.py` rather than landing quietly
#: and costing a cell on every item for the rest of the archive.
#:
#: **A reader is where the value is turned into an answer**, not where it is
#: written and not where it is carried past. The stage that fills the cell, the
#: ledger that appends it, the canary that fabricates one and the generated
#: TypeScript that types it are all on the other side of the question. So is a
#: surface that names the column only in prose.
#:
#: **One column names one reader, even where several read it.** The one named is
#: the surface that would notice first if the column stopped arriving, which is
#: the fact a person deleting a column needs. A second reader is found by search;
#: the first one to break is not.
#: A declared panel query counts as a reader. Shared, pipelines, model, machine,
#: then voices owns a column when more than one query declares it.
#: 2026-10-10: registry and description changes leave the persisted schema at 2026-09-29.
#:
#: What this cannot settle is whether the named surface still DRAWS the value -
#: only that it still names the column. A panel that reads a cell and then throws
#: it away passes here and fails the browser check instead.
COLUMN_READERS: Final[Mapping[str, tuple[str, ...]]] = MappingProxyType(
    {
        "frontend/src/lib/console/queries/shared.ts": (
            "date",
            "stage",
            "outcome",
            "code",
            "failed_rule",
        ),
        "frontend/src/lib/console/queries/pipelines.ts": (
            "item_total_ms",
            "fetch_ms",
            "extract_ms",
            "analyze_ms",
            "summarize_ms",
            "label_kind",
            "label_ms",
            "summary_ms",
            "visual_plan_ms",
            "visual_plan_ms_is_estimate",
            "faithfulness_ms",
            "stage_gap_ms",
            "run_id",
            "item_id",
            "source_id",
            "machine_shard",
            "item_index",
            "shard_item_count",
            "item_started_at",
            "item_ended_at",
            "queue_wait_ms",
            "robots_ms",
            "published_at",
            "time_source",
            "source_words",
        ),
        "frontend/src/lib/console/queries/model.ts": (
            "prefill_ms",
            "input_tokens",
            "cached_tokens",
            "decode_ms",
            "output_tokens",
            "model_id",
            "label_input_tokens",
            "label_cached_tokens",
            "summary_finish_reason",
            "label_finish_reason",
            "url_key",
            "source_words_before_cap",
            "summary_words",
        ),
        "frontend/src/lib/console/queries/machine.ts": (
            "cpu_model",
            "machine_job",
            "machine_pipeline_name",
            "machine_task_name",
            "os_mem_total_bytes",
            "os_mem_available_min_bytes",
            "os_mem_available_bytes",
            "llama_rss_bytes",
            "python_rss_bytes",
            "llama_rss_anon_bytes",
            "python_rss_anon_bytes",
            "os_swap_total_bytes",
            "os_swap_free_bytes",
            "summary_input_tokens",
            "n_ctx_configured",
            "n_parallel",
            "truncation_cap_tokens",
            "cpu_busy_pct",
            "summary_kind",
            "summary_cached_tokens",
        ),
        "frontend/src/lib/console/queries/voices.ts": (
            "http_status",
            "source_form",
            "tier",
            "fetch_connect_ms",
            "fetch_ttfb_ms",
            "retry_total_ms",
            "retry_count",
            "selection_score",
            "authority_score",
            "tier_score",
            "feed_weight",
            "feed_reliability",
            "recency_bonus",
            "lens_bonus",
            "watchlist_bonus",
            "carriage_step",
        ),
        "frontend/src/lib/data/token-deviation-query.ts": (
            "n_threads", "n_batch", "model_quantisation", "temperature",
            "summary_budget_tokens",
        ),
        "frontend/src/lib/console/model/work.ts": ("version",),
        "frontend/src/lib/server/payload.ts": ("detail",),
        "backend/utilities/pipeline_artifact_analyzer.py": (
            "summary_decode_ms",
            "summary_output_tokens",
            "visual_plan_tokens_written",
        ),
        "backend/utilities/server_memory_mark.py": ("llama_rss_peak_bytes",),
        "backend/idhazh/visual_population.py": (
            "planned_type", "rendered_type", "downgrade_depth", "marks",
        ),
    }
)

#: Columns this row carries that nothing reads, grouped by the question each
#: group would answer if a surface drew it. A name here is not a name excused: it
#: is a column shipping a cell on every item of every run to answer nobody, and
#: the group heading is the case for either drawing it or deleting it.
#:
#: **The list may shrink freely and grows only on purpose.** Draw one of these
#: and the test refuses the row until the name moves up into `COLUMN_READERS`;
#: mint a new column with no reader and the only way past the test is to type it
#: in here, under a heading, in a diff a reviewer sees. That visibility is the
#: whole mechanism - it cannot stop an orphan being created, only stop one being
#: created silently.
#:
#: Measured 2026-09-21 by `backend/utilities/empty_column_census.py` and by a
#: search of every surface under `frontend/src` and `backend/utilities`. One of
#: these is worse than unread: `failed_field` is also empty on all 14,026
#: committed rows, so it has neither a reader nor a writer and the census exits
#: non-zero naming it.
UNREAD_CELLS: Final[Mapping[str, tuple[str, ...]]] = MappingProxyType(
    {
        "Watchlist catches retained without their day-count view": (
            "watchlist_hit",
            "on_front_page",
        ),
        "Processor-steal and paging readings retained without Hardware views": (
            "cpu_steal_pct",
            "llama_major_faults",
            "os_mem_cached_bytes",
            "weights_pinned",
        ),
        "which extraction classes, spans and facts the removed diagnostic compared": (
            "element_class",
            "span_integrity",
            "elements_found",
        ),
        "what the ranker was thinking when it chose this item": (
            "carried_by",
        ),
        "what arrived from the source, as opposed to what was made of it": (
            "canonical_url",
            "source_chars",
        ),
        "how a call ended, and how much of its prompt the server already held": (
            "recovered",
            "slot_id",
            "kv_tokens_at_start",
            "prefix_shared_with_previous",
            "label_cache_pct",
            "label_prefill_tokens_per_s",
            "summary_cache_pct",
            "summary_prefill_tokens_per_s",
        ),
        "how processor load explains a slow item": (
            "cpu_busy_max",
            "cpu_busy_min",
            "load_1m",
        ),
        "which rule refused a reply, and on which field": (
            "failed_field",
        ),
        "which visual decision this item-health row identifies for human review": (
            "visual_id",
        ),
        "which desk the article was filed under on the day the item ran": (
            "vertical",
        ),
        "what output budget the retired first call ran under, and who asked for a chart": (
            "label_budget_tokens",
            "run_visual_decision",
        ),
        "how many model calls an item made, and how long it waited on the server": (
            "model_calls",
            "model_wait_ms",
        ),
        # `backend/utilities/pipeline_artifact_analyzer.py` reads the first four of
        # these by a name it builds from the call slot, which a search for the
        # column's own name does not find.
        "how long and how fast each call read and wrote": (
            "label_prefill_ms",
            "label_decode_ms",
            "label_output_tokens",
            "summary_prefill_ms",
            "label_decode_tokens_per_s",
            "summary_decode_tokens_per_s",
        ),
        "what Turn 1 classified and how the stance filter gated it, queried in Data Explorer": (
            "article_kind",
            "sentiment",
            "stance_gate_open",
            "stance_on_change",
            "stance_on_economic_power",
            "stance_on_state_power",
            "stance_on_borders",
            "stance_on_personal_sphere",
            "raw_stance_on_change",
            "raw_stance_on_economic_power",
            "raw_stance_on_state_power",
            "raw_stance_on_borders",
            "raw_stance_on_personal_sphere",
        ),
    }
)


class ItemStage(StrEnum):
    """The pipeline's stage vocabulary - one name per step an item passes through.

    **Three contracts take this type and only one of them means "terminal".**
    `ItemHealthRow.stage` is the census column and records where an item
    STOPPED, so it takes `TERMINAL_STAGES` and refuses anything else.
    `DayStageTiming.stage` names the step a clock was read at, and
    `telemetry.event(src=...)` names the step that logged a line. Neither of
    those two is an ending, and neither is exhaustive - `publish_day_metrics`
    times three of these names and one emitter writes one of them.

    Declaration order is the funnel a person reads down, and the gardener's
    item-health fold sorts a month's groups by its TypeScript copy of it. The
    order is free to change: this is a `StrEnum`, so the wire value is the string
    and never the position.
    """

    PLAN = "plan"
    FETCH = "fetch"
    EXTRACT = "extract"
    SUMMARIZE = "summarize"
    #: Planning and drawing a picture, which happen inside the work stage once a
    #: summary is accepted. **Not terminal**: an item whose picture failed still
    #: reaches the digest, so it leaves a `publish` row and the census column
    #: refuses this name. It exists so the step that draws can say so in a log
    #: line - `telemetry.event(src=...)` names the step that wrote the line, and
    #: a render failure had no name and made no sound until it did.
    VISUAL = "visual"
    PUBLISH = "publish"


#: The stages an item can STOP at, and the only values `ItemHealthRow.stage`
#: accepts. Spelled out rather than derived from the enum, so a stage added for
#: the event envelope or for a clock has to say whether it is terminal instead
#: of inheriting the answer from `frozenset(ItemStage)`.
TERMINAL_STAGES: Final[frozenset[ItemStage]] = frozenset(
    {
        ItemStage.PLAN,
        ItemStage.FETCH,
        ItemStage.EXTRACT,
        ItemStage.SUMMARIZE,
        ItemStage.PUBLISH,
    }
)


class ItemOutcome(StrEnum):
    """Whether the item reached the digest."""

    OK = "ok"
    FAILED = "failed"


# Declared here rather than beside the plan contract that first wrote it, for
# the reason `ElementClass` below states in full: a label a census row persists
# is declared at or below the row's own level. `run_plan` imports `article` and
# `article` imports this module, so a census column typed from `run_plan` would
# close a cycle. `run_plan.PlannedItem`, `digest_day.DigestItem` and
# `digest_view.DigestViewItem` take the type from here, so there is still one
# definition and the wire value is unchanged.
class TimeSource(StrEnum):
    """Which clock the time on an item came from.

    A usable feed date is the publisher's clock. First sight is ours. Keep the
    label with the value so a reader never mistakes one for the other.
    """

    #: The feed's own publish date.
    FEED = "feed"
    #: When this project first saw the address. The feed gave no usable date.
    FIRST_SEEN = "first_seen"
    #: Neither clock gave a time, so the item carries none.
    UNKNOWN = "unknown"

    @property
    def names_a_clock(self) -> bool:
        """`unknown` is the one member that goes with no time at all."""
        return self is not TimeSource.UNKNOWN


class ElementClass(StrEnum):
    """What one article's numbers say it could carry, and nothing else.

    **Three classes, and the count is the point.** The visual programme names
    five, and only two of them are a question about numbers. `comparative` and
    `processual` are claims about how an article is written, so they have no
    query yet and land with the diagram plan. Anything reporting per class before
    then names three and says so, rather than letting a reader take three for the
    whole taxonomy.

    The query rests on the element table's Tier 1 fields alone - `kind`, `value`
    and `unit` - so it is byte-exact and carries no model judgement.
    `idhazh.elements.classify` is the query; this is its vocabulary, and
    `docs/architecture/extraction/elements.md` is the page that owns it.

    **It is declared here rather than beside the element contract**, with the
    other closed vocabularies this census row carries, because
    `contracts/element.py` sits above `contracts/article.py`, which sits above
    this module. A label a census row persists has to be declared at or below the
    row's own level, and this is the level.
    """

    #: The article states at least `visuals.min_chart_points` distinct quantities
    #: that share a unit, so bars could be drawn from what it says.
    CHARTABLE = "chartable"
    #: The article states no quantity at all. There is nothing to draw.
    NARRATIVE = "narrative"
    #: Quantities, but no unit shared widely enough to make a comparison. It may
    #: turn out to be `comparative` or `processual`, and neither has a query yet.
    UNCLASSIFIED = "unclassified"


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


FAILURE_CODE_STAGES: Final[Mapping[FailureCode, frozenset[ItemStage]]] = MappingProxyType(
    {
        FailureCode.NOT_ATTEMPTED: frozenset({ItemStage.PLAN}),
        FailureCode.ROBOTS_DENIED: frozenset({ItemStage.FETCH}),
        FailureCode.ROBOTS_UNREACHABLE: frozenset({ItemStage.FETCH}),
        FailureCode.BLOCKED_ADDRESS: frozenset({ItemStage.FETCH}),
        FailureCode.HTTP_CLIENT_ERROR: frozenset({ItemStage.FETCH}),
        FailureCode.HTTP_RATE_LIMITED: frozenset({ItemStage.FETCH}),
        FailureCode.HTTP_SERVER_ERROR: frozenset({ItemStage.FETCH}),
        FailureCode.NETWORK_ERROR: frozenset({ItemStage.FETCH}),
        FailureCode.NO_TEXT: frozenset({ItemStage.EXTRACT}),
        FailureCode.NO_TITLE: frozenset({ItemStage.EXTRACT}),
        FailureCode.TOO_SHORT: frozenset({ItemStage.EXTRACT, ItemStage.PUBLISH}),
        FailureCode.NOT_PROSE: frozenset({ItemStage.EXTRACT, ItemStage.PUBLISH}),
        FailureCode.BOILERPLATE: frozenset({ItemStage.EXTRACT, ItemStage.PUBLISH}),
        FailureCode.CONTAMINATED: frozenset({ItemStage.EXTRACT, ItemStage.PUBLISH}),
        FailureCode.PAYWALLED: frozenset({ItemStage.EXTRACT}),
        FailureCode.UNSUPPORTED_FORM: frozenset({ItemStage.EXTRACT}),
        FailureCode.MODEL_UNREACHABLE: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.MODEL_REFUSED: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.MODEL_TIMED_OUT: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.CONTEXT_EXCEEDED: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.OUTPUT_TRUNCATED: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.LABELS_TRUNCATED: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.BAD_SHAPE: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.SUMMARY_TOO_SHORT: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.LENGTH_OUT_OF_RANGE: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.COPIED_SOURCE: frozenset({ItemStage.SUMMARIZE}),
        FailureCode.LEAKED_ADDRESS: frozenset({ItemStage.SUMMARIZE}),
        # An item the worker's own clock stopped. It is recorded at the stage it
        # was waiting to enter, which is the one it never got to run.
        FailureCode.SHARD_OUT_OF_TIME: frozenset({ItemStage.SUMMARIZE}),
        # The catch-all covers every stage an item can stop at, and no more. It
        # read `frozenset(ItemStage)` until 2026-09-14, which meant a stage
        # added for any other reason became a legal census row the day it was
        # declared - the one line that would have let a new member in silently.
        FailureCode.UNKNOWN: TERMINAL_STAGES,
    }
)

#: The failures that say nothing about the source, so a source-health read
#: ignores them.
#:
#: **`BOILERPLATE` is here because it cannot fire.** `extract.boilerplate_ratio`
#: compares a page to lines the same host printed elsewhere, and nothing supplies
#: that second set, so it divides by an empty set and answers 0.0 on every page.
#: A ledger that fed it shipped on 2026-09-17 and was reverted the same day: over
#: a full run it moved the signal zero times, against 12,917 committed rows with
#: no `boilerplate` cell among them. A signal that cannot fire must not count
#: against a publisher - the only thing it could do is be wrong.
#:
#: **`CONTAMINATED` is here because it rides on an `ok` row and because it is
#: our extractor failing rather than the publisher.** Its outcome already spares
#: it, because `counts_against_source` charges nothing that reached the digest;
#: naming it here says it stays free on the day somebody turns its switch on.
#: `TOO_SHORT` is the one shape signal not on this list, because the committed
#: config turns its switch on and a rejected stub IS the publisher's doing.
#: The page does carry the article, and
#: the same page yields it correctly when read through the container its own
#: markup names; a front page laid out beside the story is ordinary news-site
#: furniture. The argument the other way is real - a publisher whose pages
#: reliably defeat extraction is a worse source - and it loses on evidence, not
#: on principle: the ratio this signal rests on is a line drawn through 41 pages
#: of one day, and `collect.availability_strikes_before_rest` is 5, so charging
#: it to the source would rest a quarantine on that line. Worth asking again once
#: a full run has said how often it fires.
SOURCE_NEUTRAL_FAILURE_CODES: Final[frozenset[FailureCode]] = frozenset(
    {
        FailureCode.NOT_ATTEMPTED,
        FailureCode.ROBOTS_DENIED,
        FailureCode.ROBOTS_UNREACHABLE,
        FailureCode.BLOCKED_ADDRESS,
        FailureCode.HTTP_RATE_LIMITED,
        FailureCode.BOILERPLATE,
        FailureCode.CONTAMINATED,
        FailureCode.MODEL_UNREACHABLE,
        FailureCode.MODEL_REFUSED,
        FailureCode.MODEL_TIMED_OUT,
        FailureCode.SHARD_OUT_OF_TIME,
        FailureCode.CONTEXT_EXCEEDED,
        FailureCode.NOT_PROSE,
        FailureCode.OUTPUT_TRUNCATED,
        FailureCode.LABELS_TRUNCATED,
        FailureCode.BAD_SHAPE,
        FailureCode.SUMMARY_TOO_SHORT,
        FailureCode.LENGTH_OUT_OF_RANGE,
        FailureCode.COPIED_SOURCE,
        FailureCode.LEAKED_ADDRESS,
    }
)


class ItemHealthRow(Contract):
    """One item, one run, one terminal outcome."""

    __schema_stem__: ClassVar[str] = "item-health-row"
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-08",
            change="Allow an unknown source vertical for selected digest work.",
            why="New work has feed identity but no feed label; historical values still read.",
        ),
        ChangelogEntry(
            version="2026-12-05",
            change="Add the source-neutral summary_too_short failure code.",
            why="Older rows and their failure codes remain readable.",
        ),
        ChangelogEntry(
            version="2026-12-03",
            change="Record extraction's observed source form instead of the feed label.",
            why="A planned or unread page cannot establish its form.",
        ),
        ChangelogEntry(
            version="2026-11-28",
            change="Append editorial classification, stance_gate_open, gated and raw stances.",
            why="Item ledger records both raw model stances and post-filter values for audit.",
        ),
        ChangelogEntry(
            version="2026-09-21",
            change="Earlier changes are in this contract's git history.",
            why="Git is the archive for older shape changes.",
        ),
    )

    date: DateStamp
    run_id: RunId
    item_id: ItemId
    url_key: UrlKey
    canonical_url: Url
    vertical: Slug | None
    source_id: Slug
    stage: ItemStage
    outcome: ItemOutcome
    code: FailureCode | None = None
    http_status: int | None = Field(default=None, ge=100, le=599)
    source_chars: int | None = Field(default=None, ge=0)
    source_words: int | None = Field(default=None, ge=0)
    summary_words: int | None = Field(default=None, ge=0)
    detail: ItemHealthDetail | None = Field(
        default=None,
        description=(
            "Our own one-line reason, on any failed row. Never source text "
            "(Guardrail #11). Two hundred characters used to be the cap and it cut "
            "the exception message off before the part that said what broke, so a "
            "person debugging a failure had to reproduce it to read it."
        ),
    )
    fetch_ms: int | None = Field(default=None, ge=0)
    extract_ms: int | None = Field(default=None, ge=0)
    summarize_ms: int | None = Field(default=None, ge=0)
    prefill_ms: int | None = Field(default=None, ge=0)
    decode_ms: int | None = Field(default=None, ge=0)
    input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    cached_tokens: int | None = Field(default=None, ge=0)
    source_words_before_cap: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Words in the extracted body before extract.truncation_cap_tokens cut it, "
            "taken from Article.source_word_count. source_words is the same counter "
            "after the cut, so source_words_before_cap > source_words is the cut and "
            "nothing else. A count, never the text. Null before 2026-08-28."
        ),
    )
    machine_shard: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Which worker of the run took this item's readings: the worker the planner "
            "assigned the article to. The host-fingerprint ledger carries "
            "the same number at the job grain, so a per-shard rate can be read against "
            "the machine that ran it. Null means no worker claimed the row: assemble "
            "writes the day's census from one job and cannot know which machine an item "
            "was for, and every row written before 2026-08-30 predates the column. Never "
            "read an empty cell as shard 0, and never read it as the ledger's own shard "
            "column, which names the writer that filed the row."
        ),
    )
    machine_job: ServerJob | TaskName | None = Field(
        default=None,
        description=(
            "Which workflow job's machine took this row's readings - never which job "
            "wrote the row, which is the ledger's own job column. With `machine_shard` "
            "this is the whole of `HOST_FINGERPRINT_KEY` past the date and the run, so an "
            "item resolves to exactly one host record. Null on the same terms as "
            "`machine_shard`: assemble writes the day's census and cannot know whose "
            "machine an item ran on, and every row written before this column predates it."
        ),
    )
    machine_pipeline_name: PipelineName | None = None
    machine_task_name: TaskName | None = None
    span_integrity: bool | None = Field(
        default=None,
        description=(
            "Did every element span cut its own characters out of the article text? "
            "Empty means the pass never ran, because the item carried no text. False "
            "means it ran and the table would not re-slice, which degrades this item "
            "alone. The two cells after this one are filled only when it is true."
        ),
    )
    elements_found: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Tier 1 elements the candidate pass kept for this article, after the rule "
            "that settles two passes claiming one span and after "
            "elements.max_per_article. A count, never the elements. Null before "
            "2026-09-08 and whenever span_integrity is not true."
        ),
    )
    element_class: ElementClass | None = Field(
        default=None,
        description=(
            "What the article's own numbers say it could carry: chartable, narrative, "
            "or unclassified. Three classes and not five - the other two are claims "
            "about language and have no query yet. Null on the same terms as "
            "elements_found."
        ),
    )
    model_calls: int | None = Field(
        default=None,
        ge=1,
        description=(
            "How many model calls this row records the cost of. Empty on every row "
            "written before 2026-09-12, which recorded a total and no split. It is the "
            "count of filled call slots below, so a reader of the narrower published "
            "projection can tell what the remainder it derives covers."
        ),
    )
    label_kind: CallKind | None = Field(
        default=None,
        description=(
            "Which call the stage made first, on a row written while an item took two "
            "calls. Empty where no split was recorded and on every row written since the "
            "model reads an item once."
        ),
    )
    label_prefill_ms: int | None = Field(default=None, ge=0)
    label_decode_ms: int | None = Field(default=None, ge=0)
    label_input_tokens: int | None = Field(default=None, ge=0)
    label_output_tokens: int | None = Field(default=None, ge=0)
    label_cached_tokens: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Prompt tokens the first call reused, on a row written while an item took two "
            "calls. Zero here is the cold-slot answer and is a measurement; empty means "
            "no split was recorded at all, or the model read the item once."
        ),
    )
    summary_kind: CallKind | None = Field(
        default=None,
        description=(
            "Which call this slot records: the second call on a row written while an item "
            "took two, and the one call on every row since. Empty where the stage made no "
            "model call that returned."
        ),
    )
    summary_prefill_ms: int | None = Field(default=None, ge=0)
    summary_decode_ms: int | None = Field(default=None, ge=0)
    summary_input_tokens: int | None = Field(default=None, ge=0)
    summary_output_tokens: int | None = Field(default=None, ge=0)
    summary_cached_tokens: int | None = Field(default=None, ge=0)
    truncation_cap_tokens: int | None = Field(
        default=None,
        ge=1,
        description=(
            "The cap that cut this row, taken from Article.truncated_at_tokens. Filled "
            "only where the cut happened, so it is non-null exactly where "
            "source_words_before_cap > source_words. It says which cap did the cutting, "
            "which the pair of word counts cannot: they say a cut happened and nothing "
            "about the setting behind it. Never re-derive this from the configured cap "
            "and the tokens-a-word ratio - both move, and the row was written under the "
            "pair in force that day. Null before 2026-09-14 and on every uncut row."
        ),
    )

    # --- Why this item was in the run at all ---------------------------------
    #
    # The ranker computes each of these and then throws all but the total away.
    # Recorded here, a person can ask which term carried an item onto the page
    # and what the runner-up was; without them the only honest answer to "why
    # did this publish" is "the score said so", which is not an answer.
    selection_score: float | None = Field(
        default=None,
        description=(
            "The total the ranker ordered this item by. Empty on a row written "
            "before 2026-09-15 and on any item the ranker never scored."
        ),
    )
    authority_score: float | None = Field(
        default=None, description="The source-authority term of selection_score."
    )
    tier_score: float | None = Field(
        default=None, description="The tier term of selection_score."
    )
    feed_weight: float | None = Field(
        default=None, description="The configured weight of the feed this item came from."
    )
    feed_reliability: float | None = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description=(
            "The feed's own recorded reliability at the moment of the run, 0 to 1. "
            "Read from feed health, so a later read of feed health cannot answer "
            "what the ranker actually used on the day."
        ),
    )
    lens_bonus: float | None = Field(
        default=None, description="The lens term of selection_score."
    )
    recency_bonus: float | None = Field(
        default=None, description="The recency term of selection_score."
    )
    carriage_step: float | None = Field(
        default=None, description="The carriage term of selection_score."
    )
    watchlist_bonus: float | None = Field(
        default=None, description="The watchlist term of selection_score."
    )
    carried_by: int | None = Field(
        default=None,
        ge=0,
        description="How many runs have carried this item forward without publishing it.",
    )
    watchlist_hit: bool | None = Field(
        default=None, description="Did a watchlist entry match this item?"
    )
    on_front_page: bool | None = Field(
        default=None, description="Did this item reach the published front page?"
    )
    tier: SourceTier | None = Field(
        default=None, description="The source's tier at the moment of the run."
    )
    source_form: SourceForm | None = Field(
        default=None,
        description="Observed article form; null when no extraction result was recorded.",
    )
    published_at: Timestamp | None = Field(
        default=None,
        description="The time the item carries, from whichever clock time_source names.",
    )
    time_source: TimeSource | None = Field(
        default=None,
        description=(
            "Which clock published_at came from - feed, first_seen or unknown. A "
            "closed set the pipeline mints, so the column is the enum and a "
            "producer selects a member rather than spelling one. A clock name "
            "nobody declared is refused here rather than folded into a token, "
            "which is the difference between a value this project can act on and "
            "one it can only read. Null where no run recorded the choice."
        ),
    )

    # --- Where the time went -------------------------------------------------
    #
    # `summarize_ms` already said how long the model stage took whole. A stage
    # that got slower says nothing about which of its parts did, so these split
    # it, and `stage_gap_ms` holds what none of the named parts claimed.
    item_started_at: Timestamp | None = Field(
        default=None, description="When the worker picked this item up."
    )
    item_ended_at: Timestamp | None = Field(
        default=None, description="When the worker wrote this row."
    )
    item_index: int | None = Field(
        default=None,
        ge=0,
        description=(
            "This item's position inside its shard, counting from zero. It is what "
            "makes a cold first item legible as a cold first item rather than as a "
            "slow one, because the prefix cache is empty only at index 0."
        ),
    )
    shard_item_count: int | None = Field(
        default=None, ge=0, description="How many items that shard was given."
    )
    queue_wait_ms: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How long the item waited before its worker started it - its own fetch, "
            "extract and analysis subtracted, because all three are work rather than waiting. "
            "Discounted from item_total_ms, so a shard's items do not each count "
            "the queue ahead of them."
        ),
    )
    fetch_connect_ms: int | None = Field(
        default=None, ge=0, description="The connect half of fetch_ms."
    )
    fetch_ttfb_ms: int | None = Field(
        default=None,
        ge=0,
        description="Time waiting for the response headers, not the first body byte.",
    )
    robots_ms: int | None = Field(
        default=None, ge=0, description="Time spent fetching or waiting on robots.txt."
    )
    retry_count: int | None = Field(
        default=None, ge=0, description="How many times the fetch was retried."
    )
    retry_total_ms: int | None = Field(
        default=None, ge=0, description="Total wall time spent inside retries and their backoff."
    )
    label_ms: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Wall time of the first call of the two-call design: our own stopwatch around "
            "the request, so the wait is inside it. Subtract label_prefill_ms and "
            "label_decode_ms to get what the server did not claim for itself - transport, "
            "and any queue. Empty on every row written since the model reads an item once."
        ),
    )
    summary_ms: int | None = Field(
        default=None,
        ge=0,
        description="Wall time of the digest's model call, on the same stopwatch.",
    )
    visual_plan_ms: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Wall time attributed to producing the visual plan. The plan is decoded "
            "inside the digest's model call, so this is an apportionment and not "
            "a separate clock - visual_plan_ms_is_estimate says which."
        ),
    )
    visual_plan_ms_is_estimate: bool | None = Field(
        default=None,
        description=(
            "True where visual_plan_ms was apportioned out of the model call rather "
            "than timed on its own. An estimate that does not say it is one is the "
            "failure this column exists to prevent (Guardrail #10)."
        ),
    )
    faithfulness_ms: int | None = Field(
        default=None, ge=0, description="Wall time of the model-free faithfulness scorers."
    )
    model_wait_ms: int | None = Field(
        default=None,
        ge=0,
        description="Time the item spent waiting on the model server rather than being served.",
    )
    item_total_ms: int | None = Field(
        default=None,
        ge=0,
        description=(
            "What the item cost, from item_started_at to item_ended_at with "
            "queue_wait_ms taken out. The stage fetches every item and then runs the "
            "model over them in a different order, so the raw wall clock counts the "
            "whole queue ahead of each item and the column summed to the shard's own "
            "duration once per item."
        ),
    )
    stage_gap_ms: int | None = Field(
        default=None,
        description=(
            "item_total_ms minus every named stage. **This is the one column that can "
            "catch a regression in a stage nobody named**, which is why it is recorded "
            "rather than derived at read time by a reader who would have to know the "
            "list. It is signed on purpose: a negative value means two named stages "
            "overlapped, or two clocks disagreed, and silently clamping it to zero "
            "would hide exactly that."
        ),
    )

    # --- What the cache and the decoder did ----------------------------------
    visual_plan_tokens_written: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Output tokens of the digest's model call that belong to the visual plan rather "
            "than to the summary. Null where the run asked for no plan."
        ),
    )
    label_cache_pct: float | None = Field(
        default=None,
        ge=0.0,
        le=100.0,
        description=(
            "label_cached_tokens as a percentage of label_input_tokens. Recorded "
            "rather than derived so a reader pooling rows does not have to weight "
            "the ratio itself and get it wrong. Empty on every row written since the "
            "model reads an item once."
        ),
    )
    summary_cache_pct: float | None = Field(
        default=None,
        ge=0.0,
        le=100.0,
        description="summary_cached_tokens as a percentage of summary_input_tokens.",
    )
    slot_id: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Which llama-server prefix-cache slot served this item, from id_slot on the "
            "reply to its model call. The row holds one set of these three columns, and "
            "they describe the call whose slot was last touched by the item before this "
            "one: the item's one call, or the first of two on a row written while an item "
            "took two calls. Null where the reply named no slot, which is not the same "
            "as slot 0."
        ),
    )
    kv_tokens_at_start: int | None = Field(
        default=None,
        ge=0,
        description=(
            "What that slot held once the item's call had been prefilled, from "
            "tokens_cached on the same reply. It is where the next item starts from. "
            "The call's cached-token cell is the other half of the pair and answers the "
            "opposite question: what the call read back out."
        ),
    )
    prefix_shared_with_previous: bool | None = Field(
        default=None,
        description=(
            "Did the item's call read anything at all out of the slot? Taken from "
            "the same timings.cache_n that the call's cached-token cell is, so the boolean "
            "and the count cannot disagree about one reply. On a row written while an item "
            "took two calls it describes the first call only: the second call's prompt "
            "was the first one's extended, so it reused a prefix on every row and said "
            "nothing about the item before it. Null where the reply carried no cache_n "
            "at all."
        ),
    )
    label_prefill_tokens_per_s: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "Prefill throughput of the first call of the two-call design, over the tokens "
            "the server really evaluated - label_input_tokens minus label_cached_tokens. "
            "Counting the cached ones as work makes this and label_cache_pct the same "
            "number twice, and reads as a fast server rather than as a cache hit."
        ),
    )
    label_decode_tokens_per_s: float | None = Field(
        default=None,
        ge=0.0,
        description="Decode throughput of the first call of the two-call design.",
    )
    summary_prefill_tokens_per_s: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "Prefill throughput of the digest's model call, over the tokens the "
            "server really evaluated. A call whose slot answers most of its prompt reads "
            "two orders of magnitude apart over the two denominators: on "
            "2026-09-14 one item read 787 tokens a second over the whole prompt and "
            "8.4 over the 52 tokens that were new."
        ),
    )
    summary_decode_tokens_per_s: float | None = Field(
        default=None, ge=0.0, description="Decode throughput of the digest's model call."
    )
    label_finish_reason: Token | None = Field(
        default=None,
        description=(
            "Why the first call's decode stopped, on a row written while an item took two "
            "calls, as the server reported it - stop, length, "
            "and whatever else the runtime mints. A token and not an enum: the "
            "vocabulary belongs to llama-server rather than to this project, and a "
            "row that could not be written because the runtime added a reason would "
            "lose the whole item over a label. Null where the reply named no reason "
            "at all, which is not the same fact as a clean stop."
        ),
    )
    summary_finish_reason: Token | None = Field(
        default=None, description="Why the digest's model call stopped decoding, on the same terms."
    )
    recovered: bool | None = Field(
        default=None,
        description=(
            "Did a cut reply have to be recovered before it parsed? A run where this "
            "turns true across many items is a budget that no longer fits."
        ),
    )

    # --- What it ran on ------------------------------------------------------
    #
    # A throughput number with no machine beside it is not a measurement
    # (Guardrail #10). These are what let a row from a slower runner be read as
    # a slower runner rather than as a regression.
    #
    # `runner_name` was here until 2026-09-17 and is in `DROPPED_CELLS`. The host
    # record carries it once a job rather than once an item, and `machine_job`
    # with `machine_shard` is what reaches that record - a second copy of it here
    # was a thing that could disagree. `cpu_model` stays, and its reason is the
    # one thing that separates the two: it crosses to the browser as
    # the native CPU column, and a browser cannot join.
    cpu_model: OneLine | None = Field(
        default=None, description="The CPU the runner reported, verbatim."
    )
    cpu_busy_pct: float | None = Field(
        default=None,
        ge=0.0,
        le=100.0,
        description=(
            "The share of the item's processor time that was our own work: busy ticks "
            "over available ticks across the whole item, differenced from two reads of "
            "/proc/stat. Time the host gave another tenant is taken out and recorded in "
            "cpu_steal_pct instead. A row written before 2026-09-20 counted that time "
            "as ours, so the two sides of the change are not comparable and nothing can "
            "recover the split for a row already written."
        ),
    )
    cpu_busy_max: float | None = Field(
        default=None, ge=0.0, le=100.0, description="Peak CPU busy over the item."
    )
    cpu_busy_min: float | None = Field(
        default=None, ge=0.0, le=100.0, description="Trough CPU busy over the item."
    )
    cpu_steal_pct: float | None = Field(
        default=None,
        ge=0.0,
        le=100.0,
        description=(
            "The share of the item's processor time the host gave to another tenant, "
            "from the same /proc/stat difference cpu_busy_pct is taken from. Neither "
            "ours nor idle, which is why it is counted apart from both. Null where the "
            "kernel's cpu line stops short of the field: a kernel that does not account "
            "stolen time has not told us there was none."
        ),
    )
    load_1m: float | None = Field(
        default=None, ge=0.0, description="One-minute load average when the item ended."
    )
    llama_rss_bytes: int | None = Field(
        default=None, ge=0, description="Resident memory of the model server when the item ended."
    )
    llama_rss_anon_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "The part of the model server's resident set that is not file-backed, as "
            "`RssAnon` in `/proc/<pid>/status` reported it. The weights are mapped from "
            "a file, so they count inside llama_rss_bytes and inside the page cache at "
            "the same time and the two may not be added; this cell can double-count "
            "with neither, which is what lets a reader split the machine's memory up "
            "and have the parts close."
        ),
    )
    llama_rss_peak_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "The model server's high-water resident memory, as `VmHWM` in "
            "`/proc/<pid>/status` reported it - the higher of one reading when the item "
            "opened and one when it closed. It covers the server's whole life up to that "
            "moment, not this item. And it can read lower than an earlier item's: the "
            "kernel prints the larger of the current resident set and a stored mark it "
            "refreshes only when the process itself gives memory back, so a page the "
            "kernel reclaims takes the figure down with it."
        ),
    )
    llama_major_faults: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How many pages the model server had to wait for off disk across this item, "
            "differenced from `/proc/<pid>/stat` at either end. A count over the window "
            "and never a rate, because the row already carries the interval. It is the "
            "one reading that can see the kernel taking the weights back: those pages "
            "are file-backed, so they leave an RSS figure and touch no swap counter on "
            "the way out. Null where either end could not be read, and null is not zero."
        ),
    )
    python_rss_bytes: int | None = Field(
        default=None, ge=0, description="Resident memory of the worker process when the item ended."
    )
    python_rss_anon_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "The part of the worker process's resident set that is not file-backed, on "
            "the same terms as the model server's."
        ),
    )

    # --- What it ran with ----------------------------------------------------
    #
    # A row that records what a knob produced without recording the knob cannot
    # answer the only question worth asking of an archive: did changing this
    # help? Config is committed, but a run reads the config of its own day, and
    # git history is not a join key.
    model_id: Token | None = Field(
        default=None, description="The model this run summarised with."
    )
    model_quantisation: Token | None = Field(
        default=None, description="The quantisation of those weights."
    )
    n_ctx_configured: int | None = Field(
        default=None, ge=1, description="The context window the server was started with."
    )
    n_parallel: int | None = Field(
        default=None, ge=1, description="How many prefix-cache slots the server was started with."
    )
    n_threads: int | None = Field(default=None, ge=1, description="Threads the server was given.")
    n_batch: int | None = Field(default=None, ge=1, description="The server's prefill batch size.")
    weights_pinned: bool | None = Field(
        default=None,
        description=(
            "Was the server told to lock the weights in memory - `inference.load_mode`, "
            "which llama-server spells `-lm`? False is the ordinary setting and says the "
            "kernel may reclaim them, which is the state llama_major_faults exists to "
            "catch. Recorded because a surface that states the weights are not pinned "
            "with nothing on the row to check it against starts lying the day somebody "
            "sets the flag. Null on a row written before the column."
        ),
    )
    label_budget_tokens: int | None = Field(
        default=None,
        ge=1,
        description=(
            "The output budget the first call of the two-call design ran under. Empty on "
            "every row written since the model reads an item once."
        ),
    )
    summary_budget_tokens: int | None = Field(
        default=None, ge=1, description="The output budget the digest's model call ran under."
    )
    run_visual_decision: bool | None = Field(
        default=None, description="Did this run ask the model call for a visual plan?"
    )
    temperature: float | None = Field(
        default=None, ge=0.0, description="The sampling temperature the item's calls ran at."
    )

    # --- What broke --------------------------------------------------------
    failed_field: OneLine | None = Field(
        default=None,
        description=(
            "The field a schema refusal named, where the failure was a refusal. Our "
            "own field name and never fetched text (Guardrail #11)."
        ),
    )
    failed_rule: OneLine | None = Field(
        default=None, description="The rule that refused it, named by our own validator."
    )

    # --- What the machine had ------------------------------------------------
    #
    # Every memory cell above is what a PROCESS held, and no sum of those
    # answers what was left: llama.cpp maps the weights with no `-lm`, so their
    # resident pages are file-backed and evictable in every RSS figure, and a
    # page two processes share is counted twice. These six are the kernel's own
    # account, sampled by the same `Watch` over the same model window.
    os_mem_available_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Memory the kernel says a new allocation could have when the item ended, "
            "from /proc/meminfo MemAvailable. This is headroom; an RSS mark is not."
        ),
    )
    os_mem_total_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "What the machine has, from /proc/meminfo MemTotal. Constant within a job; "
            "recorded per item so a row means something on its own."
        ),
    )
    os_mem_cached_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Page cache when the item ended, from /proc/meminfo Cached. Most of the model "
            "weights sit here, so a drop is the kernel evicting what the next item has to "
            "read again."
        ),
    )
    os_swap_free_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Swap left when the item ended, from /proc/meminfo SwapFree. A fall here is "
            "the machine in trouble before the cgroup kill."
        ),
    )
    os_swap_total_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Swap this machine has, from /proc/meminfo SwapTotal. Constant inside a job, "
            "so it is read paired with os_swap_free_bytes off one row and never as a "
            "distribution of its own. Recorded because a free "
            "figure of zero says 'no swap on this box' and 'swap fully consumed' equally, "
            "and only the second is an emergency."
        ),
    )
    os_mem_available_min_bytes: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Lowest MemAvailable seen while the model was working on this item, from "
            "/proc/meminfo sampled by that item's own watch. The closest this item took "
            "the machine to its limit."
        ),
    )
    planned_type: VisualType | None = Field(
        default=None, description="The final visual decision's original typed request."
    )
    rendered_type: VisualType | None = Field(
        default=None, description="The final decision's successfully delivered type."
    )
    downgrade_depth: int | None = Field(
        default=None, ge=0,
        description="The final decision's selected replacement depth; null when unmeasured.",
    )
    marks: int | None = Field(
        default=None, ge=1, description="The final decision's delivered mark count."
    )
    visual_id: Sha256 | None = Field(
        default=None,
        description=(
            "The final decision's canonical human-label join key. Null when no visual "
            "decision was recorded, and on older rows."
        ),
    )
    analyze_ms: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Wall time of the text-analysis call that names the article's people and "
            "places, on the same stopwatch as fetch_ms and extract_ms. A named stage, so "
            "stage_gap_ms is taken after it. Null on every row written before the column "
            "existed and wherever the call never ran, which is not zero."
        ),
    )
    article_kind: Slug | None = Field(
        default=None,
        description="Story format slug assigned in Turn 1, or null when unrecorded.",
    )
    sentiment: Slug | None = Field(
        default=None,
        description="Main-subject outcome sentiment slug assigned in Turn 1, or null.",
    )
    stance_gate_open: bool | None = Field(
        default=None,
        description="Whether the config-driven stance gate kept raw stances on this item.",
    )
    stance_on_change: Slug | None = Field(
        default=None,
        description="Post-gate stance on stance-on-change axis, or null when unrecorded.",
    )
    stance_on_economic_power: Slug | None = Field(
        default=None,
        description="Post-gate stance on stance-on-economic-power axis, or null.",
    )
    stance_on_state_power: Slug | None = Field(
        default=None,
        description="Post-gate stance on stance-on-state-power axis, or null.",
    )
    stance_on_borders: Slug | None = Field(
        default=None,
        description="Post-gate stance on stance-on-borders axis, or null.",
    )
    stance_on_personal_sphere: Slug | None = Field(
        default=None,
        description="Post-gate stance on stance-on-personal-sphere axis, or null.",
    )
    raw_stance_on_change: Slug | None = Field(
        default=None,
        description="Pre-gate raw stance emitted on stance-on-change axis, or null.",
    )
    raw_stance_on_economic_power: Slug | None = Field(
        default=None,
        description="Pre-gate raw stance emitted on stance-on-economic-power axis, or null.",
    )
    raw_stance_on_state_power: Slug | None = Field(
        default=None,
        description="Pre-gate raw stance emitted on stance-on-state-power axis, or null.",
    )
    raw_stance_on_borders: Slug | None = Field(
        default=None,
        description="Pre-gate raw stance emitted on stance-on-borders axis, or null.",
    )
    raw_stance_on_personal_sphere: Slug | None = Field(
        default=None,
        description="Pre-gate raw stance emitted on stance-on-personal-sphere axis, or null.",
    )

    @model_validator(mode="after")
    def _visual_outcome_is_complete(self) -> Self:
        validate_visual_outcome(
            self.planned_type, self.rendered_type, self.downgrade_depth, self.marks
        )
        return self

    @property
    def counts_against_source(self) -> bool:
        """Does this failure count against the source in later source-health reads?

        A row that reached the digest never counts, whatever code it carries. A
        shape signal can ride on an `ok` row, and charging a feed for a story it
        published would read the signal as a verdict when it is only evidence.
        This is what spares a feed registered as publishing abstracts: its short
        items still publish, so `too_short` on its rows stays free even though
        the same code charges an ordinary feed whose item was rejected.
        """
        if self.code is None or self.outcome is ItemOutcome.OK:
            return False
        return self.code not in SOURCE_NEUTRAL_FAILURE_CODES

    @model_validator(mode="before")
    @classmethod
    def _without_the_columns_this_row_stopped_naming(cls, data: Any) -> Any:
        """The read-side migration `CLAUDE.md` section 10 owes a removed column.

        A work shard seals one of these payloads the moment it finishes an item,
        and a later job of the same run reads it back hours afterwards. A column
        that leaves the row in between is a key `extra="forbid"` refuses, so the
        run that wrote the payload loses its whole day - the failure is the
        pipeline's, the payload is exactly what its author meant to write, and
        nothing about it can be repaired.

        The keys come from `DROPPED_CELLS` rather than from a list of their own.
        A dropped column has no replacement by definition, so dropping the cell
        costs the reader nothing it could have used; a column that MOVED is in
        `RETIRED_CELLS` instead, is not named here, and still raises, because a
        reader that silently dropped it would publish a row missing a value that
        exists. The two machine cells are the exception, and by name: a payload a
        work shard sealed before they were renamed is read in the same run, so
        each is read under its new name, `MACHINE_CELLS_RENAMED`, when that name is
        absent.
        """
        return renamed_keys(without_retired_keys(data, *DROPPED_CELLS), MACHINE_CELLS_RENAMED)

    @model_validator(mode="after")
    def _state_is_complete(self) -> Self:
        if self.stage not in TERMINAL_STAGES:
            raise ValueError("an item-health row records where an item stopped")
        if self.outcome is ItemOutcome.OK:
            if self.code not in {
                None,
                FailureCode.TOO_SHORT,
                FailureCode.NOT_PROSE,
                FailureCode.BOILERPLATE,
                FailureCode.CONTAMINATED,
            }:
                raise ValueError("an ok item-health row carries only a recorded extract signal")
            if self.detail is not None:
                raise ValueError("an ok item-health row carries no detail")
        elif self.code is None:
            raise ValueError("a failed item-health row must carry a failure code")

        if self.code is not None and self.stage not in FAILURE_CODE_STAGES[self.code]:
            raise ValueError("failure code does not belong to item stage")
        if self.http_status is not None and self.stage is not ItemStage.FETCH:
            raise ValueError("http_status belongs only on fetch item-health rows")
        if self.code is FailureCode.UNKNOWN and self.detail is None:
            raise ValueError("unknown item-health failure must carry detail")
        return self

    @model_validator(mode="after")
    def _a_named_job_names_a_worker_too(self) -> Self:
        """`machine_job` implies `machine_shard`, and deliberately not the other way round.

        The pair is `HOST_FINGERPRINT_KEY` minus the date and the run, so a job
        with no shard points at no host record - it is half a key, and half a key
        resolves to every shard that job ran.

        **The converse is not a rule, and that is the load-bearing half.** Every
        row written before the job column carries a shard and no job, and every
        such row still reads back, so `job iff shard` would refuse all of them.
        """
        if (self.machine_pipeline_name is None) != (self.machine_task_name is None):
            raise ValueError("machine_pipeline and machine_task must be present together")
        if self.machine_task_name is not None and self.machine_shard is None:
            raise ValueError("generic machine identity requires machine_shard")
        if self.machine_task_name is not None and self.machine_job not in (
            None,
            self.machine_task_name,
        ):
            raise ValueError("machine_job must be absent or match machine_task_name")
        if self.machine_job is not None and self.machine_shard is None:
            raise ValueError("a machine_job on an item-health row names a machine_shard as well")
        return self

    @model_validator(mode="after")
    def _a_counted_element_was_re_sliced_first(self) -> Self:
        """The three extraction cells fill together, and only behind a passed re-slice.

        A count taken from a table that would not cut its own characters is a
        number about a string nobody holds, and it reads as a plausible integer.
        """
        counted = (self.elements_found, self.element_class)
        if (self.elements_found is None) != (self.element_class is None):
            raise ValueError("elements_found and element_class are recorded together")
        if any(cell is not None for cell in counted) and self.span_integrity is not True:
            raise ValueError("an element count is recorded only where every span re-sliced")
        return self

    @model_validator(mode="after")
    def _a_recorded_call_is_recorded_whole(self) -> Self:
        """A slot fills entirely or not at all, and the flat cells are their sum.

        Either slot may stand alone: an item that makes one model call records it in
        the summary slot and leaves the label slot empty, and rows that fill both
        stay valid.

        The sum rule is what lets every reader that pools these cells -
        `reconcile_prefill`, `publish_day_metrics`, `publish_console_band` and the
        console's own pooled rates - stay correct with no edit of its own the day a
        second call starts being recorded. A row that recorded one call and left
        the total at that call's numbers would send all four quietly wrong.
        """
        filled = 0
        for slot in CALL_SLOTS:
            cells = [getattr(self, f"{slot}_{field}") for field in COST_FIELDS]
            kind = getattr(self, f"{slot}_kind")
            if kind is None and all(cell is None for cell in cells):
                continue
            if kind is None or any(cell is None for cell in cells):
                raise ValueError(f"the {slot} call is recorded whole or not at all")
            if getattr(self, f"{slot}_cached_tokens") > getattr(self, f"{slot}_input_tokens"):
                raise ValueError(f"{slot}_cached_tokens cannot exceed {slot}_input_tokens")
            filled += 1
        if filled == 0:
            if self.model_calls is not None:
                raise ValueError("model_calls is recorded only beside the calls it counts")
            return self
        if self.model_calls != filled:
            raise ValueError("model_calls must equal the number of recorded calls")
        for field in COST_FIELDS:
            total = sum(
                getattr(self, f"{slot}_{field}")
                for slot in CALL_SLOTS
                if getattr(self, f"{slot}_kind") is not None
            )
            if getattr(self, field) != total:
                raise ValueError(f"{field} must equal the sum over the recorded calls")
        return self

    @classmethod
    def csv_columns(cls) -> tuple[str, ...]:
        """One definition, so a writer and a reader cannot disagree about the row."""
        return tuple(cls.model_fields)

    def csv_row(self) -> dict[str, str]:
        """Every cell a string. An absent optional is an empty cell."""
        payload = self.model_dump(mode="json")
        return {name: "" if payload[name] is None else str(payload[name]) for name in payload}

    @classmethod
    def from_csv_row(cls, row: dict[str, str]) -> Self:
        """The inverse. An empty cell is an absent value, never the empty string.

        **A cell under a retired heading is read into the column that replaced
        it.** A row an earlier run wrote heads its six first-call cells
        `call_1_*` and its six second-call cells `call_2_*`. The map is one
        direction only: nothing writes a retired heading again.
        """
        payload: dict[str, Any] = {name: row.get(name, "") for name in cls.model_fields}
        for retired, current in RETIRED_CELLS.items():
            if payload[current] == "":
                payload[current] = row.get(retired, "")
        # Derived, never listed: a hand-written roll of the nullable columns is one
        # a new nullable column gets left out of, and the row then refuses to parse.
        # A nullable column with no default is one too: a writer must name it, and
        # an empty cell is how a row says it has none.
        for name, field in cls.model_fields.items():
            absent = field.default is None or (
                field.is_required() and type(None) in get_args(field.annotation)
            )
            if payload[name] == "" and absent:
                payload[name] = None
        return cls.model_validate(payload)


#: Active political stance axis slug -> flat ItemHealthRow column stem.
STANCE_COLUMNS: Final[tuple[tuple[str, str], ...]] = (
    ("stance-on-change", "stance_on_change"),
    ("stance-on-economic-power", "stance_on_economic_power"),
    ("stance-on-state-power", "stance_on_state_power"),
    ("stance-on-borders", "stance_on_borders"),
    ("stance-on-personal-sphere", "stance_on_personal_sphere"),
)


def editorial_classification_cells(
    *,
    article_kind: str | None,
    sentiment: str | None,
    stance_gate_open: bool | None,
    stances: Mapping[str, str] | None,
    raw_stances: Mapping[str, str] | None,
) -> dict[str, Any]:
    """Flatten effective and raw classification values into ItemHealthRow columns."""
    cells: dict[str, Any] = {
        "article_kind": article_kind,
        "sentiment": sentiment,
        "stance_gate_open": stance_gate_open,
    }
    for axis_id, column in STANCE_COLUMNS:
        cells[column] = None if stances is None else stances.get(axis_id)
    for axis_id, column in STANCE_COLUMNS:
        cells[f"raw_{column}"] = None if raw_stances is None else raw_stances.get(axis_id)
    return cells

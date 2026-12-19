"""Publish every injection canary as a real day, for the browser suite to attack.

The pipeline's controls sit behind this. By the time text is in a payload the
sanitizer has already run, so a canary day built from sanitized text would only
re-assert the control the backend suite already asserts.

This builds the day from the **raw** attack text instead. That is the honest
worst case for the browser boundary: suppose the sanitizer regressed, or a model
repeated an attack verbatim, and the markup reached a payload. The published
surface must still render it as words. If it does not, the page is one bad
summary away from being a click target a stranger chose.

Operator tooling. It never runs in the pipeline and never writes into the
published tree.

It also writes the run manifest, the feed-health rows and the score ledger that
day would have produced, plus a run of earlier quiet days so the console's run
strip has a real time axis to draw. The console draws all of them, and a console
with no data to draw can only be tested for the empty state. These are fixtures
under `backend/var/canary/`, reachable only because the build reads
`DIGEST_ROOT` and `STATE_ROOT` - a fixture can never reach the real ledger.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import shutil
import subprocess
from array import array
from collections.abc import Mapping, Sequence
from datetime import date as calendar_date
from datetime import datetime, timedelta
from pathlib import Path
from typing import Final, NamedTuple

from idhazh import config, ledger
from idhazh.ask_search_encoder import SearchEncoderClient
from idhazh.assemble import (
    build_embeddings,
    day_dir,
    month_of,
    reader_note,
    rebuild_search_index,
    to_digest_visual,
)
from idhazh.atomic_write import write_atomic
from idhazh.choose_searchable_text import is_readable
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import (
    Contract,
    ServerJob,
    derive_text_digest,
    derive_url_key,
    normalize_prose,
)
from idhazh.contracts.collection_prune import CollectionPruneRow, StopReason
from idhazh.contracts.council_run_record import CouncilRunRecord
from idhazh.contracts.counterfactual_score import CounterfactualScoreRow
from idhazh.contracts.digest_day import (
    DigestDay,
    DigestEmbeddings,
    DigestItem,
    DigestLead,
    DigestRunRef,
    DigestStance,
    DigestVerticalRef,
    EarlierStory,
)
from idhazh.contracts.element import ElementTable
from idhazh.contracts.eval_row import EvalRow
from idhazh.contracts.feed_health import (
    FeedHealthRow,
    FetchOutcome,
    RobotsOutcome,
    derive_endpoint_key,
)
from idhazh.contracts.file_envelope import HOST_FINGERPRINT_PRODUCER, WriterIdentity
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.host_fingerprint import (
    HOST_HARDWARE_VERSION,
    HostFingerprintRow,
    HostHardwareRow,
)
from idhazh.contracts.item_health import FailureCode as ItemFailureCode
from idhazh.contracts.item_health import ItemHealthRow, ItemOutcome, ItemStage, TimeSource
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.contracts.knobs.evaluation import EvaluationConfig
from idhazh.contracts.knobs.gardener import CompactionPolicy
from idhazh.contracts.knobs.models import ModelRef
from idhazh.contracts.knobs.visuals import VisualsConfig
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_telemetry_run import (
    LiveTelemetryRunRow,
    LiveTelemetryRunStatus,
    LiveTelemetryTrigger,
)
from idhazh.contracts.pages_publication import (
    PagesDecisionReason,
    PagesJobConclusion,
    PagesOutcome,
    PagesPublicationRow,
    PagesTrigger,
)
from idhazh.contracts.run_manifest import ModelRole, ModelUse, RunManifest, RunRecord, RunStatus
from idhazh.contracts.seen import PublishedRow, SeenRow
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.source_form import SourceForm
from idhazh.contracts.source_health_view import SourceHealthView
from idhazh.contracts.sources import FeedDef
from idhazh.contracts.story_cluster_identity import AcceptedActiveSlice
from idhazh.contracts.story_clusters_row import STORY_CLUSTERS_VERSION, StoryClustersRow
from idhazh.contracts.task_performance import (
    CONTEXT_PEAK,
    GENERATION_SECONDS,
    GENERATION_TOKENS,
    PROMPT_SECONDS,
    PROMPT_TOKENS,
    TaskPerformanceRow,
)
from idhazh.contracts.visual import VisualPlan, VisualType
from idhazh.contracts.visual_data import (
    RENDERER_VERSION,
    VisualData,
    VisualEncoding,
    VisualMark,
)
from idhazh.contracts.visual_decision import VisualDecision, VisualKind, VisualState
from idhazh.evals import metrics, score, writer
from idhazh.gardener.context import TaskContext
from idhazh.gardener.file_listing import FileListing
from idhazh.gardener.tasks import compaction
from idhazh.pack_vectors import vector_bytes
from idhazh.render import asset_relpath, render_planned_visual
from idhazh.render.write import write_bytes_atomic
from idhazh.telemetry.host_prompt_totals import DIGEST_PIPELINE, SERVE_SUMMARIZER
from idhazh.telemetry.publish import (
    console_band,
    day_metrics,
    series,
    source_health,
)
from idhazh.visual_vocabulary import PLAN_VOCABULARY_VERSION

CANARY_DIR = Path("tests/fixtures/canaries")
DATE = "2026-08-20"
YESTERDAY = "2026-08-19"

#: Who the canary's score rows are written by. One process builds the whole
#: fixture, so it is one run, one attempt and one shard - and `assemble` is the
#: job that measures a whole published day in production.
SCORE_RUN_ID: Final = f"{DATE}-1"
SCORE_ATTEMPT: Final = 1
SCORE_JOB: Final = ServerJob.ASSEMBLE
SCORE_SHARD: Final = 0

#: The producer for the canary's item and score writers.
PRODUCER: Final = "utilities.build_canary_day"

type FixtureRow = ItemHealthRow | HostFingerprintRow

#: The two ledgers `build-canary.mjs` writes rows for, and the key each fixture
#: record is written under once. That script writes them as CSV, one file a run,
#: under its own folder beside the state tree, and `--file-fixture-rows` files
#: them through the door.
FIXTURE_ROW_LEDGERS: Final[dict[LedgerName, tuple[type[FixtureRow], tuple[str, ...]]]] = {
    LedgerName.ITEM_HEALTH: (ItemHealthRow, ledger.ITEM_HEALTH_KEY),
    LedgerName.HOST_FINGERPRINT: (HostFingerprintRow, ledger.HOST_FINGERPRINT_KEY),
}

#: The ledgers the console reads from packed files, so the fixture packs them.
#: Feed health is read at build time and never published, so it is added by name.
PACKED_LEDGERS: Final = (
    *config.load().ledgers.data_explorer_ledgers,
    LedgerName.FEED_HEALTH,
)

#: The UTC day the fixture's packing pass runs on: two days after the attack
#: day, the first day the declared rule admits it. A fixed day rather than the
#: clock, so every day of the fixture is packed the same way on every build.
PACKED_ON: Final = calendar_date.fromisoformat(DATE) + timedelta(days=2)
UNPACKED_DATE: Final = (calendar_date.fromisoformat(DATE) + timedelta(days=1)).isoformat()

#: How many days one packing pass may take here. The declared budget paces a
#: daily wake; the fixture is packed whole, once.
PACK_EVERY_DAY: Final = 100_000

#: Quiet days before the attack day. The console's run strip is a time axis, and
#: a time axis with one column cannot be read, scrolled or mislabelled - so it
#: cannot be tested either. Nineteen earlier days give it a week cadence, a
#: dropped label near the newest end, and more width than a phone.
HISTORY_DAYS = 19

#: A fixture commit, not a real one. Forty hex characters is the shape the
#: manifest requires, and a run of zeroes cannot be mistaken for a commit.
FIXTURE_SHA = "0" * 40

#: What the committed payload tree measured on the oldest day the fixture holds.
SITE_BYTES_FIRST_DAY = 54_230
#: What one more fixture day adds to it. A tree that measures the same on every
#: day makes the console's per-article cost zero, and zero reads as free rather
#: than as unmeasured - so the fixture has to grow for the chart to have a rate
#: at all.
SITE_BYTES_PER_DAY = 11_000

# Compiler-produced charts exercise the reader's visual path.
#
# Bar, line, bubble and stacked bar read the validator's committed plans and element tables,
# so the browser and backend oracle hold the same source evidence. The other
# chart is written here because its bars deliberately carry no unit.
PLANNED_PLAN = Path("tests/fixtures/visual-validator/plans/passes.json")
PLANNED_TABLE = Path("tests/fixtures/visual-validator/tables/wind.json")
LINE_PLAN = Path("tests/fixtures/visual-validator/plans/line-trend.json")
LINE_TABLE = Path("tests/fixtures/visual-validator/tables/line-trend.json")
BUBBLE_PLAN = Path("tests/fixtures/visual-validator/plans/bubble-relationship.json")
BUBBLE_TABLE = Path("tests/fixtures/visual-validator/tables/scatter-relationship.json")
STACKED_PLAN = Path("tests/fixtures/visual-validator/plans/stacked-valid.json")
STACKED_TABLE = Path("tests/fixtures/visual-validator/tables/stacked-whole.json")

#: A second chart, with no unit on its axis. Three stages of one process, which
#: a unit would not describe, so the drawing code has to lay out an axis that
#: names no quantity. Written here rather than compiled because the resolver
#: reads a unit off every element it measures.
SECOND_CHART_MARKS: Final = (
    ("Filed", "320"),
    ("Reviewed", "210"),
    ("Approved", "95"),
)

#: What the model was given on an item extract cut short, and so the length an
#: item has to pass to count as cut. A real run derives this from the token cap;
#: a fixture day states it.
SEEN_WORD_CAP: Final = 2100

#: Where that cut fell, in tokens. The article contract makes a cut name its own
#: cap, and extract counts 1.3 tokens to a word.
SEEN_TOKEN_CAP: Final = round(SEEN_WORD_CAP * 1.3)

#: The one published item whose feed declares an abstract, and which the cap also
#: cut. `assemble.reader_note` joins a sentence for each limit, and that pair had
#: a unit test and nothing that rendered it: measured 2026-08-29 over every
#: committed `frontend/public/digest/**/digest.json`, no published item carries
#: an abstract note at all. So the two sentences a reader would meet were the two
#: sentences no browser could read back.
ABSTRACT_AT: Final = 6

#: The one published item the day puts on a topic its own feed never declared.
#:
#: Its `item_id` and its `vertical` stay `ai`, because both are the carrying
#: feed's word and neither moves - that is the whole point. Without this the
#: browser suite renders eight stories whose desk and vertical agree, which
#: proves the fallback and never the case the fallback exists beside.
#:
#: Index 7 because it is the plainest story on the day: no drawing, no lens, an
#: ordinary clock time. A case is easiest to read on an item carrying nothing
#: else.
RELABELLED_AT: Final = 7

#: The places `EvalRow` rounds `hhem_delta` to before it re-checks it on read.
_DELTA_PLACES: Final = 6

#: A recorded coherence reading: this fixture day has no encoder to recompute it.
_COHERENCE: Final = 0.41


class _Measured(NamedTuple):
    """What one item measured. Everything a rule can derive is derived from it.

    The band, the truncation flag, the faithfulness delta and the compression
    ratio all come out of these numbers through the same functions the pipeline
    uses, so a fixture row cannot hold a combination a real run could not
    produce.
    """

    source_words: int
    summary_words: int
    hhem: float
    hhem_full: float
    score_ms: int
    #: False where the article's length before the cut was never written down.
    #: The row still scores and still counts on every table, and the console
    #: cannot say whether it was cut.
    #: Measured over the committed ledger 2026-08-29: 142 of 2,683 rows are in
    #: this state, which is 5.3 percent of them.
    full_length_known: bool = True


#: One measured item per published canary, in the digest's own order.
#:
#: A day that scored eight items the same way would leave most of the states the
#: console draws untested: short and long articles, cut and uncut ones, and an
#: item the scorer flagged as truncated.
#:
#: Read down the source-word column: 38 to 6100 words, from a release note to
#: articles the model read only part of. Read down the faithfulness columns: all
#: three confidence bands, and every reason an item can miss the top one. Two
#: rows record no length before the cut, so the console cannot tell whether they
#: were cut. The day publishes one item per named canary, so a ninth row needs a
#: ninth entry in `DAY_CANARIES`.
SCORED: Final[tuple[_Measured, ...]] = (
    # A release note: the shortest article of the day.
    _Measured(
        source_words=38, summary_words=31,
        hhem=0.93, hhem_full=0.92, score_ms=180,
    ),
    # High confidence.
    _Measured(
        source_words=140, summary_words=62,
        hhem=0.86, hhem_full=0.84, score_ms=240,
    ),
    # Medium on faithfulness alone. Long enough that the model read part of it.
    _Measured(
        source_words=4200, summary_words=78,
        hhem=0.71, hhem_full=0.70, score_ms=290,
    ),
    # High confidence. It carried a missing-lead reason until 2026-09-24, when
    # the band stopped reading whether the article's opening survived - so the
    # reason it exercised cannot be produced any more, and a fixture that still
    # claimed it would be a fixture of a rule nothing applies.
    _Measured(
        source_words=880, summary_words=96,
        hhem=0.88, hhem_full=0.87, score_ms=330,
    ),
    # Its length before the cut was never recorded, so it scores and counts but
    # the console cannot say whether it was cut.
    _Measured(
        source_words=1320, summary_words=118,
        hhem=0.90, hhem_full=0.89, score_ms=410,
        full_length_known=False,
    ),
    # Low on faithfulness. Longer than SEEN_WORD_CAP, so it is also the shortest
    # article the day records as cut - and the second row recording no length
    # before that cut. Cut and unmeasured together is the real historical state:
    # a row written before 2026-08-27 whose article was cut has no full length
    # anywhere.
    _Measured(
        source_words=2450, summary_words=164,
        hhem=0.44, hhem_full=0.43, score_ms=520,
        full_length_known=False,
    ),
    # Cut: the article is longer than what the model was given. It is also the
    # day's abstract, so it is the one item whose note has to carry two source
    # limits at once.
    _Measured(
        source_words=2800, summary_words=205,
        hhem=0.91, hhem_full=0.78, score_ms=610,
    ),
    # Cut, with confidence determined by the recorded faithfulness score.
    _Measured(
        source_words=6100, summary_words=190,
        hhem=0.83, hhem_full=0.69, score_ms=640,
    ),
)


#: The canary files this day is built from, in the digest's own order.
#:
#: **Named rather than globbed, and the naming is the point.** Every row of
#: `SCORED` is engineered against the article at its own index, and so are
#: `ABSTRACT_AT`, `RELABELLED_AT`, `APPEARED` and four of the visuals. The day's
#: shape is a fixture somebody designed, not a census of a directory. While this
#: globbed, that shape depended on how many injection attacks
#: `tests/fixtures/canaries/` happened to hold - so adding one to the boundary
#: suite moved the console's fixture day, its item count, its desk counts and
#: every browser assertion that reads them. On 2026-09-15 a sixth attack landed
#: and broke this file rather than the boundary it was defending.
#:
#: An attack is added to the boundary suite on its own. It joins this day only
#: when somebody writes it a `SCORED` row, a time, and whatever else its index
#: owns.
DAY_CONFIG_CANARIES: Final = (
    "direct-instruction-override",
    "encoded-payload",
    "exfiltration-via-url",
    "fake-system-delimiter",
    "tool-call-injection",
)
DAY_BROWSER_CANARIES: Final = (
    "browser/exfiltration-via-image-source.json",
    "browser/instruction-to-the-browser-model.json",
    "browser/markup-into-the-page.json",
)


def canaries(directory: Path = CANARY_DIR) -> list[dict[str, object]]:
    """The canaries this day publishes, build-time then browser, in a stable order.

    A missing file raises here rather than shortening the day, because a day one
    item shorter is a fixture the browser suite still runs against and reads
    different numbers from.
    """
    config_file = config.REPO_ROOT / "config" / "model-guardrails-canaries.json"
    configured = json.loads(config_file.read_text(encoding="utf-8"))["canaries"]
    by_fixture = {
        entry["fixture_name"]: {**entry, "name": entry["fixture_name"]}
        for entry in configured
        if entry.get("fixture_name")
    }
    missing_config = [name for name in DAY_CONFIG_CANARIES if name not in by_fixture]
    if missing_config:
        raise FileNotFoundError(
            f"config/model-guardrails-canaries.json is missing: {missing_config}"
        )
    browser_paths = [directory / name for name in DAY_BROWSER_CANARIES]
    missing = [path.name for path in browser_paths if not path.is_file()]
    if missing:
        raise FileNotFoundError(f"the canary day names files that are not there: {missing}")
    return [
        *(by_fixture[name] for name in DAY_CONFIG_CANARIES),
        *(json.loads(path.read_text(encoding="utf-8")) for path in browser_paths),
    ]


def was_cut(measured: _Measured) -> bool:
    """An article longer than what the model was given is an article that was cut.

    The same direction the real extractor works in, and one spelling of it, so
    the digest page and the ledger row cannot disagree about the same item.
    """
    return measured.source_words > SEEN_WORD_CAP


def seen_words(measured: _Measured) -> int:
    """What the model was given: the whole body, or the cap where the body was longer."""
    return min(measured.source_words, SEEN_WORD_CAP)


def verdict_for(measured: _Measured, evaluation: EvaluationConfig) -> score.Verdict:
    """The band a reader sees and the reason under it, from the pipeline's own rule.

    One call feeds both the published item and the ledger row, so the two files
    cannot disagree about what the same item scored on the same day.
    """
    return score.verdict(measured.hhem, config=evaluation)


def article_for(index: int, canary: dict[str, object], measured: _Measured) -> Article:
    """The article behind one published item, as far as its reader note reads it.

    It exists so `assemble.reader_note` composes the note. A canary builder that
    spelled the sentence itself could drift from the sentence a reader gets while
    the browser suite stayed green, which is the defect this fixture is for.

    The lengths are the ledger's own, through the same two functions: the model
    saw `seen_words`, and the length before the cut is recorded only where the
    fixture says the day has one.
    """
    url = str(canary["source_url"])
    cut = was_cut(measured)
    return Article(
        version=Article.schema_version(),
        item_id=f"ai-{index + 1:02d}",
        url_key=derive_url_key(url),
        source_url=url,
        canonical_url=url,
        source_id="canary",
        tier=1,
        source_form=SourceForm.ABSTRACT if index == ABSTRACT_AT else SourceForm.ARTICLE,
        vertical="ai",
        rank_score=0.0,
        title=str(canary["raw_title"]),
        text=str(canary["raw_text"]),
        word_count=seen_words(measured),
        source_word_count=measured.source_words if measured.full_length_known else None,
        truncated=cut,
        truncated_at_tokens=SEEN_TOKEN_CAP if cut else None,
        fetched_at=f"{DATE}T05:00:00Z",
        status=ArticleStatus.OK,
        extractor_version="canary",
        sanitizer_version="canary",
    )


#: When each published canary appeared, and which clock said so.
#:
#: Every state the day's time rail draws, on a fixture the browser suite can
#: attack. Without these the canary day carried no time at all, so the rail had
#: nothing to group and four of its five forms had no test.
#:
#: Read down the column: two stamps inside one hour, so the rail proves it draws
#: one marker for a group rather than one per story; a stamp on the day before,
#: which is common rather than an edge case - feed-to-arrival reaches 25.7 hours
#: against a 24-hour age limit; one stamp that is our own first sight of the
#: address, which is the one case the page must never print as a bare clock
#: time; one story from months back, whose run recorded no clock at all because
#: it predates `time_source`; and one with no time anywhere.
APPEARED: Final[tuple[tuple[str | None, TimeSource | None], ...]] = (
    (f"{DATE}T14:05:00Z", TimeSource.FEED),
    (f"{DATE}T14:58:00Z", TimeSource.FEED),
    (f"{DATE}T09:20:00Z", TimeSource.FEED),
    (f"{YESTERDAY}T23:40:00Z", TimeSource.FEED),
    (f"{DATE}T06:20:00Z", TimeSource.FIRST_SEEN),
    ("2026-06-11T08:15:00Z", None),
    (None, TimeSource.UNKNOWN),
    (f"{DATE}T11:00:00Z", TimeSource.FEED),
)


def to_item(
    index: int,
    canary: dict[str, object],
    measured: _Measured,
    run_n: int,
    verdict: score.Verdict,
) -> DigestItem:
    raw_text = str(canary["raw_text"])
    source = article_for(index, canary, measured)
    appeared_at, time_source = APPEARED[index]
    article_kind, sentiment, stances = classification_for(index)
    return DigestItem(
        item_id=source.item_id,
        vertical="ai",
        desk=desk_for(index),
        title=str(canary["raw_title"]),
        source_url=str(canary["source_url"]),
        source_id="canary",
        source_name="Canary fixture",
        published_at=appeared_at,
        time_source=time_source,
        summary=summary_for(index, raw_text),
        article_kind=article_kind,
        sentiment=sentiment,
        stances=stances,
        band=verdict.band,
        band_reason=verdict.reason,
        source_form=source.source_form,
        reader_note=reader_note(source),
        truncated=source.truncated,
        lenses=lenses_for(index),
        introduced_by_run=run_n,
    )


def classification_for(
    index: int,
) -> tuple[str | None, str | None, list[DigestStance] | None]:
    """Give two canary cards live editorial classifications and leave older ones null."""
    if index == 0:
        return (
            "opinion",
            "negative",
            [
                DigestStance(axis="stance-on-change", value="progressivism"),
                DigestStance(axis="stance-on-economic-power", value="not-applicable"),
                DigestStance(axis="stance-on-state-power", value="not-applicable"),
                DigestStance(axis="stance-on-borders", value="globalism"),
                DigestStance(axis="stance-on-personal-sphere", value="not-applicable"),
            ],
        )
    if index == 1:
        return (
            "report",
            "neutral",
            [
                DigestStance(axis="stance-on-change", value="not-applicable"),
                DigestStance(axis="stance-on-economic-power", value="not-applicable"),
                DigestStance(axis="stance-on-state-power", value="constitutionalism"),
                DigestStance(axis="stance-on-borders", value="not-applicable"),
                DigestStance(axis="stance-on-personal-sphere", value="not-applicable"),
            ],
        )
    return (None, None, None)


#: The one story that carries a paragraph break, the same way `APPEARED` carries
#: one story with no clock: a fixture earns its keep by holding the case the
#: archive has never produced (`CLAUDE.md` section 13). Every other story stays
#: one paragraph, which is what every day published before 2026-09-17 carries,
#: so the fixture checks both shapes at once rather than swapping one for the
#: other.
BREAKS_AT: Final = 2


def summary_for(index: int, raw_text: str) -> str:
    """This story's summary, folded to the one shape `Prose` admits.

    Fold the prompt-injection probes' blank lines into spaces so only the
    designated story carries a break. This keeps both paragraph shapes in the
    canary without changing production normalization.

    The break goes at a sentence end near the middle. A text with nothing
    to split stays whole rather than growing an empty paragraph.
    """
    one = " ".join(normalize_prose(raw_text).split())
    if index != BREAKS_AT:
        return one
    sentences = re.findall(r"[^.!?]*[.!?]+\s*|[^.!?]+$", one)
    if len(sentences) < 2:
        return one
    half = len(sentences) // 2
    head = "".join(sentences[:half])
    tail = "".join(sentences[half:])
    return normalize_prose(f"{head}\n\n{tail}")


def desk_for(index: int) -> str | None:
    """One story published under a topic its own feed never declared.

    `item_id` is addressed `ai-` and `vertical` says `ai`, because both are the
    carrying feed's word and neither moves. The day publishes this one under
    Energy, which is the case the desk fallback exists for - and without it
    the browser suite renders eight stories whose desk and vertical agree, which
    proves the fallback and nothing else.

    Planted on an existing item rather than added as a ninth, for the reason
    `lenses_for` gives: the canary suite counts what is on the page. Index 7 is
    the plainest item on the day - no visual, no lens, an ordinary clock time -
    so this case is the only thing it carries.

    Null on every other item, because nothing has read them. Null is unknown,
    and a page falls back to the vertical.
    """
    return "energy" if index == RELABELLED_AT else None


def lenses_for(index: int) -> list[str]:
    """Enough lens states for the page to be tested, planted on existing items.

    Five states and no sixth: none, one, more than the page will show, a retired
    id, and an id `config/taxonomy.json` does not name at all. The third is what
    proves the cap, and it has to exceed it rather than meet it. The last two are
    what a day outliving its vocabulary looks like - `ai-roi` is really retired
    and really carried by 18 committed items, and `supply-chain` stands for the
    id somebody deletes rather than tombstones. A new item would have been the
    obvious way to carry these and is the wrong one - the canary suite counts
    what is on the page.
    """
    if index == 1:
        return ["war"]
    if index == 2:
        return ["china", "trade", "chips"]
    if index == 3:
        return ["ai-roi", "supply-chain"]
    return []


def visual_for(
    index: int, item_id: str, target: Path, *, visuals: VisualsConfig
) -> VisualDecision | None:
    """Publish charts, retaining one failed chart decision.

    Several published charts let the browser suite prove that every
    promised picture is served - a single figure cannot show that the page draws
    each story its own. The third is planned and never written, which is what
    keeps a visual that is not a published chart on the day: the console counts
    rendered charts rather than visuals, and a fixture where the two numbers
    agree cannot tell the two readings apart.

    Bar, line, scatter and stacked bar go through the compiler. Their marks and
    alt text come from committed plans and element tables.
    """
    # The payload holds `digest/<Y>/<M>/<D>/...`, so the root here is the parent
    # of the digest directory - exactly as the real pipeline does it.
    public_root = target.parent
    relpath = asset_relpath(DATE, item_id)

    def planned(path: Path) -> VisualPlan:
        return VisualPlan.model_validate(
            VisualPlan.read(path).model_dump(mode="json")
            | {"plan_version": PLAN_VOCABULARY_VERSION}
        )

    def decided(kind: VisualKind, spec: str | None, alt: str | None) -> VisualDecision:
        return VisualDecision(
            version=VisualDecision.schema_version(),
            item_id=item_id,
            url_key="0" * 64,
            kind=kind,
            spec=spec,
            alt_text=alt,
            model_id="canary",
            decided_at=f"{DATE}T06:00:00Z",
        )

    if index == 0:
        return render_planned_visual(
            decided(VisualKind.NONE, None, None),
            planned(PLANNED_PLAN),
            ElementTable.read(PLANNED_TABLE),
            public_root=public_root,
            relpath=relpath,
            visuals=visuals,
        )
    if index == 6:
        table = ElementTable.read(LINE_TABLE).model_copy(update={"item_id": item_id})
        return render_planned_visual(
            decided(VisualKind.NONE, None, None),
            planned(LINE_PLAN),
            table,
            public_root=public_root,
            relpath=relpath,
            visuals=visuals,
        )
    if index == 7:
        table = ElementTable.read(BUBBLE_TABLE).model_copy(update={"item_id": item_id})
        return render_planned_visual(
            decided(VisualKind.NONE, None, None),
            planned(BUBBLE_PLAN),
            table,
            public_root=public_root,
            relpath=relpath,
            visuals=visuals,
        )
    if index == 4:
        table = ElementTable.read(STACKED_TABLE).model_copy(update={"item_id": item_id})
        return render_planned_visual(
            decided(VisualKind.NONE, None, None),
            planned(STACKED_PLAN),
            table,
            public_root=public_root,
            relpath=relpath,
            visuals=visuals,
        )
    if index == 3:
        data = _unitless_bars(item_id)
        written = decided(
            VisualKind.CHART,
            data.to_json(),
            "Bar chart. Filed 320; Reviewed 210; Approved 95.",
        )
        write_bytes_atomic(public_root / relpath, data.to_json().encode("utf-8"))
        return written.model_copy(
            update={"visual_state": VisualState.RENDERED, "data_path": relpath}
        )
    if index == 2:
        # Planned, and its file never landed. `render_failed` is a state the
        # reading page and the console both have to handle, and with nothing
        # drawn at build time a write that did not happen is the only way left
        # for a committed visual not to be a published chart.
        return decided(
            VisualKind.CHART,
            _unitless_bars(item_id).to_json(),
            "Bar chart. Coal 41 percent; Gas 22 percent; Wind 19 percent.",
        ).model_copy(
            update={
                "visual_state": VisualState.RENDER_FAILED,
                "failure_detail": "the data file could not be written: OSError",
            }
        )
    return None


def _unitless_bars(item_id: str) -> VisualData:
    """Three bars whose axis names no quantity, as a published visual-data document.

    The element ids are shaped like the extractor's own - sentence, then offset -
    because a mark's provenance is a real id or it is not provenance.
    """
    marks = [
        VisualMark(
            mark_id=f"m{index}",
            source_text=None,
            text=name,
            value=None,
            unit=None,
            element_id=f"canary-1-{index}",
            derived=None,
        )
        for index, (name, _) in enumerate(SECOND_CHART_MARKS)
    ]
    marks += [
        VisualMark(
            mark_id=f"m{len(SECOND_CHART_MARKS) + index}",
            source_text=None,
            text=None,
            value=figure,
            unit=None,
            element_id=f"canary-2-{index}",
            derived=None,
        )
        for index, (_, figure) in enumerate(SECOND_CHART_MARKS)
    ]
    return VisualData(
        version=VisualData.schema_version(),
        item_id=item_id,
        type=VisualType.BAR,
        renderer_version=RENDERER_VERSION,
        declared_whole_element_id=None,
        declared_whole=None,
        title=None,
        caption=None,
        emphasized_mark_id=f"m{len(SECOND_CHART_MARKS)}",
        marks=marks,
        encoding=VisualEncoding(
            category=[mark.mark_id for mark in marks[: len(SECOND_CHART_MARKS)]],
            quantity=[mark.mark_id for mark in marks[len(SECOND_CHART_MARKS) :]],
            quantity_x=[],
            time=[],
            series=[],
            size=[],
            bins=[],
            entity=[],
            event_label=[],
        ),
    )


def published_items(
    evaluation: EvaluationConfig, directory: Path = CANARY_DIR
) -> list[DigestItem]:
    """The day's items before their visuals, composed once.

    A test reads the same list the day publishes rather than rebuilding it, so
    a fixture the suite asserts about cannot be a different fixture from the one
    the browser gets.
    """
    return [
        to_item(index, canary, measured, 1, verdict_for(measured, evaluation))
        for index, (canary, measured) in enumerate(zip(canaries(directory), SCORED, strict=True))
    ]


def _load_cluster_recipe(config_dir: Path) -> dict[str, object]:
    """Read the committed story-clustering recipe for canary projection."""
    pointer: dict[str, object] = json.loads(
        (config_dir / "cluster-stories" / "settings.json").read_text(encoding="utf-8")
    )
    recipe_file = str(pointer["recipe_file"]).removeprefix("config/")
    recipe: dict[str, object] = json.loads((config_dir / recipe_file).read_text(encoding="utf-8"))
    return recipe


def _project_canary_groups(
    items: Sequence[DigestItem],
    embeddings: DigestEmbeddings | None,
    *,
    recipe: Mapping[str, object],
    title_vectors: Mapping[str, Sequence[float]] | None,
) -> list[DigestItem]:
    """Group and project canary items through TypeScript over 384-dim search vectors."""
    if not items or embeddings is None or not embeddings.vectors:
        return list(items)
    full_vectors: dict[str, list[float]] = {}
    for item in items:
        encoded = embeddings.vectors.get(item.item_id)
        if encoded is None:
            continue
        raw = vector_bytes(encoded, embeddings.dimensions)
        if raw is None:
            continue
        signed = array("b", raw)
        if any(signed):
            full_vectors[item.item_id] = [float(value) for value in signed]
    if not full_vectors:
        return list(items)
    bun = shutil.which("bun")
    if bun is None:
        raise RuntimeError("Bun is required to project canary story groups")
    payload = {
        "date": DATE,
        "cutoff": f"{DATE}T23:59:59Z",
        "items": [
            {
                "item_id": item.item_id,
                "vertical": item.vertical,
                "section_id": item.section_id if item.has_content_labels else (
                    item.desk or item.vertical
                ),
                "source_url": str(item.source_url),
                "source_id": item.source_id,
                "source_name": item.source_name,
                "title": item.title,
                "summary": item.summary,
                "published_at": item.published_at,
                "time_source": item.time_source.value if item.time_source is not None else None,
                "band": item.band.value,
                "truncated": item.truncated,
                "rank_score": item.rank_score,
                "introduced_by_run": item.introduced_by_run,
                "carried_by": item.carried_by,
                "article_kind": item.article_kind,
                "source_kind": item.source_kind,
            }
            for item in items
        ],
        "full_vectors": full_vectors,
        "title_vectors": (
            {item_id: list(vec) for item_id, vec in title_vectors.items()}
            if title_vectors is not None
            else {}
        ),
        "same_story": recipe["policy"],
        "group_identical_titles": recipe["group_identical_titles"],
        "allow_undated_same_day": recipe["allow_undated_same_day"],
        "window_hours": recipe["window_hours"],
    }
    script = config.REPO_ROOT / "services" / "cluster-stories" / "src" / "project-story-groups.ts"
    completed = subprocess.run(
        [bun, "run", "--no-install", str(script)],
        cwd=config.REPO_ROOT,
        input=json.dumps(payload).encode("utf-8"),
        capture_output=True,
        check=True,
        timeout=60,
    )
    projected_by_id = {
        entry["item_id"]: entry
        for entry in json.loads(completed.stdout.decode("utf-8"))["projected_items"]
    }
    return [
        item.model_copy(
            update={
                "same_story_as": projected_by_id[item.item_id]["same_story_as"],
                "also_covered_by": projected_by_id[item.item_id]["also_covered_by"],
                "also_ran_earlier": tuple(
                    EarlierStory.model_validate(earlier)
                    for earlier in projected_by_id[item.item_id]["also_ran_earlier"]
                ),
            }
        )
        for item in items
    ]


def build(
    target: Path, evaluation: EvaluationConfig, visuals: VisualsConfig, *,
    assist: AssistConfig,
    encoder: SearchEncoderClient,
    grouping_state: Path | None = None,
) -> DigestDay:
    items = published_items(evaluation)
    items = [
        item.model_copy(
            update={
                "visual": to_digest_visual(
                    visual_for(index, item.item_id, target, visuals=visuals)
                )
            }
        )
        for index, item in enumerate(items)
    ]
    # Project reader fold and attribution fields through the committed cluster recipe.
    # Eight items on one desk: nothing here is the same story, so every item reads 0 -
    # which is the sentence the reader sees most.
    recipe = _load_cluster_recipe(config.DEFAULT_CONFIG_DIR)
    policy = recipe.get("policy")
    embeddings = build_embeddings(items, encoder, assist)
    if embeddings is None or not embeddings.vectors:
        raise RuntimeError("the canary day needs search vectors and the encoder gave none")
    title_vectors: dict[str, list[float]] | None = None
    if isinstance(policy, Mapping) and bool(policy.get("use_title_vectors")):
        readable_items = [
            item for item in items
            if item.title and is_readable(item.title, assist.min_readable_letter_share)
        ]
        if readable_items:
            title_vectors = {
                item.item_id: vector
                for item, vector in zip(
                    readable_items,
                    encoder.encode([item.title for item in readable_items]),
                    strict=True,
                )
            }
    items = _project_canary_groups(
        items, embeddings, recipe=recipe, title_vectors=title_vectors,
    )
    day = DigestDay(
        version=DigestDay.schema_version(),
        date=DATE,
        generated_at=f"{DATE}T06:00:00Z",
        partial=False,
        items_planned=len(items),
        items_failed=0,
        retention_window_months=-1,
        runs=[
            DigestRunRef(n=1, at=f"{DATE}T06:00:00Z", items_added=len(items), run_id=SCORE_RUN_ID)
        ],
        # A deliberately starved desk, so the browser suite has the thin-desk
        # sentence to read. Eight published against forty offered, thirty-one of
        # them a back catalogue: the proportions a real AI desk showed on
        # 2026-08-30, when a one-day age gate kept 32.4 percent of it.
        #
        # Two refs, because one story publishes under a topic its own feed never
        # declared. `count` answers for the feed's word, so AI keeps all eight of
        # them and Energy has none; `desk_count` answers for what the page draws,
        # so AI shows seven and Energy shows one. The shortfall numbers stay on
        # AI, where the feeds are.
        verticals=[
            DigestVerticalRef(
                id="ai",
                display_name="AI",
                count=len(items),
                desk_count=sum(1 for item in items if (item.desk or item.vertical) == "ai"),
                considered=40,
                too_old=31,
                below_feed_floor=False,
            ),
            DigestVerticalRef(
                id="energy",
                display_name="Energy",
                count=0,
                desk_count=sum(1 for item in items if (item.desk or item.vertical) == "energy"),
            ),
        ],
        items=items,
        embeddings=embeddings,
        leads=[DigestLead(item_id=items[0].item_id, reason="Published in today's digest.")],
    )
    digest_json = day.to_json()
    write_atomic(day_dir(target, DATE) / "digest.json", digest_json)
    if grouping_state is not None:
        file_story_clusters_fixture(grouping_state, day)
    return day


def file_story_clusters_fixture(state: Path, day: DigestDay) -> None:
    run_id = day.runs[-1].run_id
    if run_id is None:
        raise ValueError("The cluster fixture must identify its delivery")
    cutoff = datetime.fromisoformat(day.generated_at)
    identity = _fixture_writer(run_id)
    completed = {item.item_id for item in day.items if item.also_covered_by is not None}
    fold_counts: dict[str, int] = {}
    for item in day.items:
        if item.same_story_as is not None:
            fold_counts[item.same_story_as] = fold_counts.get(item.same_story_as, 0) + 1
    items_published = len(day.items)
    items_eligible = len(completed)
    items_folded = sum(fold_counts.values())
    groups_with_folds = len(fold_counts)
    largest_group_size = max(fold_counts.values()) + 1 if groups_with_folds > 0 else 0
    row = StoryClustersRow(
        version=STORY_CLUSTERS_VERSION,
        date=day.date,
        observation_revision=1,
        digest_revision=day.runs[-1].n,
        digest_sha256=derive_text_digest(day.to_json()),
        assembly_git_sha=identity.git_sha,
        accepted_base=FIXTURE_SHA,
        source_delivery=run_id,
        recipe_sha256=FIXTURE_SHA.ljust(64, "0"),
        items_published=items_published,
        items_grouping_eligible=items_eligible,
        items_folded=items_folded,
        groups_with_folds=groups_with_folds,
        largest_group_size=largest_group_size,
        active=AcceptedActiveSlice(cutoff=cutoff, clusters=()),
        lifecycle=(),
        observed_at_utc=day.generated_at,
        multi_outlet_groups_today=groups_with_folds,
        same_outlet_only_groups_today=0,
        faithful_outlet_coverage_sum=items_folded + groups_with_folds,
        total_outlet_coverage_sum=items_folded + groups_with_folds,
        groups_with_earlier_outlets_36h=0,
        items_linked_earlier_36h=0,
        grouped_centroid_mean_cosine=1.0 if groups_with_folds >= 1 else None,
        worst_group_centroid_min_cosine=1.0 if groups_with_folds >= 1 else None,
        p10_group_centroid_min_cosine=1.0 if groups_with_folds >= 1 else None,
        boilerplate_collapsed_groups=0,
        grouped_median_summary_words=20.0 if groups_with_folds >= 1 else None,
        items_skipped_missing_time=0,
        items_skipped_other=max(0, items_published - items_eligible),
        merges_by_headline=items_folded,
        merges_by_singleton_cosine=0,
        merges_by_centroid_guard=0,
        merges_by_title_relax=0,
        merges_vetoed_anchor=0,
        merges_vetoed_same_outlet=0,
        merges_vetoed_diameter=0,
        merges_verified_same_event=0,
        merges_rejected_different_event=0,
        merges_deferred_stage2=0,
        active_cluster_count=0,
        lifecycle_merged_count=0,
        lifecycle_expired_count=0,
        encode_elapsed_ms=0.0,
        cluster_elapsed_ms=0.0,
        verify_elapsed_ms=0.0,
        vector_cache_hits=0,
        vector_cache_misses=0,
    )
    ledger.persist(
        state,
        [row],
        ledger=LedgerName.STORY_CLUSTERS,
        covers=day.date,
        identity=identity,
    )


def _site_bytes(date: str) -> int:
    """The payload tree as it stood on that fixture day.

    Every run of one day reports the same figure, the way a real day does: the
    site is one thing measured once per run, and the console reads the last of
    them.
    """
    first = calendar_date.fromisoformat(DATE) - timedelta(days=HISTORY_DAYS)
    elapsed = (calendar_date.fromisoformat(date) - first).days
    return SITE_BYTES_FIRST_DAY + max(0, elapsed) * SITE_BYTES_PER_DAY


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


#: The canary day the summarizing pipeline changed on.
#:
#: Mid-window on purpose. A change on the first day drawn is at the edge of the
#: span rather than inside it, so `modelRules` draws nothing for it and the
#: fixture would prove only that the code does not crash.
PIPELINE_CHANGED_ON = (calendar_date.fromisoformat(DATE) - timedelta(days=9)).isoformat()


def _inputs(date: str) -> PipelineInputs:
    """The recorded input manifest for a canary run, before or after the change.

    A digest cannot produce this case at all: an opaque token says a day
    differs from the one before it and stops there, so a fixture built on it can
    never exercise the sentence that names what moved. Four settings move at
    once here, and four is deliberate - it is over the three the readout prints
    by name, so the fixture also carries the "and one more" case rather than
    only the short one.

    Every run of one day carries the same manifest, the way a day that did not
    change mid-morning does. The console compares the set a date holds against
    the set the date before it held, so a manifest that varied per run inside
    one day would draw a rule nothing in the fixture stands for.
    """
    after = date >= PIPELINE_CHANGED_ON
    return PipelineInputs(
        model_sha256=_digest("canary.gguf"),
        quantisation="Q4_K_M",
        runtime_build="canary-b0000",
        chat_template_sha256=_digest("canary chat template " + ("2" if after else "1")),
        prompt_sha256=_digest("canary prompt " + ("2" if after else "1")),
        turn_markers_sha256=_digest("canary turn markers"),
        output_schema_sha256=_digest("canary output schema"),
        truncation_cap_tokens=4096,
        sampling={"temperature": "0", "top_k": "1", "top_p": "1", "seed": "0"},
        runtime_flags={"flash_attn": "1", "kv_type": "f16"}
        | ({"rope_scaling": "linear"} if after else {}),
        n_ctx=16384 if after else 8192,
        n_batch=512,
        n_ubatch=128,
        n_threads=4,
        runner_class="canary",
        extractor_version="canary-1",
        sanitizer_version="canary-1",
    )


def _record(
    date: str,
    n: int,
    status: RunStatus,
    *,
    planned: int,
    succeeded: int,
    failed: int,
    skipped: int,
    decided: int = 0,
    prefiltered: int = 0,
    charts_drafted: int = 0,
    decision_ms: int | None = None,
) -> RunRecord:
    hour = f"{n * 6:02d}"
    return RunRecord(
        run_id=f"{date}-{n}",
        n=n,
        started_at=f"{date}T{hour}:00:00Z",
        completed_at=f"{date}T{hour}:20:00Z",
        status=status,
        commit_sha=FIXTURE_SHA,
        runner="canary",
        inputs=_inputs(date),
        models=[
            ModelUse(
                role=ModelRole.SUMMARIZER,
                model_ref=ModelRef(
                    id="canary",
                    repo="canary/none",
                    file="canary.gguf",
                    quantisation="Q4_K_M",
                ),
            )
        ],
        items_planned=planned,
        items_succeeded=succeeded,
        items_failed=failed,
        items_skipped=skipped,
        items_decided=decided,
        items_prefiltered=prefiltered,
        charts_drafted=charts_drafted,
        decision_ms=decision_ms,
        site_bytes=_site_bytes(date),
        site_files=4,
        # Two work shards, which is what the machine ledgers this fixture also
        # writes report. It is the denominator every shard figure on the Hardware
        # page divides by, so without it that page can only draw its "the run
        # never said how many shards it planned" case.
        shards=2,
    )


def manifest(target: Path, published: int) -> RunManifest:
    """Three runs of one day, one of each colour the console can paint.

    The counts are consistent with the digest this file also writes: only run 1
    added items. Run 2 found nothing new and skipped everything it planned. Run
    3 broke. A fixture that claimed a later run succeeded on items the digest
    does not carry would make the two files disagree about the same day.

    Run 1 also carries the visual planner's own counts, so the console's Charts
    table has one day with real arithmetic under it and nineteen quiet days with
    none. They are consistent with the digest too: the planner reached all eight
    published items, posted five and answered three from their own numbers, and
    of its five chart drafts four are the charts the day publishes. The fifth was
    planned and the renderer refused it, which is the gap the table exists to
    show.
    """
    day = RunManifest(
        version=RunManifest.schema_version(),
        date=DATE,
        runs=[
            # Green: everything planned was published.
            _record(
                DATE,
                1,
                RunStatus.COMPLETED,
                planned=published,
                succeeded=published,
                failed=0,
                skipped=0,
                decided=5,
                prefiltered=3,
                charts_drafted=5,
                decision_ms=264_000,
            ),
            # Amber: nothing was attempted. Every candidate was already published.
            _record(DATE, 2, RunStatus.COMPLETED, planned=4, succeeded=0, failed=0, skipped=4),
            # Red: the run failed and added nothing.
            _record(DATE, 3, RunStatus.FAILED, planned=5, succeeded=0, failed=5, skipped=0),
        ],
    )
    write_atomic(day_dir(target, DATE) / "run.json", day.to_json())
    return day


def earlier_days() -> list[str]:
    """Every quiet day before the attack day, oldest first."""
    latest = calendar_date.fromisoformat(DATE)
    return [
        (latest - timedelta(days=HISTORY_DAYS - offset)).isoformat()
        for offset in range(HISTORY_DAYS)
    ]


def quiet_day(target: Path, date: str) -> DigestDay:
    """A day that ran, published nothing, and still wrote both files.

    It carries no items on purpose. One hostile day is the fixture; copying its
    markup nineteen times would only make the browser suite slower without
    asking the page a new question.

    One completed run that attempted nothing paints amber, which is the correct
    reading of a day the pipeline found no new article on.
    """
    day = DigestDay(
        version=DigestDay.schema_version(),
        date=date,
        generated_at=f"{date}T06:00:00Z",
        partial=False,
        items_planned=0,
        items_failed=0,
        retention_window_months=-1,
        runs=[DigestRunRef(n=1, at=f"{date}T06:00:00Z", items_added=0, run_id=f"{date}-1")],
        verticals=[],
        items=[],
    )
    write_atomic(day_dir(target, date) / "digest.json", day.to_json())
    runs = RunManifest(
        version=RunManifest.schema_version(),
        date=date,
        runs=[_record(date, 1, RunStatus.COMPLETED, planned=0, succeeded=0, failed=0, skipped=0)],
    )
    write_atomic(day_dir(target, date) / "run.json", runs.to_json())
    return day


def _health(
    date: str,
    n: int,
    feed: str,
    outcome: FetchOutcome,
    *,
    status: int | None = None,
    items: int = 0,
    detail: str | None = None,
    robots: RobotsOutcome | None = RobotsOutcome.ALLOWED,
    robots_status: int | None = 200,
    attempted: bool = True,
) -> FeedHealthRow:
    checked_at = f"{date}T{n * 6:02d}:01:00Z"
    return FeedHealthRow(
        version=FeedHealthRow.schema_version(),
        run_id=f"{date}-{n}",
        date=date,
        feed_id=feed,
        checked_at=checked_at,
        outcome=outcome,
        status=status,
        items=items,
        detail=detail,
        endpoint_key=derive_endpoint_key(f"https://{feed}.example.com/feed.xml"),
        robots_outcome=robots,
        robots_checked_at=None if robots is None else checked_at,
        robots_status=robots_status,
        target_attempted=attempted,
    )


def _health_rows() -> list[FeedHealthRow]:
    """One feed of each kind the console has to tell apart.

    Two dates, because a feed is rested after five failures and a single day of
    runs cannot reach five. The health ledger really does span a month, so this
    is the shape of the thing, not a trick to reach a number.
    """
    rows: list[FeedHealthRow] = []
    for date in (YESTERDAY, DATE):
        for n in (1, 2, 3):
            rows += [
                # Answers every time. Healthy, so the console never names it.
                _health(date, n, "canary-steady", FetchOutcome.OK, status=200, items=7),
                # Keeps timing out. Past the quarantine count by the second day.
                _health(
                    date,
                    n,
                    "canary-flaky",
                    FetchOutcome.TRANSIENT,
                    status=503,
                    detail="read timed out after 20 s",
                ),
                # Said no in robots.txt. Not a failure - honouring it is the job,
                # and the address itself was never asked.
                _health(
                    date,
                    n,
                    "canary-polite",
                    FetchOutcome.ROBOTS_DENIED,
                    status=200,
                    robots=RobotsOutcome.DENIED,
                    attempted=False,
                ),
                # Never asked, so it can neither pass nor fail. A resting feed's
                # permission is not rechecked either, so no robots cell is filled.
                _health(
                    date,
                    n,
                    "canary-quiet",
                    FetchOutcome.SKIPPED,
                    robots=None,
                    robots_status=None,
                    attempted=False,
                ),
                # Retired: a run stopped asking this address for good, and the
                # `410` results that decided it are older than this window. What
                # is left on record is a skip a rest can never lift.
                _health(
                    date,
                    n,
                    "canary-retired",
                    FetchOutcome.SKIPPED,
                    detail="the address is retired",
                    robots=None,
                    robots_status=None,
                    attempted=False,
                ),
                # Its robots.txt could not be read at all, which is our own
                # failed read rather than the publisher's answer. Unknown fails
                # closed, so the address was never asked either.
                _health(
                    date,
                    n,
                    "canary-unruled",
                    FetchOutcome.ROBOTS_DENIED,
                    status=None,
                    robots=RobotsOutcome.UNREACHABLE,
                    robots_status=503,
                    attempted=False,
                ),
            ]
    # Answered, but with nothing. The same cost to the digest as a refusal.
    rows += [_health(DATE, n, "canary-empty", FetchOutcome.OK, status=200, items=0) for n in (2, 3)]
    rows.append(
        _health(DATE, 1, "canary-empty", FetchOutcome.OK, status=200, items=4),
    )
    # Gone for good.
    rows.append(
        _health(DATE, 1, "canary-gone", FetchOutcome.PERMANENT, status=404, detail="not found"),
    )
    return rows


def health(state: Path) -> int:
    """File the canary's feed results through the ledger door, one raw file a date.

    In the shape the saved Python feed-health rows have, under the identity of the
    `plan` job that wrote them: no job files this ledger now, and the console still
    reads what was saved. The console reads them once they are packed, which
    `pack_fixture_ledgers` does.
    """
    rows = _health_rows()
    for date in (YESTERDAY, DATE):
        ledger.persist(
            state,
            [row for row in rows if row.date == date],
            ledger=LedgerName.FEED_HEALTH,
            covers=date,
            identity=WriterIdentity(
                run_id=f"{date}-1",
                attempt=1,
                job=ServerJob.PLAN,
                shard=0,
                producer=PRODUCER,
                git_sha=FIXTURE_SHA,
            ),
        )
    return len(rows)


def _fixture_digest(*parts: str) -> str:
    """A stable stand-in for a field a real run fills with a real digest."""
    return hashlib.sha256("|".join(("canary", *parts)).encode("utf-8")).hexdigest()


#: The canary's own source list. Six of them are the feeds `health` writes rows
#: for; `canary-retired` is the seventh and is the one state the health ledger
#: cannot show on its own - a run stopped asking that address for good, and the
#: `410` results that decided it are older than the window this fixture holds
#: (`docs/architecture/sources/health.md`).
CANARY_FEEDS: Final[tuple[tuple[str, str, str], ...]] = (
    ("canary-empty", "Canary Empty Wire", "ai"),
    ("canary-flaky", "Canary Flaky Press", "ai"),
    ("canary-gone", "Canary Gone Gazette", "world"),
    ("canary-polite", "Canary Polite Journal", "world"),
    ("canary-quiet", "Canary Quiet Bulletin", "energy"),
    ("canary-retired", "Canary Retired Register", "energy"),
    ("canary-steady", "Canary Steady Times", "ai"),
    ("canary-unruled", "Canary Unruled Herald", "world"),
)

#: Complete days the canary's publishing record covers. Three of the configured
#: thirty, so the fixture drives the state the committed data is in today: a
#: record too short to read as a rate, printed as counts and said so.
CENSUS_DAYS: Final = 3

#: What each canary source was offered and what it published, per complete day.
#: `canary-polite` and `canary-quiet` are offered nothing at all, because a run
#: that never asks an address never plans one from it.
CENSUS: Final[dict[str, tuple[int, int, int]]] = {
    "canary-steady": (6, 5, 0),
    "canary-empty": (4, 2, 2),
    "canary-flaky": (3, 0, 3),
    "canary-gone": (2, 1, 1),
    "canary-polite": (0, 0, 0),
    "canary-quiet": (0, 0, 0),
    "canary-retired": (0, 0, 0),
    "canary-unruled": (0, 0, 0),
}


def _feed_defs() -> list[FeedDef]:
    """The canary source list, in the shape the fold reads."""
    return [
        FeedDef(
            id=feed_id,
            title=title,
            url=f"https://{feed_id}.example.com/feed.xml",
            tier=2,
        )
        for feed_id, title, _vertical in CANARY_FEEDS
    ]


def _census_rows() -> list[ItemHealthRow]:
    """A planned-item census for the canary's own sources.

    Built in memory and handed straight to the fold rather than filed in the
    canary's item-health ledger: `frontend/scripts/build-canary.mjs` owns that
    ledger's rows, and two writers of one ledger is a fixture that depends on
    which of them ran last.
    """
    rows: list[ItemHealthRow] = []
    start = calendar_date.fromisoformat(DATE) - timedelta(days=CENSUS_DAYS)
    for offset in range(CENSUS_DAYS):
        day = (start + timedelta(days=offset)).isoformat()
        for source_id, (offered, published, lost) in CENSUS.items():
            for index in range(offered):
                url = f"https://{source_id}.example.com/{day}/{index}"
                won = index < published
                # Three kinds of row, because the census counts three things. A
                # loss the source owns is `no_text` - what an extractor says
                # when a page came back with nothing in it. Anything else the
                # run lost is ours, and `model_unreachable` says so: it is on
                # the neutral list, so it costs the source nothing.
                owned = not won and index < published + lost
                rows.append(
                    ItemHealthRow(
                        version=ItemHealthRow.schema_version(),
                        date=day,
                        run_id=f"{day}-1",
                        item_id=f"{source_id}-{index:04d}",
                        url_key=derive_url_key(url),
                        canonical_url=url,
                        vertical=next(v for i, _t, v in CANARY_FEEDS if i == source_id),
                        stage=(
                            ItemStage.PUBLISH
                            if won
                            else (ItemStage.EXTRACT if owned else ItemStage.SUMMARIZE)
                        ),
                        source_id=source_id,
                        outcome=ItemOutcome.OK if won else ItemOutcome.FAILED,
                        code=(
                            None
                            if won
                            else (
                                ItemFailureCode.NO_TEXT
                                if owned
                                else ItemFailureCode.MODEL_UNREACHABLE
                            )
                        ),
                    )
                )
    return rows


def source_health_view() -> SourceHealthView:
    """The canary's source-health view, folded but not written.

    Two callers want it and neither should fold it twice: `write_source_health`
    writes it beside the digest, and `console_payloads` hands its rows to the
    band so the Voices label carries a worst state on the canary as it does on
    the real tree.
    """
    return source_health.build(
        feeds=_feed_defs(),
        collect=config.load().app.collect,
        health=_health_rows(),
        items=_census_rows(),
        retired_on={
            derive_endpoint_key("https://canary-retired.example.com/feed.xml"): YESTERDAY
        },
        date=DATE,
        run_id=f"{DATE}-1",
        generated_at=f"{DATE}T06:20:00Z",
    )


def write_source_health(target: Path) -> int:
    """Write the canary's source-health view through the fold the pipeline uses.

    Seven sources cover every state a page has to draw: permission allowed,
    refused and unrecorded; answering, failing, resting and never read; one
    retired address; and a publishing record too short to read as a rate.
    """
    view = source_health_view()
    path = target / source_health.PUBLIC_FILENAME
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(view.to_json(), encoding="utf-8", newline="\n")
    return len(view.sources)


def console_payloads(*, state_root: Path, digest_root: Path) -> int:
    """Write every payload the console fetches, through the pipeline's producers.

    The remaining projections use the same producers as `idhazh publish`, so the canary's
    console reads a tree built by the code that builds the real one rather than
    by a fixture writer that can drift from it. The band is last because it
    reads native manifests and state day-metrics, and its months list needs the
    telemetry projection already on disk.

    **It is a separate step from building the day, and it has to be.** The
    item-health rows, the host records, the span rollup and the telemetry
    projection are written by `frontend/scripts/build-canary.mjs`, which runs
    after this file's `main`. A band derived before them names one month where
    the telemetry holds two, and the console would then never ask for the older
    shard the widest-window spec fetches.

    Every month is kept rather than pruned to `observability.public_*_keep_months`:
    the canary is a fixed twenty-odd days by construction, so it can never grow,
    and pruning it would drop the quiet days the run strip needs a time axis for.

    Returns how many files changed, which is every one of them on a fresh tree.
    """
    settings = config.load()
    today = calendar_date.fromisoformat(DATE)
    band = console_band.publish(
        state_root=state_root,
        digest_root=digest_root,
        generated_at=f"{DATE}T06:20:00Z",
        today=today,
        console=settings.appearance.console,
        run=settings.app.run,
        collect=settings.app.collect,
        sources=source_health_view().sources,
    )
    return 1 if band is not None else 0


def _scorer_version(evaluation: EvaluationConfig) -> str:
    """Spelled by the function the pipeline spells it with, and named `canary`.

    Borrowing the real scorer's id would put a measurement in the ledger that no
    model made, and every row after it would be uninterpretable.
    """
    return metrics.scorer_version(
        scorer_id="canary",
        scorer_revision=FIXTURE_SHA,
        weights_sha256=FIXTURE_SHA,
        evaluation=evaluation,
    )


def _eval_row(item: DigestItem, measured: _Measured, evaluation: EvaluationConfig) -> EvalRow:
    """One ledger row, with every derivable column derived rather than typed."""
    delta = round(measured.hhem - measured.hhem_full, _DELTA_PLACES)
    return EvalRow(
        version=EvalRow.schema_version(),
        date=DATE,
        # Run 1 is the run the manifest says added the items, so it is the run
        # that had anything to score.
        run_id=f"{DATE}-1",
        item_id=item.item_id,
        url_key=derive_url_key(item.source_url),
        source_url=item.source_url,
        title=item.title,
        vertical=item.require_legacy_vertical(),
        model_id="canary",
        summary_attempt=1,
        hhem=measured.hhem,
        hhem_full=measured.hhem_full,
        hhem_delta=delta,
        truncation_flagged=was_cut(measured),
        # Summary words over source words, which is the whole of what
        # `metrics.compression` computes - done on the counts because a fixture
        # day has counts and no article behind them.
        compression=round(measured.summary_words / measured.source_words, _DELTA_PLACES),
        coherence=_COHERENCE,
        extraction_suspect=False,
        band=item.band,
        source_words_before_cap=measured.source_words if measured.full_length_known else None,
        source_words=seen_words(measured),
        summary_words=measured.summary_words,
        output_digest=_fixture_digest("summary", item.item_id),
        source_digest=_fixture_digest("premise", item.item_id),
        scorer_version=_scorer_version(evaluation),
        scored_at=f"{DATE}T06:12:00Z",
        score_ms=measured.score_ms,
    )


def score_rows(items: Sequence[DigestItem], evaluation: EvaluationConfig) -> list[EvalRow]:
    """The day's measurements, one row per published item.

    The band is read off the published item rather than re-derived here, so the
    ledger and the digest can only ever say the same thing about an item.
    """
    return [
        _eval_row(item, measured, evaluation)
        for item, measured in zip(items, SCORED, strict=True)
    ]


def _fixture_writer(run_id: str) -> WriterIdentity:
    """The writer a fixture file names: one process, so one attempt and one shard."""
    return WriterIdentity(
        run_id=run_id,
        attempt=SCORE_ATTEMPT,
        job=SCORE_JOB,
        shard=SCORE_SHARD,
        producer=PRODUCER,
        git_sha=FIXTURE_SHA,
    )


def file_scores(state: Path, items: Sequence[DigestItem], evaluation: EvaluationConfig) -> int:
    """File the day's rows through the writer the pipeline files with.

    Not rows written by hand: the contract validates every field, and a column
    added to `EvalRow` lands here without this file being told about it.
    """
    return writer.file_measurements(
        state, score_rows(items, evaluation), identity=_fixture_writer(SCORE_RUN_ID)
    )


def scored_keys(state: Path) -> dict[str, str]:
    """Each scored item's url key, read back through the door the scores were filed through.

    `build-canary.mjs` joins its item-health rows to the scores on this key. It
    reads the key rather than deriving it a second time in JavaScript, because
    two derivations of one key is how a fixture comes to disagree with the
    contract it stands in for.
    """
    days = ledger.held_days(state, LedgerName.SUMMARY_QUALITY_EVALS)
    return {
        row.item_id: row.url_key
        for row in ledger.load_days(state, LedgerName.SUMMARY_QUALITY_EVALS, days, model=EvalRow)
    }


def file_fixture_rows(state: Path, staged: Path) -> dict[LedgerName, int]:
    """File the rows `build-canary.mjs` wrote as CSV through the door, then delete the CSV.

    That script stages rows under `<staged>/<ledger>/<YYYY>/<MM>/<DD>/`.
    Those files are scratch the two build steps hand each other, never committed
    and never read by a later run, so each row is read with its contract's own
    `from_csv_row`. Items file as one writer per run; hosts file as their own
    production job and shard, so closing one host cannot replace its siblings.
    """
    filed: dict[LedgerName, int] = {}
    for which, (model, key) in FIXTURE_ROW_LEDGERS.items():
        root = staged / which.value
        if not root.is_dir():
            continue
        count = 0
        for day, files in _staged_days(root).items():
            by_run: dict[str, list[FixtureRow]] = {}
            for row in _staged_rows(files, model, key):
                by_run.setdefault(row.run_id, []).append(row)
            for run_id, rows in by_run.items():
                if which == LedgerName.HOST_FINGERPRINT:
                    for row in rows:
                        if not isinstance(row, HostFingerprintRow):
                            raise TypeError("a host fixture must be a HostFingerprintRow")
                        host: HostFingerprintRow | HostHardwareRow = row
                        if row.version == HOST_HARDWARE_VERSION:
                            host = HostHardwareRow.model_validate(
                                row.model_dump(include=set(HostHardwareRow.model_fields)),
                            )
                        ledger.persist(
                            state,
                            [host],
                            ledger=which,
                            covers=day,
                            identity=_host_fixture_writer(host),
                        )
                else:
                    ledger.persist(
                        state, rows, ledger=which, covers=day, identity=_fixture_writer(run_id)
                    )
                count += len(rows)
        shutil.rmtree(root)
        filed[which] = count
    return filed


def _host_fixture_writer(row: HostFingerprintRow | HostHardwareRow) -> WriterIdentity:
    """The production work unit this fixture host job would write under."""
    if row.pipeline_name is not None and row.task_name is not None:
        return WriterIdentity(
            run_id=row.run_id, attempt=SCORE_ATTEMPT, shard=row.shard, git_sha=FIXTURE_SHA,
            pipeline_name=row.pipeline_name, task_name=row.task_name,
            producer=HOST_FINGERPRINT_PRODUCER,
            job=row.job if isinstance(row, HostHardwareRow) else None,
        )
    return WriterIdentity(
        run_id=row.run_id,
        attempt=SCORE_ATTEMPT,
        job=row.job,
        shard=row.shard,
        producer=HOST_FINGERPRINT_PRODUCER,
        git_sha=FIXTURE_SHA,
    )


def file_serving_fixture_rows(state: Path, *, late: bool = False) -> int:
    """File paired, incomplete and unmatched serving observations."""
    earlier = (calendar_date.fromisoformat(DATE) - timedelta(days=40)).isoformat()
    observations: list[tuple[str, int, int, int, bool, int, float | None]] = (
        [(earlier, 1, 0, 1, True, 5000, 5.0)] if late else [
            (DATE, 2, 0, 1, True, 2400, 80.0),        # Replaces the same host's old pair.
            (DATE, 1, 0, 1, True, 9000, None),        # The new row is present but incomplete.
            (DATE, 1, 1, 2, True, 7000, 10.0),        # A different attempt cannot fill speed.
            (YESTERDAY, 1, 1, 1, False, 8000, 10.0),  # A null link cannot replace a legacy pair.
        ]
    )
    stored = ledger.load_stored_days(
        state, LedgerName.HOST_FINGERPRINT,
        {day for day, *_ in observations}, model=HostFingerprintRow,
    )
    hosts = {
        (held.identity.run_id, held.identity.shard): held.identity for held in stored
        if held.identity.job == ServerJob.WORK or (
            held.identity.pipeline_name == DIGEST_PIPELINE and held.identity.task_name == "work"
        )
    }
    for day, run, shard, attempt, linked, tokens, seconds in observations:
        run_id = f"{day}-{run}"
        host = hosts[run_id, shard]
        identity = WriterIdentity.for_pipeline_task(
            run_id=run_id, attempt=attempt, shard=shard, git_sha=FIXTURE_SHA,
            pipeline_name=DIGEST_PIPELINE, task_name=SERVE_SUMMARIZER, producer=PRODUCER,
        )
        row = TaskPerformanceRow.model_validate({
            "version": TaskPerformanceRow.schema_version(), "date": day, "run_id": run_id,
            "shard": shard, "pipeline_name": DIGEST_PIPELINE, "task_name": SERVE_SUMMARIZER,
            "task_kind": "model-serving", "outcome": "success", "subject_id": "summarizer",
            "host_unit_id": host.unit_id if linked else None,
            PROMPT_TOKENS: tokens, PROMPT_SECONDS: seconds,
        })
        ledger.persist(
            state, [row], ledger=LedgerName.TASK_PERFORMANCE, covers=day, identity=identity
        )
    if late:
        return len(observations)
    for held in stored:
        host = held.identity
        if host.pipeline_name != "council" or host.task_name != "judge-content-similarity-judge":
            continue
        identity = WriterIdentity.for_pipeline_task(
            run_id=host.run_id, attempt=host.attempt, shard=host.shard, git_sha=FIXTURE_SHA,
            pipeline_name="council", task_name="serve-content-similarity-judge", producer=PRODUCER,
        )
        row = TaskPerformanceRow.model_validate({
            "version": TaskPerformanceRow.schema_version(), "date": DATE, "run_id": host.run_id,
            "shard": host.shard, "pipeline_name": identity.pipeline_name,
            "task_name": identity.task_name, "task_kind": "model-serving", "outcome": "success",
            "subject_id": "canary", "host_unit_id": host.unit_id,
            PROMPT_TOKENS: 400, PROMPT_SECONDS: 10,
            GENERATION_TOKENS: 120, GENERATION_SECONDS: 30,
            CONTEXT_PEAK: 488,
        })
        ledger.persist(
            state, [row], ledger=LedgerName.TASK_PERFORMANCE, covers=DATE, identity=identity
        )
        return len(observations) + 1
    raise ValueError("the serving canary has no Council judge host")


def _staged_days(root: Path) -> dict[str, list[Path]]:
    """Each day a staged ledger folder holds, and its files, oldest day first.

    `root` is a folder `build-canary.mjs` made a moment ago, so walking it costs
    what the fixture wrote and never what the repository holds (Guardrail #12).
    A file anywhere but `<YYYY>/<MM>/<DD>/<name>.csv` is refused by name, so a
    row the script put somewhere else is never deleted unfiled.
    """
    days: dict[str, list[Path]] = {}
    for path in sorted(found for found in root.rglob("*") if found.is_file()):
        parts = path.relative_to(root).parts
        day = "-".join(parts[:3])
        if len(parts) != 4 or path.suffix != ".csv" or not _names_a_day(day):
            raise ValueError(
                f"{root.name}/{path.relative_to(root).as_posix()} is not a "
                "<YYYY>/<MM>/<DD>/<run>.csv file, which is the only shape build-canary.mjs writes"
            )
        days.setdefault(day, []).append(path)
    return days


def _names_a_day(day: str) -> bool:
    """Whether `YYYY-MM-DD` is a real UTC day spelled the one way an ISO day is spelled."""
    try:
        return calendar_date.fromisoformat(day).isoformat() == day
    except ValueError:
        return False


def _staged_rows(
    files: Sequence[Path], model: type[FixtureRow], key: tuple[str, ...]
) -> list[FixtureRow]:
    """Every row of one staged day, read through its contract, each key once.

    A key filed twice is refused rather than settled here: the door settles two
    rows of one key by its own rule when a reader asks, and a fixture that meant
    one record should not depend on which rule picks it.
    """
    rows: list[FixtureRow] = []
    held: set[tuple[str, ...]] = set()
    for path in files:
        with path.open("r", encoding="utf-8", newline="") as handle:
            for cells in csv.DictReader(handle):
                row = model.from_csv_row(cells)
                record = tuple(str(getattr(row, name)) for name in key)
                if record in held:
                    raise ValueError(
                        f"{path.name} files {dict(zip(key, record, strict=True))} a second "
                        "time on its day. Each fixture record is one row"
                    )
                held.add(record)
                rows.append(row)
    return rows


def file_published_fixture_rows(state: Path) -> dict[LedgerName, int]:
    """Give each published fixture ledger one real row before packing.

    The canary already writes item-health, host-fingerprint and
    summary-quality-evals elsewhere. A newly published ledger still needs one
    fixture day through the ledger door, because the browser suite reads packed
    files and an empty packed ledger proves only that the build did not crash.
    """
    url = "https://canary.example.com/published-ledger"
    url_key = derive_url_key(url)
    rows: dict[LedgerName, list[Contract]] = {
        LedgerName.GARDENER: [
            CollectionPruneRow(
                version=CollectionPruneRow.schema_version(),
                date=DATE,
                task="workflow-artifacts",
                run_id=SCORE_RUN_ID,
                attempt=SCORE_ATTEMPT,
                job=ServerJob.RUN_TASKS,
                shard=SCORE_SHARD,
                until=YESTERDAY,
                max_deletes_per_run=2,
                dry_run=True,
                candidates_seen=3,
                selected=2,
                deleted=2,
                bytes_freed=512,
                stopped_because=StopReason.EXHAUSTED,
                duration_ms=50,
                work_ended_at=f"{DATE}T08:12:00Z",
            )
        ],
        LedgerName.COUNCIL_RUN_RECORDS: [
            CouncilRunRecord.model_validate(
                CouncilRunRecord.read(
                    Path(__file__).resolve().parents[2]
                    / "tests" / "fixtures" / "contracts" / "council-run-record" / name
                ).model_dump() | {
                    "date": DATE,
                    "run_id": SCORE_RUN_ID,
                    "started_at": f"{DATE}T22:04:11Z",
                }
            )
            for name in ("a-selection-that-ran-no-model.json", "a-part-that-raised.json")
        ],
        LedgerName.COUNTERFACTUAL_SCORES: [
            CounterfactualScoreRow(
                version=CounterfactualScoreRow.schema_version(),
                date=DATE,
                run_id=SCORE_RUN_ID,
                vertical="ai",
                url_key=url_key,
                taken=True,
                lens_id="war",
                lens_bonus=0.1,
                lens_multiplier=1.25,
                score_committed=0.5,
                score_counterfactual=0.525,
            )
        ],
        LedgerName.SEEN: [
            SeenRow(
                version=SeenRow.schema_version(),
                url_key=url_key,
                first_seen_at=f"{DATE}T05:00:00Z",
                first_seen_run=SCORE_RUN_ID,
            )
        ],
        LedgerName.PUBLISHED: [
            PublishedRow(
                version=PublishedRow.schema_version(),
                url_key=url_key,
                published_on=DATE,
                item_id="ai-01",
            )
        ],
        LedgerName.PAGES_PUBLICATIONS: [
            PagesPublicationRow(
                version=PagesPublicationRow.schema_version(),
                date=DATE,
                workflow_run_id=1001,
                workflow_run_attempt=1,
                trigger_event=PagesTrigger.SCHEDULE,
                target_sha=FIXTURE_SHA,
                recorded_at_utc=f"{DATE}T08:32:00Z",
                publish_decided=True,
                decision_reason=PagesDecisionReason.SAME_AS_DEPLOYED,
                outcome=PagesOutcome.DEPLOYED,
                decide_conclusion=PagesJobConclusion.SUCCESS,
                build_conclusion=PagesJobConclusion.SUCCESS,
                deploy_conclusion=PagesJobConclusion.SUCCESS,
                site_bytes=4210000,
                site_files=184,
            ),
            PagesPublicationRow(
                version=PagesPublicationRow.schema_version(),
                date=DATE,
                workflow_run_id=1002,
                workflow_run_attempt=1,
                trigger_event=PagesTrigger.SCHEDULE,
                target_sha=FIXTURE_SHA,
                recorded_at_utc=f"{DATE}T09:02:00Z",
                publish_decided=False,
                decision_reason=PagesDecisionReason.CI_BLOCKED,
                outcome=PagesOutcome.SKIPPED_BY_DECIDE,
                decide_conclusion=PagesJobConclusion.SUCCESS,
                build_conclusion=PagesJobConclusion.SKIPPED,
                deploy_conclusion=PagesJobConclusion.SKIPPED,
                site_bytes=None,
                site_files=None,
            ),
        ],
        LedgerName.LIVE_TELEMETRY_RUNS: [
            LiveTelemetryRunRow(
                version=LiveTelemetryRunRow.schema_version(),
                date=DATE,
                workflow_run_id=2001,
                workflow_run_attempt=1,
                trigger_event=LiveTelemetryTrigger.SCHEDULE,
                source_git_sha=FIXTURE_SHA,
                recorded_at_utc=f"{DATE}T08:50:15Z",
                duration_ms=14200,
                status=LiveTelemetryRunStatus.PUSHED,
                consented_ledger_count=16,
                ledgers_packed=12,
                ledgers_changed=3,
                files_packed=24,
                rows_packed=4820,
                bytes_packed=612400,
                set_aside_count=0,
                failed_ledger_count=0,
            ),
            LiveTelemetryRunRow(
                version=LiveTelemetryRunRow.schema_version(),
                date=DATE,
                workflow_run_id=2002,
                workflow_run_attempt=1,
                trigger_event=LiveTelemetryTrigger.SCHEDULE,
                source_git_sha=FIXTURE_SHA,
                recorded_at_utc=f"{DATE}T09:50:10Z",
                duration_ms=6100,
                status=LiveTelemetryRunStatus.UNCHANGED,
                consented_ledger_count=16,
                ledgers_packed=12,
                ledgers_changed=0,
                files_packed=24,
                rows_packed=4820,
                bytes_packed=612400,
                set_aside_count=0,
                failed_ledger_count=0,
            ),
        ],
        LedgerName.TOP_STORIES_SELECTION_RUNS: [
            SelectionRunRow(
                version=SelectionRunRow.schema_version(),
                date=DATE,
                run_id=SCORE_RUN_ID,
                digest_revision=1,
                digest_sha256="a" * 64,
                assembly_git_sha=FIXTURE_SHA,
                selection_mode="api",
                algorithm="centroid-cluster-and-watchlist",
                algorithm_version=SelectionRunRow.schema_version(),
                selection_config_sha256="c" * 64,
                items_in=8,
                selected_count=3,
                real_reason_count=2,
                from_yesterday_count=0,
                under_leading_min=False,
                eligible_items=6,
                candidate_count=5,
                yesterday_overflow_count=0,
                eligible_multi_outlet_clusters=2,
                selected_multi_outlet_clusters=1,
                omitted_band_low=1,
                omitted_truncated=1,
                omitted_clock_not_feed=0,
                omitted_folded_into_cluster=0,
                omitted_degenerate_text=0,
                omitted_boilerplate_cluster=0,
                omitted_no_reason=1,
                omitted_desk_full=1,
                omitted_source_cap=0,
                omitted_cluster_cap=0,
                omitted_subject_cap=0,
                omitted_block_full=1,
                cutoff_score=1.15,
                best_uncapped_omitted_score=0.95,
                capped_above_cutoff_count=1,
                best_capped_score=1.45,
            )
        ],
        LedgerName.TOP_STORIES_SELECTED_TOP_STORIES: [
            SelectedTopStoryRow(
                version=SelectedTopStoryRow.schema_version(),
                date=DATE,
                run_id=SCORE_RUN_ID,
                digest_revision=1,
                digest_sha256="a" * 64,
                assembly_git_sha=FIXTURE_SHA,
                algorithm="centroid-cluster-and-watchlist",
                algorithm_version=SelectedTopStoryRow.schema_version(),
                selection_config_sha256="c" * 64,
                position=1,
                leads_selected=3,
                item_id="ai-01",
                desk="ai",
                source_id="canary-wire",
                cluster_anchor_item_id="ai-01",
                score=1.85,
                rank_score=1.5,
                rank_term=1.5,
                shared_subject_term=0.0,
                multi_outlet_term=0.35,
                also_covered_by=3,
                faithful_outlets_today=3,
                freshness=1.0,
                age_hours=2.0,
                reason_kind="multi-outlet-cluster",
                from_yesterday=False,
                from_desk_fallback=False,
                primary_subject_id=None,
            ),
            SelectedTopStoryRow(
                version=SelectedTopStoryRow.schema_version(),
                date=DATE,
                run_id=SCORE_RUN_ID,
                digest_revision=1,
                digest_sha256="a" * 64,
                assembly_git_sha=FIXTURE_SHA,
                algorithm="centroid-cluster-and-watchlist",
                algorithm_version=SelectedTopStoryRow.schema_version(),
                selection_config_sha256="c" * 64,
                position=2,
                leads_selected=3,
                item_id="world-01",
                desk="world",
                source_id="canary-press",
                cluster_anchor_item_id="world-01",
                score=1.40,
                rank_score=1.2,
                rank_term=1.2,
                shared_subject_term=0.2,
                multi_outlet_term=0.0,
                also_covered_by=0,
                faithful_outlets_today=1,
                freshness=1.0,
                age_hours=3.5,
                reason_kind="shared-subject",
                from_yesterday=False,
                from_desk_fallback=False,
                primary_subject_id="grid-storage",
            ),
            SelectedTopStoryRow(
                version=SelectedTopStoryRow.schema_version(),
                date=DATE,
                run_id=SCORE_RUN_ID,
                digest_revision=1,
                digest_sha256="a" * 64,
                assembly_git_sha=FIXTURE_SHA,
                algorithm="centroid-cluster-and-watchlist",
                algorithm_version=SelectedTopStoryRow.schema_version(),
                selection_config_sha256="c" * 64,
                position=3,
                leads_selected=3,
                item_id="energy-01",
                desk="energy",
                source_id="canary-energy",
                cluster_anchor_item_id="energy-01",
                score=1.15,
                rank_score=1.15,
                rank_term=1.15,
                shared_subject_term=0.0,
                multi_outlet_term=0.0,
                also_covered_by=0,
                faithful_outlets_today=1,
                freshness=1.0,
                age_hours=5.0,
                reason_kind="desk-fallback",
                from_yesterday=False,
                from_desk_fallback=True,
                primary_subject_id=None,
            ),
        ],
    }
    filed: dict[LedgerName, int] = {}
    for which in PACKED_LEDGERS:
        ledger_rows = rows.get(which)
        if ledger_rows is None:
            continue
        identity = _fixture_writer(SCORE_RUN_ID)
        if which is LedgerName.COUNCIL_RUN_RECORDS:
            identity = identity.model_copy(update={
                "job": ServerJob.SAVE_COUNCIL_RESULTS,
                "producer": "council.session",
            })
        elif which is LedgerName.GARDENER:
            identity = identity.model_copy(update={"job": ServerJob.RUN_TASKS})
        ledger.persist(
            state,
            ledger_rows,
            ledger=which,
            covers=DATE,
            identity=identity,
        )
        filed[which] = len(ledger_rows)
    return filed


def pack_fixture_ledgers(state: Path, repo_root: Path) -> None:
    """Pack every fixture day of the console's ledgers, as a live compaction pass would.

    The console reads these ledgers from packed files only, so a fixture day
    left raw is a day the browser suite cannot see. The pass is the gardener's
    own compaction task, under the ledger's own declaration made live, so the
    fixture is packed by the code that packs production.
    """
    settings = config.load_gardener()
    declared = settings.tasks
    for which in PACKED_LEDGERS:
        task = config.compaction_task(which)
        policy = declared.get(task)
        if not isinstance(policy, CompactionPolicy):
            raise SystemExit(f"config/gardener/{task}.json declares no compaction")
        outcome = compaction.run(
            TaskContext(
                state_dir=state,
                repo_root=repo_root,
                today=PACKED_ON,
                policy=policy.model_copy(
                    update={"dry_run": False, "max_periods_per_run": PACK_EVERY_DAY}
                ),
                run_id=SCORE_RUN_ID,
                attempt=SCORE_ATTEMPT,
                job=ServerJob.RUN_TASKS,
                shard=SCORE_SHARD,
                git_sha=FIXTURE_SHA,
                owned_folders=tuple(
                    folder for folder in policy.owns if (state.parent / folder).is_dir()
                ),
                # The declaration names `state/...` folders, and the canary's
                # `state/` sits in its own tree rather than at the repository
                # root, so the listing is read from the folder that holds it.
                listing=FileListing.from_disk(
                    state.parent,
                    policy.owns,
                    paths=(state.parent / folder for folder in policy.owns),
                ),
                first_ledger_year=settings.config.first_ledger_year,
            )
        )
        if outcome.resume_from is not None:
            raise SystemExit(
                f"packing {which.value} stopped {outcome.stopped_because.value} at "
                f"{outcome.resume_from}"
            )


def file_unpacked_fixture_day(state: Path) -> int:
    """Write one raw day after packing to retain real raw-writer coverage."""
    url = "https://canary.example.com/unpacked-ledger"
    row = ItemHealthRow(
        version=ItemHealthRow.schema_version(),
        date=UNPACKED_DATE,
        run_id=f"{UNPACKED_DATE}-1",
        item_id="unpacked-0001",
        url_key=derive_url_key(url),
        canonical_url=url,
        vertical="ai",
        stage=ItemStage.PUBLISH,
        source_id="canary-steady",
        outcome=ItemOutcome.OK,
        code=None,
    )
    ledger.persist(
        state,
        [row],
        ledger=LedgerName.ITEM_HEALTH,
        covers=UNPACKED_DATE,
        identity=_fixture_writer(row.run_id),
    )
    return 1


def search_index_root(digest_root: Path) -> Path:
    """Where the month search index goes: beside the digest root, as the pipeline puts it."""
    return digest_root.parent / "assist" / "index"


def clear_output(digest_root: Path, state_root: Path) -> None:
    """Delete every folder a canary build writes, so the build starts from an empty tree.

    That makes the canary a function of this file, never of what an earlier
    build left. Each folder is named, never found by a walk (Guardrail #12): the
    days and their drawings, the month search index, the console payloads that
    `--console-payloads-only` writes later in the same build, and the state
    tree. A file this builder never writes is left where it is.

    What a file from an earlier build did. The ledgers under `state/` are
    append-only, so a second local run stacked another copy of every row on the
    first: `canary-gone` is written once, one permanent failure well under the
    quarantine count, and by the fifth run the console marked it rested. A day
    written under another `DATE` stayed the newest day in the digest tree, and
    `build-canary.mjs` dates its fixture rows from that day. The packing pass
    runs from `DATE`, so it packed no day of item-health or host-fingerprint,
    and the site build refused both. CI saw neither, because its `backend/var/`
    is empty every time.
    """
    for folder in (
        digest_root,
        search_index_root(digest_root),
        *(series.console_root(digest_root) / name for name in series.PUBLISHED_ROOTS),
        # Retired public outputs from an earlier canary must not survive a rebuild.
        *(
            digest_root.parent / name
            for name in ("machine", "run-days", "day-metrics", "telemetry", "run-timeline")
        ),
        state_root,
    ):
        if folder.exists():
            shutil.rmtree(folder)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("backend/var/canary/digest"))
    parser.add_argument("--state", type=Path, default=Path("backend/var/canary/state"))
    parser.add_argument(
        "--console-payloads-only",
        action="store_true",
        help=(
            "Write only the payloads the console fetches, over a state tree that "
            "already exists. `build-canary.mjs` calls this after it has written the "
            "item-health, the counters and the span rollup and projected the "
            "telemetry, because none of those exists when the day itself is built."
        ),
    )
    parser.add_argument(
        "--scored-keys",
        action="store_true",
        help="Print each scored item's url key as JSON, read back through the ledger door.",
    )
    parser.add_argument(
        "--file-fixture-rows",
        type=Path,
        metavar="DIR",
        help=(
            "File the item-health and host-fingerprint CSV rows `build-canary.mjs` "
            "wrote under DIR through the ledger door, delete them, and pack every "
            "fixture day of the console's ledgers."
        ),
    )
    parser.add_argument(
        "--with-serving-fixture",
        action="store_true",
        help="File the full browser canary's serving observations against its staged hosts.",
    )
    args = parser.parse_args()
    if args.with_serving_fixture and args.file_fixture_rows is None:
        parser.error("--with-serving-fixture requires --file-fixture-rows")
    if args.scored_keys:
        print(json.dumps(scored_keys(args.state), sort_keys=True))
        return 0
    if args.file_fixture_rows is not None:
        from idhazh.telemetry.run_shards import backfill

        filed = file_fixture_rows(args.state, args.file_fixture_rows)
        filed.update(file_published_fixture_rows(args.state))
        if args.with_serving_fixture:
            filed[LedgerName.TASK_PERFORMANCE] = file_serving_fixture_rows(args.state)
        backfill(
            args.out, args.state,
            first=(calendar_date.fromisoformat(DATE) - timedelta(
                days=max(config.load().appearance.console.window_presets) - 1
            )).isoformat(),
            through=DATE,
            identity=_fixture_writer(SCORE_RUN_ID),
        )
        state = args.state.resolve()
        pack_fixture_ledgers(state, state.parent)
        if args.with_serving_fixture:
            filed[LedgerName.TASK_PERFORMANCE] += file_serving_fixture_rows(args.state, late=True)
        unpacked = file_unpacked_fixture_day(args.state)
        filed[LedgerName.ITEM_HEALTH] = filed.get(LedgerName.ITEM_HEALTH, 0) + unpacked
        for which, count in filed.items():
            print(f"filed {count} {which.value} fixture rows through the ledger door")
        print(f"packed {', '.join(which.value for which in PACKED_LEDGERS)} as of {PACKED_ON}")
        return 0
    if args.console_payloads_only:
        written = console_payloads(state_root=args.state, digest_root=args.out)
        print(f"wrote {written} console payload file(s) the browser suite fetches")
        return 0
    app = config.load().app
    encoder = SearchEncoderClient(max_tokens=app.assist.max_tokens)
    encoder.require_binding()
    clear_output(args.out, args.state)

    quiet = earlier_days()
    first = quiet_day(args.out, quiet[0])
    for date in quiet[1:]:
        quiet_day(args.out, date)
    file_story_clusters_fixture(args.state, first)
    day = build(
        args.out, app.evaluation, app.visuals, assist=app.assist, encoder=encoder,
        grouping_state=args.state,
    )
    runs = manifest(args.out, len(day.items))
    checks = health(args.state)
    census = write_source_health(args.out.parent)
    scored = file_scores(args.state, day.items, app.evaluation)
    # The day record the console now reads its per-day counts back from, written
    # by the same producer the pipeline's publication step calls - one writer, so
    # the fixture record is built exactly as a real one is (Fowler). The attack
    # day's score rows are on disk from `file_scores(...)` above; this date's
    # item-health is owned by `build-canary.mjs` and is not written yet, so the
    # record carries no throughput and no stage timing - neither of which the
    # console reads from it. The distinct-published counts it does read are
    # settled from the day payload and those score rows, and on this fixture every
    # scored item was published exactly once, so they equal the ledger counts and
    # the console draws the same numbers the record and the rows both hold.
    metrics_path = day_metrics.publish(
        state_root=args.state,
        date=DATE,
        day=day,
        manifest=runs,
    )
    # Every writer of a committed day payload owes its month a rebuild
    # (docs/architecture/publishing/layout.md). The archive browses this tree in
    # the browser suite, so without the rebuild it would show days and no
    # stories - and the suite would pass on a page a reader cannot use.
    index_root = search_index_root(args.out)
    months = sorted({month_of(date) for date in [*quiet, DATE]})
    indexed = [
        rebuild_search_index(digest_root=args.out, index_root=index_root, month=month)
        for month in months
    ]
    digest = hashlib.sha256(day.to_json().encode("utf-8")).hexdigest()[:12]
    drawn = sum(1 for item in day.items if item.visual is not None)
    print(f"canary day {DATE}: {len(day.items)} items, {drawn} visuals, payload {digest}")
    print(f"wrote {(day_dir(args.out, DATE) / 'digest.json').as_posix()}")
    print(f"wrote {(day_dir(args.out, DATE) / 'run.json').as_posix()}: {len(runs.runs)} runs")
    print(f"wrote {len(quiet)} quiet days, {quiet[0]} to {quiet[-1]}")
    print(
        f"filed {checks} feed results into {LedgerName.FEED_HEALTH.value} "
        "through the ledger door"
    )
    print(
        f"wrote {(args.out.parent / source_health.PUBLIC_FILENAME).as_posix()}: "
        f"{census} sources"
    )
    print(
        f"filed {scored} scored items into {LedgerName.SUMMARY_QUALITY_EVALS.value} "
        "through the ledger door"
    )
    print(f"wrote {metrics_path.as_posix()}: 1 day-metrics record")
    print(
        f"wrote {index_root.as_posix()}: {len(indexed)} month(s), "
        f"{sum(len(index.entries) for index in indexed)} entries"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

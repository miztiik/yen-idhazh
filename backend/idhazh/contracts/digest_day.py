"""The published day payload (`.../digest.json`) - what a reader actually gets.

One file per day carrying every item; a vertical route is a filter over this
same payload, never a second file. That is what keeps rendering any page at a
constant two requests however old the archive gets.

The order of `items` IS the published order: global, deterministic, and
identical for every reader. Read-state is a client-side mark that may change how
an item looks and may never change where it sits, whether it appears, or how it
ranks. An item introduced by a later run appends after the items already there,
which is why `introduced_by_run` may never decrease down the list.

Ordinary assembly does not revise an item's words. A closed-edition correction
records `updated_at` and `updated_by_run` together so the run manifest names
the model that wrote the current text.

`carried_by`, `watchlist_hit`, `on_front_page` and `rank_score` are the terms
the planning step scored the story on, and `time_source` is the clock behind
`published_at`. They are published so a page can say why a story is here and
whose time it is printing. All five are null on a day published before they
existed, and a null is unknown rather than a value.

`also_covered_by` and `same_story_as` are the day's own duplicate pass. It
groups the items on the vectors this payload already carries and keeps the
strongest of each group. Nothing is unpublished by it: a collapsed item keeps
its place in `items`, its anchor and its archive entry, and only what the
default view draws changes.

`leads` is the day's leading stories, chosen across the whole day rather than
off the head of `items`. It is a second order over the same list and never a
second list: a lead names a story `items` already holds, and an empty `leads`
is the ordinary state of a day with too few stories worth leading. It is
chosen after the duplicate pass has run, so the block reads the day the way
the reader will see it.

`considered`, `too_old` and `below_feed_floor` on a vertical are what the
planning step already knew and threw away. They are why a vertical is thin, so
a quiet vertical and a broken feed stop looking identical. All three are null on
a day published before they existed.

**`vertical` and `desk` are two different words and this file uses each for one
thing only.** A vertical is what the feed carrying the story declares about
itself, and it is what `item_id` is addressed from, so it never moves. A desk is
where the day publishes the story. They agree on every story nothing has
relabelled, and `desk` is null there - absent is unknown, and a reader falls
back to the vertical rather than reading a null as a desk.

`secondary_desk` is the one other desk a story has a claim to, and a story never
names more than these two. It is where the day sends the story when the desk it
is on is over its ceiling, and after such a move the two swap - so the story
keeps its claim on the desk it left rather than having a crowding rule erase
what the story is about. Null is unknown, never "no second desk".
"""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Any, ClassVar, Final, Literal, Self

from pydantic import (
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    StringConstraints,
    model_serializer,
    model_validator,
)

from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    DateStamp,
    ItemId,
    Model,
    Prose,
    RelPath,
    RunId,
    Slug,
    Timestamp,
    Url,
    records_json,
    without_retired_keys,
)
from idhazh.contracts.source_form import SourceForm
from idhazh.contracts.visual_type import VisualKind, VisualState

# Structural bounds on untrusted text that reaches a page or a log line. Not a
# tunable: the extraction caps a reasonable operator would move live in config.
UntrustedLine = Annotated[str, StringConstraints(min_length=1, max_length=500)]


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


class ConfidenceBand(StrEnum):
    """The band, not the number, is what drives behaviour and what a reader sees."""

    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class BandReason(StrEnum):
    """Why an item did not reach the top band.

    An identifier, never copy: the sentence a reader sees is owned by the site
    and can be rewritten without a schema change. A `high` item has no reason,
    because there is nothing to explain.
    """

    #: Retained for historical published items; no fresh verdict produces it.
    UNSUPPORTED_NUMBER = "unsupported_number"
    #: No faithfulness score exists, so the item cannot claim the top band.
    NOT_SCORED = "not_scored"
    #: The names and figures in the article's opening did not survive. Nothing
    #: produces this any more: a slow opening is not a worse story, so the band
    #: stopped reading it. The member stays because committed published days
    #: carry it, and a reader of one of those days still has to name the reason.
    LEAD_MISSING = "lead_missing"
    #: Retained for historical published items; no fresh verdict produces it.
    HEDGE_DROPPED = "hedge_dropped"
    #: The faithfulness score itself put the item here.
    FAITHFULNESS = "faithfulness"



class LeadReasonKind(StrEnum):
    """Which claim a lead's sentence makes."""

    MULTI_OUTLET_CLUSTER = "multi-outlet-cluster"
    SHARED_SUBJECT = "shared-subject"
    WATCHLIST = "watchlist"
    CARRIED_BY = "carried-by"
    DESK_FALLBACK = "desk-fallback"


class DigestVisual(Model):
    """Where a story's visual data was filed, and never that data itself.

    One pointer and no chart data, ever. The day payload is the record that a
    day happened and is never deleted, so anything held inside it could not age
    out and `retention.image_months` would have nothing to act on - which is why
    the marks live in their own file and this says where.

    **`path` retired on 2026-09-13 and the frozen days still carry it.** It
    named the committed drawing, the drawing is deleted, and the reader's browser
    draws from `data_path`. `Model` forbids a key it does not declare, so the 24
    days written before this are read through a named pop rather than by widening
    the model (`CLAUDE.md` section 10).
    """

    kind: VisualKind = Field(
        default=VisualKind.CHART,
        description=(
            "The visual family. Historical visuals without this field were charts, so they "
            "continue to read through the chart path."
        ),
    )
    state: VisualState
    data_path: RelPath | None = Field(
        default=None,
        description=(
            "Where this visual's data landed, relative to frontend/public/, as "
            "digest/<Y>/<M>/<D>/<item_id>.json beside the day payload. Null on a day "
            "published before the file existed and on a visual whose data could not "
            "be written - absent reads as no data carried, never as an empty chart."
        ),
    )
    alt: UntrustedLine | None = None

    @model_validator(mode="before")
    @classmethod
    def _without_the_retired_drawing_path(cls, data: Any) -> Any:
        current = without_retired_keys(data, "path")
        if isinstance(current, dict) and current.get("kind") is None:
            return current | {"kind": VisualKind.CHART}
        return current

    @model_validator(mode="after")
    def _a_data_path_means_the_marks_were_written(self) -> Self:
        """One-way, because the archive cannot satisfy the other direction.

        495 visuals across the 24 frozen days are `rendered` and carry no
        `data_path`: row #1a published the data going forward and rewrote no
        committed day, and no day will ever gain one - back-filling would mean
        re-fetching 495 source pages that have since moved. So a rule tying
        `rendered` to a present `data_path` would refuse the whole archive on
        first read.

        The direction that does hold catches the bug that can still happen: the
        write and the state are set in one step, so a path recorded without the
        state, or the reverse, is this project's own arithmetic being wrong.
        """
        if self.data_path is not None and self.state is not VisualState.RENDERED:
            raise ValueError("a data path is present only on a visual that rendered")
        return self


class DigestRunRef(Model):
    """A run of this date, as the page footer and the new-arrivals block need it.

    `n` is a position in the day rather than a name a run chose: it is the run's
    place in landing order, so the block a reader met first keeps the number it
    had. `run_id` is the name, and it is what makes the position reproducible -
    two runs that finished in the same second are separated by it and by nothing
    else.

    `run_id` and `completed_at` are null together on a day published before the
    day was assembled from per-run fragments. Null reads as "this day predates
    them", never as zero or as now, and a page that wants a clock for the block
    falls back to `at`.
    """

    n: int = Field(ge=1)
    at: Timestamp
    items_added: int = Field(ge=0)
    run_id: RunId | None = Field(
        default=None,
        description="The run that wrote this block. Null on a day that predates fragments.",
    )
    completed_at: Timestamp | None = Field(
        default=None,
        description=(
            "When the run finished, which is what puts this block where it is. "
            "Null on a day that predates fragments."
        ),
    )


class DigestVerticalRef(Model):
    """One topic of the day, and why it ran what it ran.

    **It carries two counts and they answer two questions.** `count` is every
    story whose carrying feed declares this vertical. `desk_count` is every
    story the day publishes under this name, which is what a reader sees. They
    are equal on every day nothing relabelled, and a page that wants the number
    on the screen reads `desk_count` and falls back to `count`.

    Both include a story the duplicate pass grouped behind another - nothing is
    unpublished by that pass, so the numbers are the payload's own and not what
    the default view happens to draw.

    The three shortfall fields are vertical facts, because collection is per
    feed and a feed declares a vertical. Each is the day's strongest reading:
    the largest any run of the day recorded. A later run has already taken what
    an earlier one published, so it sees a smaller pool of the same stories -
    summing the runs would count one back-catalogue story once per run.

    All three are null together on a day published before they existed, and a
    null is unknown rather than a zero, which would claim the feeds offered this
    vertical nothing.
    """

    id: Slug
    display_name: str = Field(min_length=1)
    count: int = Field(
        ge=0,
        description=(
            "Stories whose carrying feed declares this vertical. It is not what the "
            "page draws where a story was relabelled - `desk_count` is - and it keeps "
            "this meaning because 22 frozen published days already carry it."
        ),
    )
    desk_count: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Stories this day publishes under this name, which is the number a reader "
            "sees. Equal to `count` on a day nothing relabelled. Null on a day "
            "published before this field existed, where a page falls back to `count`."
        ),
    )
    considered: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Distinct addresses the feeds offered this vertical today, less what the "
            "day had already published or already failed on. It is not an upper bound "
            "on `count`: each run counts its own pool and the day's stories accumulate "
            "across runs."
        ),
    )
    too_old: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Of those, how many were past the age ceiling. A vertical fed by a "
            "back catalogue thins for this reason and no other, and a thin topic that "
            "cannot say why reads as a broken run."
        ),
    )
    below_feed_floor: bool | None = Field(
        default=None,
        description=(
            "Some run today found fewer live feeds than this vertical's floor, so that "
            "run planned nothing for it. Published for the operator surfaces; the "
            "reading page never draws a sentence from it, because how many of our "
            "feeds answered is a fact about our pipeline rather than about a story."
        ),
    )

    @model_validator(mode="after")
    def _the_three_shortfall_fields_arrive_together(self) -> Self:
        absent = [
            self.considered is None,
            self.too_old is None,
            self.below_feed_floor is None,
        ]
        if any(absent) and not all(absent):
            raise ValueError("a topic carries every shortfall field or none of them")
        if self.considered is not None and self.too_old is not None:
            if self.too_old > self.considered:
                raise ValueError("a topic cannot drop more stories than it considered")
        return self


class DigestLead(Model):
    """One of the day's leading stories, and the one sentence saying why it leads.

    The story itself stays in `items` in the published order, so the block adds
    a way in and removes nothing. Nothing here carries a position: a number
    beside a story implies a score we would then owe the reader an explanation
    for.
    """

    item_id: ItemId
    reason: str = Field(
        min_length=1,
        description=(
            "One sentence a reader can check against the story, built from our own "
            "published title and our own closed registry and never from fetched text "
            "(Guardrail #11). A lead that cannot say something true is not a lead."
        ),
    )
    reason_kind: LeadReasonKind | None = Field(
        default=None, description="Which claim the sentence makes. Null is unrecorded."
    )
    reason_subject: str | None = Field(
        default=None,
        min_length=1,
        description=(
            "The watched subject the sentence names, so a page can tag the story without "
            "parsing the sentence. Set only for shared-subject and watchlist."
        ),
    )
    first_led_at: Timestamp | None = Field(
        default=None,
        description="UTC instant the story first led this day. Null is unknown.",
    )

    @model_validator(mode="after")
    def _only_a_subject_claim_names_a_subject(self) -> Self:
        if self.reason_subject is not None and self.reason_kind not in (
            LeadReasonKind.SHARED_SUBJECT,
            LeadReasonKind.WATCHLIST,
        ):
            raise ValueError("only a shared-subject or watchlist reason names a subject")
        return self


#: How many earlier tellings one story may name. A shape rather than a tuning,
#: for the same reason `COVERAGE_NAMES_MAX` is: the names ride to every reader on
#: every matched story, so the number decides what the payload weighs, and a file
#: written under one cap has to stay readable under another. Three is what the
#: card's stack can print beside the same-day names it already carries.
EARLIER_OUTLETS_MAX: Final = 3


class EarlierStory(Model):
    """One outlet that ran this same story on an earlier published day.

    It is a way in and never a fold. The card prints the masthead as one more
    name in its `Also covered by` stack, and the link goes to our page for that
    day - our summary of that telling, and its own way out to the original.

    Its three fields are what a pill needs and nothing else. The masthead is
    carried rather than looked up because the projector that writes a day's file
    can only see that day, so a name it would have to fetch from another day is
    a name it would silently drop.
    """

    date: DateStamp = Field(description="The published day that holds it, always before this one.")
    item_id: ItemId = Field(description="That day's story, which still has its own address.")
    source_name: str = Field(min_length=1, description="The masthead, as the card prints it.")


class DigestStance(Model):
    """One effective post-gate political stance assignment on a published story."""

    axis: Slug = Field(description="Active stance-axis identifier from config/taxonomy.json.")
    value: Slug = Field(description="Assigned pole identifier or decline identifier.")


CURRENT_LABEL_FIELDS = frozenset({"section_id", "tags"})
LEGACY_LABEL_FIELDS = frozenset({"vertical", "desk", "secondary_desk", "lenses"})


def has_current_digest_labels(fields: set[str]) -> bool:
    """Discriminate on presence, before null or defaults can hide the variant."""
    current = fields & CURRENT_LABEL_FIELDS
    if current and (current != CURRENT_LABEL_FIELDS or fields & LEGACY_LABEL_FIELDS):
        raise ValueError("current labels require section_id and tags without legacy labels")
    return bool(current)


def check_digest_labels(
    fields: set[str], item_id: str, vertical: str | None, tags: list[str]
) -> None:
    """Check the two label encodings without deriving classification or item identity."""
    if has_current_digest_labels(fields):
        if len(tags) != len(set(tags)):
            raise ValueError("tags must not repeat a slug")
    elif vertical is None or not item_id.startswith(f"{vertical}-"):
        raise ValueError("item_id must be addressed <vertical>-<NN>")


def omit_unrecorded_labels(data: dict[str, Any], fields: set[str]) -> dict[str, Any]:
    """A default is not evidence that its variant was recorded."""
    for key in (CURRENT_LABEL_FIELDS | LEGACY_LABEL_FIELDS) - fields:
        data.pop(key, None)
    return data


class DigestItem(Model):
    """One item as a reader consumes it. The link is a first-class element, not a footnote."""

    item_id: ItemId
    vertical: Slug | None = Field(
        default=None,
        description=(
            "The vertical the carrying feed declares. `item_id` is addressed from it, "
            "so it is the story's address and never a reading of the story."
        )
    )
    desk: Slug | None = Field(
        default=None,
        description=(
            "Where the day publishes this story, which is the topic a reader finds it "
            "under. Null says nothing relabelled it and a page falls back to "
            "`vertical`; null is never read as a desk of its own."
        ),
    )
    secondary_desk: Slug | None = Field(
        default=None,
        description=(
            "The one other desk this story has a claim to, and the desk the day sends "
            "it to when the one it is on is over its ceiling. It never equals the desk "
            "the day filed the story under, so a story names at most two desks. Null "
            "says nothing has named a second one, and is never read as 'no second "
            "desk'. No page draws it yet: `count` and `desk_count` both still answer "
            "for the desk a story is filed under."
        ),
    )
    section_id: Slug | None = Field(
        default=None, description="Current section membership. Recorded null means unsectioned."
    )
    tags: list[Slug] = Field(
        default_factory=list, description="Current content tags, independent of section membership."
    )
    title: UntrustedLine
    source_url: Url
    source_id: Slug
    source_name: str = Field(min_length=1)
    source_kind: Slug | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description="Recorded publisher kind on historical items only; never used as article kind.",
    )
    published_at: Timestamp | None = None
    time_source: TimeSource | None = Field(
        default=None,
        description=(
            "Which clock published_at came from - the feed's, or our first sight of "
            "the address. Null on a day published before this existed, and that reads "
            "as unknown rather than as a claim about either clock."
        ),
    )

    summary: Prose = Field(min_length=1)
    article_kind: Slug | None = Field(
        default=None,
        description="Config-defined story format assigned in Turn 1, or null on older days.",
    )
    sentiment: Slug | None = Field(
        default=None,
        description="Main-subject outcome sentiment assigned in Turn 1, or null on older days.",
    )
    stances: list[DigestStance] | None = Field(
        default=None,
        description=(
            "Effective post-gate political stances per active axis, or null on older days."
        ),
    )
    lenses: list[Slug] = Field(default_factory=list)
    events: list[Slug] = Field(default_factory=list)
    entities: list[Slug] = Field(default_factory=list)

    band: ConfidenceBand
    band_reason: BandReason | None = Field(
        default=None,
        description=(
            "Why the item is not in the top band. An identifier the site turns into a "
            "sentence; null on a `high` item and on historical items without a reason. "
            "New decisions name faithfulness or not_scored. Historical number and hedge "
            "reasons, and unexplained low/medium bands, produce no reader warning."
        ),
    )
    source_form: SourceForm = Field(
        default=SourceForm.UNKNOWN,
        description="Form observed by extraction; unknown when not established.",
    )
    reader_note: str | None = Field(
        default=None,
        description="Our sentence explaining a source limitation, never a badge.",
    )
    truncated: bool = Field(
        default=False, description="The reader is told before they find out by clicking through."
    )
    visual: DigestVisual | None = None
    carried_by: int | None = Field(
        default=None,
        ge=1,
        description=(
            "How many feeds carried this one address today. Syndication of a single "
            "story, never 'also covered by N sources' - two outlets writing their own "
            "piece produce two addresses and both read 1. Null where the run did not "
            "record it, which is not the same as 1."
        ),
    )
    watchlist_hit: bool | None = Field(
        default=None,
        description="The story names a watchlist entity. Null where the run did not record it.",
    )
    on_front_page: bool | None = Field(
        default=None,
        description=(
            "A salience feed voted for it. A vote, never a discovery. Null where the "
            "run did not record it, which is not the same as false."
        ),
    )
    rank_score: float | None = Field(
        default=None,
        ge=0.0,
        description=(
            "What the planning step scored this story at, against the other stories of "
            "its own vertical. Comparable across the day because every vertical uses "
            "one scale. Null where the run did not record it, which is not the same "
            "as 0."
        ),
    )
    also_covered_by: int | None = Field(
        default=None,
        ge=0,
        description=(
            "How many OTHER sources carried the same story today, counted over the "
            "day's own items. Not `carried_by`, which counts syndication of one "
            "address and reads 1 when two outlets write their own piece. 0 says only "
            "one of our sources carried it. Null says the pass could not tell - the "
            "day carries no vectors, or this item has none - and is never read as 0."
        ),
    )
    same_story_as: ItemId | None = Field(
        default=None,
        description=(
            "The item the default view keeps for this story. Null on the item that is "
            "kept and on an item nothing grouped with. Nothing is unpublished: a "
            "collapsed item keeps its place in this list, its anchor and its archive "
            "entry. **This day's own items only** - a story that also ran on an "
            "earlier day is in `also_ran_earlier`, because folding today's page onto "
            "a card that is not on it would leave a reader with nothing to open."
        ),
    )
    also_ran_earlier: tuple[EarlierStory, ...] = Field(
        default=(),
        max_length=EARLIER_OUTLETS_MAX,
        description=(
            "The outlets that ran this same story on an earlier published day, "
            "strongest first. Empty on every payload written before 2026-09-16 and on "
            "every story nothing earlier matched, and the two read the same: no "
            "earlier telling was found. It is ADDITIVE and folds nothing - today's "
            "story keeps its card and its place, and each entry becomes one more name "
            "in the card's `Also covered by` stack, linking to that day's page. "
            "Recorded on the NEWER story only, so a published day is never rewritten."
        ),
    )
    newsrooms_previous_day: int | None = Field(
        default=None,
        ge=1,
        description=(
            "Newsrooms that ran this story on the last earlier day it ran. Only the "
            "kept story carries it. Null is unknown, or it did not run before."
        ),
    )
    story_newsrooms: int | None = Field(
        default=None,
        ge=1,
        description=(
            "Newsrooms over today's group and the whole group on the last earlier day "
            "the story ran. Only the kept story carries it. Null until the day is grouped."
        ),
    )
    introduced_by_run: int = Field(
        ge=1, description="A global fact, true for every reader, asserted without any storage."
    )
    updated_at: Timestamp | None = Field(
        default=None,
        description=(
            "UTC time of a closed-edition correction. Null if the item has not "
            "been revised. Ordinary assembly never changes an existing item's words."
        ),
    )
    updated_by_run: int | None = Field(
        default=None,
        ge=1,
        description=(
            "The run ordinal that wrote the corrected text. Null when the introducing "
            "run still owns the words. The run manifest names the model."
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def _without_the_retired_key_points(cls, data: Any) -> Any:
        """Every day published before 2026-09-24 carries them, and they are frozen."""
        return without_retired_keys(data, "key_points")

    @property
    def has_content_labels(self) -> bool:
        return "section_id" in self.model_fields_set

    def require_legacy_vertical(self) -> str:
        if self.vertical is None:
            raise ValueError(f"item {self.item_id} is not a legacy vertical member")
        return self.vertical

    @model_validator(mode="after")
    def _labels_and_address_agree(self) -> Self:
        check_digest_labels(self.model_fields_set, self.item_id, self.vertical, self.tags)
        return self

    @model_serializer(mode="wrap")
    def _serialize_recorded_labels(
        self, serialize: SerializerFunctionWrapHandler
    ) -> dict[str, Any]:
        return omit_unrecorded_labels(serialize(self), self.model_fields_set)

    @model_validator(mode="after")
    def _a_story_names_at_most_two_desks(self) -> Self:
        """The second desk is a second one, so it cannot be the first.

        A story filed under one name and claiming the same name twice reads as
        two desks to anything counting them, and is one desk to a reader.
        """
        if self.secondary_desk is not None and self.secondary_desk == (self.desk or self.vertical):
            raise ValueError("secondary_desk repeats the desk the day filed the story under")
        return self

    @model_validator(mode="after")
    def _a_revision_names_the_run_that_wrote_it(self) -> Self:
        if (self.updated_at is None) != (self.updated_by_run is None):
            raise ValueError("a revision carries both updated_at and updated_by_run")
        if self.updated_by_run is not None and self.updated_by_run < self.introduced_by_run:
            raise ValueError("a revision cannot precede the run that introduced the item")
        return self

    @model_validator(mode="after")
    def _the_clock_and_the_time_agree(self) -> Self:
        if self.time_source is not None and self.time_source.names_a_clock != (
            self.published_at is not None
        ):
            raise ValueError("time_source names a clock exactly when published_at carries a time")
        return self

    @model_validator(mode="after")
    def _a_collapsed_item_knows_its_count(self) -> Self:
        if self.same_story_as == self.item_id:
            raise ValueError("an item cannot be the same story as itself")
        if self.same_story_as is not None and self.also_covered_by is None:
            raise ValueError("an item the view collapses knows how many sources covered it")
        if self.same_story_as is not None and self.newsrooms_previous_day is not None:
            raise ValueError("only the kept story counts the previous day's newsrooms")
        if self.same_story_as is not None and self.story_newsrooms is not None:
            raise ValueError("only the kept story counts the story's newsrooms")
        seen = {entry.item_id for entry in self.also_ran_earlier}
        if self.item_id in seen:
            raise ValueError("an item cannot have run earlier as itself")
        if len(seen) != len(self.also_ran_earlier):
            raise ValueError("an earlier telling is named once")
        return self


class DigestEmbeddings(Model):
    """The day's item vectors, so a browser only ever embeds a reader's query.

    Inside the day payload rather than beside it, because the per-page request
    count is fixed and a sidecar would add one to every page whether or not a
    reader ever searches.

    Self-describing on purpose: a reader-side decoder that guesses the width or
    the dtype produces plausible nonsense instead of an error. Every field here
    exists so that a mismatch fails loudly.

    This whole block is optional and strippable. A day with no `embeddings`
    renders identically; it simply cannot be searched on the device.
    """

    model_id: Slug
    dimensions: int = Field(ge=1)
    dtype: Literal["int8"]
    vectors: dict[str, str] = Field(
        default_factory=dict,
        description="item_id -> base64 of the quantised vector, one entry per embedded item.",
    )


class DigestDay(Contract):
    """`frontend/public/digest/<YYYY>/<MM>/<DD>/digest.json`."""

    __schema_stem__: ClassVar[str] = "digest-day"
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "additive; absent article_kind, sentiment, and stances default to null; "
                "absent reason_kind, reason_subject and first_led_at default to null "
                "and absent earlier_leads to none; "
                "absent newsrooms_previous_day and story_newsrooms default to null; "
                "historical visual metadata remains readable; absent/null kinds are charts; "
                "retired actor pointers project to no visual without rewriting stored days; "
                "historical confidence decisions remain readable without regrading items; "
                "historical source forms are read as recorded and absent form is unknown; "
                "historical source_kind is inert, and new items omit it; "
                "current labels are present as a pair; absent keys retain historical labels; "
                "vertical statistics cover only legacy membership; "
                "the wrapper version is not item-level scoring provenance"
            )
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-28",
            change=(
                "Record which claim and watched subject each lead's reason names, when it "
                "first led, which leads dropped out and how many newsrooms ran a story the "
                "previous day and across both days."
            ),
            why=(
                "The page can tag why a story leads without parsing the sentence, mark a "
                "new story, list earlier leads and say whether a story is growing without "
                "reading history."
            ),
        ),
        ChangelogEntry(
            version="2026-12-08",
            change="Read current content labels alongside historical digest items.",
            why="Item membership can change without rekeying an already shared address.",
        ),
        ChangelogEntry(
            version="2026-12-03",
            change="Use observed source form and omit publisher kind on new digest items.",
            why="Article metadata comes from the page, not the feed that linked to it.",
        ),
        ChangelogEntry(
            version="2026-11-28",
            change="Add optional article_kind, sentiment, and gated stances to DigestItem.",
            why="Published stories carry Turn 1 classifications while older days stay valid.",
        ),
        ChangelogEntry(
            version="2026-11-15",
            change="Fresh confidence uses faithfulness alone; historical decisions stay readable.",
            why="Retired number and hedge checks must not surface as current reader warnings.",
        ),
        ChangelogEntry(
            version="2026-08-21",
            change="Earlier changes are in this file's git history.",
            why="A changelog says what moved lately; git is the archive.",
        ),
    )

    date: DateStamp
    generated_at: Timestamp = Field(
        description=(
            "The newest run's completion, not the clock of whatever assembled this file. "
            "Two assemblies of one set of runs then agree byte for byte."
        )
    )
    partial: bool = Field(description="A run with failures publishes, and says it was partial.")
    items_planned: int = Field(ge=0)
    items_failed: int | None = Field(
        default=None, ge=0, description="Null is unknown, never 0: 0 says nothing failed."
    )
    retention_window_months: int = Field(
        default=-1,
        ge=-1,
        description="Stated to the reader before anything is deleted. -1 means nothing is deleted.",
    )
    runs: list[DigestRunRef] = Field(min_length=1)
    verticals: list[DigestVerticalRef] | None = Field(
        default=None, exclude_if=lambda value: value is None
    )
    items: list[DigestItem]
    leads: list[DigestLead] = Field(
        default_factory=list,
        description=(
            "The day's leading stories, strongest first, chosen across the whole day "
            "rather than off the head of the published order. Empty is the normal "
            "state and it means the block does not render: a day with too few stories "
            "worth leading goes straight to the stream rather than padding. Every "
            "entry names an item this same day holds."
        ),
    )
    earlier_leads: list[DigestLead] = Field(
        default_factory=list,
        description="Stories that led earlier this day and no longer do, newest drop-out first.",
    )
    embeddings: DigestEmbeddings | None = None

    def to_json(self) -> str:
        """Keep each story and short day reference on one line."""
        return records_json(
            self.model_dump(mode="json"),
            record_lists=frozenset({"items", "leads", "earlier_leads", "runs", "verticals"}),
        )

    @model_validator(mode="after")
    def _order_is_global_and_append_only(self) -> Self:
        item_ids = [item.item_id for item in self.items]
        if len(set(item_ids)) != len(item_ids):
            raise ValueError("item ids must be distinct within a day")

        introduced = [item.introduced_by_run for item in self.items]
        if introduced != sorted(introduced):
            raise ValueError("a later run appends; it never reorders what a reader already read")

        # Membership, not a bound. A bound is only the same question while the
        # ordinals run 1..N, and they no longer have to.
        recorded = {run.n for run in self.runs}
        if len(recorded) != len(self.runs):
            raise ValueError("two runs cannot share an ordinal")
        if not recorded.issuperset(introduced):
            raise ValueError("an item cannot be introduced by a run that is not recorded")

        revised = [item.updated_by_run for item in self.items if item.updated_by_run is not None]
        if not recorded.issuperset(revised):
            raise ValueError("an item cannot be revised by a run that is not recorded")

        for run in self.runs:
            if introduced.count(run.n) != run.items_added:
                raise ValueError(f"run {run.n} items_added disagrees with the items it introduced")

        verticals = self.verticals or []
        counted = {ref.id: ref.count for ref in verticals}
        if len(counted) != len(verticals):
            raise ValueError("vertical ids must be distinct")
        for item in self.items:
            if item.has_content_labels:
                continue
            if item.vertical not in counted:
                raise ValueError(f"item {item.item_id} names an unlisted vertical")
            if item.desk is not None and item.desk not in counted:
                raise ValueError(f"item {item.item_id} names an unlisted desk")
            if item.secondary_desk is not None and item.secondary_desk not in counted:
                raise ValueError(f"item {item.item_id} names an unlisted second desk")
        for vertical_id, count in counted.items():
            actual = sum(1 for item in self.items if item.vertical == vertical_id)
            if actual != count:
                raise ValueError(f"vertical {vertical_id} count disagrees with its items")
        for ref in verticals:
            if ref.desk_count is None:
                continue
            drawn = sum(1 for item in self.items if (item.desk or item.vertical) == ref.id)
            if drawn != ref.desk_count:
                raise ValueError(f"desk {ref.id} desk_count disagrees with its items")

        # Null constrains nothing. It is the reader's "not known", and a rule
        # applied to an unknown would be this file inventing a zero.
        if self.items_failed is not None:
            if self.partial != (self.items_failed > 0):
                raise ValueError("partial is exactly whether anything failed")
            if len(self.items) + self.items_failed > self.items_planned:
                raise ValueError("published plus failed cannot exceed planned")
        return self

    @model_validator(mode="after")
    def _a_lead_names_a_story_this_day_holds(self) -> Self:
        """The block is a way into the day, so it can only point at the day.

        A lead naming an item the payload does not carry is a link to nothing,
        and it fails here rather than on the page.
        """
        led = [lead.item_id for lead in self.leads]
        if len(set(led)) != len(led):
            raise ValueError("one story may lead only once")
        held = {item.item_id for item in self.items}
        for item_id in led:
            if item_id not in held:
                raise ValueError(f"lead {item_id} names a story this day does not hold")
        earlier = [lead.item_id for lead in self.earlier_leads]
        if len(set(earlier)) != len(earlier):
            raise ValueError("one story is listed once among earlier leads")
        if not held.issuperset(earlier):
            raise ValueError("an earlier lead names a story this day does not hold")
        if set(earlier) & set(led):
            raise ValueError("a story leads now or led earlier, not both")
        return self

    @model_validator(mode="after")
    def _the_view_collapses_onto_an_item_it_draws(self) -> Self:
        """A collapsed item points at one the day keeps, and the chain is one link.

        Two stories collapsed onto an item that is itself collapsed would leave
        the strongest of the three drawing a count that came from somewhere
        else, and the reader with no way back to either. The pass builds a
        keeper and its members; this is the shape that says so.

        An earlier telling is not a collapse and is not checked here. It names a
        day this payload cannot see, so what this rule can still say about one is
        the part that is checkable: the day it names is genuinely earlier, so a
        day can never point forward at one that has not been published.
        """
        kept = {item.item_id for item in self.items if item.same_story_as is None}
        for item in self.items:
            for entry in item.also_ran_earlier:
                if entry.date >= self.date:
                    raise ValueError(
                        f"item {item.item_id} says it also ran on {entry.date}, "
                        "which is not an earlier day than this one"
                    )
            target = item.same_story_as
            if target is None:
                continue
            if target not in kept:
                raise ValueError(
                    f"item {item.item_id} collapses onto {target}, "
                    "which this day does not keep"
                )
        return self

"""What the reading page looks like before a reader touches it."""

from __future__ import annotations

from enum import StrEnum
from typing import Self

from pydantic import Field, field_validator, model_validator

from idhazh.contracts.base import Model


class ThemeChoice(StrEnum):
    """The two themes. There is no third member for "follow the device".

    `system` is not a theme - it is the absence of a choice - and keeping it here
    would let an operator set a value no surface can honour. `UiConfig` migrates
    an older file that names it (section 10).
    """

    LIGHT = "light"
    DARK = "dark"


class VisualSide(StrEnum):
    """Where a figure sits relative to the text it belongs to.

    `above` puts it before the text, `leading` beside the text on the side
    reading starts from, `trailing` after the text. A card is one column at
    every width the site ships, so `leading` cannot yet differ from `trailing`
    - a figure has no column of its own until the render spec is handed the
    width it will occupy (docs/concepts/design-system.md).
    """

    ABOVE = "above"
    LEADING = "leading"
    TRAILING = "trailing"


class StoryBoardConfig(Model):
    """The top-story cards, their newsroom chart and timeline, and the Developing column."""

    just_in_hours: int = Field(
        default=3,
        ge=1,
        le=24,
        description="A top story that first led within this many hours is marked as just in.",
    )
    unfolding_hours: int = Field(
        default=3,
        ge=1,
        le=24,
        description="A story a newsroom joined within this many hours is marked as still unfolding.",
    )
    growing_newsrooms: int = Field(
        default=2,
        ge=1,
        description=(
            "A story is marked as growing when this many more newsrooms run it than on the "
            "last earlier day it ran."
        ),
    )
    fresh_hours: int = Field(
        default=6,
        ge=1,
        le=24,
        description="How many hours back a newsroom's first report still counts as new.",
    )
    fresh_newsrooms: int = Field(
        default=3,
        ge=1,
        description="This many new newsrooms put a story in Developing and mark it growing.",
    )
    developing_newsrooms: int = Field(
        default=3,
        ge=1,
        description="The fewest newsrooms that keep a story that ran before in Developing.",
    )
    developing_max: int = Field(
        default=10, ge=1, description="The most stories the Developing column lists."
    )
    developing_folded_shown: int = Field(
        default=3,
        ge=1,
        description="How many Developing stories show before the reader asks for more.",
    )
    chart_slot_hours: int = Field(
        default=3,
        ge=1,
        le=24,
        description="How many hours one column of a card's newsroom chart covers. Divides 24.",
    )
    chart_column_max: int = Field(
        default=8,
        ge=2,
        description="The most newsrooms one chart column stacks before it is cut short.",
    )
    timeline_rows_first: int = Field(
        default=3,
        ge=1,
        description="How many rows of a card's timeline show before the reader opens the rest.",
    )
    earlier_max: int = Field(
        default=5,
        ge=0,
        description="The most earlier top stories the page lists. Zero lists none.",
    )

    @field_validator("chart_slot_hours")
    @classmethod
    def _the_chart_columns_fill_a_day(cls, value: int) -> int:
        if 24 % value:
            raise ValueError("chart_slot_hours must divide 24")
        return value


class UiConfig(Model):
    """The published surface's knobs.

    `sections` is the modularity story: reordering the page is a config edit,
    not a code change. What is deliberately absent is a per-element layout
    engine - on the surface that matters, a phone, there is no left and no
    right, and a per-reader layout would break the promise that a shared link
    shows the recipient what the sender saw.
    """

    sections: list[str] = Field(
        default_factory=lambda: ["notice", "topics", "leads", "items"],
        min_length=1,
        description="Render order of the day page's sections, by registry id.",
    )
    theme_default: ThemeChoice = Field(
        default=ThemeChoice.DARK,
        description=(
            "The theme a reader who has never touched the control is served. It is the "
            "theme `:root` carries in tokens.css, so it is also what a page paints "
            "before any script runs and what a page with no script keeps."
        ),
    )
    visual_side: VisualSide = Field(
        default=VisualSide.TRAILING,
        description=(
            "Where a story's figure sits relative to its text. Nothing reads it yet, and "
            "the default is what `DigestItem.svelte` renders: the figure comes after the "
            "summary at every width. It stays reserved until the render spec is handed "
            "the width the figure will occupy, because a chart drawn at 825 x 437 is "
            "illegible in a 20rem column (docs/concepts/design-system.md). "
            "`config/appearance.json` owns the value, as `digest.visual_side`."
        ),
    )
    source_mark: bool = Field(
        default=True, description="The monogram beside a source name. A scanning aid, not the id."
    )
    # REMOVE THIS FLAG when the grouping's false-merge rate has been measured on a
    # published day and the Editor has accepted it. The condition is in the
    # description too, because an operator reads the generated schema and not this.
    draw_same_story: bool = Field(
        default=True,
        description=(
            "Whether the page folds a group of the same story into one card. On, a story "
            "that names another as its story is not drawn as its own card, and the "
            "anchor's card carries a stack of publisher names that link to it. Off, every "
            "story is drawn on its own card and the stack is not drawn - which is exactly "
            "the page as it was before 2026-09-16. Nothing is unpublished either way: a "
            "folded story keeps its address, its archive entry and its month search entry "
            "(docs/architecture/publishing/layout.md). Retire it when the grouping's "
            "false-merge rate has been measured on a published day and the Editor has "
            "accepted it; until then it is the revert path, and one config edit puts "
            "every story back on its own card."
        ),
    )
    show_filter: bool = Field(
        default=True,
        description=(
            "An in-place filter inside the topic row. Never a top-level search bar: on a "
            "page this short it would promise an archive it cannot reach."
        ),
    )
    filter_min_chars: int = Field(
        default=2,
        ge=1,
        le=8,
        description=(
            "How many characters a reader types before an in-place filter narrows a "
            "list. It controls the day page's local filter, not archive search. "
            "Two rather than one because one letter narrows nothing: a single letter "
            "matches most story titles and the commonest matches almost all of them, "
            "where a two-letter pair matches a small fraction. A first "
            "keystroke that redraws the page and removes almost nothing is work the "
            "reader watches for no answer. Over 8 the field stops narrowing anything a "
            "reader would think to type."
        ),
    )
    filter_settle_ms: int = Field(
        default=120,
        ge=0,
        le=2_000,
        description=(
            "How long the count beside the field waits before it catches up with "
            "the list. The list itself narrows on the keystroke and this number "
            "does not: zero on the narrowing, a settle on the count. The two are "
            "different jobs. A list redrawing is the answer the reader asked for; "
            "a count re-wrapping its own line on every letter moves the text under "
            "the hand that is typing. Zero is legal and turns the settle off, "
            "which is the revert path; over two seconds the number is describing a "
            "list the reader has already stopped looking at."
        ),
    )
    items_per_topic: int = Field(
        default=3,
        ge=1,
        deprecated=True,
        description=(
            "Retired and read by nothing. The all-topics page drew this many "
            "of each topic under a heading and put the rest behind a link, which on a "
            "busy day published a handful of stories and hid hundreds. The leading "
            "block replaced the headings and the flat stream carries the whole day. "
            "Kept as a field, and dropped from the committed config, so a file written "
            "before today still validates - an unknown key is refused (section 10)."
        ),
    )
    leading_stories: int = Field(
        default=5,
        ge=1,
        description=(
            "The most stories the leading block may hold. They are chosen across the "
            "whole day, so the block is the page's first screen and the stream below it "
            "still carries every story in the published order."
        ),
    )
    leading_per_desk: int = Field(
        default=2,
        ge=1,
        description=(
            "The most leads one desk may hold. It matters more than it looks: 25 of the "
            "30 committed watchlist entries are technology companies, so the "
            "shared-subject term is structurally biased toward the AI and business "
            "desks, and this is the only thing holding it."
        ),
    )
    leading_min: int = Field(
        default=3,
        ge=1,
        description=(
            "The fewest leads worth drawing a block for. Under it nothing renders and "
            "the day goes straight to the stream, because four real leads beat five "
            "with one filler."
        ),
    )
    story_board: StoryBoardConfig = Field(
        default_factory=StoryBoardConfig,
        description=(
            "How the reading page draws the top-story cards, their newsroom chart and "
            "timeline, and the Developing column."
        ),
    )
    lead_cluster_floor: int = Field(
        default=3,
        ge=2,
        description=(
            "How many distinct sources must name one entity in their published titles "
            "before that shared subject counts for anything. Under it the term is zero. "
            "Three rather than two is the stronger claim, and it costs a small number "
            "of stories their cluster."
        ),
    )
    lead_shared_subject_weight: float = Field(
        default=0.2,
        ge=0.0,
        description=(
            "What a qualifying shared subject adds to a story's rank inside the leading "
            "block. It is a step and not a ramp: no measurement supports a shape, and a "
            "shape nobody measured may not justify a design (Guardrail #10). It must stay "
            "below what one more feed carrying the same address is worth, so a recurring "
            "subject cannot outrank a story two independent feeds carried today. A "
            "shared subject fires several times as often as a second carrier, so this "
            "weight is the smaller of the two. Re-deriving it against the step would "
            "move the leading block's order, so it belongs to a loop that re-derives "
            "both together each run."
        ),
    )
    lead_max_yesterday: int = Field(
        default=1,
        ge=0,
        description=(
            "How many seats stories the feed dated to the previous calendar day may "
            "take ahead of today's. A day's leading stories are today's; one late "
            "arrival is a catch-up and three are yesterday's page. Past this number "
            "they are not refused: they only fill a seat no story dated today could "
            "take, so the first hours of a UTC day, when almost everything is still "
            "dated yesterday, do not lose the whole block."
        ),
    )
    lead_rank_weight: float = Field(
        default=1.0,
        ge=0.0,
        description=(
            "How much of a lead's score is the number the planning step gave the story. "
            "1.0 ships, which is what the block scored before it was a weighted sum at "
            "all, so the composite landed changing no published block. It is the only "
            "term measured over every story the day carries: every other signal here "
            "fires on a minority of them, so a weight on this is what stops the block "
            "being chosen by whichever minority signal happened to fire."
        ),
    )
    lead_also_covered_weight: float = Field(
        default=0.0,
        ge=0.0,
        description=(
            "What each OTHER source that carried the same story adds to a lead's score. "
            "0.0 ships, so the term is computed and logged and carries no weight yet: "
            "at today's recall the count is 0 on most genuinely multi-source stories, "
            "so a weight on it would reward the pass for finding a group rather than "
            "the story for being carried. Turn it on when the same-story pass has a "
            "measured recall that is good enough - that measurement is the labelling "
            "study, and until it exists this knob has no number a person could defend. "
            "Removal condition (Guardrail #6): it stops being a placeholder the day "
            "that study sets it above zero."
        ),
    )
    lead_multi_outlet_floor: int = Field(
        default=3,
        ge=2,
        description=(
            "Minimum distinct faithful outlets covering a clustered story today "
            "before multi-outlet prominence applies and emits the multi-outlet "
            "reason. Three filters out routine two-outlet wire syndication while "
            "promoting genuine broad breaking coverage."
        ),
    )
    lead_multi_outlet_weight: float = Field(
        default=0.0,
        ge=0.0,
        description=(
            "Coefficient on log1p(faithful_outlets_today - floor + 1) for stories "
            "clearing lead_multi_outlet_floor. Defaults to 0.0 for backward-compatible "
            "scoring; committed config sets the calibrated value."
        ),
    )
    lead_multi_outlet_cap: float = Field(
        default=1.5,
        ge=0.0,
        description=(
            "Maximum additive multi-outlet prominence bonus before freshness "
            "multiplication, preventing very large wire clusters from swamping "
            "rank and freshness signals."
        ),
    )
    lead_cluster_min_summary_words: int = Field(
        default=10,
        ge=0,
        description=(
            "Minimum median summary word count required for a single-summary "
            "multi-outlet cluster with at least three outlets to pass the "
            "boilerplate-collapse guard."
        ),
    )
    topic_pills_max: int = Field(
        default=5,
        ge=1,
        description=(
            "How many topic pills stay on the row before an auto-created one goes "
            "inside a disclosure. A SOFT cap: a desk a person put in "
            "config/taxonomy.json is never folded away, so this bounds only the "
            "model-proposed desks sitting on the row beside them, and the row's "
            "height is the length of the vocabulary. The cut is decided by each "
            "topic's story count at build time, never by measuring the row in "
            "pixels - one order is computed in the backend and published, so a "
            "measurement taken on a reader's device could disagree with the order "
            "the payload carries. Five rather than eight: "
            "config/taxonomy.json declares five verticals, so eight was a cap "
            "nothing could reach, and the number now says what the row is for."
        ),
    )
    pill_move_min: int = Field(
        default=2,
        ge=1,
        le=3,
        description=(
            "How many stories ahead a desk must be before it takes another desk's "
            "place on the topic row. The row orders by how much of the day each "
            "desk holds and is redrawn at every publish, so with no margin a "
            "one-story lead reorders a control the reader is pointing at. One is "
            "strict count order and stays reachable. Three is the ceiling because "
            "every inversion above it sits between three-digit desks a reader "
            "cannot tell apart, so the margin stops protecting anything visible "
            "and hands the row back to the alphabet. What it does NOT buy is "
            "steadiness across days - a bigger margin moves the row MORE, not less. "
            "It bounds the reason a desk moves, never how often."
        ),
    )
    desk_thin_max: int = Field(
        default=12,
        ge=1,
        description=(
            "The most stories a desk may publish and still be called thin. A thin "
            "desk prints one sentence saying how many stories its sources offered "
            "and how many were too old to run; every other desk prints nothing, "
            "because a shortfall sentence under all five is a column of absences "
            "pretending to be information. Twelve is one page of the stream - what "
            "a reader sees before the first `Show more` - so a desk under it is a "
            "desk they see the whole of at once, which is where 'is this broken?' "
            "starts. The committed record has a wide gap below it, so any value in "
            "that gap selects the same startup desks."
        ),
    )
    shell_seed_items: int = Field(
        default=15,
        ge=1,
        description=(
            "How many of a day's stories a prerendered document carries. It is the "
            "one knob in this block a browser is never told, because the root "
            "layout inlines the rest of them into every document and a number no "
            "page reads would ride to every reader for ever. Fifteen covers the "
            "twelve a flat list pages at and the five the leading block draws. It "
            "is a floor rather than the whole answer: a lead is chosen across the "
            "whole day and is not inside any prefix, so the document has to carry "
            "those as well, and on a busy day they sit deep in the order. "
            "Re-derive it when the block or the page size moves; do not raise it "
            "to cover a busy day, because the stories past the seed arrive by "
            "fetch - the first fifteen are a small fraction of what a busy day "
            "would cost a prerendered document."
        ),
    )
    payload_slow_ms: int = Field(
        default=1200,
        ge=250,
        le=30_000,
        description=(
            "How long a reader may wait for the rest of a day before the page says "
            "one sentence about it. The opposite of `shell_seed_items`: this is the "
            "one knob in this block only a browser reads, because the wait happens "
            "in the browser and a prerendered document is the only way to tell it "
            "anything. No spinner and no bar - a sentence, which is what a state a "
            "reader has to act on gets (docs/concepts/design-system.md). Under 250 "
            "ms the sentence fires on a fetch that was never slow, which teaches a "
            "reader to ignore it; over 30 s they have already decided the page is "
            "broken. The default is orders of magnitude above what a healthy fetch "
            "takes on a fast connection, so it cannot fire on one. That bound comes "
            "from a server on the same machine and not a reader's connection, which "
            "is exactly why this is a knob and not a constant."
        ),
    )
    repo_url: str = Field(default="https://github.com/miztiik/yen-idhazh", min_length=1)
    site_title: str = Field(default="yen-idhazh", min_length=1)
    tagline: str = Field(
        default="Daily news summaries, with links to their sources.",
        min_length=1,
    )
    read_mark_days: int = Field(
        default=14,
        ge=1,
        description=(
            "How far back a read mark is kept, counted in calendar days from today. "
            "Marks are held per digest date, so a mark made on one day can never "
            "grey out a different day's article, and every page load drops the dates "
            "that now sit outside this window. Fourteen days is the default retention. "
            "THIS RULE TRUSTS THE DEVICE CLOCK AND THE RULE IT REPLACED "
            "DELIBERATELY DID NOT: keeping the newest N dates present in `localStorage` "
            "needed no clock at all, and expiry by calendar cannot work without one, "
            "so a clock set wrong now keeps marks too long or drops them early. That "
            "is the price. It is worth paying because the old rule bounded `localStorage` "
            "by how often a reader came back rather than by time: a reader who opened "
            "one day a month kept marks from seven different months, and every one "
            "of them greyed out an article last seen most of a year ago. A wrong "
            "mark is the thing this rule exists to avoid."
        ),
    )
    archive_page_size: int = Field(
        default=25,
        ge=1,
        description=(
            "How many stories the archive's list adds each time a reader asks for more. "
            "The day page pages at twelve because a day is short and the reader came to "
            "read it; the archive holds thousands and the reader came to find one, so "
            "it opens on the same twenty-five the console's failure list does."
        ),
    )
    archive_top_viewports: float = Field(
        default=1.0,
        ge=0.5,
        le=8.0,
        description="Viewport heights scrolled before the archive offers its Top control.",
    )
    archive_recent_days: int = Field(
        default=14,
        ge=1,
        le=31,
        description=(
            "Legacy quick-date count retained so existing appearance configs remain readable. "
            "The archive uses an optional date range instead of a calendar."
        ),
    )
    archive_window_days: int = Field(
        default=30,
        ge=1,
        description=(
            "UTC days in the archive's initial story list, anchored to its newest published day. "
            "Show more loads earlier stories. This does not restrict submitted semantic searches. "
            "The value must remain in `console.window_presets` for configuration compatibility."
        ),
    )
    offline_version: int = Field(
        default=1,
        ge=1,
        description=(
            "The version the offline reader carries. The site ships a service worker so "
            "a day already opened can be read again with no network, and this number is "
            "how a build says which worker it is. It is compared against "
            "`offline_retired_through`, and nothing else reads it. Raise it by one to "
            "bring the worker back after a retirement; leave it alone otherwise. Read "
            "by the build alone, like `shell_seed_items`, so it never rides to a reader."
        ),
    )
    offline_retired_through: int = Field(
        default=0,
        ge=0,
        description=(
            "The switch that turns the offline reader off and cleans up after it. Every "
            "worker whose `offline_version` is at or below this number unregisters "
            "itself and deletes every cache it owns, the first time it activates. Zero "
            "retires none, because the lowest version a worker can carry is one. This "
            "is the one thing a worker outliving the tab needs and an ordinary page "
            "does not: a way out that does not depend on the worker being well "
            "(docs/concepts/ui-shell.md). It is published as `service-worker-kill.json` "
            "at the site root, so a retirement can be pushed as one file. Read by the "
            "build alone, so it never rides to a reader."
        ),
    )
    offline_days_kept: int = Field(
        default=14,
        ge=1,
        le=366,
        description=(
            "How many opened days the offline reader keeps on the reader's device. The "
            "worker caches a day only after that day has been fetched once - it never "
            "prefetches a day nobody asked for - and this is what stops the kept set "
            "growing with the archive. Fourteen is two weeks, the same span "
            "`read_mark_days` keeps a read mark for, so a day a reader can still see "
            "their marks on is a day they can still open with no network. A day "
            "payload varies by more than two orders of magnitude, which is why a day "
            "count cannot be the only bound - `offline_bytes_kept` is the other one. "
            "Read by the build alone, so it never rides to a reader."
        ),
    )
    offline_bytes_kept: int = Field(
        default=20_000_000,
        ge=2_000_000,
        le=100_000_000,
        description=(
            "The most bytes of cached day payloads the offline reader keeps on the "
            "reader's device. A SECOND BOUND BESIDE `offline_days_kept`, NOT A "
            "REPLACEMENT FOR IT, because a day count cannot bound bytes: one day "
            "payload varies by more than two orders of magnitude, so fourteen days is "
            "anything from a fraction of a megabyte to tens of them, and the count "
            "alone promises the reader nothing. Twenty million bytes sits just above "
            "what the day count already permits at the largest day seen, so on "
            "today's payloads the day count still binds first and this is the "
            "backstop for when day payloads grow. The floor is above the largest "
            "single day seen, so no reachable value can leave the cache unable to "
            "hold one day - a ceiling that evicts a day as fast as it arrives is worse "
            "than no cache, because the reader pays the download and keeps nothing. "
            "The ceiling is 100 MB, a little over twice the 43.2 MB the on-device "
            "search model and its runtime already take, because taking a tenth of a "
            "gigabyte of somebody's phone for a news digest is not a thing a config "
            "edit should be able to do quietly. NOTHING READS IT YET - the offline "
            "cache evicts on `offline_days_kept` alone, so this ceiling is declared "
            "and unenforced. Read by the build alone, so it never rides to a reader."
        ),
    )

    @field_validator("theme_default", mode="before")
    @classmethod
    def _system_reads_as_the_base_theme(cls, value: object) -> object:
        """Read-side migration for a config written before 2026-08-31 (section 10).

        `system` meant "follow the device". Nothing asks the device any more, so
        the only honest reading of an older file is the base theme.
        """
        return ThemeChoice.DARK if value == "system" else value

    @model_validator(mode="after")
    def _the_leading_block_can_reach_its_own_floor(self) -> Self:
        """A floor above the ceiling is a block that can never draw.

        Both numbers read as reasonable on their own, and the failure is silent:
        the block simply never appears and nothing says why.
        """
        if self.leading_min > self.leading_stories:
            raise ValueError("leading_min cannot exceed leading_stories")
        if self.leading_per_desk > self.leading_stories:
            raise ValueError("leading_per_desk cannot exceed leading_stories")
        return self

"""`config/appearance.json` - the published surface's own tunable file.

Split off `config/idhazh.json` on 2026-08-29. Curating a reading surface and
pinning a decode temperature are different activities with different review
cadences, and one file meant every appearance edit touched the file that also
holds the sampler seed. This is the same argument `config/sources.json` was
split on, one surface later.

The shapes `UiConfig`, `ConsoleConfig` and `AssistConfig` are imported from
`app_config` rather than copied: one definition, two exposure points. The file
moved; the contract did not fork. `AppConfig` keeps its `ui`, `console` and
`assist` fields so a config an earlier run wrote still validates, and the
frontend loader prefers this file and falls back to those (CLAUDE.md section
10).

Every knob here has bounds, and the bounds are the point. The objection to
putting the frame width in config was that a frame set to 300px would need a
code change to still look right. That is true of an unvalidated number and
false of a validated one: `frame.reading_max_px` cannot
be set below 960, so no reachable value breaks the design. The contract is the
answer to the objection, not a refusal of the knob.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Any, ClassVar, Final, Self

from pydantic import ConfigDict, Field, field_validator, model_validator

from idhazh.contracts.app_config import refuse_an_archive_window_no_preset_offers
from idhazh.contracts.base import ChangelogEntry, Contract, Model, without_retired_keys
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.contracts.knobs.console import ConsoleConfig
from idhazh.contracts.knobs.console_style import ConsoleStyleConfig
from idhazh.contracts.knobs.reader_palette import ReaderPaletteConfig
from idhazh.contracts.knobs.ui import RETIRED_LEAD_WEIGHTS, UiConfig

#: The measure, in characters, outside which a line stops being comfortable to
#: read. Bracketing rather than taste: below about 50 the eye returns too often,
#: above about 80 it loses the line on the way back. Bringhurst puts the range
#: at 45-75 for a single column; the wider top is because a screen at a normal
#: viewing distance carries a longer line than a page does.
MEASURE_CH_MIN: Final = 52
MEASURE_CH_MAX: Final = 80

#: Below this the frame stops being a frame. Measured 2026-08-28: a 672px shell
#: on a 1209px window left 51.6 percent of the screen used, and the same shell
#: on a 1536px window left 40.6 percent. 960 is the width at which a side rail
#: and a reading measure both fit, which is the narrowest arrangement this
#: design has.
FRAME_READING_MIN_PX: Final = 960
#: Above this a centred frame stops reading as a page and starts reading as a
#: window with the content pushed to the middle of a very wide desk.
FRAME_READING_MAX_PX: Final = 1600

#: The console carries tables, not prose, so it has no measure to protect and
#: its floor is set by its widest table instead. Measured 2026-08-28: the model
#: table is ten columns, and ten columns do not fit under about 1100px without
#: a horizontal scrollbar - which is the defect, not the fix.
FRAME_CONSOLE_MIN_PX: Final = 1100
FRAME_CONSOLE_MAX_PX: Final = 2000

#: The reading item's column widths, in rem. Every zone is relative because a
#: reader who set their browser text larger needs the furniture beside the text
#: to grow with it - measured 2026-09-02, a root font size of 22px moved the
#: mark column 28 -> 38.5px and the item rail 224 -> 308px, both exactly 1.375x.
#: The floors are what the zone must hold: the mark is a 1.75rem ring, the item
#: rail carries a sentence plus two controls, and the day's aside carries five
#: story titles. The ceilings are what `reading_max_px` can spare once a
#: 68-character measure is paid for - 27.1rem at the committed defaults.
ZONE_MARK_MIN_REM: Final = 1.0
ZONE_MARK_MAX_REM: Final = 4.0
ZONE_RAIL_MIN_REM: Final = 8.0
ZONE_RAIL_MAX_REM: Final = 24.0
ZONE_ASIDE_MIN_REM: Final = 12.0
ZONE_ASIDE_MAX_REM: Final = 27.0

#: A six-digit CSS hex, lower case. The one form `frontend/src/styles/tokens.css`
#: writes and the one form `tokens.spec.ts` reads back off it.
HEX_COLOUR: Final = r"^#[0-9a-f]{6}$"

#: The confidence ramp as `tokens.css` declares it, so the movement pair can be
#: refused for being it. Copied rather than imported because nothing in
#: `backend/` may read a frontend file (CLAUDE.md section 4), and the copy is
#: safe to hold: these three values are the ones the ramp had when the movement
#: pair was chosen, and a ramp that moves off them only widens the gap.
LIGHT_CONFIDENCE_RAMP: Final = {
    "--band-high": "#1a7f4b",
    "--band-medium": "#8a6300",
    "--band-low": "#b4331f",
}
DARK_CONFIDENCE_RAMP: Final = {
    "--band-high": "#4bbd84",
    "--band-medium": "#d6a743",
    "--band-low": "#f0836c",
}


class TintMode(StrEnum):
    """How an icon takes its colour.

    `SEMANTIC` tints a monochrome glyph from the token that matches what it
    means, which is how one glyph set covers every status and how a new status
    arrives with a slot already waiting. `MONO` is the fallback for a surface
    where a coloured mark would compete with the thing beside it.
    """

    SEMANTIC = "semantic"
    MONO = "mono"


class ChartPalette(StrEnum):
    """Which built-in or theme palette identifies categories, never health."""

    CATEGORICAL = "categorical"
    SPECTRAL = "spectral"
    PIYG = "piyg"
    SEQUENTIAL = "sequential"


class FrameConfig(Model):
    """How wide the page is, and where the reading measure lives.

    The measure is a property of a text element and never of the shell. Putting
    it on the shell is the single defect behind the 40.6-percent measurement:
    one `max-w-2xl` on the root layout gave the whole application a paragraph's
    width, including a console with five tables and six charts in it.
    """

    reading_max_px: int = Field(
        default=1280,
        ge=FRAME_READING_MIN_PX,
        le=FRAME_READING_MAX_PX,
        description=(
            "The widest the reader-facing frame grows, in CSS pixels. The frame is "
            "fluid below this and centred at it. It is NOT the width of a line of "
            "prose - `measure_ch` is - so raising it widens the page furniture and "
            "leaves the summary alone."
        ),
    )
    console_max_px: int | None = Field(
        default=None,
        ge=FRAME_CONSOLE_MIN_PX,
        le=FRAME_CONSOLE_MAX_PX,
        description=(
            "An optional maximum operator-frame width in CSS pixels. Null fills the "
            "available window with the configured gutters; an existing numeric "
            "maximum retains its cap. Charts measure their own containers."
        ),
    )
    measure_ch: int = Field(
        default=68,
        ge=MEASURE_CH_MIN,
        le=MEASURE_CH_MAX,
        description=(
            "The reading measure, in characters, applied to a title, a summary and a "
            "key point. Applied to the text element, never to a container that also "
            "holds furniture."
        ),
    )
    gutter_min_px: int = Field(
        default=16,
        ge=8,
        le=32,
        description=(
            "The page's side padding on the narrowest screen. Measured 2026-08-28, a "
            "312px window spent 52px of its width on gutter - about two words a line, "
            "on the surface with the fewest words per line to spare."
        ),
    )
    gutter_max_px: int = Field(
        default=32,
        ge=16,
        le=64,
        description="The page's side padding once the frame has room for it.",
    )
    breakpoints_px: list[int] = Field(
        default_factory=lambda: [640, 1024, 1400],
        min_length=3,
        max_length=3,
        description=(
            "Exactly three, ascending. Three is a decision rather than a default: "
            "one phone-to-tablet step, one step where a side rail becomes possible, "
            "and one step where a third column does. A breakpoint must earn a "
            "STRUCTURAL change - a grid that splits on a viewport width instead of on "
            "its own available width is the bug that drew three charts at 164px, and "
            "`auto-fit` with a minimum is what replaces it."
        ),
    )
    zone_mark_rem: float = Field(
        default=1.75,
        ge=ZONE_MARK_MIN_REM,
        le=ZONE_MARK_MAX_REM,
        description=(
            "The reading item's leading column, which carries the source monogram at "
            "every width. In rem, never pixels: the mark says whether the story has "
            "been read, so it grows with a reader who set their browser text larger."
        ),
    )
    zone_rail_rem: float = Field(
        default=14.0,
        ge=ZONE_RAIL_MIN_REM,
        le=ZONE_RAIL_MAX_REM,
        description=(
            "The reading item's trailing column, which carries the item footer from "
            "the middle breakpoint to the wide one. It retires at the wide breakpoint, "
            "where the day's aside becomes the page's trailing column instead."
        ),
    )
    zone_aside_rem: float = Field(
        default=18.0,
        ge=ZONE_ASIDE_MIN_REM,
        le=ZONE_ASIDE_MAX_REM,
        description=(
            "The day's trailing column from the wide breakpoint, which carries the "
            "leading stories beside the stream instead of above it. One trailing "
            "column at a time: a 68-character measure plus both this and the item's "
            "own rail does not fit inside `reading_max_px`."
        ),
    )

    @model_validator(mode="after")
    def _frame_and_gutters_are_ordered(self) -> Self:
        if self.gutter_min_px > self.gutter_max_px:
            raise ValueError("frame.gutter_min_px must not exceed gutter_max_px")
        if self.zone_aside_rem < self.zone_rail_rem:
            raise ValueError(
                "frame.zone_aside_rem must not be narrower than zone_rail_rem: the "
                "day's aside replaces the item's rail at the wide breakpoint, so a "
                "narrower aside would give a wider screen less beside the prose"
            )
        if self.console_max_px is not None and self.console_max_px < self.reading_max_px:
            raise ValueError(
                "frame.console_max_px must not be narrower than reading_max_px: "
                "an instrument that gets less room than a paragraph is the defect "
                "this contract exists to prevent"
            )
        if sorted(set(self.breakpoints_px)) != self.breakpoints_px:
            raise ValueError("frame.breakpoints_px must be three ascending, distinct widths")
        if self.breakpoints_px[0] <= self.gutter_max_px * 2:
            raise ValueError("frame.breakpoints_px[0] must leave room for both gutters")
        return self


class ThemeConfig(Model):
    """What the surface is allowed to draw with.

    Every switch here defaults to on. They exist so a surface can be measured
    with and without a treatment, not so the treatment can be quietly left off:
    a flag that ships false is a feature nobody built.
    """

    gradient_enabled: bool = Field(
        default=True,
        description=(
            "Gradients on chrome and identity, including uniform decorative shading "
            "inside the console's categorical machine marks. False keeps those marks "
            "flat without changing their category colours. Never on an item. Machine "
            "shading carries no speed, utilization, health or probability reading."
        ),
    )
    elevation_enabled: bool = Field(
        default=True,
        description=(
            "The shadow and raised-surface scale. A page with one surface colour is a "
            "page where nothing is in front of anything. On the dark theme this lifts "
            "the surface and adds a hairline instead of deepening a shadow, because a "
            "shadow on a dark ground reads as nothing."
        ),
    )
    display_face_enabled: bool = Field(
        default=True,
        description=(
            "A self-hosted display face on headings. The body keeps the system stack: "
            "it renders on the first frame at zero bytes and the body is what the "
            "reader came for. Guardrail #1 permits a third-party asset; this project "
            "self-hosts because the HTTP cache is partitioned per site, so the "
            "shared-cache argument is dead and the request is the larger cost."
        ),
    )
    surface_tint_alpha: float = Field(
        default=0.07,
        ge=0.0,
        le=0.15,
        description=(
            "How strongly a panel takes the hue of what it means. Capped at 0.15 "
            "because past that a tint stops being a surface and starts being a fill, "
            "and a fill competes with the text on it. The reference surfaces measured "
            "2026-08-29 sit between 0.055 and 0.086."
        ),
    )
    movement_good_light: str = Field(
        default="#2f6f5e",
        pattern=HEX_COLOUR,
        description=(
            "`--movement-good` on the light theme: a figure went the way we wanted. "
            "Not the confidence ramp and never equal to it - health says a thing is "
            "broken, movement says a number moved the right way, and a summary that "
            "got 3 percent slower is not broken. Text weight, so it clears 4.5:1 on "
            "the surface; measured 2026-08-31 the default reads 5.905:1."
        ),
    )
    movement_bad_light: str = Field(
        default="#96453a",
        pattern=HEX_COLOUR,
        description=(
            "`--movement-bad` on the light theme. Quieter than `--band-low` on "
            "purpose: measured 2026-08-31 the default is 44.2 percent saturation "
            "against the confidence ramp's 70.6, so a movement reads as a direction "
            "beside a status chip rather than as a second status. 6.544:1 on the "
            "surface."
        ),
    )
    movement_good_dark: str = Field(
        default="#7fc9ae",
        pattern=HEX_COLOUR,
        description=(
            "`--movement-good` on the dark theme. Designed rather than derived: the "
            "light value over a dark ground is ink, not a colour. 9.118:1 on the dark "
            "surface, measured 2026-08-31."
        ),
    )
    movement_bad_dark: str = Field(
        default="#e3a396",
        pattern=HEX_COLOUR,
        description=(
            "`--movement-bad` on the dark theme. 8.344:1 on the dark surface, measured 2026-08-31."
        ),
    )

    @model_validator(mode="after")
    def _movement_is_not_the_confidence_ramp(self) -> Self:
        """The whole of `they are not the health ramp`, made mechanical.

        Two tokens that resolve to the same bytes as `--band-high` and
        `--band-low` ARE the confidence ramp under a second name, and the
        alarm-fatigue argument that put them here dies quietly.
        """
        for theme, ramp in (("light", LIGHT_CONFIDENCE_RAMP), ("dark", DARK_CONFIDENCE_RAMP)):
            good: str = getattr(self, f"movement_good_{theme}").lower()
            bad: str = getattr(self, f"movement_bad_{theme}").lower()
            if good == bad:
                raise ValueError(
                    f"theme.movement_good_{theme} and movement_bad_{theme} must differ: "
                    "one colour cannot say both directions"
                )
            for name, value in ramp.items():
                if value in (good, bad):
                    raise ValueError(
                        f"theme.movement_*_{theme} must not equal {name} ({value}): "
                        "movement colour says a number went the right way, and the "
                        "confidence ramp says a thing is broken"
                    )
        return self


class StoryChartGeometryConfig(Model):
    """Bounded geometry shared by the browser-drawn story charts."""

    row_height_px: int = Field(default=44, ge=32, le=64)
    row_padding_share: float = Field(default=0.16, gt=0.0, le=0.4)
    bar_height_share: float = Field(default=0.42, gt=0.0, le=0.8)
    axis_band_px: int = Field(default=26, ge=16, le=64)
    axis_line_width_px: float = Field(default=1.0, gt=0.0, le=3.0)
    axis_label_offset_px: int = Field(default=16, ge=8, le=32)
    mark_outline_width_px: float = Field(
        default=1.0,
        gt=0.0,
        le=3.0,
        description="Outline width for chart marks, in CSS pixels.",
    )
    value_gutter_share: float = Field(default=0.16, gt=0.0, le=0.4)
    value_gap_px: int = Field(default=8, ge=2, le=24)
    bar_corner_radius_px: int = Field(default=3, ge=0, le=12)
    dot_radius_px: float = Field(default=4.0, ge=2.0, le=10.0)
    dot_category_label_share: float = Field(default=0.22, gt=0.0, le=0.5)
    slope_header_band_px: int = Field(default=32, ge=20, le=64)
    slope_footer_band_px: int = Field(default=28, ge=16, le=64)
    slope_min_height_px: int = Field(default=128, ge=80, le=320)
    slope_column_share: float = Field(default=0.3, ge=0.25, le=0.45)
    slope_line_width_px: float = Field(default=2.0, gt=0.0, le=5.0)
    slope_highlight_line_width_px: float = Field(default=3.0, gt=0.0, le=6.0)
    line_min_height_px: int = Field(default=176, ge=120, le=320)
    line_axis_margin_left_px: int = Field(default=48, ge=32, le=96)
    line_axis_margin_top_px: int = Field(default=24, ge=16, le=64)
    line_width_px: float = Field(default=2.0, gt=0.0, le=5.0)
    scatter_height_px: int = Field(default=220, ge=160, le=400)
    scatter_margin_left_px: int = Field(default=56, ge=32, le=96)
    scatter_margin_right_px: int = Field(default=24, ge=16, le=64)
    scatter_margin_top_px: int = Field(default=32, ge=24, le=64)
    scatter_margin_bottom_px: int = Field(default=48, ge=32, le=96)
    bubble_max_radius_share: float = Field(
        default=0.25,
        gt=0.0,
        lt=0.5,
        description=(
            "Maximum bubble radius as a share of the smaller measured plot dimension; "
            "leaves room for both relationship axes."
        ),
    )
    line_series_dash_arrays: tuple[str, ...] = Field(
        default=(
            "none",
            "8 4",
            "2 3",
            "8 2 2 2",
            "1 3",
            "12 3",
            "4 2 1 2",
            "3 1 1 1",
        ),
        min_length=8,
        max_length=8,
        description="Distinct non-colour cues for the chart's ordered line series.",
    )

    @field_validator("line_series_dash_arrays")
    @classmethod
    def _line_series_dash_arrays_are_distinct(cls, values: tuple[str, ...]) -> tuple[str, ...]:
        if len(set(values)) != len(values):
            raise ValueError("line_series_dash_arrays must be distinct")
        for value in values:
            if value == "none":
                continue
            parts = value.split(" ")
            if " ".join(parts) != value or any(
                not part.isascii() or not part.isdigit() or int(part) < 1 for part in parts
            ):
                raise ValueError("line_series_dash_arrays must contain valid SVG dash arrays")
        return values


class ChartConfig(Model):
    """How console charts and story chart geometry are configured."""

    height_px: int = Field(
        default=220,
        ge=120,
        le=520,
        description=(
            "The drawn height of a standard console chart, in CSS pixels. Raised from "
            "180 when the frame widened: a chart that grows only in one dimension "
            "flattens its own signal."
        ),
    )
    width_px: int = Field(
        default=760,
        ge=240,
        le=2000,
        description=(
            "The width a chart is drawn at on the SERVER, in CSS pixels. A prerendered "
            "chart has no element to measure, so this is what the page ships complete "
            "at; the client re-measures and redraws once a script runs. It must track "
            "the console frame - set it far below what the container gives and the "
            "chart visibly snaps on first paint."
        ),
    )
    hover_readout: bool = Field(
        default=True,
        description=(
            "Whether console charts add a visible pointer-hover tooltip from their "
            "typed drawing readings. Standing readings, keyboard and touch inspection "
            "remain available when this is false; a tooltip never carries a fact alone."
        ),
    )
    readout_max_share: float = Field(
        default=1.0,
        gt=0.0,
        le=1.0,
        description=(
            "The widest the readout strip under a plot may be, as a share of that "
            "plot. The strip sits below the plot rather than over it, so it cannot "
            "cover a mark at any width, and its entries lie side by side and wrap "
            "only when the next one does not fit. A share under one wrapped them "
            "on a phone while the plot still had room - 0.33 left 119px of a "
            "394px plot and stacked every entry on its own line - so the strip "
            "may be as wide as its plot."
        ),
    )
    palette: ChartPalette = Field(
        default=ChartPalette.CATEGORICAL,
        description=(
            "The console category palette and machine-history identity palette. "
            "PiYG and Spectral use D3's built-in schemes; categorical retains "
            "configured colours and sequential uses D3 Blues. The neutral absence "
            "paint and confidence/movement roles remain separate. Palette colours "
            "identify categories, never speed, health or a numeric midpoint."
        ),
    )
    tick_density: int = Field(
        default=6,
        ge=3,
        le=12,
        description=(
            "The MOST date labels a chart's day axis may carry. A ceiling and never "
            "a target: the axis then measures the labels against the room the plot "
            "actually has and drops more of them until no two touch. A count alone "
            "cannot hold at two widths - measured 2026-08-31 at 390px, six labels "
            "over a thirty-day window overlapped by 13.6px. Every column this "
            "number allows keeps its tick mark whether or not its date survived, "
            "because a reader counting columns needs the grid."
        ),
    )
    sparkline_height_px: int = Field(
        default=36,
        ge=16,
        le=96,
        description=(
            "A sparkline inside a card. Direction at a glance, no axis. The ceiling is "
            "below `height_px`'s floor of 120 on purpose, so a sparkline can never be "
            "configured taller than a chart - the bound does the work a cross-field "
            "validator would, and a validator that cannot fire is worse than none."
        ),
    )
    story_geometry: StoryChartGeometryConfig = Field(default_factory=StoryChartGeometryConfig)


class IconsConfig(Model):
    """The icon set, and how it takes colour."""

    size_px: int = Field(
        default=16,
        ge=12,
        le=32,
        description="The default drawn size of an inline icon, in CSS pixels.",
    )
    stroke_px: float = Field(
        default=1.5,
        ge=0.5,
        le=3.0,
        description=(
            "The line width, in screen pixels, that every icon draws at every size. "
            "At 1.25 px, six 13 px lines in the dark theme read no brighter than "
            "secondary text and eight more sat just above it. At 1.5 px, no line "
            "is that dim; only chart-scatter dots are. At density 3, a 1.5 px "
            "icon line is 1.50 px beside a weight-600 label stroke of 1.68 px, "
            "so the icon does not outweigh its label."
        ),
    )
    tint_mode: TintMode = Field(
        default=TintMode.SEMANTIC,
        description="Whether an icon takes the hue of what it means, or stays with the text.",
    )
    topic_icons_enabled: bool = Field(
        default=True,
        description=(
            "A mark beside a topic name. Legal because a topic is a classification the "
            "pipeline actually made and carries in the payload. There is deliberately "
            "no switch for an icon beside a HEADLINE: 'what kind of story is this' is "
            "an assertion no stage ever produced, and a mark that invents it is the "
            "same failure the visual-routing rule already guards against."
        ),
    )


class MotionConfig(Model):
    """The motion budget. Small on purpose; a reading surface that animates interrupts."""

    enabled: bool = Field(
        default=True,
        description=(
            "The named set only: content arriving, a skeleton while a payload parses, "
            "and the rare notice. `prefers-reduced-motion` is a hard kill-switch above "
            "this flag and is not configurable - a reader who asked their operating "
            "system for stillness is not overridden by a config file."
        ),
    )
    duration_fast_ms: int = Field(default=120, ge=0, le=400)
    duration_base_ms: int = Field(default=200, ge=0, le=600)

    @model_validator(mode="after")
    def _fast_is_faster_than_base(self) -> Self:
        if self.duration_fast_ms > self.duration_base_ms:
            raise ValueError("motion.duration_fast_ms must not exceed duration_base_ms")
        return self


StoryComparisonFill = Annotated[str, Field(pattern=HEX_COLOUR)]


class LightStoryComparisonColors(Model):
    """Fill roles on the light reading card, not category or status colours."""

    measure: StoryComparisonFill = "#6929c4"
    above_zero: StoryComparisonFill = "#206e49"
    below_zero: StoryComparisonFill = "#a02b43"

    @model_validator(mode="after")
    def _sign_colors_differ(self) -> Self:
        if self.above_zero == self.below_zero:
            raise ValueError("above_zero and below_zero must use different fills")
        return self


class DarkStoryComparisonColors(LightStoryComparisonColors):
    """The same fill roles on the dark reading card."""

    measure: StoryComparisonFill = "#a56eff"
    above_zero: StoryComparisonFill = "#64bb88"
    below_zero: StoryComparisonFill = "#bb4e5a"


class StoryComparisonColors(Model):
    """Theme-specific fills for ungrouped story bars and dots."""

    light: LightStoryComparisonColors = Field(default_factory=LightStoryComparisonColors)
    dark: DarkStoryComparisonColors = Field(default_factory=DarkStoryComparisonColors)


class AppearanceConfig(Contract):
    """`config/appearance.json` - everything the published surface is drawn from."""

    __schema_stem__: ClassVar[str] = "appearance-config"
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "additive; absent digest lead knobs use declared defaults; "
                "the retired digest.lead_also_covered_weight, lead_multi_outlet_cap, "
                "lead_multi_outlet_weight, lead_rank_weight and lead_shared_subject_weight "
                "are discarded from files dated through 2026-12-28; "
                "absent digest.story_board and its knobs use declared defaults; "
                "absent digest.offline_isolate_pages isolates pages; "
                "absent console.show_panel_query shows the panel query button; "
                "absent archive controls and console_style blocks/leaves use "
                "declared defaults, including measurement, published count, chart-type proposal, "
                "Extract, failure stages, Run health, Operations, Hardware L3, "
                "judge draw, outcome, entropy, calibration and PSI, and the thermal ramp; "
                "retired Hardware-specific pressure palettes and room stops are discarded; "
                "Hardware token flow, timing colors, and Summaries chart type and paint roles; "
                "absent group_title and subpanel_title typography roles, rail_collapsed_width_rem, "
                "dark elevation defaults, and headline_delta colors inherit declared defaults; "
                "absent story comparison color and reader_palette settings use declared defaults; "
                "style arrays replace whole; numeric console frame "
                "maxima retain their caps and null selects the full window; "
                "chart.palette adds spectral and piyg while prior choices remain accepted; "
                "retired console.doubt_rows is discarded on read"
            )
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-31",
            change="Add digest.offline_isolate_pages.",
            why="Older appearance files isolate pages, so they may use more than one core.",
        ),
        ChangelogEntry(
            version="2026-12-28",
            change=(
                "Add digest.story_board, the top-story card and Developing column knobs, and "
                "remove the lead weights only the pipeline could use."
            ),
            why="Older appearance files inherit the declared story board defaults.",
        ),
        ChangelogEntry(
            version="2026-12-27",
            change="Add console_style.colors judge_entropy_low, _middle and _high.",
            why="Older appearance files inherit an entropy ramp that uses no answer colour.",
        ),
        ChangelogEntry(
            version="2026-12-26",
            change="Add console_style.colors chart_segment_fills, five stacked-segment fills.",
            why="Older appearance files inherit five fills; other charts keep their colours.",
        ),
        ChangelogEntry(
            version="2026-12-22",
            change="Add console.show_panel_query and console_style.layout panel action sizes.",
            why="Older appearance files show the query button and inherit the button sizes.",
        ),
        ChangelogEntry(
            version="2026-12-15",
            change="Add Console chart_crosshair color for green guides and side-outlined bands.",
            why="Older appearance files inherit theme-tuned botanical green crosshair defaults.",
        ),
        ChangelogEntry(
            version="2026-09-30",
            change="Earlier changes are in this file's git history.",
            why="A changelog says what moved lately; git is the archive.",
        ),
    )

    digest: UiConfig = Field(
        default_factory=UiConfig,
        description="The day page's knobs. Formerly `AppConfig.ui`, unchanged in shape.",
    )
    console: ConsoleConfig = Field(
        default_factory=ConsoleConfig,
        description="The operator console's viewport. Formerly `AppConfig.console`.",
    )
    console_style: ConsoleStyleConfig = Field(default_factory=ConsoleStyleConfig)
    assist: AssistConfig = Field(
        default_factory=AssistConfig,
        description="On-device archive search. Formerly `AppConfig.assist`.",
    )
    frame: FrameConfig = Field(default_factory=FrameConfig)
    theme: ThemeConfig = Field(default_factory=ThemeConfig)
    chart: ChartConfig = Field(default_factory=ChartConfig)
    story_comparison_colors: StoryComparisonColors = Field(default_factory=StoryComparisonColors)
    reader_palette: ReaderPaletteConfig = Field(default_factory=ReaderPaletteConfig)
    icons: IconsConfig = Field(default_factory=IconsConfig)
    motion: MotionConfig = Field(default_factory=MotionConfig)

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_lead_weights(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version <= "2026-12-28"
            and isinstance(digest := data.get("digest"), dict)
        ):
            return {**data, "digest": without_retired_keys(digest, *RETIRED_LEAD_WEIGHTS)}
        return data

    @model_validator(mode="after")
    def _console_categories_do_not_claim_health_or_movement(self) -> Self:
        for mode, confidence, movement in (
            (
                "light",
                LIGHT_CONFIDENCE_RAMP,
                (self.theme.movement_good_light, self.theme.movement_bad_light),
            ),
            (
                "dark",
                DARK_CONFIDENCE_RAMP,
                (self.theme.movement_good_dark, self.theme.movement_bad_dark),
            ),
        ):
            colors = getattr(self.console_style.colors, mode)
            if set(colors.categorical) & (set(confidence.values()) | set(movement)):
                raise ValueError(
                    f"console_style.colors.{mode}.categorical must be separate "
                    "from confidence and movement"
                )
        return self

    @model_validator(mode="after")
    def _a_chart_fits_the_frame_it_is_drawn_in(self) -> Self:
        """The prerender width must be reachable inside the console frame.

        A server that draws at 760 into a container that offers 1400 is not
        wrong - the client re-measures. A server that draws WIDER than the frame
        can ever be is wrong on every first paint and self-corrects only after a
        script runs, which is the one moment a static site is supposed to be
        already finished.
        """
        if (
            self.frame.console_max_px is not None
            and self.chart.width_px > self.frame.console_max_px
        ):
            raise ValueError(
                "chart.width_px must not exceed frame.console_max_px: the server would "
                "prerender every chart wider than its container can ever be"
            )
        return self

    @model_validator(mode="after")
    def _the_archive_opens_on_a_span_the_presets_name(self) -> Self:
        refuse_an_archive_window_no_preset_offers(self.digest, self.console)
        return self

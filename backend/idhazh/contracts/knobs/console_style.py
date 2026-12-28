"""Which colors, type and spacing may the operator console draw with?"""

from __future__ import annotations

from typing import Annotated, Literal, Self

from pydantic import ConfigDict, Field, model_validator

from idhazh.contracts.base import Model, without_retired_keys

ConsoleFontFace = Literal["inter", "system-sans", "system-mono", "system-serif"]
ConsoleLinecap = Literal["butt", "round", "square"]
Color = Annotated[str, Field(pattern=r"^#[0-9a-f]{6}$")]
CapacityBytes = Annotated[str, Field(pattern=r"^[1-9][0-9]{0,14}$")]
Size = Annotated[float, Field(strict=True, ge=0.75, le=4, allow_inf_nan=False)]
Leading = Annotated[float, Field(strict=True, ge=0.75, le=8, allow_inf_nan=False)]
Weight = Annotated[int, Field(strict=True, ge=100, le=900)]
Tracking = Annotated[float, Field(strict=True, ge=-0.1, le=0.2, allow_inf_nan=False)]
Space = Annotated[float, Field(strict=True, ge=0, le=4, allow_inf_nan=False)]
Radius = Annotated[float, Field(strict=True, ge=0, le=2, allow_inf_nan=False)]
Stroke = Annotated[float, Field(strict=True, ge=0.5, le=2, allow_inf_nan=False)]
Dash = Annotated[float, Field(strict=True, ge=0.5, le=16, allow_inf_nan=False)]
ShadowOffset = Annotated[float, Field(strict=True, ge=0, le=16, allow_inf_nan=False)]
ShadowBlur = Annotated[float, Field(strict=True, ge=0, le=32, allow_inf_nan=False)]
ShadowAlpha = Annotated[float, Field(strict=True, ge=0, le=0.6, allow_inf_nan=False)]


class ConsoleColors(Model):
    """Neutral surfaces, interface colors and a separate chart palette."""

    canvas: Color = "#eceae4"
    inset: Color = "#e4e1d9"
    surface: Color = "#fffefa"
    raised: Color = "#ffffff"
    text: Color = "#25251f"
    text_secondary: Color = "#5d5950"
    text_tertiary: Color = "#757065"
    rule: Color = "#d6d1c5"
    rule_strong: Color = "#aca595"
    accent: Color = "#276419"
    accent_hover: Color = "#1b4612"
    on_accent: Color = "#ffffff"
    focus: Color = "#8e0152"
    selected: Color = "#e6f5d0"
    chart_axis: Color = "#b6afa0"
    chart_grid: Color = "#dad6cb"
    chart_measure: Color = "#086bd1"
    chart_published: Color = "#007a64"
    chart_type_proposed: Color = "#24539c"
    chart_stage_extract: Color = "#263967"
    chart_failure_fetch: Color = "#00758f"
    chart_failure_extract: Color = "#527b08"
    chart_run_planned: Color = "#258e64"
    chart_run_published: Color = "#086bd1"
    chart_run_failed: Color = "#cd4b59"
    chart_run_share: Color = "#193b66"
    chart_run_warning: Color = "#c48349"
    chart_input_cut_feeds: tuple[Color, Color, Color, Color, Color] = (
        "#258eb4", "#086bd1", "#9f1853", "#c48349", "#cd4b59",
    )
    chart_segment_fills: tuple[Color, Color, Color, Color, Color] = (
        "#036bb9", "#794db6", "#018683", "#c78707", "#a0388f",
    )
    chart_parked_wait: Color = "#a64f2a"
    chart_hardware_read: Color = "#23804a"
    chart_hardware_written: Color = "#9f1853"
    chart_timing_faster: Color = "#25864e"
    chart_timing_slower: Color = "#e0523a"
    chart_thermal_ice: Color = "#4093e2"
    chart_thermal_blue: Color = "#347ada"
    chart_thermal_violet: Color = "#7858c5"
    chart_thermal_yellow: Color = "#e1b830"
    chart_context_limit: Color = "#c33442"
    judge_draw_lower: Color = "#e0523a"
    judge_draw_middle: Color = "#e8ce24"
    judge_draw_upper: Color = "#2e9e63"
    judge_baseline_brier: Color = "#a64f2a"
    judge_psi_quiet: Color = "#faf8f4"
    judge_psi_moderate: Color = "#f8f1e0"
    judge_psi_significant: Color = "#fceee8"
    judge_unclear: Color = "#e8ce24"
    judge_split: Color = "#78cbee"
    judge_entropy_low: Color = "#cfcbef"
    judge_entropy_middle: Color = "#9561c9"
    judge_entropy_high: Color = "#8b1b7b"
    operation_written: Color = "#258e64"
    operation_partial: Color = "#e2b019"
    operation_deferred: Color = "#d97f14"
    operation_limit: Color = "#3b769c"
    operation_failed: Color = "#dc3626"
    operation_no_run: Color = "#c9522b"
    chart_crosshair: Color = "#1f6f4a"
    headline_delta_good: Color = "#148329"
    headline_delta_bad: Color = "#c81e1e"
    categorical: list[Color] = Field(
        default_factory=lambda: [
            "#126e81",
            "#1746a2",
            "#9f1853",
            "#343a3f",
            "#2773ad",
            "#8b538e",
            "#243d72",
            "#6a7078",
        ],
        min_length=8,
        max_length=8,
        description=(
            "The custom categorical colors. Stock palettes can replace the first "
            "seven; the eighth is reserved for absence."
        ),
    )

    @model_validator(mode="after")
    def distinct_categories(self) -> Self:
        if len(set(self.categorical)) != len(self.categorical):
            raise ValueError("categorical must contain eight distinct colors")
        if len(set(self.chart_input_cut_feeds)) != len(self.chart_input_cut_feeds):
            raise ValueError("chart_input_cut_feeds must contain five distinct colors")
        if len(set(self.chart_segment_fills)) != len(self.chart_segment_fills):
            raise ValueError("chart_segment_fills must contain five distinct colors")
        return self


class DarkConsoleColors(ConsoleColors):
    """The same roles on deliberately chosen dark surfaces."""

    canvas: Color = "#151513"
    inset: Color = "#11110f"
    surface: Color = "#21211e"
    raised: Color = "#2b2b27"
    text: Color = "#f0ede5"
    text_secondary: Color = "#c1bcb1"
    text_tertiary: Color = "#969084"
    rule: Color = "#34342e"
    rule_strong: Color = "#58554a"
    accent: Color = "#b8e186"
    accent_hover: Color = "#e6f5d0"
    on_accent: Color = "#122722"
    focus: Color = "#de77ae"
    selected: Color = "#1b4612"
    chart_axis: Color = "#565348"
    chart_grid: Color = "#393932"
    chart_measure: Color = "#6eaeff"
    chart_published: Color = "#4dd8b2"
    chart_type_proposed: Color = "#8bb8ff"
    chart_stage_extract: Color = "#8097d9"
    chart_failure_fetch: Color = "#48cae6"
    chart_failure_extract: Color = "#b6de4f"
    chart_run_planned: Color = "#48c99b"
    chart_run_published: Color = "#6eaeff"
    chart_run_failed: Color = "#e9697c"
    chart_run_share: Color = "#daebff"
    chart_run_warning: Color = "#e5b77f"
    chart_segment_fills: tuple[Color, Color, Color, Color, Color] = (
        "#3093ec", "#a278e4", "#1abcb8", "#efa30f", "#d66ac1",
    )
    chart_parked_wait: Color = "#f3a579"
    chart_hardware_read: Color = "#54cf83"
    chart_hardware_written: Color = "#ff7eb6"
    chart_timing_faster: Color = "#64cc88"
    chart_thermal_ice: Color = "#8bcaff"
    chart_thermal_blue: Color = "#5599ed"
    chart_thermal_violet: Color = "#b098f2"
    chart_thermal_yellow: Color = "#f8d659"
    chart_context_limit: Color = "#fa6f7a"
    judge_draw_lower: Color = "#f0836c"
    judge_draw_middle: Color = "#ffe252"
    judge_draw_upper: Color = "#4bbd84"
    judge_baseline_brier: Color = "#f3a579"
    judge_psi_quiet: Color = "#262622"
    judge_psi_moderate: Color = "#392f20"
    judge_psi_significant: Color = "#392924"
    judge_unclear: Color = "#ffe252"
    judge_split: Color = "#78cbee"
    judge_entropy_low: Color = "#3c3f8f"
    judge_entropy_middle: Color = "#8a5cd6"
    judge_entropy_high: Color = "#f285d0"
    operation_written: Color = "#48c99b"
    operation_partial: Color = "#f7ce46"
    operation_deferred: Color = "#f2b54b"
    operation_limit: Color = "#74b6de"
    operation_failed: Color = "#ff5a52"
    operation_no_run: Color = "#f0836c"
    chart_crosshair: Color = "#48c99b"
    headline_delta_good: Color = "#38d954"
    headline_delta_bad: Color = "#ff5a52"
    categorical: list[Color] = Field(
        default_factory=lambda: [
            "#6ac4d3",
            "#90a8ff",
            "#ff7eb6",
            "#dde1e6",
            "#74bce9",
            "#d397d9",
            "#aebfe5",
            "#a3aab4",
        ],
        min_length=8,
        max_length=8,
    )


class ConsoleColorModes(Model):
    """Each theme supplies the same color roles."""

    light: ConsoleColors = Field(default_factory=ConsoleColors)
    dark: DarkConsoleColors = Field(default_factory=DarkConsoleColors)


class ConsoleType(Model):
    """A size and its leading travel together."""

    size_rem: Size = 0.875
    leading_rem: Leading = 1.25
    weight: Weight = 400
    tracking_em: Tracking = 0

    @model_validator(mode="after")
    def leading_fits_size(self) -> Self:
        if not self.size_rem <= self.leading_rem <= 2 * self.size_rem:
            raise ValueError("leading_rem must be between size_rem and twice size_rem")
        return self


class ConsoleSmallType(ConsoleType):
    size_rem: Size = 0.75
    leading_rem: Leading = 1


class ConsoleControlType(ConsoleType):
    weight: Weight = 500


class ConsoleGroupType(ConsoleType):
    size_rem: Size = 1.25
    leading_rem: Leading = 1.6
    weight: Weight = 400
    tracking_em: Tracking = -0.015


class ConsolePanelType(ConsoleType):
    size_rem: Size = 1.0625
    leading_rem: Leading = 1.4
    weight: Weight = 400
    tracking_em: Tracking = -0.01


class ConsoleSubpanelType(ConsoleType):
    size_rem: Size = 0.9375
    leading_rem: Leading = 1.3
    weight: Weight = 400
    tracking_em: Tracking = -0.005


class ConsolePageType(ConsoleType):
    size_rem: Size = 1.75
    leading_rem: Leading = 2.15
    weight: Weight = 400
    tracking_em: Tracking = -0.02


class ConsoleValueType(ConsoleType):
    size_rem: Size = 1.75
    leading_rem: Leading = 2
    weight: Weight = 600
    tracking_em: Tracking = -0.02


class ConsoleChartTitleType(ConsoleType):
    size_rem: Size = 1.0625
    leading_rem: Leading = 1.4
    weight: Weight = 400
    tracking_em: Tracking = -0.01


class ConsoleChartDescriptionType(ConsoleType):
    size_rem: Size = 1
    leading_rem: Leading = 1.5


class ConsoleTypography(Model):
    """Bounded type roles for the console and its chart headings."""

    ui_face: ConsoleFontFace = "inter"
    heading_face: ConsoleFontFace = "inter"
    data_face: ConsoleFontFace = "inter"
    chart_title_face: ConsoleFontFace = "inter"
    chart_description_face: ConsoleFontFace = "inter"
    small: ConsoleSmallType = Field(default_factory=ConsoleSmallType)
    body: ConsoleType = Field(default_factory=ConsoleType)
    control: ConsoleControlType = Field(default_factory=ConsoleControlType)
    subpanel_title: ConsoleSubpanelType = Field(default_factory=ConsoleSubpanelType)
    panel_title: ConsolePanelType = Field(default_factory=ConsolePanelType)
    group_title: ConsoleGroupType = Field(default_factory=ConsoleGroupType)
    page_title: ConsolePageType = Field(default_factory=ConsolePageType)
    value: ConsoleValueType = Field(default_factory=ConsoleValueType)
    chart_title: ConsoleChartTitleType = Field(default_factory=ConsoleChartTitleType)
    chart_description: ConsoleChartDescriptionType = Field(
        default_factory=ConsoleChartDescriptionType,
    )


class ConsoleLayout(Model):
    """The rail, controls and panels keep bounded room."""

    rail_width_rem: float = Field(default=13.25, strict=True, ge=8, le=18, allow_inf_nan=False)
    rail_collapsed_width_rem: float = Field(
        default=3.35, strict=True, ge=2.75, le=5, allow_inf_nan=False
    )
    header_min_height_rem: float = Field(default=3.25, strict=True, ge=3, le=5, allow_inf_nan=False)
    rail_padding_rem: Space = 1
    rail_gap_rem: Space = 0.5
    content_gap_rem: Space = 1
    control_min_height_rem: float = Field(
        default=2.75, strict=True, ge=2.75, le=4, allow_inf_nan=False
    )
    control_padding_inline_rem: Space = 0.75
    control_padding_block_rem: Space = 0.25
    control_gap_rem: Space = 0.5
    panel_action_rem: float = Field(default=1.875, strict=True, ge=1.5, le=3, allow_inf_nan=False)
    panel_action_phone_rem: float = Field(
        default=2, strict=True, ge=1.5, le=3, allow_inf_nan=False
    )
    panel_padding_rem: Space = 1
    panel_gap_rem: Space = 1
    group_gap_rem: Space = 1.5
    columns_wide: int = Field(default=2, strict=True, ge=1, le=2)


class ConsoleRadii(Model):
    control_rem: Radius = 0.25
    panel_rem: Radius = 0.5


class ConsoleShadow(Model):
    y_px: ShadowOffset = 0
    blur_px: ShadowBlur = 0
    alpha: ShadowAlpha = 0


class ConsolePanelShadow(ConsoleShadow):
    y_px: ShadowOffset = 1
    blur_px: ShadowBlur = 4
    alpha: ShadowAlpha = 0.09


class ConsoleFloatingShadow(ConsoleShadow):
    y_px: ShadowOffset = 8
    blur_px: ShadowBlur = 20
    alpha: ShadowAlpha = 0.16


class ConsoleDarkPanelShadow(ConsoleShadow):
    y_px: ShadowOffset = 2
    blur_px: ShadowBlur = 8
    alpha: ShadowAlpha = 0.42


class ConsoleDarkFloatingShadow(ConsoleShadow):
    y_px: ShadowOffset = 10
    blur_px: ShadowBlur = 26
    alpha: ShadowAlpha = 0.54


class ConsoleLightElevation(Model):
    panel: ConsolePanelShadow = Field(default_factory=ConsolePanelShadow)
    floating: ConsoleFloatingShadow = Field(default_factory=ConsoleFloatingShadow)


class ConsoleDarkElevation(Model):
    panel: ConsoleDarkPanelShadow = Field(default_factory=ConsoleDarkPanelShadow)
    floating: ConsoleDarkFloatingShadow = Field(default_factory=ConsoleDarkFloatingShadow)


class ConsoleElevation(Model):
    light: ConsoleLightElevation = Field(default_factory=ConsoleLightElevation)
    dark: ConsoleDarkElevation = Field(default_factory=ConsoleDarkElevation)


class ConsoleChartStyle(Model):
    """Chart furniture and series strokes never change a reading."""

    axis_width_px: Stroke = 1
    grid_width_px: Stroke = 1
    line_width_px: float = Field(default=2, strict=True, ge=0.5, le=4, allow_inf_nan=False)
    grid_opacity: float = Field(default=1, strict=True, gt=0, le=1, allow_inf_nan=False)
    grid_dash_px: list[Dash] | None = Field(default=None, min_length=2, max_length=2)
    linecap: ConsoleLinecap = "round"


class HardwareL3Paint(Model):
    """The two theme fills for one exact reported L3 capacity."""

    light: Color
    dark: Color


class ConsoleStyleConfig(Model):
    """Default missing console-only style blocks and leaves; replace arrays whole."""

    model_config = ConfigDict(allow_inf_nan=False)

    colors: ConsoleColorModes = Field(default_factory=ConsoleColorModes)
    hardware_l3: dict[CapacityBytes, HardwareL3Paint] = Field(
        default_factory=lambda: {
            "503316480": HardwareL3Paint(light="#cb95e9", dark="#cb95e9"),
            "272629760": HardwareL3Paint(light="#3288bd", dark="#3288bd"),
            "50331648": HardwareL3Paint(light="#d53e4f", dark="#d53e4f"),
            "33554432": HardwareL3Paint(light="#14a485", dark="#14a485"),
        },
        description=(
            "Fill overrides by exact positive L3 capacity in bytes; "
            "other capacities use the plot palette."
        ),
    )
    typography: ConsoleTypography = Field(default_factory=ConsoleTypography)
    layout: ConsoleLayout = Field(default_factory=ConsoleLayout)
    radii: ConsoleRadii = Field(default_factory=ConsoleRadii)
    elevation: ConsoleElevation = Field(default_factory=ConsoleElevation)
    chart: ConsoleChartStyle = Field(default_factory=ConsoleChartStyle)

    @model_validator(mode="before")
    @classmethod
    def _retire_pressure_palettes(cls, data: object) -> object:
        """Older appearance configs still read with the shared pressure palette."""
        if not isinstance(data, dict):
            return data
        migrated = without_retired_keys(data, "context_room_stops")
        colors = migrated.get("colors")
        if not isinstance(colors, dict):
            return migrated
        retired = (
            "chart_context_used", "chart_context_room", "chart_context_room_hot",
            "chart_context_room_cool", "chart_context_room_wide", "chart_memory_low",
            "chart_memory_high",
        )
        return {
            **migrated,
            "colors": {
                mode: without_retired_keys(value, *retired) if mode in ("light", "dark") else value
                for mode, value in colors.items()
            },
        }

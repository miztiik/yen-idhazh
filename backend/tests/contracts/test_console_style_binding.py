"""Does the frontend style copy and its real CSS producer agree with the native contract?"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import get_args

import pytest

from idhazh.contracts.appearance_config import AppearanceConfig
from idhazh.contracts.knobs.console_style import (
    ConsoleChartStyle,
    ConsoleStyleConfig,
    ConsoleTypography,
)

pytestmark = pytest.mark.contract
ROOT = Path(__file__).resolve().parents[3]
SCRIPT = """
import { readFileSync } from 'node:fs';
import { resolveConsoleStyle, CONSOLE_FONT_FACES, CONSOLE_LINECAPS } from './frontend/src/lib/console/console-style.ts';
import { renderFrameCss } from './frontend/scripts/build-frame-css.mjs';
const input = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify({
    style: resolveConsoleStyle(input.console_style),
    faces: CONSOLE_FONT_FACES,
    caps: CONSOLE_LINECAPS,
    css: await renderFrameCss(input)
}));
"""


def frontend(style: object, **appearance: object) -> dict[str, object]:
    result = subprocess.run(
        ["node", "--input-type=module", "-e", SCRIPT],
        cwd=ROOT,
        input=json.dumps({"console_style": style, **appearance}),
        text=True,
        capture_output=True,
        check=True,
    )
    decoded: dict[str, object] = json.loads(result.stdout)
    return decoded


def test_frontend_fields_defaults_and_partial_leaves_match_native_style() -> None:
    for given in (
        {},
        {
            "typography": {"small": {"weight": 500}},
            "colors": {"dark": {"accent": "#58bab0", "chart_thermal_blue": "#509be5"}},
            "hardware_l3": {"33554432": {"light": "#ad277a", "dark": "#e477c2"}},
            "elevation": {"light": {"floating": {"y_px": 8}}},
            "chart": {"grid_dash_px": [2, 4]},
        },
    ):
        native = ConsoleStyleConfig.model_validate(given).model_dump(mode="json")
        assert frontend(given)["style"] == native


def test_frontend_font_and_linecap_vocabularies_match_native_style() -> None:
    copied = frontend({})
    assert copied["faces"] == list(get_args(ConsoleTypography.model_fields["ui_face"].annotation))
    assert copied["caps"] == list(get_args(ConsoleChartStyle.model_fields["linecap"].annotation))


def test_previous_pressure_palette_reads_with_thermal_defaults() -> None:
    source = {
        "version": "2026-12-06",
        "console_style": {
            "context_room_stops": [0.18, 0.34, 0.55],
            "colors": {"light": {"chart_context_room_wide": "#246dc0", "chart_memory_low": "#a02b43"}},
        },
    }
    style = AppearanceConfig.model_validate(source).console_style
    assert style.model_dump() == ConsoleStyleConfig().model_dump()
    assert "context_room_stops" in source["console_style"]


def test_real_css_producer_substitutes_nondefault_style_without_changing_reader_tokens() -> None:
    fixture = (
        ROOT / "tests/fixtures/contracts/appearance-config/knobs-set-away-from-the-defaults.json"
    )
    style = AppearanceConfig.model_validate_json(fixture.read_text(encoding="utf-8")).console_style
    style.colors.dark.judge_draw_lower = "#57bda5"
    style.colors.dark.chart_thermal_yellow = "#fb923c"
    style.typography.heading_face = "system-serif"
    rendered = frontend(style.model_dump(mode="json"))
    assert rendered["style"] == style.model_dump(mode="json")
    css = rendered["css"]
    assert isinstance(css, str)
    reader, operator = css.split("/* The selector includes the outer canvas", 1)
    assert "--console-" not in reader
    assert "--color-bg:" not in reader
    assert "--chart-measure:" not in reader
    assert "--chart-published:" not in reader
    assert "--chart-stage-fetch:" not in reader
    assert "--chart-thermal-" not in reader
    assert "--chart-context-" not in reader
    assert "--judge-" not in reader
    assert "--operation-" not in reader
    assert "--color-bg: #1a1a18;" in operator
    assert "--color-bg: #f3f2ee;" in operator
    assert "--console-small-size: 0.875rem;" in operator
    assert "--console-small-leading: 1.125rem;" in operator
    assert "--console-rail-width: 13rem;" in operator
    assert "--console-chart-grid-dash: 2 4;" in operator
    assert "--series-1: var(--chart-1);" in operator
    assert f"--chart-measure: {style.colors.light.chart_measure};" in operator
    assert f"--chart-measure: {style.colors.dark.chart_measure};" in operator
    assert f"--chart-published: {style.colors.light.chart_published};" in operator
    assert f"--chart-published: {style.colors.dark.chart_published};" in operator
    assert "--font-wordmark: 'InterVariable'," in reader
    assert "--font-wordmark:" not in operator
    assert "--font-display: Georgia, 'Times New Roman', serif;" in operator
    assert "--chart-thermal-yellow: #fb923c;" in operator
    for name in ("ice", "blue", "violet"):
        assert f"--chart-thermal-{name}: {getattr(style.colors.dark, f'chart_thermal_{name}')};" in operator
    assert "--judge-draw-lower: #57bda5;" in operator
    assert "--judge-unclear: #a76b24;" in operator
    assert "--judge-split: #82796e;" in operator
    dark, light = operator.split("[data-theme='light'] {", 1)
    for theme, colors in ((dark, style.colors.dark), (light, style.colors.light)):
        assert f"--chart-stage-fetch: {colors.categorical[0]};" in theme
        assert f"--chart-prompt-cached: {colors.categorical[5]};" in theme
        assert f"--console-info: {colors.categorical[0]};" in theme
        assert f"--code-string: {colors.categorical[2]};" in theme
        assert f"--judge-baseline-brier: {colors.judge_baseline_brier};" in theme
        assert f"--judge-psi-quiet: {colors.judge_psi_quiet};" in theme
        assert f"--judge-psi-moderate: {colors.judge_psi_moderate};" in theme
        assert f"--judge-psi-significant: {colors.judge_psi_significant};" in theme
    assert f"--operation-written: {style.colors.light.operation_written};" in operator
    assert f"--operation-partial: {style.colors.light.operation_partial};" in operator
    assert f"--operation-deferred: {style.colors.dark.operation_deferred};" in operator
    assert f"--operation-limit: {style.colors.dark.operation_limit};" in operator
    assert f"--operation-failed: {style.colors.dark.operation_failed};" in operator
    assert f"--operation-no-run: {style.colors.dark.operation_no_run};" in operator
    assert f"--chart-crosshair: {style.colors.light.chart_crosshair};" in operator
    assert f"--chart-crosshair: {style.colors.dark.chart_crosshair};" in operator
    assert "--pin-band-side:" in operator
    assert "--pin-band-" not in reader


def test_story_comparison_fills_follow_reader_settings_without_repainting_console() -> None:
    old = AppearanceConfig.model_validate({"version": "2026-11-26"}).story_comparison_colors
    override = "#984955"
    tuned = AppearanceConfig.model_validate(
        {"version": "2026-11-26", "story_comparison_colors": {"dark": {"below_zero": override}}}
    ).story_comparison_colors
    outputs = []
    for colors in (old, tuned):
        rendered = frontend({}, story_comparison_colors=colors.model_dump(mode="json"))["css"]
        assert isinstance(rendered, str)
        reader, operator = rendered.split("/* The selector includes the outer canvas", 1)
        dark, light = reader.split("[data-theme='light'] {", 1)
        for mode, css in ((colors.dark, dark), (colors.light, light)):
            expected = {
                f"--story-chart-{role.replace('_', '-')}: {value};"
                for role, value in mode.model_dump().items()
            }
            assert {line.strip() for line in css.splitlines() if "--story-chart-" in line} == expected
        outputs.append((reader, operator))
    (before, before_operator), (after, after_operator) = outputs
    assert f"--story-chart-below-zero: {override};" in after
    assert after == before.replace(old.dark.below_zero, override)
    assert after_operator == before_operator


def test_reader_palette_config_generates_reader_tokens_without_repainting_console() -> None:
    default_palette = AppearanceConfig.model_validate({"version": "2026-11-27"}).reader_palette
    override_text = "#77f2c4"
    tuned = AppearanceConfig.model_validate(
        {
            "version": "2026-11-29",
            "reader_palette": {
                "dark": {
                    "sentiment": {
                        "positive": {"bg": "#153028", "text": override_text, "border": "#235c47"}
                    },
                    "label_ramp": {"count": 6},
                },
                "light": {"label_ramp": {"count": 6}},
            },
        }
    ).reader_palette
    base_css = str(frontend({}, reader_palette=default_palette.model_dump(mode="json"))["css"])
    tuned_css = str(frontend({}, reader_palette=tuned.model_dump(mode="json"))["css"])
    base_reader, base_operator = base_css.split("/* The selector includes the outer canvas", 1)
    tuned_reader, tuned_operator = tuned_css.split("/* The selector includes the outer canvas", 1)
    assert "--reader-label-tone-count: 8;" in base_reader
    assert "--reader-label-tone-count: 6;" in tuned_reader
    assert f"--pill-sentiment-positive-text: {override_text};" in tuned_reader
    assert "--source-swatch-11-text:" in tuned_reader
    assert "--pill-stance-4-b-border:" in tuned_reader
    assert "--pill-sentiment-" not in tuned_operator
    assert tuned_operator == base_operator


def test_default_console_typography_is_monotonic_inter_400_and_migrates_old_configs() -> None:
    legacy = AppearanceConfig.model_validate(
        {
            "version": "2026-12-07",
            "console_style": {
                "typography": {
                    "heading_face": "inter",
                    "page_title": {"size_rem": 1.75, "leading_rem": 2.15, "weight": 400, "tracking_em": -0.02},
                }
            },
        }
    ).console_style.typography
    defaults = ConsoleTypography()
    assert legacy.group_title == defaults.group_title
    assert legacy.subpanel_title == defaults.subpanel_title
    assert (
        defaults.heading_face,
        defaults.chart_title_face,
        defaults.chart_description_face,
    ) == ("inter", "inter", "inter")
    assert defaults.chart_title.model_dump() == defaults.panel_title.model_dump()
    assert (
        defaults.page_title.size_rem
        > defaults.group_title.size_rem
        > defaults.panel_title.size_rem
        > defaults.subpanel_title.size_rem
    )
    assert all(
        role.weight == 400
        for role in (
            defaults.page_title,
            defaults.group_title,
            defaults.panel_title,
            defaults.subpanel_title,
            defaults.chart_title,
        )
    )


def test_console_elevation_and_collapsed_rail_tokens_follow_config() -> None:
    rendered = frontend({})
    css = str(rendered["css"])
    _, operator = css.split("/* The selector includes the outer canvas", 1)
    dark, light = operator.split("[data-theme='light'] {", 1)
    assert "--console-rail-collapsed-width: 3.35rem;" in operator
    assert "inset 0 1px 0 rgba(255, 255, 255, 0.06)" in dark
    assert "--console-topbar-shadow:" in dark
    assert "--console-panel-shadow-hover:" in light
    flat = str(frontend({}, theme={"elevation_enabled": False})["css"])
    _, flat_operator = flat.split("/* The selector includes the outer canvas", 1)
    assert "--shadow-panel: none;" in flat_operator
    assert "--console-topbar-shadow: none;" in flat_operator
    assert "inset 0 1px 0" not in flat_operator


def test_headline_delta_colors_emit_in_operator_scope_only_and_inherit_on_old_configs() -> None:
    legacy = AppearanceConfig.model_validate({"version": "2026-12-08"}).console_style.colors
    assert legacy.light.headline_delta_good == "#148329"
    assert legacy.light.headline_delta_bad == "#c81e1e"
    assert legacy.dark.headline_delta_good == "#38d954"
    assert legacy.dark.headline_delta_bad == "#ff5a52"
    rendered = frontend({})
    css = str(rendered["css"])
    reader, operator = css.split("/* The selector includes the outer canvas", 1)
    assert "--headline-delta-" not in reader
    assert "--headline-delta-good: #38d954;" in operator
    assert "--headline-delta-bad: #ff5a52;" in operator
    assert "--headline-delta-good: #148329;" in operator
    assert "--headline-delta-bad: #c81e1e;" in operator

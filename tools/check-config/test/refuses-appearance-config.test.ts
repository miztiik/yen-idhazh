/** Which config/appearance.json edits does the config check refuse? */
import { expect, test } from "bun:test";
import { appearanceConfigCheck } from "../src/checks/check-appearance-config";
import { expectRefused, put, refusalOf, type Json } from "./refuse-edited-config";

const set = (path: string, value: unknown) => (look: Json) => { put(look, path, value); };
const sets = (...edits: [string, unknown][]) => (look: Json) => { for (const [path, value] of edits) put(look, path, value); };
const EIGHT = ["none", "8 4", "2 3", "8 2 2 2", "1 3", "12 3", "4 2 1 2", "3 1 1 1"];

const refused: [knob: string, edit: (look: Json) => void][] = [
  ["doubt_row", set("console.doubt_row", 6)],
  ["line_series_dash_arrays", set("chart.story_geometry.line_series_dash_arrays", Array(8).fill("none"))],
  ["line_series_dash_arrays", set("chart.story_geometry.line_series_dash_arrays", EIGHT.with(1, "0 2"))],
  ["different fills", sets(["story_comparison_colors.dark.above_zero", "#884455"],
    ["story_comparison_colors.dark.below_zero", "#884455"])],
  ["confidence ramp", set("reader_palette.dark.sentiment.positive.text", "#4bbd84")],
  ["distinct bg and text", (look) => {
    const [pair] = look.reader_palette.light.stance_pairs;
    pair.b.bg = pair.a.bg;
  }],
  ["equal source_ramp counts", set("reader_palette.dark.source_ramp.count", 10)],
  ["accent", set("console_style.colors.light.accent", "#AABBCC")],
  ["categorical", set("console_style.colors.light.categorical", Array(8).fill("#112233"))],
  ["size_rem", set("console_style.typography.small.size_rem", true)],
  ["leading_rem", set("console_style.typography.small.leading_rem", 1.76)],
  ["leading_rem", set("console_style.typography.body.leading_rem", 0.8)],
  ["grid_opacity", set("console_style.chart.grid_opacity", null)],
  ...["#1a7f4b", "#8a6300"].map((colour): [string, (look: Json) => void] =>
    ["separate from confidence and movement", set("console_style.colors.light.categorical.0", colour)]),
  ["separate from confidence and movement", (look) => {
    look.console_style.colors.dark.categorical[0] = look.theme.movement_good_dark;
  }],
  ...[0, 320, 959, 1601].map((width): [string, (look: Json) => void] =>
    ["reading_max_px", set("frame.reading_max_px", width)]),
  ...[0, 51, 81, 400].map((measure): [string, (look: Json) => void] => ["measure_ch", set("frame.measure_ch", measure)]),
  ["console_max_px", sets(["frame.reading_max_px", 1400], ["frame.console_max_px", 1100], ["chart.width_px", 600])],
  ["breakpoints_px", set("frame.breakpoints_px", [640, 1024])],
  ["breakpoints_px", set("frame.breakpoints_px", [1024, 640, 1400])],
  ["breakpoints_px", set("frame.breakpoints_px", [640, 640, 1400])],
  ["gutter_min_px", sets(["frame.gutter_min_px", 32], ["frame.gutter_max_px", 16])],
  ["zone_aside_rem", sets(["frame.zone_rail_rem", 20], ["frame.zone_aside_rem", 14])],
  ["duration_fast_ms", sets(["motion.duration_fast_ms", 400], ["motion.duration_base_ms", 100])],
  ["width_px", sets(["frame.console_max_px", 1200], ["frame.reading_max_px", 1100], ["chart.width_px", 1600])],
  ["theme_default", set("digest.theme_default", "sepia")],
  ["theme_default", set("digest.theme_default", "system")],
  ["movement_good_light", set("theme.movement_good_light", "#1a7f4b")],
  ["movement_bad_dark", set("theme.movement_bad_dark", "#f0836c")],
  ["must differ", sets(["theme.movement_good_light", "#2f6f5e"], ["theme.movement_bad_light", "#2f6f5e"])],
  ["movement_good_light", set("theme.movement_good_light", "2f6f5e")],
  ["movement_good_light", set("theme.movement_good_light", "#2F6F5E")],
  // The console block of this file is the one the site draws from, so its rules are held here too.
  ["default_window_days", set("console.default_window_days", 21)],
  ["ascending and distinct", sets(["console.window_presets", [30, 7, 90]], ["console.default_window_days", 30])],
  ["completeness_grace_days", set("console.completeness_grace_days", 0)],
  ["machine_colour_floor_share", set("console.machine_colour_floor_share", 1)],
  ["processor_lost_pct_marked", set("console.processor_lost_pct_marked", 0)],
  ["model_disk_reads_marked", sets(["console.model_disk_reads_marked", 100], ["console.model_disk_reads_named", 1])],
  ["offline_bytes_kept", set("digest.offline_bytes_kept", 0)],
  ["leading_min", sets(["digest.leading_stories", 3], ["digest.leading_min", 4])],
  ["archive_window_days", set("digest.archive_window_days", 21)],
  ["just_in_hours", set("digest.story_board.just_in_hours", 25)],
  // Five-hour columns cannot fill a day.
  ["chart_slot_hours", set("digest.story_board.chart_slot_hours", 5)],
];

test("the committed config/appearance.json passes", async () => {
  expect(await refusalOf(appearanceConfigCheck, {})).toBe("");
});

test.each(refused)("config/appearance.json is refused for %s", async (knob, edit) => {
  await expectRefused(appearanceConfigCheck, "appearance.json", edit, knob);
});

test("a config/appearance.json with a byte outside ASCII is refused", async () => {
  await expectRefused(appearanceConfigCheck, "appearance.json", set("digest.tagline", "caf\u00e9"), "ASCII");
});

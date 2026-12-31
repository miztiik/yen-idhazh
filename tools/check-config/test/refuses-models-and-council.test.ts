/** Which model preset, council and judge edits does the config check refuse? */
import { expect, test } from "bun:test";
import { councilCheck } from "../src/checks/check-council";
import { judgeCheck } from "../src/checks/check-judges";
import { modelPresetCheck } from "../src/checks/check-model-presets";
import { onnxServingCheck } from "../src/checks/check-onnx-serving";
import { committed, expectRefused, refusalOf, type Json } from "./refuse-edited-config";

// The preset config/idhazh.json points at today, and one of the listed presets.
const PRESET = "models/ornith-1.5-9b-q4km.json";
const COMPANION = { repo: "somewhere/model", file: "draft/head.gguf", flag: "--model-draft" };
const entry = (changes: object) => (preset: Json) => { Object.assign(preset.summarizer, changes); };
const server = (flags: object) => (preset: Json) => {
  delete preset.summarizer.server["--ctx-size"];
  Object.assign(preset.summarizer.server, flags);
};

const presetRefused: [knob: string, edit: (preset: Json) => void][] = [
  ...Object.entries({
    revision: "1".repeat(40), sha256: "2".repeat(64), byte_count: 1, declared_for: "2".repeat(64),
    thinking_kwarg: null, inference: {}, request: {},
  }).map(([field, value]): [string, (preset: Json) => void] => [field, entry({ [field]: value })]),
  ["enable_thinking", entry({ chat_template_kwargs: { enable_thinking: false } })],
  ["request_timeout_minutes", entry({ request_timeout_minutes: "not-a-number" })],
  ["revision", entry({ companion_files: [{ ...COMPANION, revision: "1".repeat(40) }] })],
  ["byte_count", entry({ companion_files: [{ ...COMPANION, byte_count: 1 }] })],
  ["file", entry({ companion_files: [{ ...COMPANION, file: "../head.gguf" }] })],
  ["asset paths", entry({ companion_files: [COMPANION, { ...COMPANION, file: "Draft" }] })],
  ["--ctx-size", server({})],
  ["--ctx-size", server({ "--ctx-size": 4096, "-c": 4096 })],
  ["visual_planner", (preset) => { preset.visual_planner = preset.summarizer; }],
  ["route", (preset) => { preset.route = preset.summarizer; }],
];

test("the committed model presets pass", async () => {
  expect(await refusalOf(modelPresetCheck, {})).toBe("");
});

test.each(presetRefused)("a model preset is refused for %s", async (knob, edit) => {
  await expectRefused(modelPresetCheck, PRESET, edit, knob);
});

test.each(["curious-chat/settings.json", "small-model-tests.json"])("%s naming an unlisted preset is refused", async (file) => {
  await expectRefused(modelPresetCheck, file, (document) => {
    if (document.presets) document.presets.push("models/absent.json");
    else document.evaluation.judge_preset = "models/absent.json";
  }, "models/absent.json");
});

const roster = (changes: object) => ({ ...committed("llm_council.json"), ...changes });

test("a comparison naming an ONNX build serve-onnx does not offer is refused", async () => {
  await expectRefused(onnxServingCheck, "judges/content-similarity-canary-matrix.json", (document) => {
    document.models.push({ key: "absent", name: "Absent", onnx_build: "absent-build" });
  }, "absent-build");
});

test("the committed council, judge declarations and canary cases pass", async () => {
  expect(await refusalOf(councilCheck, {})).toBe("");
  expect(await refusalOf(judgeCheck, {})).toBe("");
});

test.each([
  ["tenants", { tenants: [] }],
  ["judge_names", { judge_names: ["Not a slug"] }],
  ["shards", { shards: 0 }],
  ["judge_names", { judge_names: ["content-similarity-judge", "content-similarity-judge"] }],
  ...["123-judge", "1", "class", "for", "a.b", "a_b", "-judge"].map((name): [string, object] =>
    ["judge_names", { judge_names: [name] }]),
  ["repair_window_nights", { repair_window_nights: 1 }],
  ["first_night", { first_night: "2000-01-01" }],
  ["repair_dates_a_night", { repair_dates_a_night: 0 }],
])("config/llm_council.json is refused for %s", async (knob, changes) => {
  expect(await refusalOf(councilCheck, { "llm_council.json": roster(changes) })).toContain(knob);
});

test.each(["judge", "judge-2", "class-judge", "a-long-judge-name"])("a judge may be named %s", async (name) => {
  const document = roster({ judge_names: [name] });
  expect(await refusalOf(councilCheck, { "llm_council.json": document })).toBe("");
});

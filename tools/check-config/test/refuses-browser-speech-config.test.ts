/** Does the browser speech config refuse an unsafe or stale runtime destination? */
import { expect, test } from "bun:test";
import { browserSpeechConfigCheck } from "../src/checks/check-browser-speech-config";
import { expectRefused, put, refusalOf, type Json } from "./refuse-edited-config";

const set = (path: string, value: unknown) => (look: Json) => { put(look, path, value); };

test("the committed browser speech config passes", async () => {
  expect(await refusalOf(browserSpeechConfigCheck, {})).toBe("");
});

for (const [name, edit] of [
  ["version", set("version", "2026-12-26")],
  ["voice_base_url", set("voice_base_url", "http://voice.test/")],
  ["voice_base_url", set("voice_base_url", "https://voice.test/no-slash")],
  ["voices", set("voices.0.id", "../maeve")],
  ["default_voice", set("default_voice", "heart")],
  ["max_stories", set("mix.max_stories", 1)],
  ["digest_base_url", set("digest_base_url", "/public/../digest")],
  ["rates", set("rates", [1, 1.5, 1.25])],
  ["default_rate", set("default_rate", 1.1)],
  ["aim", set("follow_band.aim", 0.9)],
  ["cache_name", set("cache_name", "idhazh-voices")],
  ["voice_cdn_origins", set("voice_cdn_origins.0", "https://cdn.test/path")],
] as const) {
  test(`browser speech config refuses ${name}`, async () => {
    await expectRefused(browserSpeechConfigCheck, "synthesize-speech/browser.json", edit, name);
  });
}

test("browser speech config requires ASCII", async () => {
  await expectRefused(
    browserSpeechConfigCheck,
    "synthesize-speech/browser.json",
    set("voices.0.label", "Ma\u00e8ve"),
    "ASCII",
  );
});

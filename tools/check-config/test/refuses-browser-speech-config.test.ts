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
  ["model_url", set("model_url", "http://model.test/v4.pdn")],
  ["runtime_base_url", set("runtime_base_url", "http://runtime.test/")],
  ["digest_base_url", set("digest_base_url", "/public/../digest")],
  ["speed", set("speed", 0.1)],
  ["max_text_chars", set("max_text_chars", 10_001)],
] as const) {
  test(`browser speech config refuses ${name}`, async () => {
    await expectRefused(browserSpeechConfigCheck, "synthesize-speech/browser.json", edit, name);
  });
}

test("browser speech config requires ASCII", async () => {
  await expectRefused(
    browserSpeechConfigCheck,
    "synthesize-speech/browser.json",
    set("model_label", "Heart caf\u00e9"),
    "ASCII",
  );
});

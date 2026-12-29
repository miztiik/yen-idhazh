/** Does the config check refuse bad service, study, prompt and console edits? */
import { expect, test } from "bun:test";
import { promptCheck } from "../src/checks/check-prompts";
import { serviceSettingsCheck } from "../src/checks/check-service-settings";
import { studySettingsCheck } from "../src/checks/check-study-settings";
import { consoleRouteCheck } from "../src/checks/check-console-routes";
import { expectRefused, refusalOf, type Json } from "./refuse-edited-config";

test("the committed service, study, prompt and console files pass", async () => {
  for (const check of [serviceSettingsCheck, studySettingsCheck, promptCheck, consoleRouteCheck]) {
    expect(await refusalOf(check, {})).toBe("");
  }
});

// Article text goes only to a process on this machine, so no listener may bind past loopback.
test.each(["0.0.0.0", "localhost", "example.com", "192.168.1.5"])("a listener on %s is refused", async (hostname) => {
  for (const listener of ["machine", "search-encoder"]) {
    await expectRefused(serviceSettingsCheck, "hono-server.json",
      (hono: Json) => { hono.listeners[listener].hostname = hostname; }, `listeners.${listener}.hostname`);
  }
});

test("a replay line the recipe checks refuse is refused", async () => {
  await expectRefused(serviceSettingsCheck, "cluster-stories/line-replay.json",
    (replay: Json) => { replay.line_values = [0.5]; }, "line_values: 0.5 makes no valid rules recipe");
});

const studyRefused: [knob: string, file: string, edit: (document: Json) => void][] = [
  ["encoders.0.slug", "encoder-comparison.json", (study) => { study.encoders[0].slug = "qwen3-embedding-0.6b"; }],
  ["encode.threads", "encoder-comparison.json", (study) => { study.encode.threads = -1; }],
  ["parameters_millions", "encoder-comparison.json", (study) => { study.encoders[0].parameters_millions = "595"; }],
];

test.each(studyRefused)("a study setting is refused for %s", async (knob, file, edit) => {
  await expectRefused(studySettingsCheck, file, edit, knob);
});

test("an empty prompt is refused", async () => {
  const replaced = { "prompts/generate-summary.txt": "\n" };
  expect(await refusalOf(promptCheck, replaced)).toContain("prompts/generate-summary.txt: is empty");
});

test("a console route file that is not JSON is refused", async () => {
  expect(await refusalOf(consoleRouteCheck, { "console/model.json": "{" })).not.toBe("");
});

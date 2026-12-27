/** Does the config check refuse a model strategy that names a model it cannot load? */
import { expect, test } from "bun:test";
import { chatModelCheck } from "../src/checks/check-chat-models";
import { expectRefused, refusalOf, type Json } from "./refuse-edited-config";

test("the committed strategy and its model files pass", async () => {
  expect(await refusalOf(chatModelCheck, {})).toBe("");
});

test("a strategy naming a model with no file is refused", async () => {
  await expectRefused(chatModelCheck, "curious-chat/model-strategy.json",
    (strategy: Json) => { strategy.also_offered = ["no-such-model"]; }, "no-such-model");
});

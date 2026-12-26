import { expect, test } from "bun:test";
import type { LadderStep } from "@idhazh/curious-chat/chat-config";
import { listEvalProfiles } from "../src/list-eval-profiles";

const step = (id: string, device: LadderStep["device"], on_phones: boolean) =>
  ({ id, device, on_phones }) as LadderStep;

test("each step runs on its processor, and the first GPU step a phone is offered also runs as a phone", () => {
  const ladder = [step("big", "webgpu", false), step("small", "webgpu", true), step("tiny", "webgpu", true),
    step("cpu", "wasm", true)];
  expect(listEvalProfiles(ladder)).toEqual([
    { step: "big", device: "desktop" },
    { step: "small", device: "desktop" },
    { step: "small", device: "phone" },
    { step: "tiny", device: "desktop" },
    { step: "cpu", device: "cpu" },
  ]);
});

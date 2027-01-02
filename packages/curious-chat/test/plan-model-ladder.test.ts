import { expect, test } from "bun:test";
import type { LadderStep } from "../src/declare-chat-config";
import type { DeviceReport, LoadAttempt } from "../src/declare-chat-export";
import { findCrashedSteps, markLoadStarted, readLoadMarks, type MarkStorage } from "../src/keep-load-marks";
import { MODEL_CHOICE_KEY, readModelChoice, writeModelChoice } from "../src/keep-model-choice";
import { listModelChoices } from "../src/list-model-choices";
import { listLoadAttempts, nextStep, planModelLadder, targetStep } from "../src/plan-model-ladder";
import { readDeviceReport } from "../src/read-device-report";

const step = (id: string, name: string, over: Partial<LadderStep> = {}): LadderStep => ({
  id, name, repo: `org/${name.toLowerCase()}`, device: "webgpu", dtype: "q4", external_data: true, on_phones: true,
  gpu_block_bytes: 0, download_mb: 100, licence_url: "https://example.test/licence", automatic: true,
  needs_shader_f16: false, chat_template_kwargs: {}, ...over,
});
// A big GPU model that needs 16-bit floats, then a small model with a GPU and a CPU build.
const big = step("big", "Big", { dtype: "q2f16", on_phones: false, needs_shader_f16: true,
  gpu_block_bytes: 1_180_000_000 });
const smallGpu = step("small-gpu", "Small", { gpu_block_bytes: 151_000_000 });
const smallCpu = step("small-cpu", "Small", { device: "wasm", dtype: "int8" });
const settings = { ladder: [big, smallGpu, smallCpu] };

const desktop: DeviceReport = {
  user_agent: "desktop", mobile: false, webgpu: true, shader_f16: true, max_binding_bytes: 2 ** 31, gpu: null,
};
const offered = (device: DeviceReport, crashed = new Set<string>()) =>
  planModelLadder(settings, device, crashed).filter(planned => !planned.passedOver).map(planned => planned.step.id);
const reasons = (device: DeviceReport) =>
  planModelLadder(settings, device, new Set()).map(planned => planned.passedOver?.reason ?? null);

test("a desktop with a large enough GPU tries every step in order", () => {
  expect(offered(desktop)).toEqual(["big", "small-gpu", "small-cpu"]);
});

test("a GPU without 16-bit floats or with small blocks starts further down", () => {
  // SwiftShader, the software GPU of a Linux runner: 1 GiB per block and no shader-f16.
  expect(offered({ ...desktop, shader_f16: false, max_binding_bytes: 2 ** 30 })).toEqual(["small-gpu", "small-cpu"]);
  expect(reasons({ ...desktop, max_binding_bytes: 2 ** 30 })[0])
    .toBe("the GPU binds at most 1074 MB at once; this model needs 1180 MB");
  expect(offered({ ...desktop, webgpu: false, shader_f16: false, max_binding_bytes: 0 })).toEqual(["small-cpu"]);
});

test("a phone is offered only the steps marked for phones", () => {
  expect(offered({ ...desktop, mobile: true })).toEqual(["small-gpu", "small-cpu"]);
  expect(reasons({ ...desktop, mobile: true })[0]).toBe("not offered on phones");
});

test("a failed load steps down, and the list holds what was passed over and then each load", () => {
  const plan = planModelLadder(settings, { ...desktop, shader_f16: false }, new Set());
  const tried: LoadAttempt[] = [];
  const failed = new Set<string>();
  expect(targetStep(plan, failed)?.id).toBe("small-gpu");
  tried.push({ step_id: "small-gpu", outcome: "failed", reason: "out of memory", ms: 900 });
  failed.add("small-gpu");
  expect(targetStep(plan, failed)?.id).toBe("small-cpu");
  tried.push({ step_id: "small-cpu", outcome: "ready", reason: null, ms: 12000 });
  expect(targetStep(plan, new Set([...failed, "small-cpu"]))).toBeNull();
  expect(listLoadAttempts(plan, tried).map(attempt => [attempt.step_id, attempt.outcome]))
    .toEqual([["big", "skipped"], ["small-gpu", "failed"], ["small-cpu", "ready"]]);
});

test("a reader chooses among models, each listed once, and a build that closed the tab is marked", () => {
  const choices = (device: DeviceReport, crashed = new Set<string>()) =>
    listModelChoices(planModelLadder(settings, device, crashed))
      .map(choice => [choice.name, choice.step.id, choice.usable, choice.crashed, choice.slower]);
  expect(choices(desktop)).toEqual([["Big", "big", true, false, false], ["Small", "small-gpu", true, false, false]]);
  expect(choices(desktop, new Set(["big", "small-gpu"])))
    .toEqual([["Big", "big", false, true, false], ["Small", "small-cpu", true, true, false]]);
  expect(choices({ ...desktop, webgpu: false, shader_f16: false, max_binding_bytes: 0 }))
    .toEqual([["Small", "small-cpu", true, false, false]]);
  // Once the GPU build failed, the model's row shows the processor build that would load.
  const failed = listModelChoices(planModelLadder(settings, desktop, new Set()), new Set(["small-gpu"]));
  expect([failed[1]?.step.id, failed[1]?.slower]).toEqual(["small-cpu", true]);
});

test("a model the strategy only offers can be chosen, and Automatic never loads it", () => {
  const extra = step("extra", "Extra", { automatic: false });
  const plan = planModelLadder({ ladder: [...settings.ladder, extra] }, desktop, new Set());
  expect(targetStep(plan, new Set(["big", "small-gpu", "small-cpu"]))).toBeNull();
  expect(listModelChoices(plan).map(choice => choice.name)).toEqual(["Big", "Small", "Extra"]);
});

test("a chosen model with no build left hands the question to Automatic only when the next is tried by itself", () => {
  const extra = step("extra", "Extra", { automatic: false });
  const plan = planModelLadder({ ladder: [...settings.ladder, extra] }, desktop, new Set());
  const next = (failed: string[], retry: boolean) => nextStep(plan, new Set(failed), extra, retry)?.id;
  expect(next([], true)).toBe("extra");
  expect(next(["extra"], true)).toBe("big");
  expect(next(["extra"], false)).toBe("extra");
  // With nothing left, sending again tries the reader's model once more.
  expect(next(["extra", "big", "small-gpu", "small-cpu"], true)).toBe("extra");
});

function memoryStorage(): MarkStorage {
  const kept = new Map<string, string>();
  return { getItem: key => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) };
}

test("the chosen model is remembered, and anything unreadable means Automatic", () => {
  const storage = memoryStorage();
  expect(readModelChoice(storage)).toBeNull();
  writeModelChoice(storage, big.repo);
  expect(readModelChoice(storage)).toBe(big.repo);
  writeModelChoice(storage, null);
  expect(readModelChoice(storage)).toBeNull();
  storage.setItem(MODEL_CHOICE_KEY, "big");
  expect(readModelChoice(storage)).toBeNull();
});

test("a load that ended the tab counts as that step failing on the next visit", () => {
  const storage = memoryStorage();
  markLoadStarted(storage, big);
  // Another tab is loading it at this moment, so nothing has crashed.
  expect(findCrashedSteps(storage, settings.ladder, new Set(["big"]))).toEqual(new Set());
  const crashed = findCrashedSteps(storage, settings.ladder, new Set());
  expect(crashed).toEqual(new Set(["big"]));
  expect(planModelLadder(settings, desktop, crashed)[0]?.passedOver?.outcome).toBe("tab_died");
  expect(offered(desktop, crashed)).toEqual(["small-gpu", "small-cpu"]);
  // A different model under the same step id is tried again.
  const replaced = settings.ladder.map(one => (one.id === "big" ? { ...one, dtype: "q4" as const } : one));
  expect(findCrashedSteps(storage, replaced, new Set())).toEqual(new Set());
});

test("a failed or abandoned load leaves no mark, and a loaded one keeps its commit", () => {
  const storage = memoryStorage();
  markLoadStarted(storage, smallCpu).undo();
  expect(readLoadMarks(storage).steps).toEqual({});
  const commit = "a58439f40017d3b99c7d378ff525e54e0ba08ebf";
  expect(markLoadStarted(storage, smallGpu).loaded(commit)).toBe(commit);
  // A later visit reads the cached files without asking the host, so it keeps the commit recorded first.
  expect(markLoadStarted(storage, smallGpu).loaded(null)).toBe(commit);
  expect(findCrashedSteps(storage, settings.ladder, new Set())).toEqual(new Set());
});

test("the device report reads the default GPU's limits and name, and calls an iPad a mobile device", async () => {
  const adapter = {
    features: new Set(["shader-f16"]), limits: { maxStorageBufferBindingSize: 2 ** 31 - 1 },
    info: { vendor: "apple" },
  };
  const adapterArguments: unknown[][] = [];
  const iPad = {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
    maxTouchPoints: 5,
    gpu: { requestAdapter: async (...args: unknown[]) => {
      adapterArguments.push(args);
      return adapter;
    } },
  };
  expect(await readDeviceReport(iPad)).toMatchObject({
    mobile: true, webgpu: true, shader_f16: true, max_binding_bytes: 2 ** 31 - 1,
    gpu: { vendor: "apple", architecture: "" },
  });
  expect(adapterArguments).toEqual([[]]);
  expect(await readDeviceReport({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/151" }))
    .toMatchObject({ mobile: false, webgpu: false, shader_f16: false, max_binding_bytes: 0, gpu: null });
});

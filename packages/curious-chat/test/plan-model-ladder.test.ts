import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import type { DeviceReport, LoadAttempt } from "../src/declare-chat-export";
import { findCrashedSteps, markLoadStarted, readLoadMarks, type MarkStorage } from "../src/keep-load-marks";
import { listLoadAttempts, nextLadderStep, planModelLadder } from "../src/plan-model-ladder";
import { readDeviceReport } from "../src/read-device-report";

// The committed ladder is the one a reader meets, so the rules are checked against it.
const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);
const [gemma4, gemma3Gpu, gemma3Cpu] = settings.ladder;

const desktop: DeviceReport = {
  user_agent: "desktop", mobile: false, webgpu: true, shader_f16: true, max_binding_bytes: 2 ** 31,
};
const offered = (device: DeviceReport, crashed = new Set<string>()) =>
  planModelLadder(settings, device, crashed).filter(step => !step.passedOver).map(step => step.step.id);
const reasons = (device: DeviceReport) =>
  planModelLadder(settings, device, new Set()).map(step => step.passedOver?.reason ?? null);

test("a desktop with a large enough GPU tries every step in order", () => {
  expect(offered(desktop)).toEqual(["gemma-4-e2b", "gemma-3-1b-gpu", "gemma-3-1b-cpu"]);
});

test("a GPU without 16-bit floats or with small blocks starts further down", () => {
  // SwiftShader, the software GPU of a Linux runner: 1 GiB per block and no shader-f16.
  expect(offered({ ...desktop, shader_f16: false, max_binding_bytes: 2 ** 30 }))
    .toEqual(["gemma-3-1b-gpu", "gemma-3-1b-cpu"]);
  expect(reasons({ ...desktop, max_binding_bytes: 2 ** 30 })[0])
    .toBe("the GPU binds at most 1074 MB at once; this model needs 1180 MB");
  expect(offered({ ...desktop, webgpu: false, shader_f16: false, max_binding_bytes: 0 }))
    .toEqual(["gemma-3-1b-cpu"]);
});

test("a phone is offered only the steps marked for phones", () => {
  expect(offered({ ...desktop, mobile: true })).toEqual(["gemma-3-1b-gpu", "gemma-3-1b-cpu"]);
  expect(reasons({ ...desktop, mobile: true })[0]).toBe("not offered on phones");
});

test("a failed load steps down, and the list shows each step up to the one that loaded", () => {
  const plan = planModelLadder(settings, { ...desktop, shader_f16: false }, new Set());
  const tried: LoadAttempt[] = [];
  expect(nextLadderStep(plan, tried)?.id).toBe("gemma-3-1b-gpu");
  tried.push({ step_id: "gemma-3-1b-gpu", outcome: "failed", reason: "out of memory", ms: 900 });
  expect(nextLadderStep(plan, tried)?.id).toBe("gemma-3-1b-cpu");
  tried.push({ step_id: "gemma-3-1b-cpu", outcome: "ready", reason: null, ms: 12000 });
  expect(nextLadderStep(plan, tried)).toBeNull();
  expect(listLoadAttempts(plan, tried).map(attempt => [attempt.step_id, attempt.outcome]))
    .toEqual([["gemma-4-e2b", "skipped"], ["gemma-3-1b-gpu", "failed"], ["gemma-3-1b-cpu", "ready"]]);
});

function memoryStorage(): MarkStorage {
  const kept = new Map<string, string>();
  return { getItem: key => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) };
}

test("a load that ended the tab counts as that step failing on the next visit", () => {
  const storage = memoryStorage();
  markLoadStarted(storage, gemma4!);
  // Another tab is loading it at this moment, so nothing has crashed.
  expect(findCrashedSteps(storage, settings.ladder, new Set(["gemma-4-e2b"]))).toEqual(new Set());
  const crashed = findCrashedSteps(storage, settings.ladder, new Set());
  expect(crashed).toEqual(new Set(["gemma-4-e2b"]));
  expect(planModelLadder(settings, desktop, crashed)[0]?.passedOver?.outcome).toBe("tab_died");
  expect(offered(desktop, crashed)).toEqual(["gemma-3-1b-gpu", "gemma-3-1b-cpu"]);
  // A different model under the same step id is tried again.
  const replaced = settings.ladder.map(step => (step.id === "gemma-4-e2b" ? { ...step, dtype: "q4" as const } : step));
  expect(findCrashedSteps(storage, replaced, new Set())).toEqual(new Set());
});

test("a failed or abandoned load leaves no mark, and a loaded one keeps its commit", () => {
  const storage = memoryStorage();
  markLoadStarted(storage, gemma3Cpu!).undo();
  expect(readLoadMarks(storage).steps).toEqual({});
  const commit = "a58439f40017d3b99c7d378ff525e54e0ba08ebf";
  expect(markLoadStarted(storage, gemma3Gpu!).loaded(commit)).toBe(commit);
  // A later visit reads the cached files without asking the host, so it keeps the commit recorded first.
  expect(markLoadStarted(storage, gemma3Gpu!).loaded(null)).toBe(commit);
  expect(findCrashedSteps(storage, settings.ladder, new Set())).toEqual(new Set());
});

test("the device report reads the GPU's limits, and calls an iPad a mobile device", async () => {
  const adapter = { features: new Set(["shader-f16"]), limits: { maxStorageBufferBindingSize: 2 ** 31 - 1 } };
  const iPad = {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
    maxTouchPoints: 5,
    gpu: { requestAdapter: async () => adapter },
  };
  expect(await readDeviceReport(iPad))
    .toMatchObject({ mobile: true, webgpu: true, shader_f16: true, max_binding_bytes: 2 ** 31 - 1 });
  expect(await readDeviceReport({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/151" }))
    .toMatchObject({ mobile: false, webgpu: false, shader_f16: false, max_binding_bytes: 0 });
});

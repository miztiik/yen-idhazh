import { expect, test } from "bun:test";
import { planThreads, startOnThreads, UncaughtWorkerError, type ThreadBrowser } from "../src/start-on-threads";

const settings = { max: 4, start_timeout_ms: 1 };
const browser = (over: Partial<ThreadBrowser> = {}): ThreadBrowser => {
  const kept = new Map<string, string>();
  return {
    isolated: true, cores: 16, userAgent: "a browser",
    storage: { getItem: key => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) },
    ...over,
  };
};

test("a processor step on an isolated page starts half the cores, up to the most", () => {
  expect(planThreads(settings, "wasm", browser()).count).toBe(4);
  expect(planThreads(settings, "wasm", browser({ cores: 4 })).count).toBe(2);
  expect(planThreads(settings, "wasm", browser({ isolated: false })).count).toBe(1);
  expect(planThreads(settings, "webgpu", browser()).count).toBe(1);
});

test("threads that do not start give way to one, which this browser then keeps to", async () => {
  const failures = [
    new Error("no available backend found. ERR: [wasm] initializing failed due to timeout"),
    new UncaughtWorkerError("Uncaught [object Event]"),
  ];
  for (const failure of failures) {
    const here = browser();
    const tried: number[] = [];
    const held = await startOnThreads(planThreads(settings, "wasm", here), here, async ({ count }) => {
      tried.push(count);
      if (count > 1) throw failure;
      return count;
    });
    expect([held, tried]).toEqual([1, [4, 1]]);
    expect(planThreads(settings, "wasm", here).count).toBe(1);
    expect(planThreads(settings, "wasm", { ...here, userAgent: "an updated browser" }).count).toBe(4);
  }
});

test("another failure is not taken for the threads", async () => {
  const here = browser();
  await expect(startOnThreads(planThreads(settings, "wasm", here), here, async () => {
    throw new Error("the model was closed");
  })).rejects.toThrow("closed");
  expect(planThreads(settings, "wasm", here).count).toBe(4);
});

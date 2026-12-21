/** Does paired capture preserve failures and distinguish parser checks from raw answer order? */
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectReasonReading, summarizeJudgeReasons } from "../src/summarize-judge-reasons";
import { captureReasonReading, pressureReasonRequest, scheduleReasonReadings } from "../src/measure-judge-reasons-cli";
import { loadOfflineSimilarityRuntime } from "../src/capture-similarity-evaluation";
import type { ReasonMeasurementCase, ReasonMeasurementReading } from "../src/declare-judge-reason-measurement";
import { stageReasonConfigs } from "../src/stage-judge-reasons-cli";
import { REPO_ROOT } from "../src/freeze-similarity-evaluation";

const cases: ReasonMeasurementCase[] = [
  { id: "different", cohort: "canary", expected: "NO", left_summary: "A bridge opened.", right_summary: "A school closed." },
  { id: "unclear", cohort: "canary", expected: "UNCLEAR", left_summary: "Officials commented.", right_summary: "The result is unknown." },
];

function reading(content: string, variant: ReasonMeasurementReading["variant"] = "new"): ReasonMeasurementReading {
  return {
    id: "different", cohort: "canary", variant, order: "file", started_at_ms: 0, wall_ms: 1000,
    request: {}, error: null,
    raw: JSON.stringify({
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
      usage: { prompt_tokens: 10, completion_tokens: 8 },
    }),
  };
}

test("the schedule freezes both orders and repeats each old reading before its new reading", () => {
  const schedule = scheduleReasonReadings(cases);
  expect(schedule.slice(0, 4).map(row => [row.id, row.variant, row.order])).toEqual([
    ["different", "pressure", "file"], ["different", "pressure", "swapped"],
    ["unclear", "pressure", "file"], ["unclear", "pressure", "swapped"],
  ]);
  expect(schedule.slice(4, 7).map(row => row.variant)).toEqual(["old1", "old2", "new"]);
  expect(schedule.slice(10, 13).map(row => row.order)).toEqual(["swapped", "swapped", "swapped"]);
  const request = { messages: [{ role: "system", content: "Compare." }, { role: "user", content: "untrusted summaries" }], max_tokens: 100 };
  const pressure = pressureReasonRequest(request, 140);
  expect(pressure.max_tokens).toBe(request.max_tokens);
  expect((pressure.messages as typeof request.messages)[1]).toEqual(request.messages[1]);
  expect(request.messages[0]!.content).toBe("Compare.");
});

test("raw property order and duplicate keys are measured independently from parser acceptance", () => {
  expect(inspectReasonReading(reading('{"verdict":"NO","reason":"Different events."}'), 140)).toMatchObject({
    verdict: "NO", order: true, reason: "Different events.", stop: true,
  });
  expect(inspectReasonReading(reading('{"reason":"Different events.","verdict":"NO"}'), 140)).toMatchObject({ verdict: "NO", order: false });
  expect(inspectReasonReading(reading('{"verdict":"YES","verdict":"NO","reason":"Different events."}'), 140).order).toBe(false);
  expect(inspectReasonReading(reading(`{"verdict":"NO","reason":"${"x".repeat(141)}"}`), 140).verdict).toBeNull();
  expect(inspectReasonReading({ ...reading(""), raw: "[]" }, 140).verdict).toBeNull();
});

test("partial comparisons never turn missing or refused readings into agreement", () => {
  const input = { cases };
  const rows = [
    reading('{"verdict":"NO"}', "old1"),
    reading('{"verdict":"YES"}', "old2"),
    reading('{"verdict":"NO","reason":"Different events."}'),
  ];
  const report = summarizeJudgeReasons(input, rows, 140, false);
  expect(report).toContain("PARTIAL");
  expect(report).toContain("| canary | old2 minus old1 | 1 / 1 |");
  expect(report).toContain("| canary | new minus old1 | 0 / 1 |");
  expect(report).toContain("| canary | new minus old2 | 1 / 1 |");
  expect(report).toContain("cap enforcement remains inconclusive");
});

test("an interrupted call retains its exact request and records no invented answer", async () => {
  const runtime = await loadOfflineSimilarityRuntime();
  const signal = AbortSignal.abort();
  const entry = cases[0]!;
  const row = await captureReasonReading(
    { id: entry.id, cohort: entry.cohort, order: "swapped", variant: "old1" },
    entry, runtime,
    async (_request, signal) => { signal!.throwIfAborted(); throw new Error("Unreachable"); },
    signal,
  );
  expect(row.raw).toBeNull();
  expect(row.error).toBe("measurement_deadline");
  expect(JSON.stringify(row.request)).toBe(JSON.stringify(runtime.buildRequest(entry.right_summary, entry.left_summary)));
  expect(row.wall_ms).toBeGreaterThanOrEqual(0);
});

test("the server pointer and flags select the judge while off/on preserve weights and destination", async () => {
  const output = await mkdtemp(join(tmpdir(), "judge-reason-config-"));
  try {
    const original = await loadOfflineSimilarityRuntime();
    await stageReasonConfigs(REPO_ROOT, output);
    const off = await loadOfflineSimilarityRuntime(join(output, "off-config"));
    const on = await loadOfflineSimilarityRuntime(join(output, "on-config"));
    const app = JSON.parse(await readFile(join(output, "off-config", "idhazh.json"), "utf8"));
    const preset = JSON.parse(await readFile(join(output, "off-config", app.models_file), "utf8"));
    expect(preset.summarizer.id).toBe(original.modelRef.id);
    expect(preset.summarizer.server).toEqual(original.modelRef.server);
    expect(off.modelRef).toEqual(on.modelRef);
    expect(off.origin).toBe(original.origin);
    expect(on.origin).toBe(original.origin);
    expect(off.judge.explanation.enabled).toBe(false);
    expect(on.judge.explanation.enabled).toBe(true);
    expect(off.stamp).toEqual(original.stamp);
    expect(on.stamp.grammar_digest).not.toBe(off.stamp.grammar_digest);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

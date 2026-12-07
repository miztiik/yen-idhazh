import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { collectPairs, hasSamplingOverlap } from "../compare-batch";
import type { BatchResult } from "../compare-batch";
import { noGeneration, sha256 } from "../declare-batch";
import type { FrozenBatch, SlotReceipt } from "../declare-batch";
import { decodePlan, decodeWorker, encodePlan, encodeWorker } from "../declare-workflow";
import { renderActionsSummary } from "../describe-results";
import { loadSettings, readHeadlineCatalog } from "../load-settings";
import { newWorkerEvidence, observeNativeLine, useProgress } from "../observe-runtime";
import { prepareHeadlineTrial } from "../prepare-headline-trial";
import { renderComicReport } from "../render-report";
import { reportFilename } from "../run";
import { validateImage } from "../validate-image";

const settings = await loadSettings();
const ids = Object.keys(settings.models);
const host = { cpu: "Worker CPU", totalBytes: 0, initialFreeBytes: 0, minimumFreeBytes: 0, threads: 2, runtime: null };
const text = "Ink line illustration of a bus.";
const batch: FrozenBatch = {
  runId: "fda07ee2-99b0-4f8f-9c11-f87bea45b691", startedAt: "2026-12-06T22:42:21.000Z",
  requested: 1, digest: null, sourceNote: "Selected edition.",
  tasks: [{
    ordinal: 1, itemId: "policy-01", title: "Fare <cap>", outlet: "City & transport", publishedAt: null,
    excerpt: "Fare <cap>", sourceWords: 2, excerptWords: 2, seed: 42, support: null, treatment: "illustration",
    prompt: { text, sha256: sha256(text), profile: "line-art", templateSha256: sha256(text) },
  }],
};
const canvas = new PNG({ width: 64, height: 64 });
canvas.data.fill(255);
const png = PNG.sync.write(canvas);
const image = validateImage(png.toString("base64"), { ...settings.limits, width: 64, height: 64 });
const receipt: SlotReceipt = {
  ...noGeneration, runId: batch.runId, ordinal: 1, itemId: "policy-01", model: "flux-klein", state: "generated", image,
  promptHash: sha256(text), sampling: { first: 1000, last: 3000 }, elapsedMs: 90000,
};

test("an offline report preserves the verified PNG and accounts for the missing peer in place", () => {
  const run: BatchResult = {
    receipts: [receipt], host, notes: [],
  };
  const html = renderComicReport(batch, run, settings);
  expect(html).toContain("1 of 4 requested images included. Overlap not verified");
  expect(html).toContain("Fare &lt;cap&gt;");
  expect(html).not.toContain("Fare <cap>");
  const encoded = /src="data:image\/png;base64,([^"]+)"/.exec(html)?.[1];
  expect(encoded && Buffer.from(encoded, "base64").equals(png)).toBe(true);
  expect(html.indexOf("<h3>FLUX.2 klein 4B</h3>")).toBeLessThan(html.indexOf("<h3>Animagine XL 4.0</h3>"));
  expect(html).toContain("No image recorded.");
  expect(reportFilename(batch)).toBe(`20261206T224221Z_run-${batch.runId}_job-report_task-article-illustrator.html`);
});

test("completion order cannot change the pairing, and a wrong prompt cannot become a comparison", () => {
  const peer: SlotReceipt = { ...receipt, model: "animagine-xl", sampling: { first: 1500, last: 3200 } };
  const two = [receipt.model, peer.model];
  expect(hasSamplingOverlap(collectPairs(batch, [peer, receipt], two), 500)).toBe(true);
  expect(hasSamplingOverlap(collectPairs(batch, [peer, receipt], two), 1600)).toBe(false);
  expect(() => collectPairs(batch, [receipt, { ...peer, promptHash: sha256("other prompt") }], ids)).toThrow("planned");
  expect(() => collectPairs(batch, [receipt, receipt], ids)).toThrow("planned");
  expect(() => validateImage(png.toString("base64"), settings.limits)).toThrow("dimensions");
});

test("the hosted worker hands off its exact image and refuses a different run or model", () => {
  const revision = "a".repeat(40);
  const plan = decodePlan(JSON.parse(encodePlan(batch, revision)), batch.runId, revision, settings);
  const small = { ...settings, limits: { ...settings.limits, width: 64, height: 64 } };
  const saved = JSON.parse(encodeWorker({
    receipts: [receipt], host, notes: [],
  }, batch.runId, "flux-klein", revision));
  const result = decodeWorker(saved, plan, "flux-klein", revision, small);
  const restored = result.receipts[0];
  expect(restored?.state === "generated" && restored.image.png.equals(png)).toBe(true);
  expect(() => decodeWorker(saved, plan, "animagine-xl", revision, small)).toThrow("run and model");
  expect(() => decodeWorker(saved, { ...plan, runId: "12-a2" }, "flux-klein", revision, small)).toThrow("run and model");
});

test("deadline diagnostics survive the handoff and do not contaminate completed-image medians", () => {
  const revision = "a".repeat(40);
  const native = newWorkerEvidence();
  observeNativeLine("[I] prompt: never publish this --- stable-diffusion.cpp:10", native);
  observeNativeLine("[I] mmap: mapped '/private/weight.gguf' for CPU --- model_loader.cpp:1035", native);
  observeNativeLine("[V] loading tensors completed, taking 0.25s (read: 0.03s, memcpy: 0.02s, convert: 0.00s, copy_to_backend: 0.20s) --- model_loader.cpp:1476", native);
  const evidence = { ...noGeneration, elapsedMs: 1200000 };
  useProgress(evidence, { stage: "sampling", completed: 12, total: 28, stage_elapsed_ms: 1100000 });
  const failed: SlotReceipt = {
    ...evidence, runId: batch.runId, ordinal: 1, itemId: "policy-01", model: "animagine-xl",
    promptHash: sha256(text), state: "failed", reason: "deadline",
  };
  const json = encodeWorker({ receipts: [failed], host: { ...host, runtime: native }, notes: [] }, batch.runId, failed.model, revision);
  expect(json).not.toContain("/private");
  expect(json).not.toContain("never publish");
  const worker = decodeWorker(JSON.parse(json), batch, failed.model, revision, settings);
  expect(worker.host.runtime?.mappedFiles).toBe(1);
  expect(worker.host.runtime?.tensorLoads).toBe(1);
  const summary = renderActionsSummary(batch, [receipt, ...worker.receipts], settings);
  expect(summary).toContain("FLUX.2 klein 4B | 1/1 | 0 | 1.50 min");
  expect(summary).toContain("Animagine XL 4.0 | 0/1 | 1 | Not reported");
  expect(summary).toContain("20.00 min | sampling (12/28)");
});

test("variant slots stay distinct when they share a headline and exact prompt", async () => {
  const trial = prepareHeadlineTrial(await readHeadlineCatalog(settings), settings, 2);
  const revision = "a".repeat(40);
  const parsed = decodePlan(JSON.parse(encodePlan(trial, revision)), trial.runId, revision, settings);
  const slots = parsed.tasks.map(task => ({
    ...noGeneration, runId: trial.runId, ordinal: task.ordinal, itemId: task.itemId, model: receipt.model,
    promptHash: task.prompt?.sha256 ?? null, state: "generated" as const, image,
  }));
  expect(collectPairs(parsed, slots, ids).map(pair => pair.slots[0]?.state)).toEqual(["generated", "generated"]);
  const first = slots[0];
  if (!first) throw new Error("Expected the first image slot");
  expect(() => collectPairs(parsed, [first, first], ids)).toThrow("planned");
});

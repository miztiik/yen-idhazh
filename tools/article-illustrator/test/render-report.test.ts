import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { collectPairs, hasSamplingOverlap } from "../compare-batch";
import type { BatchResult } from "../compare-batch";
import { sha256 } from "../declare-batch";
import type { FrozenBatch, SlotReceipt } from "../declare-batch";
import { decodePlan, decodeWorker, encodePlan, encodeWorker } from "../declare-workflow";
import { loadSettings } from "../load-settings";
import { renderComicReport } from "../render-report";
import { reportFilename } from "../run";
import { validateImage } from "../validate-image";

const settings = await loadSettings();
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
  runId: batch.runId, itemId: "policy-01", model: "A1", state: "generated", image, promptHash: sha256(text),
  started: null, ended: null, sampling: { first: 1000, last: 3000 },
};

test("an offline report preserves the verified PNG and accounts for the missing peer in place", () => {
  const run: BatchResult = {
    receipts: [receipt], host: { cpu: "Local CPU", totalBytes: 0, initialFreeBytes: 0,
      minimumFreeBytes: 0, requiredBytes: 0, threads: 2 }, notes: [],
  };
  const html = renderComicReport(batch, run, settings);
  expect(html).toContain("1 of 2 requested images included. Overlap not verified");
  expect(html).toContain("Fare &lt;cap&gt;");
  expect(html).not.toContain("Fare <cap>");
  const encoded = /src="data:image\/png;base64,([^"]+)"/.exec(html)?.[1];
  expect(encoded && Buffer.from(encoded, "base64").equals(png)).toBe(true);
  expect(html.indexOf("A1 FLUX.2 klein 4B")).toBeLessThan(html.indexOf("A3 Animagine XL 4.0"));
  expect(html).toContain("No image recorded.");
  expect(reportFilename(batch)).toBe(`20261206T224221Z_run-${batch.runId}_job-report_task-article-illustrator.html`);
});

test("completion order cannot change the pairing, and a wrong prompt cannot become a comparison", () => {
  const peer: SlotReceipt = { ...receipt, model: "A3", sampling: { first: 1500, last: 3200 } };
  expect(hasSamplingOverlap(collectPairs(batch, [peer, receipt]), 500)).toBe(true);
  expect(hasSamplingOverlap(collectPairs(batch, [peer, receipt]), 1600)).toBe(false);
  expect(() => collectPairs(batch, [receipt, { ...peer, promptHash: sha256("other prompt") }])).toThrow("planned");
  expect(() => collectPairs(batch, [receipt, receipt])).toThrow("planned");
  expect(() => validateImage(png.toString("base64"), settings.limits)).toThrow("dimensions");
});

test("the hosted worker hands off its exact image and refuses a different run or model", () => {
  const revision = "a".repeat(40);
  const plan = decodePlan(JSON.parse(encodePlan(batch, revision)), batch.runId, revision, settings);
  const small = { ...settings, limits: { ...settings.limits, width: 64, height: 64 } };
  const saved = JSON.parse(encodeWorker({
    receipts: [receipt], host: { cpu: "Worker CPU", totalBytes: 0, initialFreeBytes: 0,
      minimumFreeBytes: 0, requiredBytes: 0, threads: 2 }, notes: [],
  }, batch.runId, "A1", revision));
  const result = decodeWorker(saved, plan, "A1", revision, small);
  const restored = result.receipts[0];
  expect(restored?.state === "generated" && restored.image.png.equals(png)).toBe(true);
  expect(() => decodeWorker(saved, plan, "A3", revision, small)).toThrow("run and model");
  expect(() => decodeWorker(saved, { ...plan, runId: "12-a2" }, "A1", revision, small)).toThrow("run and model");
});

/** Does the converted model reproduce the recorded scores through real inference? */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AssetReceipt } from "../src/declare-faithfulness-api";
import { loadFaithfulnessModel } from "../src/load-faithfulness-model";
import { readFaithfulnessAsset } from "../src/read-faithfulness-assets";

const fixtures = fileURLToPath(new URL("../../../tests/fixtures/hhem-evaluator/", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));

test("the native model reproduces the recorded HHEM scores", async () => {
  const [inputs, recorded, receipt, configuration] = await Promise.all([
    Bun.file(join(fixtures, "model-inputs.json")).json(),
    Bun.file(join(fixtures, "model-predictions.json")).json(),
    Bun.file(join(root, "backend/var/faithfulness-scorer/verified-assets.json")).json(),
    Bun.file(join(root, "config/idhazh.json")).json(),
  ]);
  const assets = AssetReceipt.parse(receipt);
  const predictions = new Map(recorded.cases.map(
    (item: { id: string; score: number }) => [item.id, item.score] as const,
  ));
  const [graph, tokenizer] = await Promise.all([
    readFaithfulnessAsset(root, assets.graph, assets.graph_sha256),
    readFaithfulnessAsset(root, assets.tokenizer, assets.tokenizer_sha256),
  ]);
  const model = await loadFaithfulnessModel(graph, tokenizer, assets.execution.threads);
  const { band_high_min: high, band_medium_min: medium } = configuration.evaluation;
  const band = (score: number) => score >= high ? "high" : score >= medium ? "medium" : "low";
  try {
    expect(inputs.cases.length).toBeGreaterThan(0);
    for (const { id, source_text, summary_text } of inputs.cases) {
      const expected = predictions.get(id);
      if (typeof expected !== "number") throw new Error(`Missing recorded score for ${id}`);
      const score = await model.score(source_text, summary_text);
      expect(Math.abs(score - expected)).toBeLessThan(1e-6);
      expect(band(score)).toBe(band(expected));
    }
  } finally {
    await model.close();
  }
});

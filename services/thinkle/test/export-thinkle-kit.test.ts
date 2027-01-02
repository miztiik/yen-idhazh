import { expect, test } from "bun:test";
import { join } from "node:path";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import type { ThinkleCandidate } from "../src/declare-thinkle-contracts";
import { buildThinkleKit } from "../src/export-thinkle-kit";
import { buildThinkleCompletion, type Generate } from "../src/generate-thinkle-reply";
import { loadThinkleConfig } from "../src/load-thinkle-config";
import { pickThinkle } from "../src/pick-thinkle";

const root = join(import.meta.dir, "..", "..", "..");
const config = await loadThinkleConfig(root);
const { entry } = await readServingPreset({ configRoot: join(root, "config"), modelsFile: config.settings.models_file });
const offers: ThinkleCandidate[] = ["Town bans queues", "Bank answers faster"].map((title, index) =>
  ({ item_id: `news-0${index + 1}`, title, event_id: null, also: [], story: "Story.", factors: [], score: 0, rank: index + 1 }));

test("the exported pick is the request the pipeline sends, and the write uses the published story", async () => {
  let sent: Parameters<Generate>[0] | undefined;
  await pickThinkle({
    items: offers, prompt: config.prompts.pick, settings: config.settings, shuffle: values => [...values],
    signal: AbortSignal.timeout(1000),
    generate: async input => {
      sent = input;
      return JSON.stringify({ ratings: { "1": 1, "2": 1 }, picks: [1], reason: "x" });
    },
  });
  const kit = buildThinkleKit({
    exportedAt: "2027-01-01T00:00:00Z", date: "2027-01-01", config, model: entry, flow: "flow", offers,
    published: {
      date: "2027-01-01", run_id: "2027-01-01-1", item_id: "news-02", title: "Calls", a: "A.", b: "B.", hidden: null,
    },
  });
  expect(kit.calls.map(call => call.step)).toEqual(["screen", "pick", "write", "judge", "score"]);
  const { signal: _signal, ...request } = sent!;
  expect(kit.calls[1]!.request).toEqual(buildThinkleCompletion(request, entry, config.settings));
  expect(kit.calls[2]!.note).toStartWith("offer news-02");
  expect(JSON.stringify(kit.calls[3]!.request.messages)).toContain("A.");
});

test("a call's own sampling wins over the shared sampling", () => {
  const call = { ...config.settings.calls.write, sampling: { repeat_penalty: 1.1 } };
  const sent = buildThinkleCompletion({ system: "s", user: "u", name: "n", schema: {}, call }, entry, config.settings);
  expect([sent.repeat_penalty, sent.top_p]).toEqual([1.1, config.settings.sampling.top_p]);
});

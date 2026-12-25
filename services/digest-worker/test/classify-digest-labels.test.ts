import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { SEARCH_VERSION } from "@idhazh/text-encoder/search-contracts";
import {
  buildDigestLabelInput,
  labelDigestArticles,
  readDigestLabelSettings,
} from "../src/classify-digest-labels";

const root = resolve(import.meta.dir, "../../..");

test("phrase evidence uses active configured whole-word tags", async () => {
  const settings = await readDigestLabelSettings(root);
  const url = "https://example.test/semiconductor";
  const input = buildDigestLabelInput(settings, [{
    item_id: deriveDigestItemId(deriveUrlKey(url)),
    title: "Foundry expands capacity",
    text: "The manufacturer announced a new fabrication line.",
  }]);

  expect(input.items).toEqual([{
    item_id: deriveDigestItemId(deriveUrlKey(url)),
    kind: "phrases",
    matched_tags: ["chips"],
  }]);
});

test("phrase evidence reaches the native label decision stage without search", async () => {
  const url = "https://example.test/semiconductor";
  const result = await labelDigestArticles({
    root,
    articles: [{
      item_id: deriveDigestItemId(deriveUrlKey(url)),
      title: "Foundry expands capacity",
      text: "The manufacturer announced a new fabrication line.",
    }],
    signal: new AbortController().signal,
    bindingValue: null,
  });

  expect(result).toEqual({
    evidence: "phrases",
    decisions: [{
      item_id: deriveDigestItemId(deriveUrlKey(url)),
      section_id: null,
      tags: ["chips"],
    }],
  });
});

test("an encoder that does not answer drops the shard to phrase labels and logs one degraded line", async () => {
  const read = (path: string) => Bun.file(resolve(root, path)).json();
  const encoding = (await read("config/idhazh.json")).classification_encoding;
  const settings = await read("config/text-encoder/search-settings.json");
  // The committed identity and limits take the client as far as asking; nothing listens on the committed port.
  const binding = {
    version: SEARCH_VERSION, lease: "00".repeat(32),
    encoder: {
      model_id: encoding.model_id, dimensions: encoding.dimensions, pooling: encoding.pooling,
      normalization: encoding.normalization, weights_sha256: encoding.model_digests[encoding.model_file],
      graph_optimization_level: settings.graph_optimization_level,
      runtime_versions: { bun: "1.0.0", transformers_js: "1.0.0", onnxruntime_node: "1.0.0" },
    },
    limits: {
      max_texts: settings.max_texts, max_tokens: encoding.max_tokens,
      request_timeout_ms: settings.request_timeout_ms, max_response_bytes: settings.max_response_bytes,
    },
  };
  const itemId = deriveDigestItemId(deriveUrlKey("https://example.test/semiconductor"));
  const logged: string[] = [];
  const original = console.error;
  console.error = (line: unknown) => { logged.push(String(line)); };
  const result = await labelDigestArticles({
    root,
    articles: [{ item_id: itemId, title: "Foundry expands capacity", text: "The manufacturer announced a new fabrication line." }],
    signal: new AbortController().signal,
    bindingValue: JSON.stringify(binding),
  }).finally(() => { console.error = original; });

  expect(result).toEqual({ evidence: "phrases", decisions: [{ item_id: itemId, section_id: null, tags: ["chips"] }] });
  const degraded = logged.filter(line => line.includes("digest_label_evidence_degraded"));
  expect(degraded).toHaveLength(1);
  expect(JSON.parse(degraded[0]!)).toEqual({
    event: "digest_label_evidence_degraded", evidence: "phrases", reason: "Search encoder did not answer",
  });
});

test("semantic evidence scores configured targets against the article vector", async () => {
  const settings = await readDigestLabelSettings(root);
  const targets = [...settings.sections.targets, ...settings.tags.targets];
  expect(settings.dimensions).toBeGreaterThan(targets.length);
  const unitVector = (index: number) => Array.from(
    { length: settings.dimensions },
    (_, position) => position === index ? 1 : 0,
  );
  const vectors = [...targets.map((_, index) => unitVector(index)), unitVector(0)];
  const url = "https://example.test/semiconductor";
  const input = buildDigestLabelInput(settings, [{
    item_id: deriveDigestItemId(deriveUrlKey(url)),
    title: "Chipmaker reports output",
    text: "A semiconductor foundry increased output.",
  }], vectors);
  const [item] = input.items;

  expect(item?.kind).toBe("semantic");
  if (item?.kind !== "semantic") throw new Error("Expected semantic evidence");
  expect(item.sections[settings.sections.ids[0]!]).toBe(1);
  expect(Object.values(item.sections).slice(1)).toEqual(
    settings.sections.ids.slice(1).map(() => 0),
  );
  expect(Object.keys(item.sections).sort()).toEqual([...settings.sections.ids].sort());
  expect(Object.keys(item.tags).sort()).toEqual([...settings.tags.ids].sort());
});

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

test("each tag is admitted at its configured bar and refused just below it", async () => {
  const committed = await Bun.file(resolve(root, "config/idhazh.json")).json();
  const lenses = committed.classification_encoding.comparison_groups
    .find((group: { destination: string }) => group.destination === "lenses");
  const settings = await readDigestLabelSettings(root);
  const width = settings.dimensions;
  const sections = settings.sections.targets.length;
  const axis = (index: number, value = 1) => Array.from({ length: width }, (_, at) => at === index ? value : 0);
  // A unit article vector along one tag's axis scores that tag alone, at exactly the chosen value.
  const cases = settings.tags.ids.flatMap((id, tag) => [1e-6, -1e-6].map(step => {
    const bar = lenses.minimum_similarity_by_id[id] ?? lenses.minimum_similarity;
    const vector = axis(sections + tag, bar + step);
    vector[width - 1] = Math.sqrt(1 - (bar + step) ** 2);
    return { id, admitted: step > 0, vector, item_id: deriveDigestItemId(deriveUrlKey(`https://example.test/${id}/${step}`)) };
  }));
  const batch = buildDigestLabelInput(
    settings,
    cases.map(entry => ({ item_id: entry.item_id, title: entry.id, text: entry.id })),
    [...[...Array(sections + settings.tags.ids.length).keys()].map(index => axis(index)), ...cases.map(entry => entry.vector)],
  );

  const decide = Bun.spawn([process.execPath, "run", resolve(root, "services/feed-ingest-plan/scripts/decide-digest-labels.ts")], {
    stdin: new TextEncoder().encode(JSON.stringify(batch)), stdout: "pipe",
  });

  expect(await new Response(decide.stdout).json()).toEqual(cases.map(entry => ({
    item_id: entry.item_id, section_id: null, tags: entry.admitted ? [entry.id] : [],
  })));
});

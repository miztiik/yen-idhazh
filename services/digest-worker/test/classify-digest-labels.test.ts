import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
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

import { expect, test } from "bun:test";
import { VisualsConfigSchema } from "@idhazh/visuals";
import { extractDigestVisualElements } from "@idhazh/visuals";
import { digestCandidateBlock, digestEvidenceForms, prepareDigestVisualCandidates } from "../src/prepare-digest-visual-candidates";

test("keeps bounded, source-verified wind readings and dates in sentence order", () => {
  const first = "Denmark produced 1,200 MW in 2024.";
  const second = "Germany produced 900 MW in 2025.";
  const text = `${first} ${second}`;
  const sentences = [
    { text: first, start_char: 0, end_char: first.length },
    { text: second, start_char: first.length + 1, end_char: text.length },
  ];
  const table = extractDigestVisualElements({
    item_id: "wind-123",
    canonical_url: "https://example.test/wind",
    text,
    mentions: [],
    label_kinds: {},
    max_per_article: 256,
  });
  const candidates = prepareDigestVisualCandidates({
    table,
    text,
    sentences,
    visuals: VisualsConfigSchema.parse({}),
  });

  expect(candidates.map(candidate => [candidate.evidence_id, candidate.element.span_excerpt])).toEqual([
    ["ev1", "1,200 MW"],
    ["dt2", "2024"],
    ["ev3", "900 MW"],
    ["dt4", "2025"],
  ]);
  expect(digestEvidenceForms(["bar", "line", "slope"], candidates)).toEqual([
    "bar", "line",
  ]);
  expect(digestCandidateBlock(candidates)).toContain("ev1: Denmark produced [1,200 MW] in 2024.");
});

test("does not offer a chart when source sentences do not bind to their offsets", () => {
  const text = "Output reached 20 MW and later 30 MW.";
  const table = extractDigestVisualElements({
    item_id: "wind-123",
    canonical_url: "https://example.test/wind",
    text,
    mentions: [],
    label_kinds: {},
    max_per_article: 256,
  });

  const candidates = prepareDigestVisualCandidates({
    table,
    text,
    sentences: [{ text: "Output reached 20 MW", start_char: 0, end_char: 21 }],
    visuals: VisualsConfigSchema.parse({}),
  });

  expect(candidates).toEqual([]);
  expect(digestEvidenceForms(["bar"], candidates)).toEqual([]);
});

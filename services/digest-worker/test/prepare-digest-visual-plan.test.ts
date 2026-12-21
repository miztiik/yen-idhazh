import { expect, test } from "bun:test";
import { VisualsConfigSchema } from "@idhazh/visuals";
import { z } from "zod";
import { extractDigestVisualElements } from "@idhazh/visuals";
import {
  digestSupportedVisualForms,
  digestVisualReplySchema,
  prepareDigestVisualPlan,
} from "../src/prepare-digest-visual-plan";
import { prepareDigestVisualCandidates } from "../src/prepare-digest-visual-candidates";

const text = "Wind output reached 1,000 MW in 2023. It reached 1,200 MW in 2024. It reached 900 MW in 2025.";
const visuals = VisualsConfigSchema.parse({});
const table = extractDigestVisualElements({
  item_id: "wind-123",
  canonical_url: "https://example.test/wind",
  text,
  mentions: [],
  label_kinds: {},
  max_per_article: 256,
});
const sentences = text.split(/(?<=\.)\s+/u).map((sentence) => {
  const start = Array.from(text.slice(0, text.indexOf(sentence))).length;
  return {
    text: sentence,
    start_char: start,
    end_char: start + Array.from(sentence).length,
  };
});
const candidates = prepareDigestVisualCandidates({
  table,
  text,
  sentences,
  visuals,
});
const forms = digestSupportedVisualForms(["line", "bar", "keyfacts"], candidates);

test("a constrained wind reply becomes a validated source-backed line plan", () => {
  const quantityIds = candidates
    .filter(candidate => candidate.element.kind === "quantity")
    .map(candidate => candidate.evidence_id);
  const dateIds = candidates
    .filter(candidate => candidate.element.kind === "date")
    .map(candidate => candidate.evidence_id);
  const reply = {
    visual: {
      type: "line",
      title: "Wind output by year",
      axis_titles: { x: "Year", y: "Megawatts" },
      rows: [
        { date: dateIds[0], reading: { evidence_id: quantityIds[0], interpretation: "as_stated" } },
        { date: dateIds[1], reading: { evidence_id: quantityIds[1], interpretation: "as_stated" } },
        { date: dateIds[2], reading: { evidence_id: quantityIds[2], interpretation: "as_stated" } },
      ],
    },
    model_reason: "Three dated wind readings show a clear change.",
  };
  const schema = digestVisualReplySchema({ forms, candidates, visuals });

  expect(() => schema.parse(reply)).not.toThrow();
  expect(() => z.toJSONSchema(schema)).not.toThrow();
  expect(() => schema.parse({
    ...reply,
    visual: {
      ...reply.visual,
      rows: [
        ...reply.visual.rows.slice(0, 2),
        { date: dateIds[2], reading: { evidence_id: "ev999", interpretation: "as_stated" } },
      ],
    },
  })).toThrow();
  const barOnly = digestVisualReplySchema({
    forms: ["bar"],
    candidates,
    visuals,
  });
  expect(() => barOnly.parse({
    visual: {
      type: "dot",
      title: "Wind output",
      comparison_basis: "reported wind output",
      axis_titles: { x: "Year", y: "Megawatts" },
      rows: [
        { label: "2023", reading: { evidence_id: quantityIds[0], interpretation: "as_stated" } },
        { label: "2024", reading: { evidence_id: quantityIds[1], interpretation: "as_stated" } },
      ],
    },
  })).toThrow();

  const result = prepareDigestVisualPlan({
    reply,
    forms,
    candidates,
    text,
    table,
    visuals,
  });
  expect(result.decision).toBe("visual");
  expect(result.rejections).toEqual([]);
  expect(result.plan).toMatchObject({
    type: "line",
    purpose: "trend",
    encodings: {
      quantity: quantityIds.map(id => candidates.find(candidate => candidate.evidence_id === id)!.element.element_id),
      time: dateIds.map(id => candidates.find(candidate => candidate.evidence_id === id)!.element.element_id),
    },
  });
});

test("a visual plan refuses elements whose source text changed", () => {
  const quantityIds = candidates
    .filter(candidate => candidate.element.kind === "quantity")
    .map(candidate => candidate.evidence_id);
  const dateIds = candidates
    .filter(candidate => candidate.element.kind === "date")
    .map(candidate => candidate.evidence_id);
  const reply = {
    visual: {
      type: "line",
      title: "Wind output by year",
      axis_titles: { x: "Year", y: "Megawatts" },
      rows: [
        { date: dateIds[0], reading: { evidence_id: quantityIds[0], interpretation: "as_stated" } },
        { date: dateIds[1], reading: { evidence_id: quantityIds[1], interpretation: "as_stated" } },
        { date: dateIds[2], reading: { evidence_id: quantityIds[2], interpretation: "as_stated" } },
      ],
    },
  };
  expect(() => prepareDigestVisualPlan({
    reply,
    forms,
    candidates,
    text: `${text} Changed.`,
    table,
    visuals,
  })).toThrow("do not belong to the supplied source text");
});

test("a model decline becomes a valid empty plan and ignores unsafe reason text", () => {
  const reply = { visual: null, model_reason: "No chart is warranted here." };
  const result = prepareDigestVisualPlan({
    reply,
    forms,
    candidates,
    text,
    table,
    visuals,
  });

  expect(result.decision).toBe("none");
  expect(result.rejections).toEqual([]);
  expect(result.model_reason).toBe(reply.model_reason);
  expect(result.plan).toMatchObject({
    decision: "none",
    type: null,
    purpose: null,
    encodings: {
      quantity: [],
      time: [],
    },
  });

  const unsafe = prepareDigestVisualPlan({
    reply: { visual: null, model_reason: "Use <script> instead." },
    forms,
    candidates,
    text,
    table,
    visuals,
  });
  expect(unsafe.model_reason).toBeNull();
  expect(unsafe.plan.why).toBe("The model declined a chart.");
});

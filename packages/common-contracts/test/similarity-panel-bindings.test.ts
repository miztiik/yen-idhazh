/** Do the console's compact diagnostic readers match the concrete native schemas? */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  DriftStatus, JudgeProbabilityEvidence, ProbabilityStatus, SampleStatus, ScoreDriftBaseline, SliceOutcomes,
} from "../src/similarity-judge/diagnostics";
import {
  BucketSchema, DrawAttemptSchema, DrawSamplingSchema, DrawSliceSchema,
} from "../src/story-draw/declare-story-draw";
import { SameStoryVerdictSchema } from "../src/schemas/similarity-judge-evaluation.schema";

const observations = readFileSync(
  new URL("../../../frontend/src/lib/console/judge-observations.ts", import.meta.url), "utf8",
);
const draw = readFileSync(
  new URL("../../../frontend/src/lib/console/judge-draw.ts", import.meta.url), "utf8",
);

function capture(source: string, expression: RegExp): string {
  const found = expression.exec(source);
  expect(found).not.toBeNull();
  return found![1]!;
}

const names = (source: string, expression: RegExp) => [...source.matchAll(expression)].map(match => match[1]!);
const without = (fields: object, omitted: readonly string[]) =>
  Object.keys(fields).filter(field => !omitted.includes(field));
const literals = (source: string, key: string) =>
  names(capture(source, new RegExp(`const ${key} = \\[([^\\]]+)\\]`)), /'([^']+)'/g);

test("judgement reads only the compact diagnostic fields it displays", () => {
  const geometry = capture(observations, /interface DrawSlice \{(.*?)\n\}/s);
  const parsed = capture(observations, /interface SliceOutcome extends DrawSlice \{(.*?)\n\}/s);
  const sliceFields = DrawSliceSchema.shape;
  expect(new Set(names(geometry, /\b(\w+):/g))).toEqual(new Set(Object.keys(sliceFields)));
  expect(new Set(names(parsed, /\b(\w+):/g))).toEqual(new Set(
    without(SliceOutcomes.shape.slices.element.shape, ["available", ...Object.keys(sliceFields)]),
  ));
  const fields = [
    ["judgeSlices", ["slices"], Object.keys(SliceOutcomes.shape)],
    ["judgeDriftBaseline", ["sources", "required_days", "date"], [
      ...without(ScoreDriftBaseline.shape, ["share_floor"]),
      ...without(ScoreDriftBaseline.shape.sources.element.shape, ["run_id", "histogram_sha256"]),
    ]],
    ["judgeProbabilityEvidence", ["source_date", "source_run_id", "pairs", "yes", "bins"],
      without(JudgeProbabilityEvidence.shape, ["fit_sha256"])],
  ] as const;
  for (const [name, used, native] of fields) {
    expect(new Set<string>(used)).toEqual(new Set(native));
    const body = capture(observations, new RegExp(`export function ${name}\\((.*?)\\n\\}`, "s"));
    for (const field of native) expect(body).toMatch(new RegExp(`\\b${field}\\b`));
  }
});

test("judgement draw sampling reads native shape and version", () => {
  const fields = capture(draw, /const \{ ([^}]+) \} = saved;/).split(", ");
  const version = capture(draw, /const DRAW_SAMPLING_VERSION = '([^']+)';/);
  expect(new Set(fields)).toEqual(new Set(
    without(DrawSamplingSchema.shape, Object.keys(DrawAttemptSchema.shape)),
  ));
  expect(version).toBe(DrawSamplingSchema.shape.version.value);
});

test("judgement names the producer's diagnostic statuses and verdicts", () => {
  for (const [name, schema] of [
    ["SAMPLE_STATUS", SampleStatus],
    ["DRIFT_STATUS", DriftStatus],
    ["PROBABILITY_STATUS", ProbabilityStatus],
  ] as const) {
    const body = capture(observations, new RegExp(`export const ${name} = \\{(.*?)\\n\\} as const;`, "s"));
    expect(new Set(names(body, /^\s*(\w+):/gm))).toEqual(new Set(schema.options));
  }
  expect(new Set(literals(observations, "VERDICTS"))).toEqual(new Set(SameStoryVerdictSchema.options));
  expect(literals(observations, "PAIR_BUCKETS")).toEqual(BucketSchema.options);
});

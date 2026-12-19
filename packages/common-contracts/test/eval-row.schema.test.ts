/** Do native eval-row reads preserve saved scoring and named historical migrations? */
import { expect, test } from "bun:test";
import {
  EVAL_ROW_VERSION, EvalRowSchema,
} from "../src/schemas/eval-row.schema";

async function fixture(name: string): Promise<Record<string, unknown>> {
  return Bun.file(new URL(`../../../tests/fixtures/contracts/eval-row/${name}`, import.meta.url)).json();
}

test("named retained eval rows parse without regrading or retired cells", async () => {
  for (const name of [
    "high.json", "low-invented-number.json", "premise-recorded.json",
    "truncation-artifact.json", "determinism-violation.json",
  ]) {
    const raw = await fixture(name);
    const parsed = EvalRowSchema.parse(raw);
    expect(parsed.version).toBe(raw.version as string);
    expect(parsed.band).toBe(raw.band as "high" | "medium" | "low");
    expect(parsed.scorer_version).toBe(raw.scorer_version as string);
    expect(parsed).not.toHaveProperty("determinism_violation");
    expect(parsed).not.toHaveProperty("unsupported_numbers");
    expect(EvalRowSchema.parse(parsed)).toEqual(parsed);
  }
});

test("retired coherence is discarded without changing saved scoring identity", async () => {
  const raw = await fixture("high.json");
  const parsed = EvalRowSchema.parse({ ...raw, coherence: 0.8 });
  expect(parsed).not.toHaveProperty("coherence");
  expect(parsed).toMatchObject({
    hhem: raw.hhem, hhem_full: raw.hhem_full, hhem_delta: raw.hhem_delta,
    scorer_version: raw.scorer_version, output_digest: raw.output_digest,
  });
  expect(EvalRowSchema.parse({ ...parsed, version: EVAL_ROW_VERSION })).not.toHaveProperty("coherence");
});

test("eval row keeps the documented old names and current names win", async () => {
  const raw = await fixture("high.json");
  const {
    summary_attempt, source_words_before_cap, source_words, summary_words, ...rest
  } = raw;
  const migrated = EvalRowSchema.parse({
    ...rest,
    attempt: summary_attempt,
    source_word_count: source_words_before_cap,
    source_seen_word_count: source_words,
    summary_word_count: summary_words,
  });
  expect(migrated).toMatchObject({
    summary_attempt: 1,
    source_words_before_cap: 1320,
    source_words: 1320,
    summary_words: 92,
  });

  const precedence = EvalRowSchema.parse({
    ...raw,
    attempt: 9,
    summary_attempt: raw.summary_attempt,
  });
  expect(precedence.summary_attempt).toBe(1);
});

test("eval row enforces the recorded score delta and before-cap count", async () => {
  const raw = await fixture("high.json");
  expect(EvalRowSchema.safeParse({ ...raw, hhem_delta: 0.03 }).success).toBe(false);
  expect(EvalRowSchema.safeParse({ ...raw, source_words: 1321 }).success).toBe(false);
});

test("eval row declares the current native schema version", () => {
  const metadata = EvalRowSchema.meta() as {
    version: string; changelog: { version: string; change: string; why: string }[];
  };
  expect(metadata.version).toBe(EVAL_ROW_VERSION);
  expect(metadata.changelog[0]!.version).toBe(metadata.version);
  expect(metadata.changelog.every(entry => entry.change && entry.why)).toBe(true);
});
